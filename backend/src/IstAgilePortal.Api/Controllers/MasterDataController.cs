using System.Text.Json;
using System.Text.Json.Nodes;
using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Email;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Controllers;

/// <summary>
/// JobTitle, Phone and JoinedOn are JsonElements: left out (Undefined), they stay as they are;
/// null clears them (except the phone, which is required). Role is a role id (table Roles).
/// </summary>
public sealed record NewUserRequest(
    string Name, string Email, string Role, JsonElement JobTitle = default, JsonElement Phone = default,
    JsonElement JoinedOn = default);

public sealed record UserRequest(
    string Name, string Email, string Role, bool Active, JsonElement JobTitle = default, JsonElement Phone = default,
    JsonElement JoinedOn = default);

public sealed record ClientRequest(
    string? Name, string? Email, string? Phone, string? Address, string? ContactName, string? ContactPhone,
    string? ContactEmail, string? JoinedOn, bool Active = true);

public sealed record NewLookupRequest(string? Kind, string? Name);

public sealed record LookupRequest(string? Name, bool Active = true);

public sealed record NewRoleRequest(string? Name, string? NameAr);

public sealed record RoleRequest(string? Name, string? NameAr, bool Active = true);

public sealed record NamedItemRequest(string Name, bool Active = true);

public sealed record LabelRequest(string Name, string? NameAr, string Color, bool Active = true);

public sealed record PhaseRequest(string Name);

public sealed record ReorderRequest(IReadOnlyList<string> Ids);

public sealed record SettingsRequest(double DefaultEstimateMinutes, string DefaultPriorityId, WorkScheduleDto? WorkSchedule);

public sealed record TemporaryPasswordResponse(string Password);

/// <summary>One individual permission: "inherit" (the role decides), "allow" or "deny", and why.</summary>
public sealed record AccessChangeRequest(string? Permission, string? State, string? Reason);

/// <summary>Back to the role's permissions, and why.</summary>
public sealed record AccessResetRequest(string? Reason);

public sealed class AccountOptions
{
    public const string Section = "Accounts";
    /// <summary>The password new people start with; they must choose their own at the first sign-in.</summary>
    public string StartingPassword { get; set; } = "123456";
}

