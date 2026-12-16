using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Security;

/// <summary>
/// Roles are data the Admin defines (table Roles); only 'admin' is fixed. TaskType.DoneBy keeps
/// the old role names as its two values: 'engineer' (people with tasks.work) and 'tech-support'
/// (people with trips.work).
/// </summary>
public static class Roles
{
    public const string Admin = "admin";

    /// <summary>
    /// The original Admin account, the one to fall back on: it always stays an active Admin
    /// ("original-admin-fixed"), so there is always one. Any Admin may make others.
    /// </summary>
    public const string OriginalAdminId = "u-admin";

    /// <summary>TaskType.DoneBy values.</summary>
    public const string DoneByWorkers = "engineer";
    public const string DoneByTrips = "tech-support";

    /// <summary>The roles that started the portal (they can be renamed or deleted, except admin).</summary>
    public const string TechSupport = "tech-support";
    public const string Engineer = "engineer";
    public const string Manager = "manager";

    /// <summary>The permission a type's assignee needs (TaskType.DoneBy).</summary>
    public static string WorkPermission(string doneBy) =>
        doneBy == DoneByTrips ? PermissionCodes.TripsWork : PermissionCodes.TasksWork;

    /// <summary>Whether someone does work: tasks or trips (project teams take anyone).</summary>
    public static bool DoesWork(User user) =>
        user.Has(PermissionCodes.TasksWork) || user.Has(PermissionCodes.TripsWork);

    /// <summary>Approving, assigning, holds, deleting any task: what Managers did.</summary>
    public static bool CanManage(User user) => user.Has(PermissionCodes.TasksManage);
}

/// <summary>Every permission (table Permissions), as in the frontend's permissions.ts.</summary>
public static class PermissionCodes
{
    public const string TasksCreate = "tasks.create";
    public const string TasksManage = "tasks.manage";
    public const string TasksWork = "tasks.work";
    public const string TripsWork = "trips.work";
    public const string DashboardView = "dashboard.view";
    public const string MasterDataManage = "masterData.manage";
    public const string PeopleResetPassword = "people.resetPassword";
    public const string RbacManage = "rbac.manage";
    public const string DailyUpdatesTeam = "dailyUpdates.team";

    /// <summary>A person's individual setting for a permission (UserPermissionOverrides.Effect, and "inherit": no row).</summary>
    public const string Allow = "allow";
    public const string Deny = "deny";
    public const string Inherit = "inherit";

    /// <summary>Only the Admin changes the matrix itself, and it can't be given to another role.</summary>
    public static readonly string[] AdminOnly = [RbacManage];

    /// <summary>
    /// What the Admin never has: the Admin isn't on project teams and isn't given tasks
    /// (it can still assign anyone).
    /// </summary>
    public static readonly string[] NotAdmin = [TasksWork, TripsWork];

    /// <summary>The Admin's locked column: every permission except <see cref="NotAdmin"/>.</summary>
    public static bool AdminHas(string permission) => !NotAdmin.Contains(permission);

    /// <summary>
    /// Locked so nobody is locked out: the Admin's column is fixed (everything except
    /// <see cref="NotAdmin"/>), and Admin-only goes to nobody else.
    /// </summary>
    public static bool IsLocked(string role, string permission) =>
        role == Roles.Admin || AdminOnly.Contains(permission);
}

/// <summary>The signed-in user of this request, and what they may do.</summary>
public sealed class CurrentUser(IHttpContextAccessor accessor)
{
    /// <summary>The signed-in user (tracked, so changes to it are saved), or null.</summary>
    public User? Signed => accessor.HttpContext?.Items[SessionAuthenticationHandler.UserItem] as User;

    /// <summary>The signed-in user, or "sign-in-required".</summary>
    public User Actor => Signed ?? throw new ApiException("sign-in-required");

    /// <summary>Whether they run the task workflow (tasks.manage).</summary>
    public bool IsManager => Actor.IsActive && Roles.CanManage(Actor);

    /// <summary>Whether the signed-in user has <paramref name="permission"/> (deactivated people have none).</summary>
    public Task<bool> CanAsync(string permission)
    {
        var user = Actor;
        if (!user.IsActive) return Task.FromResult(false);
        if (user.RoleCode == Roles.Admin) return Task.FromResult(PermissionCodes.AdminHas(permission));
        if (PermissionCodes.AdminOnly.Contains(permission)) return Task.FromResult(false);
        return Task.FromResult(user.Has(permission));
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
        if (!user.IsActive || !Roles.CanManage(user)) throw new ApiException(code);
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
