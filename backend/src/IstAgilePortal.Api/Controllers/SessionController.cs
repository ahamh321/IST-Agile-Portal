using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Controllers;

public sealed record SignInRequest(string Email, string Password);

public sealed record SignedInResponse(UserDto User);

public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);

/// <summary>SecondaryEmail left out (Undefined) stays as it is; null or empty clears it.</summary>
public sealed record ProfileRequest(
    string Name, string? Phone, string? JobTitle, string? Bio, System.Text.Json.JsonElement SecondaryEmail = default);

public sealed record PictureRequest(string? DataUrl);

/// <summary>Signing in and out, and the signed-in user's own account (SessionApi).</summary>
[ApiController]
[Route("api")]
public sealed class SessionController(
    PortalDbContext db, SessionStore sessions, CurrentUser current, TimeProvider clock) : ControllerBase
{
    /// <summary>After this many wrong passwords in a row, the email is locked for LockMinutes.</summary>
    public const int MaxFailedSignIns = 5;
    public const int LockMinutes = 5;
    /// <summary>The rate limit on signing in and changing a password (Program.cs).</summary>
    public const string SignInPolicy = "sign-in";
    private const int PictureMaxBytes = 150 * 1024;
    private static readonly string[] PictureTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];

    /// <summary>
    /// Checks the password and sets the session cookie. The same error is given whether or not the
    /// email exists, and both take as long (one hash check either way).
    /// </summary>
    [HttpPost("session")]
    [AllowAnonymous]
    [EnableRateLimiting(SignInPolicy)]
    public async Task<SignedInResponse> SignIn(SignInRequest request)
    {
        var email = (request.Email ?? "").Trim().ToLowerInvariant();
        var password = request.Password ?? "";
        if (email.Length > Validation.Limits.Email || password.Length > Passwords.MaxLength)
            throw new ApiException("invalid-credentials");
        if (await IsLockedAsync(email)) throw new ApiException("too-many-attempts");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email);
        var valid = Passwords.Verify(password, user?.PasswordHash);
        if (user is null || !valid)
        {
            await RecordFailureAsync(email);
            throw new ApiException("invalid-credentials");
        }
        if (!user.IsActive) throw new ApiException("account-inactive");
        await db.LoginAttempts.Where(a => a.Email == email).ExecuteDeleteAsync();
        if (Passwords.NeedsRehash(user.PasswordHash!)) user.PasswordHash = Passwords.Hash(password);
        await db.SaveChangesAsync();
        var token = await sessions.OpenAsync(user.Id, Request.Headers.UserAgent.ToString());
        sessions.WriteCookie(Response, token);
        return new SignedInResponse(user.ToDto());
    }

    /// <summary>Who is signed in (after a reload): 401 when nobody is.</summary>
    [HttpGet("session")]
    [Authorize]
    public SignedInResponse Me() => new(current.Actor.ToDto());

    [HttpDelete("session")]
    [AllowAnonymous]
    public async Task<NoContentResult> SignOutUser()
    {
        var token = sessions.TokenFrom(Request);
        if (!string.IsNullOrEmpty(token)) await sessions.CloseAsync(token);
        sessions.ClearCookie(Response);
        return NoContent();
    }

    /// <summary>Guessing the current password counts against the account, as at sign-in.</summary>
    [HttpPut("account/password")]
    [Authorize]
    [EnableRateLimiting(SignInPolicy)]
    public async Task<UserDto> ChangePassword(ChangePasswordRequest request)
    {
        var actor = current.Actor;
        var email = actor.Email.ToLowerInvariant();
        if (await IsLockedAsync(email)) throw new ApiException("too-many-attempts");
        if ((request.CurrentPassword ?? "").Length > Passwords.MaxLength ||
            !Passwords.Verify(request.CurrentPassword ?? "", actor.PasswordHash ?? Passwords.Decoy) ||
            actor.PasswordHash is null)
        {
            await RecordFailureAsync(email);
            throw new ApiException("password-wrong");
        }
        await db.LoginAttempts.Where(a => a.Email == email).ExecuteDeleteAsync();
        if (Passwords.Problem(request.NewPassword) is { } problem) throw new ApiException(problem);
        if (request.NewPassword == request.CurrentPassword) throw new ApiException("password-same");
        actor.PasswordHash = Passwords.Hash(request.NewPassword!);
        actor.PasswordChangedAt = clock.GetUtcNow().UtcDateTime;
        actor.MustChangePassword = false;
        actor.UpdatedAt = actor.PasswordChangedAt.Value;
        await db.SaveChangesAsync();
        // Anyone else signed in as them (with the old password) is signed out; this session stays.
        await sessions.CloseAllAsync(actor.Id, sessions.TokenFrom(Request));
        return actor.ToDto();
    }

    /// <summary>People edit their own name and profile; email and role stay with the Managers.</summary>
    [HttpPut("account/profile")]
    [Authorize]
    public async Task<UserDto> UpdateProfile(ProfileRequest request)
    {
        var actor = current.Actor;
        actor.Name = Validation.RequireText(request.Name, "name-required", Validation.Limits.PersonName);
        actor.Phone = Validation.ValidPhone(request.Phone);
        actor.JobTitle = Validation.OptionalJobTitle(request.JobTitle);
        actor.Bio = Validation.OptionalText(request.Bio, Validation.Limits.Bio);
        actor.SecondaryEmail = request.SecondaryEmail.ValueKind switch
        {
            System.Text.Json.JsonValueKind.Undefined => actor.SecondaryEmail,
            System.Text.Json.JsonValueKind.Null => null,
            System.Text.Json.JsonValueKind.String when string.IsNullOrWhiteSpace(request.SecondaryEmail.GetString()) => null,
            System.Text.Json.JsonValueKind.String => SecondaryEmail(request.SecondaryEmail.GetString(), actor.Email),
            _ => throw new ApiException("secondary-email-invalid"),
        };
        actor.UpdatedAt = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync();
        return actor.ToDto();
    }

    /// <summary>A valid email that isn't their own sign-in email.</summary>
    private static string SecondaryEmail(string? value, string ownEmail)
    {
        var email = Validation.RequireEmailShape(value, "secondary-email-invalid");
        if (string.Equals(email, ownEmail, StringComparison.OrdinalIgnoreCase)) throw new ApiException("secondary-email-invalid");
        return email;
    }

    /// <summary>
    /// A PNG, JPEG, WebP or GIF data URL of at most 150 KB whose first bytes really are that kind
    /// of picture. Null removes it.
    /// </summary>
    [HttpPut("account/picture")]
    [Authorize]
    [RequestSizeLimit(512 * 1024)]
    public async Task<UserDto> SetPicture(PictureRequest request)
    {
        var actor = current.Actor;
        if (request.DataUrl is null)
        {
            actor.Avatar = null;
            actor.AvatarContentType = null;
        }
        else
        {
            var (type, bytes) = FileChecks.ParseDataUrl(request.DataUrl) ?? throw new ApiException("picture-type");
            if (!PictureTypes.Contains(type)) throw new ApiException("picture-type");
            if (bytes.Length > PictureMaxBytes) throw new ApiException("picture-too-large");
            if (!FileChecks.ContentMatchesType(bytes, type)) throw new ApiException("picture-type");
            actor.Avatar = bytes;
            actor.AvatarContentType = type;
        }
        actor.UpdatedAt = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync();
        return actor.ToDto();
    }

    private async Task<bool> IsLockedAsync(string email)
    {
        var attempt = await db.LoginAttempts.AsNoTracking().SingleOrDefaultAsync(a => a.Email == email);
        return attempt?.LockedUntil is { } until && until > clock.GetUtcNow().UtcDateTime;
    }

    /// <summary>Counts a wrong password; the fifth in a row locks the email for a while.</summary>
    private async Task RecordFailureAsync(string email)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var attempt = await db.LoginAttempts.SingleOrDefaultAsync(a => a.Email == email);
        if (attempt is null)
        {
            attempt = new LoginAttempt { Email = email, UpdatedAt = now };
            db.LoginAttempts.Add(attempt);
        }
        attempt.Failures += 1;
        attempt.UpdatedAt = now;
        if (attempt.Failures >= MaxFailedSignIns)
        {
            attempt.Failures = 0;
            attempt.LockedUntil = now.AddMinutes(LockMinutes);
        }
        await db.SaveChangesAsync();
    }
}
