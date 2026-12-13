using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Security;

public sealed class PortalSessionOptions
{
    public const string Section = "Sessions";
    /// <summary>The cookie that carries the token. HttpOnly: scripts in the page can't read it.</summary>
    public string CookieName { get; set; } = "ist_session";
    /// <summary>Signed out after this long without a request (the frontend's IDLE_TIMEOUT_MS).</summary>
    public TimeSpan IdleTimeout { get; set; } = TimeSpan.FromHours(8);
    /// <summary>Signed out this long after signing in, however active.</summary>
    public TimeSpan MaxAge { get; set; } = TimeSpan.FromDays(7);
    /// <summary>Only over HTTPS. Off for local development on http://localhost.</summary>
    public bool SecureCookie { get; set; } = true;
}

/// <summary>
/// Signed-in browsers. A session is a random 256-bit token in the cookie; the database keeps only
/// its SHA-256, so a stolen copy of the database signs nobody in.
/// </summary>
public sealed class SessionStore(PortalDbContext db, IOptions<PortalSessionOptions> options, TimeProvider clock)
{
    private readonly PortalSessionOptions settings = options.Value;

    public async Task<string> OpenAsync(string userId, string? userAgent)
    {
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        var now = clock.GetUtcNow().UtcDateTime;
        db.UserSessions.Add(new UserSession
        {
            TokenHash = HashOf(token),
            UserId = userId,
            CreatedAt = now,
            LastSeenAt = now,
            ExpiresAt = now + settings.MaxAge,
            UserAgent = userAgent is { Length: > 300 } ? userAgent[..300] : userAgent,
        });
        // Expired sessions go when someone signs in, so the table doesn't grow forever.
        var idleSince = now - settings.IdleTimeout;
        await db.UserSessions.Where(s => s.ExpiresAt < now || s.LastSeenAt < idleSince).ExecuteDeleteAsync();
        await db.SaveChangesAsync();
        return token;
    }

    /// <summary>The active user the token belongs to, or null (unknown, expired, idle or deactivated).</summary>
    public async Task<User?> ResolveAsync(string token)
    {
        if (token.Length is < 20 or > 100) return null;
        var hash = HashOf(token);
        var session = await db.UserSessions.Include(s => s.User).SingleOrDefaultAsync(s => s.TokenHash == hash);
        if (session?.User is null) return null;
        var now = clock.GetUtcNow().UtcDateTime;
        if (session.ExpiresAt <= now || session.LastSeenAt + settings.IdleTimeout <= now || !session.User.IsActive)
        {
            db.UserSessions.Remove(session);
            await db.SaveChangesAsync();
            return null;
        }
        // Noting every request would mean a write per request: once a minute is enough.
        if (now - session.LastSeenAt > TimeSpan.FromMinutes(1))
        {
            session.LastSeenAt = now;
            await db.SaveChangesAsync();
        }
        return session.User;
    }

    public Task CloseAsync(string token)
    {
        var hash = HashOf(token);
        return db.UserSessions.Where(s => s.TokenHash == hash).ExecuteDeleteAsync();
    }

    /// <summary>Signs someone out everywhere, except the session <paramref name="keepToken"/>.</summary>
    public Task CloseAllAsync(string userId, string? keepToken = null)
    {
        var keep = keepToken is null ? null : HashOf(keepToken);
        return db.UserSessions
            .Where(s => s.UserId == userId && (keep == null || s.TokenHash != keep))
            .ExecuteDeleteAsync();
    }

    public void WriteCookie(HttpResponse response, string token) =>
        response.Cookies.Append(settings.CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = settings.SecureCookie,
            SameSite = SameSiteMode.Strict,
            Path = "/",
            IsEssential = true,
            MaxAge = settings.MaxAge,
        });

    public void ClearCookie(HttpResponse response) =>
        response.Cookies.Delete(settings.CookieName, new CookieOptions
        {
            HttpOnly = true,
            Secure = settings.SecureCookie,
            SameSite = SameSiteMode.Strict,
            Path = "/",
        });

    public string? TokenFrom(HttpRequest request) => request.Cookies[settings.CookieName];

    private static byte[] HashOf(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>Signs in each request from its session cookie.</summary>
public sealed class SessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    SessionStore sessions)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Session";
    public const string UserItem = "ist.user";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = sessions.TokenFrom(Request);
        if (string.IsNullOrEmpty(token)) return AuthenticateResult.NoResult();
        var user = await sessions.ResolveAsync(token);
        if (user is null) return AuthenticateResult.Fail("session-expired");
        Context.Items[UserItem] = user;
        var identity = new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, user.Id), new Claim(ClaimTypes.Role, user.RoleCode)], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties) =>
        throw new ApiException("sign-in-required");

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties) =>
        throw new ApiException("not-allowed");
}

/// <summary>
/// Cross-site request forgery: every change must carry the X-IST-Client header. Another site's
/// page can't add a custom header without the browser asking this server first (CORS), and the
/// server never allows it. The SameSite=Strict cookie is the second line.
/// </summary>
public sealed class RequireClientHeaderMiddleware(RequestDelegate next)
{
    public const string Header = "X-IST-Client";

    public Task InvokeAsync(HttpContext context)
    {
        var method = context.Request.Method;
        var safe = HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method);
        if (!safe && context.Request.Path.StartsWithSegments("/api") && !context.Request.Headers.ContainsKey(Header))
            throw new ApiException("not-allowed");
        return next(context);
    }
}

/// <summary>
/// Someone who must choose a password first (a new account, a reset, the starting password) can
/// read, sign out and change their password, but change nothing else until they have. The
/// frontend sends them to the password page (passwordChosenGuard); this is the server's check.
/// </summary>
public sealed class RequirePasswordChosenMiddleware(RequestDelegate next)
{
    private static readonly string[] Allowed = ["/api/session", "/api/account/password", "/api/demo"];

    public Task InvokeAsync(HttpContext context)
    {
        var method = context.Request.Method;
        var safe = HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method);
        if (!safe &&
            context.Items[SessionAuthenticationHandler.UserItem] is User { MustChangePassword: true } &&
            !Allowed.Any(path => context.Request.Path.StartsWithSegments(path)))
            throw new ApiException("password-change-required");
        return next(context);
    }
}
