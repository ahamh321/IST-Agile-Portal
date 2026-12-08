using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Security;

/// <summary>The role codes the workflow is built on (table Roles).</summary>
public static class Roles
{
    public const string TechSupport = "tech-support";
    public const string Engineer = "engineer";
    public const string Manager = "manager";
    public const string Admin = "admin";

    public static readonly string[] All = [TechSupport, Engineer, Manager, Admin];
    /// <summary>The roles a project's team is made of.</summary>
    public static readonly string[] Team = [TechSupport, Engineer];

    /// <summary>Managers and the Admin run the workflow and the master data.</summary>
    public static bool CanManage(string role) => role is Manager or Admin;

    /// <summary>
    /// The roles <paramref name="actorRole"/> can give people. Only the Admin adds or changes
    /// Managers, and nobody can make another Admin.
    /// </summary>
    public static string[] Assignable(string actorRole) => actorRole switch
    {
        Admin => [TechSupport, Manager, Engineer],
        Manager => [TechSupport, Engineer],
        _ => [],
    };
}

/// <summary>Every permission (table Permissions), as in the frontend's permissions.ts.</summary>
public static class PermissionCodes
{
    public const string DashboardView = "dashboard.view";
    public const string MasterDataManage = "masterData.manage";
    public const string PeopleResetPassword = "people.resetPassword";
    public const string RbacManage = "rbac.manage";
    public const string DailyUpdatesTeam = "dailyUpdates.team";

    /// <summary>Only the Admin changes the matrix itself, and it can't be given to another role.</summary>
    public static readonly string[] AdminOnly = [RbacManage];

    /// <summary>Locked so nobody is locked out: the Admin has everything, Admin-only goes to nobody else.</summary>
    public static bool IsLocked(string role, string permission) =>
        role == Roles.Admin || AdminOnly.Contains(permission);
}

/// <summary>The signed-in user of this request, and what they may do.</summary>
public sealed class CurrentUser(IHttpContextAccessor accessor, PortalDbContext db)
{
    private Dictionary<string, HashSet<string>>? matrix;

    /// <summary>The signed-in user (tracked, so changes to it are saved), or null.</summary>
    public User? Signed => accessor.HttpContext?.Items[SessionAuthenticationHandler.UserItem] as User;

    /// <summary>The signed-in user, or "sign-in-required".</summary>
    public User Actor => Signed ?? throw new ApiException("sign-in-required");

    public bool IsManager => Roles.CanManage(Actor.RoleCode);

    public async Task<Dictionary<string, HashSet<string>>> MatrixAsync()
    {
        if (matrix is not null) return matrix;
        var rows = await db.RolePermissions.AsNoTracking().ToListAsync();
        matrix = Roles.All.ToDictionary(
            role => role,
            role => rows.Where(r => r.RoleCode == role).Select(r => r.PermissionCode).ToHashSet());
        return matrix;
    }

    /// <summary>Whether the signed-in user has <paramref name="permission"/> (deactivated people have none).</summary>
    public async Task<bool> CanAsync(string permission)
    {
        var user = Actor;
        if (!user.IsActive) return false;
        if (user.RoleCode == Roles.Admin) return true;
        return (await MatrixAsync()).TryGetValue(user.RoleCode, out var granted) && granted.Contains(permission);
    }

    /// <summary>The signed-in user, if they have the permission; otherwise <paramref name="code"/>.</summary>
    public async Task<User> RequireAsync(string permission, string code)
    {
        var user = Actor;
        if (!await CanAsync(permission)) throw new ApiException(code);
        return user;
    }

    public User RequireManager(string code = "admin-only")
    {
        var user = Actor;
        if (!Roles.CanManage(user.RoleCode)) throw new ApiException(code);
        return user;
    }
}

/// <summary>New ids for rows the backend creates: a prefix and 12 random characters (u-k3j9...).</summary>
public static class Ids
{
    private const string Alphabet = "abcdefghijkmnpqrstuvwxyz23456789";

    public static string New(string prefix)
    {
        Span<char> chars = stackalloc char[12];
        for (var i = 0; i < chars.Length; i++)
            chars[i] = Alphabet[System.Security.Cryptography.RandomNumberGenerator.GetInt32(Alphabet.Length)];
        return $"{prefix}-{new string(chars)}";
    }
}