/// <summary>
/// Master data (masterData.manage). Only Admins manage people whose role runs things (the Admin
/// role, tasks.manage, masterData.manage or rbac.manage: what Managers were), so only Admins make
/// or edit Admins. The original Admin account always stays an active Admin. Anything with history
/// is deactivated or archived instead of deleted.
/// </summary>
[ApiController]
[Route("api")]
[Authorize]
public sealed class MasterDataController(
    PortalDbContext db, CurrentUser current, SessionStore sessions, IOptions<AccountOptions> accounts, TimeProvider clock,
    PortalTime time, DataScope scope, EmailQueue emails)
    : ControllerBase
{
    private const string Manage = PermissionCodes.MasterDataManage;
    private static readonly string[] LookupKinds = ["management-level", "support-level", "programme"];
    private static readonly string[] PrivilegedPermissions =
        [PermissionCodes.TasksManage, PermissionCodes.MasterDataManage, PermissionCodes.RbacManage];
    private DateTime Now => clock.GetUtcNow().UtcDateTime;
    private DateOnly Today => time.Today;

    // ------------------------------------------------------------ People

    [HttpPost("users")]
    public async Task<UserDto> CreateUser(NewUserRequest input)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        var name = Validation.RequireText(input.Name, "name-required", Validation.Limits.PersonName);
        var email = await UniqueEmailAsync(input.Email, null);
        var jobTitle = JobTitleFrom(input.JobTitle, null);
        var phone = PhoneFrom(input.Phone, null, isNew: true);
        var joinedOn = DayFrom(input.JoinedOn, null);
        await RequireGivableRoleAsync(input.Role, null, actor);
        var user = new User
        {
            Id = Ids.New("u"),
            Name = name,
            Email = email,
            RoleCode = input.Role,
            JobTitle = jobTitle,
            Phone = phone,
            JoinedOn = joinedOn,
            MustChangePassword = true,
            PasswordHash = Passwords.Hash(accounts.Value.StartingPassword),
            CreatedAt = Now,
            UpdatedAt = Now,
        };
        db.Users.Add(db.Attach(user));
        await db.SaveChangesAsync();
        return user.ToDto(showAccess: true);
    }

    [HttpPut("users/{userId}")]
    public async Task<UserDto> UpdateUser(string userId, UserRequest input)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Users, userId, "user-not-found");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        var self = user.Id == actor.Id;
        // Only Admins edit Admin accounts.
        if (user.RoleCode == Roles.Admin && actor.RoleCode != Roles.Admin) throw new ApiException("admin-account");
        if (!self && IsPrivileged(user) && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
        var name = Validation.RequireText(input.Name, "name-required", Validation.Limits.PersonName);
        var email = await UniqueEmailAsync(input.Email, user.Id);
        var jobTitle = JobTitleFrom(input.JobTitle, user.JobTitle);
        var phone = PhoneFrom(input.Phone, user.Phone, isNew: false);
        var joinedOn = DayFrom(input.JoinedOn, user.JoinedOn);
        var roleChanges = input.Role != user.RoleCode;
        var deactivating = user.IsActive && !input.Active;
        if (self && (roleChanges || deactivating)) throw new ApiException("own-account");
        // The original Admin account stays an active Admin, so there is always one.
        if (user.Id == Roles.OriginalAdminId && (roleChanges || deactivating)) throw new ApiException("original-admin-fixed");
        if (roleChanges)
        {
            await RequireGivableRoleAsync(input.Role, user.RoleCode, actor);
            // A new role would change who sees their tasks, so it's only for people with no history.
            if (await HasHistoryAsync(user.Id)) throw new ApiException("role-locked");
        }
        if (deactivating && await db.Tasks.AnyAsync(t => t.DeletedAt == null && t.Assignees.Any(a => a.UserId == user.Id) &&
                (t.Status == "assigned" || t.Status == "in-progress" || t.Status == "on-hold")))
            throw ApiException.With("user-has-active-tasks", "name", user.Name);

        await using var transaction = await db.Database.BeginTransactionAsync();
        // Their place on a team was for their old role, and deactivated people can't be given tasks.
        if (roleChanges || deactivating) await db.ProjectMembers.Where(m => m.UserId == user.Id).ExecuteDeleteAsync();
        // A deactivated person is signed out everywhere.
        if (deactivating) await sessions.CloseAllAsync(user.Id);
        user.Name = name;
        user.Email = email;
        user.RoleCode = input.Role;
        user.IsActive = input.Active;
        user.JobTitle = jobTitle;
        user.Phone = phone;
        user.JoinedOn = joinedOn;
        user.UpdatedAt = Now;
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return user.ToDto(showAccess: true);
    }

    /// <summary>The job title sent, or the current one when it was left out.</summary>
    private static string? JobTitleFrom(JsonElement value, string? current) => value.ValueKind switch
    {
        JsonValueKind.Undefined => current,
        JsonValueKind.Null => null,
        JsonValueKind.String => Validation.OptionalJobTitle(value.GetString()),
        _ => throw new ApiException("bad-request"),
    };

    /// <summary>The phone sent (required: "phone-required"), or the current one when it was left out.</summary>
    private static string? PhoneFrom(JsonElement value, string? current, bool isNew) => value.ValueKind switch
    {
        JsonValueKind.Undefined when !isNew => current,
        JsonValueKind.String when !string.IsNullOrWhiteSpace(value.GetString()) =>
            Validation.RequirePhoneShape(value.GetString(), "phone-invalid"),
        JsonValueKind.Undefined or JsonValueKind.Null or JsonValueKind.String => throw new ApiException("phone-required"),
        _ => throw new ApiException("bad-request"),
    };

    /// <summary>A joining day (not in the future), or the current one when it was left out.</summary>
    private DateOnly? DayFrom(JsonElement value, DateOnly? current) => value.ValueKind switch
    {
        JsonValueKind.Undefined => current,
        JsonValueKind.Null => null,
        JsonValueKind.String => Validation.JoinedOn(value.GetString(), Today),
        _ => throw new ApiException("joined-on-invalid"),
    };

    /// <summary>
    /// Whether a role runs things (the Admin role, tasks.manage, masterData.manage or rbac.manage):
    /// only Admins give it, or manage the people who have it.
    /// </summary>
    private bool IsPrivileged(string roleCode) =>
        roleCode == Roles.Admin || PrivilegedPermissions.Any(p => db.RoleHas(roleCode, p));

    /// <summary>
    /// Whether a person runs things: by their role, or by permissions an Admin gave them
    /// individually (only Admins manage them either way).
    /// </summary>
    private bool IsPrivileged(User user) => IsPrivileged(user.RoleCode) || PrivilegedPermissions.Any(user.Has);

    /// <summary>
    /// A role someone can be given: an existing, active role (or the one they already have,
    /// "role-invalid"); the Admin role only by an Admin ("role-not-allowed"), and any other role
    /// that runs things only by an Admin too ("managers-admin-only").
    /// </summary>
    private async Task RequireGivableRoleAsync(string? roleCode, string? currentRole, User actor)
    {
        if (roleCode == Roles.Admin && actor.RoleCode != Roles.Admin) throw new ApiException("role-not-allowed");
        var role = string.IsNullOrEmpty(roleCode) ? null : await db.Roles.AsNoTracking().SingleOrDefaultAsync(r => r.Code == roleCode);
        if (role is null || (!role.IsActive && role.Code != currentRole)) throw new ApiException("role-invalid");
        if (actor.RoleCode != Roles.Admin && IsPrivileged(role.Code)) throw new ApiException("managers-admin-only");
    }

    [HttpDelete("users/{userId}")]
    public async Task<NoContentResult> DeleteUser(string userId)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Users, userId, "user-not-found");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        if (user.Id == actor.Id) throw new ApiException("own-account");
        if (user.Id == Roles.OriginalAdminId) throw new ApiException("original-admin-fixed");
        if (user.RoleCode == Roles.Admin && actor.RoleCode != Roles.Admin) throw new ApiException("admin-account");
        if (IsPrivileged(user) && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
        if (await HasHistoryAsync(user.Id)) throw new ApiException("user-in-use");
        // Team places, sessions, watching and their own notifications go with them (ON DELETE CASCADE).
        db.Users.Remove(user);
        await db.SaveChangesAsync();
        return NoContent();
    }

    /// <summary>A new temporary password, shown once to the Manager to pass on.</summary>
    [HttpPost("users/{userId}/reset-password")]
    public async Task<TemporaryPasswordResponse> ResetPassword(string userId)
    {
        var actor = await current.RequireAsync(PermissionCodes.PeopleResetPassword, "admin-only");
        await scope.RequireAsync(s => s.Users, userId, "user-not-found");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        if (user.Id == actor.Id) throw new ApiException("own-account");
        if (user.RoleCode == Roles.Admin && actor.RoleCode != Roles.Admin) throw new ApiException("admin-account");
        if (IsPrivileged(user) && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
        var password = Passwords.TemporaryPassword();
        user.PasswordHash = Passwords.Hash(password);
        user.PasswordChangedAt = Now;
        user.MustChangePassword = true;
        user.UpdatedAt = Now;
        await db.SaveChangesAsync();
        // Whoever is signed in with the old password is signed out.
        await sessions.CloseAllAsync(user.Id);
        return new TemporaryPasswordResponse(password);
    }

    // ------------------------------------------------------------ Individual permissions (the Admin's)

    /// <summary>
    /// A person's access: what their role gives, their individual settings (allow or deny), their
    /// effective permissions (the user's) and the history of the settings. Only for rbac.manage.
    /// </summary>
    [HttpGet("users/{userId}/access")]
    public async Task<UserAccessDto> GetAccess(string userId)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-only");
        await scope.RequireAsync(s => s.Users, userId, "user-not-found");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        return await AccessOfAsync(user);
    }

    /// <summary>
    /// Sets one individual permission: "allow", "deny" or "inherit" (removes the setting). It
    /// applies from the person's next request. Logged in PermissionAuditLog; no change, no entry.
    /// </summary>
    [HttpPut("users/{userId}/access")]
    public async Task<UserAccessDto> SetAccess(string userId, AccessChangeRequest input)
    {
        var (actor, user) = await EditableAccessAsync(userId);
        var permission = input.Permission ?? "";
        if (!db.AllPermissions.Contains(permission)) throw new ApiException("permission-invalid");
        var state = input.State;
        if (state is not (PermissionCodes.Allow or PermissionCodes.Deny or PermissionCodes.Inherit))
            throw new ApiException("bad-request");
        // The Admin's column and the Admin-only permissions stay as they are for everyone.
        if (PermissionCodes.IsLocked(user.RoleCode, permission)) throw new ApiException("override-not-allowed");
        var reason = Validation.OptionalText(input.Reason, Validation.Limits.AccessReason);
        var existing = await db.UserPermissionOverrides.SingleOrDefaultAsync(o => o.UserId == user.Id && o.PermissionCode == permission);
        var previous = existing?.Effect ?? PermissionCodes.Inherit;
        if (previous == state) return await AccessOfAsync(user);

        await using var transaction = await db.Database.BeginTransactionAsync();
        if (state == PermissionCodes.Inherit)
            db.UserPermissionOverrides.Remove(existing!);
        else if (existing is null)
            db.UserPermissionOverrides.Add(new UserPermissionOverride
            {
                UserId = user.Id, PermissionCode = permission, Effect = state, GrantedById = actor.Id, Reason = reason,
                CreatedAt = Now, UpdatedAt = Now,
            });
        else
        {
            existing.Effect = state;
            existing.GrantedById = actor.Id;
            existing.Reason = reason;
            existing.UpdatedAt = Now;
        }
        db.PermissionAuditLog.Add(Audit(user, permission, previous, state, actor, reason));
        // Teams take people of any role, so nobody leaves one over a permission.
        await SaveAccessAsync();
        await transaction.CommitAsync();
        return await AccessOfAsync(user);
    }

    /// <summary>Removes every individual permission, so the role decides again. Each one is logged.</summary>
    [HttpPost("users/{userId}/access/reset")]
    public async Task<UserAccessDto> ResetAccess(string userId, AccessResetRequest input)
    {
        var (actor, user) = await EditableAccessAsync(userId);
        var reason = Validation.OptionalText(input.Reason, Validation.Limits.AccessReason);
        var existing = await db.UserPermissionOverrides.Where(o => o.UserId == user.Id).ToListAsync();
        if (existing.Count == 0) return await AccessOfAsync(user);
        await using var transaction = await db.Database.BeginTransactionAsync();
        db.UserPermissionOverrides.RemoveRange(existing);
        db.PermissionAuditLog.AddRange(existing.Select(o =>
            Audit(user, o.PermissionCode, o.Effect, PermissionCodes.Inherit, actor, reason)));
        // Teams take people of any role, so nobody leaves one over a permission.
        await SaveAccessAsync();
        await transaction.CommitAsync();
        return await AccessOfAsync(user);
    }

    /// <summary>
    /// An Admin (rbac.manage), and someone whose individual permissions may change: not their own
    /// ("own-account"), and never an Admin's ("override-not-allowed"): the Admin role is fixed.
    /// Deactivated people may be changed: it applies if they're reactivated.
    /// </summary>
    private async Task<(User Actor, User User)> EditableAccessAsync(string userId)
    {
        var actor = await current.RequireAsync(PermissionCodes.RbacManage, "admin-only");
        await scope.RequireAsync(s => s.Users, userId, "user-not-found");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        if (user.Id == actor.Id) throw new ApiException("own-account");
        if (user.RoleCode == Roles.Admin) throw new ApiException("override-not-allowed");
        return (actor, user);
    }

    private PermissionAuditEntry Audit(User user, string permission, string previous, string next, User actor, string? reason) =>
        new()
        {
            TargetUserId = user.Id, PermissionCode = permission, PreviousState = previous, NewState = next,
            ChangedById = actor.Id, Reason = reason, ChangedAt = Now,
        };

    /// <summary>Saves, and reads everyone's permissions afresh. Two Admins changing the same row at once: "stale-data".</summary>
    private async Task SaveAccessAsync()
    {
        try
        {
            await db.SaveChangesAsync();
        }
        catch (DbUpdateException error) when (error is not DbUpdateConcurrencyException)
        {
            throw new ApiException("stale-data");
        }
        db.ForgetPermissions();
    }

    private async Task<UserAccessDto> AccessOfAsync(User user)
    {
        var order = db.AllPermissions.Select((code, index) => (code, index)).ToDictionary(p => p.code, p => p.index);
        var overrides = await db.UserPermissionOverrides.AsNoTracking().Where(o => o.UserId == user.Id).ToListAsync();
        var audit = await db.PermissionAuditLog.AsNoTracking().Where(a => a.TargetUserId == user.Id)
            .OrderByDescending(a => a.ChangedAt).ThenByDescending(a => a.Id).Take(200).ToListAsync();
        return new UserAccessDto(
            user.ToDto(showAccess: true),
            db.PermissionsOf(user.RoleCode),
            overrides.OrderBy(o => order.GetValueOrDefault(o.PermissionCode, int.MaxValue)).Select(o => o.ToDto()).ToList(),
            audit.Select(a => a.ToDto()).ToList());
    }

    // ------------------------------------------------------------ Products and main clients

    [HttpPost("products")]
    public async Task<ProductDto> CreateProduct(NamedItemRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var product = new Product
        {
            Id = Ids.New("pr"),
            Name = Validation.UniqueName(await db.Products.ToListAsync(), p => p.Id, p => p.Name, input.Name, "product-exists", null),
        };
        db.Products.Add(product);
        await db.SaveChangesAsync();
        return product.ToDto();
    }

    [HttpPut("products/{productId}")]
    public async Task<ProductDto> UpdateProduct(string productId, NamedItemRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Products.ToListAsync();
        await scope.RequireAsync(s => s.Products, productId, "product-not-found");
        var product = all.SingleOrDefault(p => p.Id == productId) ?? throw new ApiException("product-not-found");
        product.Name = Validation.UniqueName(all, p => p.Id, p => p.Name, input.Name, "product-exists", product.Id);
        product.IsActive = input.Active;
        await db.SaveChangesAsync();
        return product.ToDto();
    }

    [HttpDelete("products/{productId}")]
    public async Task<NoContentResult> DeleteProduct(string productId)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Products, productId, "product-not-found");
        var product = await db.Products.SingleOrDefaultAsync(p => p.Id == productId) ?? throw new ApiException("product-not-found");
        if (await db.Projects.AnyAsync(p => p.ProductId == productId) || await db.ProjectSystems.AnyAsync(s => s.ProductId == productId))
            throw new ApiException("product-in-use");
        db.Products.Remove(product);
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("clients")]
    public async Task<ClientDto> CreateClient(ClientRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var client = new Client
        {
            Id = Ids.New("c"),
            Name = Validation.UniqueName(await db.Clients.ToListAsync(), c => c.Id, c => c.Name, input.Name, "client-exists", null),
        };
        ApplyClient(client, input);
        db.Clients.Add(client);
        await db.SaveChangesAsync();
        return client.ToDto();
    }

    [HttpPut("clients/{clientId}")]
    public async Task<ClientDto> UpdateClient(string clientId, ClientRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Clients.ToListAsync();
        await scope.RequireAsync(s => s.Clients, clientId, "client-not-found");
        var client = all.SingleOrDefault(c => c.Id == clientId) ?? throw new ApiException("client-not-found");
        client.Name = Validation.UniqueName(all, c => c.Id, c => c.Name, input.Name, "client-exists", client.Id);
        ApplyClient(client, input);
        client.IsActive = input.Active;
        await db.SaveChangesAsync();
        return client.ToDto();
    }

    /// <summary>The contact details: all required (older clients have to be completed when edited).</summary>
    private void ApplyClient(Client client, ClientRequest input)
    {
        var email = Validation.RequireEmailShape(input.Email, "client-email-invalid");
        var phone = Validation.RequirePhoneShape(input.Phone, "client-phone-invalid");
        var address = Validation.RequireText(input.Address, "client-address-required", Validation.Limits.Address);
        var contactName = Validation.RequireText(input.ContactName, "contact-name-required", Validation.Limits.PersonName);
        var contactPhone = Validation.RequirePhoneShape(input.ContactPhone, "contact-phone-invalid");
        var contactEmail = Validation.RequireEmailShape(input.ContactEmail, "contact-email-invalid");
        var joinedOn = Validation.JoinedOn(input.JoinedOn, Today);
        client.Email = email;
        client.Phone = phone;
        client.Address = address;
        client.ContactName = contactName;
        client.ContactPhone = contactPhone;
        client.ContactEmail = contactEmail;
        client.JoinedOn = joinedOn;
    }

    // ------------------------------------------------------------ Project lookups

    [HttpPost("project-lookups")]
    public async Task<ProjectLookupDto> CreateLookup(NewLookupRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        if (input.Kind is null || !LookupKinds.Contains(input.Kind)) throw new ApiException("bad-request");
        var sameKind = await db.ProjectLookups.Where(l => l.Kind == input.Kind).ToListAsync();
        var lookup = new ProjectLookup
        {
            Id = Ids.New("lk"),
            Kind = input.Kind,
            Name = Validation.UniqueName(sameKind, l => l.Id, l => l.Name, input.Name, "lookup-exists", null, Validation.Limits.LookupName),
        };
        db.ProjectLookups.Add(lookup);
        await db.SaveChangesAsync();
        return lookup.ToDto();
    }

    [HttpPut("project-lookups/{lookupId}")]
    public async Task<ProjectLookupDto> UpdateLookup(string lookupId, LookupRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var lookup = await db.ProjectLookups.SingleOrDefaultAsync(l => l.Id == lookupId) ?? throw new ApiException("lookup-not-found");
        var sameKind = await db.ProjectLookups.Where(l => l.Kind == lookup.Kind).ToListAsync();
        lookup.Name = Validation.UniqueName(sameKind, l => l.Id, l => l.Name, input.Name, "lookup-exists", lookup.Id, Validation.Limits.LookupName);
        lookup.IsActive = input.Active;
        await db.SaveChangesAsync();
        return lookup.ToDto();
    }

    [HttpDelete("project-lookups/{lookupId}")]
    public async Task<NoContentResult> DeleteLookup(string lookupId)
    {
        await current.RequireAsync(Manage, "admin-only");
        var lookup = await db.ProjectLookups.SingleOrDefaultAsync(l => l.Id == lookupId) ?? throw new ApiException("lookup-not-found");
        if (await db.Projects.AnyAsync(p => p.ManagementLevelId == lookupId || p.SupportLevelId == lookupId) ||
            await db.ProjectProgrammes.AnyAsync(x => x.LookupId == lookupId))
            throw new ApiException("lookup-in-use");
        db.ProjectLookups.Remove(lookup);
        await db.SaveChangesAsync();
        return NoContent();
    }

    // ------------------------------------------------------------ Roles (the Admin's)

    [HttpPost("roles")]
    public async Task<RoleDto> CreateRole(NewRoleRequest input)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-only");
        var (name, nameAr) = await ValidRoleNamesAsync(input.Name, input.NameAr, null);
        // A new role may do nothing until the Admin ticks its boxes.
        var role = new Role { Code = await NewRoleCodeAsync(name), NameEn = name, NameAr = nameAr };
        db.Roles.Add(role);
        await db.SaveChangesAsync();
        return role.ToDto();
    }

    [HttpPut("roles/{roleId}")]
    public async Task<RoleDto> UpdateRole(string roleId, RoleRequest input)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-only");
        var role = await db.Roles.SingleOrDefaultAsync(r => r.Code == roleId) ?? throw new ApiException("role-not-found");
        if (role.Code == Roles.Admin) throw new ApiException("role-fixed");
        var (name, nameAr) = await ValidRoleNamesAsync(input.Name, input.NameAr, role.Code);
        role.NameEn = name;
        role.NameAr = nameAr;
        role.IsActive = input.Active;
        await db.SaveChangesAsync();
        return role.ToDto();
    }

    [HttpDelete("roles/{roleId}")]
    public async Task<NoContentResult> DeleteRole(string roleId)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-only");
        var role = await db.Roles.SingleOrDefaultAsync(r => r.Code == roleId) ?? throw new ApiException("role-not-found");
        if (role.Code == Roles.Admin) throw new ApiException("role-fixed");
        // Someone still has it (active or not): give them another role first, or archive it.
        if (await db.Users.AnyAsync(u => u.RoleCode == roleId)) throw new ApiException("role-in-use");
        db.Roles.Remove(role); // its matrix column goes with it (ON DELETE CASCADE)
        await db.SaveChangesAsync();
        db.ForgetPermissions();
        return NoContent();
    }

    /// <summary>
    /// A role's names: the English one 2 to 40 characters with a letter ("role-name-invalid"), the
    /// Arabic one optional; neither may repeat any other role's code or names, ignoring case
    /// ("role-exists").
    /// </summary>
    private async Task<(string Name, string NameAr)> ValidRoleNamesAsync(string? nameInput, string? nameArInput, string? roleCode)
    {
        var name = (nameInput ?? "").Trim();
        if (name.Length < 2 || name.Length > Validation.Limits.RoleName || !name.Any(char.IsLetter))
            throw new ApiException("role-name-invalid");
        var nameAr = Validation.LimitText((nameArInput ?? "").Trim(), Validation.Limits.RoleName);
        var taken = (await db.Roles.AsNoTracking().Where(r => r.Code != roleCode).ToListAsync())
            .SelectMany(r => new[] { r.Code, r.NameEn, r.NameAr })
            .Where(n => !string.IsNullOrWhiteSpace(n))
            .ToList();
        foreach (var candidate in new[] { name, nameAr }.Where(n => n.Length > 0))
        {
            var clash = taken.FirstOrDefault(n => string.Equals(n, candidate, StringComparison.OrdinalIgnoreCase));
            if (clash is not null) throw ApiException.With("role-exists", "name", candidate);
        }
        return (name, nameAr);
    }

    /// <summary>"QA Engineer" → qa-engineer (qa-engineer-2… when taken); role-1… for names without Latin letters or digits.</summary>
    private async Task<string> NewRoleCodeAsync(string name)
    {
        var slug = System.Text.RegularExpressions.Regex.Replace(name.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        if (slug.Length > 50) slug = slug[..50].Trim('-');
        var codes = (await db.Roles.AsNoTracking().Select(r => r.Code).ToListAsync()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (slug.Length == 0)
        {
            var n = 1;
            while (codes.Contains($"role-{n}")) n++;
            return $"role-{n}";
        }
        if (!codes.Contains(slug)) return slug;
        var suffix = 2;
        while (codes.Contains($"{slug}-{suffix}")) suffix++;
        return $"{slug}-{suffix}";
    }

    [HttpDelete("clients/{clientId}")]
    public async Task<NoContentResult> DeleteClient(string clientId)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Clients, clientId, "client-not-found");
        var client = await db.Clients.SingleOrDefaultAsync(c => c.Id == clientId) ?? throw new ApiException("client-not-found");
        if (await db.Projects.AnyAsync(p => p.ClientId == clientId)) throw new ApiException("client-in-use");
        db.Clients.Remove(client);
        await db.SaveChangesAsync();
        return NoContent();
    }

    // ------------------------------------------------------------ Projects

    /// <summary>
    /// A new project. Only the name is required; leaving a field out keeps it empty. The body is
    /// read as JSON so a field left out ("keep it") differs from a field sent as null ("clear it").
    /// </summary>
    [HttpPost("projects")]
    public async Task<ProjectDto> CreateProject([FromBody] JsonObject input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var project = new Project { Id = Ids.New("p"), Name = "" };
        await ApplyProjectAsync(project, input, isNew: true);
        db.Projects.Add(project);
        await db.SaveChangesAsync();
        return await ProjectDtoAsync(project.Id);
    }

    [HttpPut("projects/{projectId}")]
    public async Task<ProjectDto> UpdateProject(string projectId, [FromBody] JsonObject input)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Projects, projectId, "project-not-found");
        var project = await db.Projects.Include(p => p.Systems).Include(p => p.Members)
            .Include(p => p.PhaseLinks).ThenInclude(l => l.Phase).Include(p => p.Programmes).Include(p => p.Related).AsSplitQuery()
            .SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        await ApplyProjectAsync(project, input, isNew: false);
        if (input["active"] is JsonValue active) project.IsActive = active.GetValue<bool>();
        await db.SaveChangesAsync();
        return await ProjectDtoAsync(project.Id);
    }

    /// <summary>
    /// Marks a project complete: refused while it has open tasks, or open subprojects. A completed
    /// project takes no new tasks, like an archived one, until it's reopened.
    /// </summary>
    [HttpPost("projects/{projectId}/complete")]
    public async Task<ProjectDto> CompleteProject(string projectId)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Projects, projectId, "project-not-found");
        var project = await db.Projects.SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        if (project.CompletedAt is null)
        {
            var openTasks = await db.Tasks.CountAsync(t => t.ProjectId == projectId && t.DeletedAt == null &&
                t.Status != Statuses.Done && t.Status != Statuses.Rejected);
            if (openTasks > 0) throw ApiException.With("project-has-open-tasks", "count", openTasks.ToString());
            var openSubprojects = await db.Projects.CountAsync(p => p.ParentId == projectId && p.IsActive && p.CompletedAt == null);
            if (openSubprojects > 0)
                throw ApiException.With("project-has-open-subprojects", "count", openSubprojects.ToString());
            project.CompletedAt = Now;
            project.CompletedById = current.Actor.Id;
            // A thank-you to everyone related to it, saved with the completion.
            await emails.ProjectCompletedAsync(project, current.Actor);
            await db.SaveChangesAsync();
        }
        return await ProjectDtoAsync(project.Id);
    }

    [HttpPost("projects/{projectId}/reopen")]
    public async Task<ProjectDto> ReopenProject(string projectId)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Projects, projectId, "project-not-found");
        var project = await db.Projects.SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        project.CompletedAt = null;
        project.CompletedById = null;
        await db.SaveChangesAsync();
        return await ProjectDtoAsync(project.Id);
    }

    [HttpDelete("projects/{projectId}")]
    public async Task<NoContentResult> DeleteProject(string projectId)
    {
        await current.RequireAsync(Manage, "admin-only");
        await scope.RequireAsync(s => s.Projects, projectId, "project-not-found");
        var project = await db.Projects.SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        // Its subprojects hang on it: archive it instead.
        if (await db.Projects.AnyAsync(p => p.ParentId == projectId)) throw new ApiException("project-has-subprojects");
        if (await db.Tasks.AnyAsync(t => t.ProjectId == projectId)) throw new ApiException("project-in-use");
        // Requirements, delays and team daily updates are the project's history: archive it instead.
        if (await db.Requirements.AnyAsync(r => r.ProjectId == projectId) ||
            await db.ProjectDelays.AnyAsync(d => d.ProjectId == projectId) ||
            await db.DailyUpdates.AnyAsync(d => d.ProjectId == projectId))
            throw new ApiException("project-has-records");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Sops.Where(s => s.ProjectId == projectId).ExecuteUpdateAsync(s => s.SetProperty(x => x.ProjectId, (string?)null));
        await db.Meetings.Where(m => m.ProjectId == projectId).ExecuteUpdateAsync(s => s.SetProperty(x => x.ProjectId, (string?)null));
        // Its links to related projects, from both sides (they're not history).
        await db.ProjectLinks.Where(l => l.ProjectId == projectId || l.RelatedProjectId == projectId).ExecuteDeleteAsync();
        await db.Projects.Where(p => p.CreatedFromId == projectId).ExecuteUpdateAsync(s => s.SetProperty(p => p.CreatedFromId, (string?)null));
        db.Projects.Remove(project);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return NoContent();
    }

    [HttpPost("project-phases")]
    public async Task<IReadOnlyList<string>> AddPhase(PhaseRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var name = Validation.RequireText(input.Name, "name-required", Validation.Limits.Title);
        await PhaseIdAsync(name);
        await db.SaveChangesAsync();
        return await db.ProjectPhases.OrderBy(p => p.SortOrder).Select(p => p.Name).ToListAsync();
    }

    // ------------------------------------------------------------ Task types and priorities

    [HttpPost("task-types")]
    public async Task<TaskTypeDto> CreateTaskType(LabelRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.TaskTypes.ToListAsync();
        // New types are done by engineers: Trip is the only type Tech Support do, for now.
        var type = new TaskType
        {
            Id = Ids.New("t"),
            Name = Validation.UniqueName(all, t => t.Id, t => t.Name, input.Name, "type-exists", null),
            NameAr = Validation.LimitText((input.NameAr ?? "").Trim(), Validation.Limits.Title),
            Color = Validation.ValidColor(input.Color),
            DoneBy = Roles.DoneByWorkers,
        };
        db.TaskTypes.Add(type);
        await db.SaveChangesAsync();
        return type.ToDto();
    }

    [HttpPut("task-types/{typeId}")]
    public async Task<TaskTypeDto> UpdateTaskType(string typeId, LabelRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.TaskTypes.ToListAsync();
        var type = all.SingleOrDefault(t => t.Id == typeId) ?? throw new ApiException("type-not-found");
        type.Name = Validation.UniqueName(all, t => t.Id, t => t.Name, input.Name, "type-exists", type.Id);
        type.NameAr = Validation.LimitText((input.NameAr ?? "").Trim(), Validation.Limits.Title);
        type.Color = Validation.ValidColor(input.Color);
        type.IsActive = input.Active;
        await db.SaveChangesAsync();
        return type.ToDto();
    }

    [HttpDelete("task-types/{typeId}")]
    public async Task<NoContentResult> DeleteTaskType(string typeId)
    {
        await current.RequireAsync(Manage, "admin-only");
        var type = await db.TaskTypes.SingleOrDefaultAsync(t => t.Id == typeId) ?? throw new ApiException("type-not-found");
        if (await db.Tasks.AnyAsync(t => t.TypeId == typeId)) throw new ApiException("type-in-use");
        // New types are always done by engineers, so this one couldn't be made again.
        if (type.DoneBy == Roles.DoneByTrips) throw new ApiException("type-tech-support");
        db.TaskTypes.Remove(type);
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("priorities")]
    public async Task<PriorityDto> CreatePriority(LabelRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Priorities.ToListAsync();
        // A new priority starts at the top: the most urgent.
        var priority = new Priority
        {
            Id = Ids.New("pr"),
            Name = Validation.UniqueName(all, p => p.Id, p => p.Name, input.Name, "priority-exists", null),
            NameAr = Validation.LimitText((input.NameAr ?? "").Trim(), Validation.Limits.Title),
            Color = Validation.ValidColor(input.Color),
            Level = all.Count == 0 ? 1 : all.Max(p => p.Level) + 1,
        };
        db.Priorities.Add(priority);
        await db.SaveChangesAsync();
        return priority.ToDto();
    }

    [HttpPut("priorities/{priorityId}")]
    public async Task<PriorityDto> UpdatePriority(string priorityId, LabelRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Priorities.ToListAsync();
        var priority = all.SingleOrDefault(p => p.Id == priorityId) ?? throw new ApiException("priority-not-found");
        var settings = await db.PortalSettings.SingleAsync();
        if (!input.Active && priority.Id == settings.DefaultPriorityId) throw new ApiException("priority-is-default");
        priority.Name = Validation.UniqueName(all, p => p.Id, p => p.Name, input.Name, "priority-exists", priority.Id);
        priority.NameAr = Validation.LimitText((input.NameAr ?? "").Trim(), Validation.Limits.Title);
        priority.Color = Validation.ValidColor(input.Color);
        priority.IsActive = input.Active;
        await db.SaveChangesAsync();
        return priority.ToDto();
    }

    [HttpDelete("priorities/{priorityId}")]
    public async Task<NoContentResult> DeletePriority(string priorityId)
    {
        await current.RequireAsync(Manage, "admin-only");
        var priority = await db.Priorities.SingleOrDefaultAsync(p => p.Id == priorityId) ?? throw new ApiException("priority-not-found");
        if ((await db.PortalSettings.SingleAsync()).DefaultPriorityId == priorityId) throw new ApiException("priority-is-default");
        if (await db.Tasks.AnyAsync(t => t.PriorityId == priorityId) || await db.Requirements.AnyAsync(r => r.PriorityId == priorityId))
            throw new ApiException("priority-in-use");
        db.Priorities.Remove(priority);
        await db.SaveChangesAsync();
        return NoContent();
    }

    /// <summary>All priorities, most urgent first.</summary>
    [HttpPut("priorities/order")]
    public async Task<IReadOnlyList<PriorityDto>> ReorderPriorities(ReorderRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Priorities.ToListAsync();
        var ids = input.Ids ?? [];
        var complete = ids.Count == all.Count && ids.Distinct().Count() == ids.Count && ids.All(id => all.Any(p => p.Id == id));
        if (!complete) throw new ApiException("priority-not-found");
        await using var transaction = await db.Database.BeginTransactionAsync();
        // Levels are unique: move them out of the way first, then set the new order.
        await db.Priorities.ExecuteUpdateAsync(s => s.SetProperty(p => p.Level, p => p.Level + 100000));
        for (var index = 0; index < ids.Count; index++)
        {
            var id = ids[index];
            var level = ids.Count - index;
            await db.Priorities.Where(p => p.Id == id).ExecuteUpdateAsync(s => s.SetProperty(p => p.Level, level));
        }
        await transaction.CommitAsync();
        return (await db.Priorities.AsNoTracking().OrderByDescending(p => p.Level).ToListAsync()).Select(p => p.ToDto()).ToList();
    }

    // ------------------------------------------------------------ Settings and permissions

    [HttpPut("settings")]
    public async Task<PortalSettingsDto> UpdateSettings(SettingsRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var settings = await db.PortalSettings.SingleAsync();
        var estimate = Validation.ValidEstimate(input.DefaultEstimateMinutes);
        var priority = await db.Priorities.SingleOrDefaultAsync(p => p.Id == input.DefaultPriorityId && p.IsActive)
                       ?? throw new ApiException("priority-required");
        var currentDays = await db.WorkDays.ToListAsync();
        var schedule = input.WorkSchedule ?? settings.ToDto(currentDays).WorkSchedule;
        var days = (schedule.Days ?? []).Distinct().Order().ToList();
        TimeOnly? start, end;
        try
        {
            start = Validation.ValidTime(schedule.Start);
            end = Validation.ValidTime(schedule.End);
        }
        catch (ApiException)
        {
            throw new ApiException("schedule-invalid");
        }
        if (days.Count == 0 || days.Any(d => d is < 0 or > 6) || start is null || end is null || start >= end)
            throw new ApiException("schedule-invalid");

        await using var transaction = await db.Database.BeginTransactionAsync();
        settings.DefaultEstimateMinutes = estimate;
        settings.DefaultPriorityId = priority.Id;
        settings.WorkStart = start.Value;
        settings.WorkEnd = end.Value;
        db.WorkDays.RemoveRange(currentDays);
        await db.SaveChangesAsync();
        db.WorkDays.AddRange(days.Select(d => new WorkDay { DayOfWeek = (byte)d }));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return settings.ToDto(await db.WorkDays.AsNoTracking().ToListAsync());
    }

    /// <summary>
    /// The Admin's Roles &amp; permissions matrix. The locked settings keep their fixed values (the
    /// Admin has everything but tasks.work and trips.work; Admin-only permissions go to nobody else), and unknown ones are dropped.
    /// </summary>
    [HttpPut("role-permissions")]
    public async Task<IReadOnlyDictionary<string, IReadOnlyList<string>>> UpdateRolePermissions(
        Dictionary<string, List<string>> matrix)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-account");
        var permissions = await db.Permissions.OrderBy(p => p.SortOrder).Select(p => p.Code).ToListAsync();
        var roles = await db.Roles.Select(r => r.Code).ToListAsync();
        var existing = await db.RolePermissions.ToListAsync();
        // Every role's column, by id (unknown ids are ignored; a role left out keeps its column).
        // The Admin's is locked (everything but tasks.work and trips.work), and rbac.manage stays the Admin's alone.
        var clean = new Dictionary<string, IReadOnlyList<string>>();
        foreach (var role in roles)
        {
            var given = matrix.GetValueOrDefault(role) ?? existing.Where(r => r.RoleCode == role).Select(r => r.PermissionCode).ToList();
            clean[role] = permissions
                .Where(p => PermissionCodes.IsLocked(role, p) ? role == Roles.Admin && PermissionCodes.AdminHas(p) : given.Contains(p))
                .ToList();
        }
        await using var transaction = await db.Database.BeginTransactionAsync();
        db.RolePermissions.RemoveRange(existing);
        await db.SaveChangesAsync();
        db.RolePermissions.AddRange(roles.SelectMany(role =>
            clean[role].Select(p => new RolePermission { RoleCode = role, PermissionCode = p })));
        await db.SaveChangesAsync();
        // Teams take people of any role: who can be given a task is checked when it's given.
        db.ForgetPermissions();
        await transaction.CommitAsync();
        return clean;
    }

    // ------------------------------------------------------------ Helpers

    private async Task<string> UniqueEmailAsync(string? value, string? ownerId)
    {
        var email = Validation.ValidEmail(value);
        if (await db.Users.AnyAsync(u => u.Id != ownerId && u.Email == email)) throw new ApiException("email-taken");
        return email;
    }

    /// <summary>
    /// Whether any task, timeline entry, notification or record refers to the person: every
    /// reference to Users in 02-schema.sql that doesn't cascade, or deleting them would fail.
    /// </summary>
    private async Task<bool> HasHistoryAsync(string userId) =>
        await db.Tasks.AnyAsync(t => t.CreatedById == userId || t.DeletedById == userId) ||
        await db.TaskAssignees.AnyAsync(a => a.UserId == userId || a.AddedById == userId) ||
        await db.TaskActivities.AnyAsync(a => a.ActorId == userId) ||
        await db.ActivityAssignees.AnyAsync(a => a.UserId == userId) ||
        await db.Notifications.AnyAsync(n => n.ActorId == userId || n.AssigneeId == userId) ||
        await db.Sops.AnyAsync(s => s.CreatedById == userId || s.UpdatedById == userId || s.ApprovedById == userId) ||
        await db.SopRevisions.AnyAsync(r => r.UpdatedById == userId) ||
        await db.TaskWorkRequests.AnyAsync(r => r.RequestedById == userId) ||
        await db.Meetings.AnyAsync(m => m.CreatedById == userId || m.Attendees.Any(a => a.UserId == userId)) ||
        await db.Requirements.AnyAsync(r => r.CreatedById == userId) ||
        await db.ProjectDelays.AnyAsync(d => d.CreatedById == userId) ||
        await db.DailyUpdates.AnyAsync(d => d.AuthorId == userId || d.UserId == userId) ||
        await db.TaskAttachments.AnyAsync(a => a.UploadedById == userId) ||
        await db.ActivityMentions.AnyAsync(m => m.UserId == userId) ||
        // Changes to individual permissions are history too (whoever made them, whoever they were for).
        await db.PermissionAuditLog.AnyAsync(a => a.TargetUserId == userId || a.ChangedById == userId) ||
        await db.UserPermissionOverrides.AnyAsync(o => o.GrantedById == userId);

    private async Task<int> PhaseIdAsync(string name)
    {
        var existing = await db.ProjectPhases.SingleOrDefaultAsync(p => p.Name == name);
        if (existing is not null) return existing.Id;
        var phase = new ProjectPhase { Name = name, SortOrder = (await db.ProjectPhases.MaxAsync(p => (int?)p.SortOrder) ?? 0) + 1 };
        db.ProjectPhases.Add(phase);
        await db.SaveChangesAsync();
        return phase.Id;
    }

    /// <summary>A project's fields, checked, as in the frontend's validProject().</summary>
    private async Task ApplyProjectAsync(Project project, JsonObject input, bool isNew)
    {
        string? Text(string key) => input[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
        bool Has(string key) => input.ContainsKey(key);

        project.Name = Validation.UniqueName(await db.Projects.AsNoTracking().ToListAsync(), p => p.Id, p => p.Name,
            Text("name"), "project-exists", isNew ? null : project.Id);

        var currentSystems = project.Systems.OrderBy(s => s.SortOrder).Select(s => s.ProductId).ToList();
        var kept = currentSystems.Append(project.ProductId).OfType<string>().ToHashSet();
        List<string> systemIds;
        if (Has("systemIds"))
            systemIds = (input["systemIds"] as JsonArray ?? []).Select(n => n?.GetValue<string>() ?? "")
                .Where(id => id != "").Distinct().ToList();
        else if (Has("productId"))
            systemIds = Text("productId") is { Length: > 0 } only ? [only] : [];
        else
            systemIds = currentSystems;

        var productId = Has("productId") && Text("productId") is { Length: > 0 } primary ? primary : null;
        if (productId is not null && !systemIds.Contains(productId)) systemIds.Insert(0, productId);
        var products = await db.Products.AsNoTracking().Where(p => systemIds.Contains(p.Id)).ToListAsync();
        foreach (var id in systemIds)
        {
            var product = products.SingleOrDefault(p => p.Id == id) ?? throw new ApiException("product-not-found");
            if (!product.IsActive && !kept.Contains(id)) throw new ApiException("product-archived");
        }
        project.ProductId = productId ?? systemIds.FirstOrDefault();
        project.Systems.RemoveAll(s => !systemIds.Contains(s.ProductId));
        for (var i = 0; i < systemIds.Count; i++)
        {
            var row = project.Systems.SingleOrDefault(s => s.ProductId == systemIds[i]);
            if (row is null) project.Systems.Add(new ProjectSystem { ProjectId = project.Id, ProductId = systemIds[i], SortOrder = i + 1 });
            else row.SortOrder = i + 1;
        }

        if (Has("clientId"))
        {
            var clientId = Text("clientId") is { Length: > 0 } c ? c : null;
            if (clientId is not null)
            {
                var client = await db.Clients.AsNoTracking().SingleOrDefaultAsync(x => x.Id == clientId) ?? throw new ApiException("client-not-found");
                if (!client.IsActive && client.Id != project.ClientId) throw new ApiException("client-archived");
            }
            project.ClientId = clientId;
        }

        if (Has("memberIds"))
        {
            var ids = (input["memberIds"] as JsonArray ?? []).Select(n => n?.GetValue<string>() ?? "").Distinct().ToList();
            var people = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToListAsync();
            var currentMembers = project.Members.Select(m => m.UserId).ToHashSet();
            foreach (var id in ids)
            {
                var person = people.SingleOrDefault(u => u.Id == id);
                // Active people of any role; people deactivated since may stay. Who can be given
                // the project's tasks is checked when they're given (TaskWorkspace).
                var allowed = person is not null && (person.IsActive || currentMembers.Contains(id));
                if (!allowed) throw new ApiException("member-invalid");
            }
            project.Members.RemoveAll(m => !ids.Contains(m.UserId));
            // Someone added without a date joined today.
            project.Members.AddRange(ids.Where(id => !currentMembers.Contains(id))
                .Select(id => new ProjectMember { ProjectId = project.Id, UserId = id, JoinedOn = Today }));
        }

        if (Has("memberJoinedOn") && input["memberJoinedOn"] is JsonObject joined)
        {
            // Only the team's members; a date for anyone else is dropped.
            foreach (var member in project.Members)
            {
                if (!joined.TryGetPropertyValue(member.UserId, out var node)) continue;
                var text = node is JsonValue v && v.TryGetValue<string>(out var day) ? day : null;
                member.JoinedOn = Validation.JoinedOn(text, Today) ?? throw new ApiException("joined-on-invalid");
            }
        }

        if (Has("description"))
            project.Description = Validation.RequireText(Text("description"), "description-required", Validation.Limits.Description);
        else if (isNew)
            throw new ApiException("description-required");

        if (Has("startDate"))
            project.StartDate = Validation.ValidDate(Text("startDate")) ?? throw new ApiException("start-date-required");
        else if (isNew)
            throw new ApiException("start-date-required");
        if (Has("endDate")) project.EndDate = Validation.ValidDate(Text("endDate"));
        if (project.StartDate is { } start && project.EndDate is { } end && end < start)
            throw new ApiException("project-dates-invalid");

        if (Has("phases"))
        {
            var all = await db.ProjectPhases.ToListAsync();
            var names = (input["phases"] as JsonArray ?? []).Select(n => n is JsonValue v && v.TryGetValue<string>(out var x) ? x.Trim() : "");
            var chosen = new List<ProjectPhase>();
            foreach (var name in names)
            {
                var phase = all.FirstOrDefault(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase))
                            ?? throw new ApiException("phase-invalid");
                if (!chosen.Contains(phase)) chosen.Add(phase);
            }
            project.PhaseLinks.RemoveAll(l => chosen.All(p => p.Id != l.PhaseId));
            for (var i = 0; i < chosen.Count; i++)
            {
                var link = project.PhaseLinks.SingleOrDefault(l => l.PhaseId == chosen[i].Id);
                if (link is null)
                    project.PhaseLinks.Add(new ProjectPhaseLink { ProjectId = project.Id, PhaseId = chosen[i].Id, SortOrder = i + 1, Phase = chosen[i] });
                else link.SortOrder = i + 1;
            }
        }
        var phaseNames = project.PhaseLinks.Select(l => l.Phase?.Name).OfType<string>().ToList();

        if (Has("phase"))
        {
            var phase = Text("phase")?.Trim();
            if (!string.IsNullOrEmpty(phase) && phaseNames.Count > 0 &&
                !phaseNames.Contains(phase, StringComparer.OrdinalIgnoreCase))
                throw new ApiException("phase-invalid");
            project.PhaseId = string.IsNullOrEmpty(phase) ? null : await PhaseIdAsync(Validation.LimitText(phase, Validation.Limits.Title));
        }
        // The current phase is one of the project's phases, when it lists them.
        if (project.PhaseId is { } currentPhase && project.PhaseLinks.Count > 0 && project.PhaseLinks.All(l => l.PhaseId != currentPhase))
            throw new ApiException("phase-invalid");

        if (Has("managementLevelId"))
            project.ManagementLevelId = await LookupFromAsync(Text("managementLevelId"), "management-level", project.ManagementLevelId);
        if (Has("supportLevelId"))
            project.SupportLevelId = await LookupFromAsync(Text("supportLevelId"), "support-level", project.SupportLevelId);
        if (Has("programmeIds"))
        {
            var ids = (input["programmeIds"] as JsonArray ?? [])
                .Select(n => n is JsonValue v && v.TryGetValue<string>(out var x) ? x : "")
                .Where(id => id != "").Distinct().ToList();
            var keptProgrammes = project.Programmes.Select(x => x.LookupId).ToHashSet();
            var lookups = await db.ProjectLookups.AsNoTracking().Where(l => ids.Contains(l.Id)).ToListAsync();
            foreach (var id in ids)
            {
                var lookup = lookups.SingleOrDefault(l => l.Id == id);
                if (lookup is null || lookup.Kind != "programme" || (!lookup.IsActive && !keptProgrammes.Contains(id)))
                    throw new ApiException("lookup-invalid");
            }
            project.Programmes.RemoveAll(x => !ids.Contains(x.LookupId));
            for (var i = 0; i < ids.Count; i++)
            {
                var row = project.Programmes.SingleOrDefault(x => x.LookupId == ids[i]);
                if (row is null) project.Programmes.Add(new ProjectProgramme { ProjectId = project.Id, LookupId = ids[i], SortOrder = i + 1 });
                else row.SortOrder = i + 1;
            }
        }

        if (Has("parentId"))
        {
            var parentId = Text("parentId") is { Length: > 0 } given ? given : null;
            if (parentId is not null && parentId != project.ParentId)
            {
                // One level: the parent is an active top-level project, and this one has no subprojects.
                var parent = await db.Projects.AsNoTracking().SingleOrDefaultAsync(p => p.Id == parentId);
                if (parent is null || parentId == project.Id || !parent.IsActive || parent.ParentId is not null ||
                    (!isNew && await db.Projects.AnyAsync(p => p.ParentId == project.Id)))
                    throw new ApiException("parent-invalid");
            }
            project.ParentId = parentId;
        }

        if (Has("targetGoLiveDate")) project.TargetGoLiveDate = Validation.ValidDate(Text("targetGoLiveDate"));

        // A subproject's parent is shown as its parent already: a link between them goes.
        if (project.ParentId is { } parentOf && project.Related.Any(r => r.RelatedProjectId == parentOf))
            await UnlinkAsync(project, [parentOf]);

        if (Has("relatedIds")) await ApplyRelatedAsync(project, input["relatedIds"] as JsonArray ?? [], isNew);

        // A new related project remembers the project it was created from, which it's linked to.
        if (isNew && Text("createdFromId") is { Length: > 0 } createdFrom)
        {
            if (project.Related.All(r => r.RelatedProjectId != createdFrom)) throw new ApiException("related-invalid");
            project.CreatedFromId = createdFrom;
        }
    }

    /// <summary>The most related projects a project can have.</summary>
    public const int MaxRelatedProjects = 20;

    /// <summary>
    /// Sets the project's related projects: two-way links, apart from subprojects. Links to
    /// projects this person can't see are kept as they are. A new link goes to an active, open
    /// project that isn't this one, its parent or one of its subprojects.
    /// </summary>
    private async Task ApplyRelatedAsync(Project project, JsonArray given, bool isNew)
    {
        var ids = given.Select(n => n is JsonValue v && v.TryGetValue<string>(out var x) ? x : "")
            .Where(id => id != "").Distinct().ToList();
        var scopeSets = await scope.GetAsync();
        var linked = project.Related.Select(r => r.RelatedProjectId).ToHashSet();
        // Links to projects outside this person's view stay: they can't see them to untick them.
        var hidden = linked.Where(id => !scopeSets.Sees(scopeSets.Projects, id)).ToList();
        var added = ids.Where(id => !linked.Contains(id)).ToList();
        if (added.Count > 0)
        {
            var others = await db.Projects.AsNoTracking().Where(p => added.Contains(p.Id))
                .Select(p => new { p.Id, p.IsActive, p.CompletedAt, p.ParentId }).ToListAsync();
            var children = isNew ? [] : await db.Projects.AsNoTracking().Where(p => p.ParentId == project.Id).Select(p => p.Id).ToListAsync();
            foreach (var id in added)
            {
                var other = others.SingleOrDefault(p => p.Id == id);
                if (other is null || id == project.Id || !scopeSets.Sees(scopeSets.Projects, id))
                    throw new ApiException("related-invalid");
                if (!other.IsActive || other.CompletedAt is not null || id == project.ParentId ||
                    other.ParentId == project.Id || children.Contains(id))
                    throw new ApiException("related-invalid");
            }
        }
        var kept = ids.Concat(hidden).Distinct().ToList();
        if (kept.Count > MaxRelatedProjects) throw new ApiException("too-many-related");

        await UnlinkAsync(project, linked.Where(id => !kept.Contains(id)).ToList());
        var now = Now;
        foreach (var id in added)
        {
            project.Related.Add(new ProjectLink { ProjectId = project.Id, RelatedProjectId = id, CreatedAt = now, CreatedById = current.Actor.Id });
            db.ProjectLinks.Add(new ProjectLink { ProjectId = id, RelatedProjectId = project.Id, CreatedAt = now, CreatedById = current.Actor.Id });
        }
    }

    /// <summary>Removes the links between the project and these projects, from both sides.</summary>
    private async Task UnlinkAsync(Project project, IReadOnlyCollection<string> ids)
    {
        if (ids.Count == 0) return;
        project.Related.RemoveAll(r => ids.Contains(r.RelatedProjectId));
        // Without the link, neither was created from the other any more.
        if (project.CreatedFromId is { } from && ids.Contains(from)) project.CreatedFromId = null;
        var createdFromThis = await db.Projects.Where(p => ids.Contains(p.Id) && p.CreatedFromId == project.Id).ToListAsync();
        foreach (var other in createdFromThis) other.CreatedFromId = null;
        var mirrors = await db.ProjectLinks.Where(l => ids.Contains(l.ProjectId) && l.RelatedProjectId == project.Id).ToListAsync();
        db.ProjectLinks.RemoveRange(mirrors);
    }

    /// <summary>A lookup of the kind (active, unless the project already has it), or null when empty.</summary>
    private async Task<string?> LookupFromAsync(string? id, string kind, string? kept)
    {
        if (string.IsNullOrEmpty(id)) return null;
        var lookup = await db.ProjectLookups.AsNoTracking().SingleOrDefaultAsync(l => l.Id == id);
        if (lookup is null || lookup.Kind != kind || (!lookup.IsActive && lookup.Id != kept)) throw new ApiException("lookup-invalid");
        return lookup.Id;
    }

    private async Task<ProjectDto> ProjectDtoAsync(string projectId)
    {
        var project = await db.Projects.AsNoTracking().Include(p => p.Systems).Include(p => p.Members).Include(p => p.Phase)
            .Include(p => p.PhaseLinks).ThenInclude(l => l.Phase).Include(p => p.Programmes).Include(p => p.Related)
            .AsSplitQuery().SingleAsync(p => p.Id == projectId);
        // Only the related projects this person sees.
        var sets = await scope.GetAsync();
        project.Related = project.Related.Where(r => sets.Sees(sets.Projects, r.RelatedProjectId)).ToList();
        if (project.CreatedFromId is { } from && !sets.Sees(sets.Projects, from)) project.CreatedFromId = null;
        return project.ToDto();
    }
}
