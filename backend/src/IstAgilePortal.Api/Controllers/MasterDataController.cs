using System.Text.Json;
using System.Text.Json.Nodes;
using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Controllers;

/// <summary>JobTitle is free text: left out, it stays as it is; null or empty clears it.</summary>
public sealed record NewUserRequest(string Name, string Email, string Role, JsonElement JobTitle = default);

public sealed record UserRequest(string Name, string Email, string Role, bool Active, JsonElement JobTitle = default);

public sealed record NamedItemRequest(string Name, bool Active = true);

public sealed record LabelRequest(string Name, string? NameAr, string Color, bool Active = true);

public sealed record PhaseRequest(string Name);

public sealed record ReorderRequest(IReadOnlyList<string> Ids);

public sealed record SettingsRequest(double DefaultEstimateMinutes, string DefaultPriorityId, WorkScheduleDto? WorkSchedule);

public sealed record TemporaryPasswordResponse(string Password);

public sealed class AccountOptions
{
    public const string Section = "Accounts";
    /// <summary>The password new people start with; they must choose their own at the first sign-in.</summary>
    public string StartingPassword { get; set; } = "123456";
}

/// <summary>
/// Master data (masterData.manage: Managers and the Admin). Only the Admin manages Managers, and
/// the one Admin account can't be taken over: only it edits itself, and it can't be deactivated
/// or deleted. Anything with history is deactivated or archived instead of deleted.
/// </summary>
[ApiController]
[Route("api")]
[Authorize]
public sealed class MasterDataController(
    PortalDbContext db, CurrentUser current, SessionStore sessions, IOptions<AccountOptions> accounts, TimeProvider clock)
    : ControllerBase
{
    private const string Manage = PermissionCodes.MasterDataManage;
    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    // ------------------------------------------------------------ People

    [HttpPost("users")]
    public async Task<UserDto> CreateUser(NewUserRequest input)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        var name = Validation.RequireText(input.Name, "name-required", Validation.Limits.PersonName);
        var email = await UniqueEmailAsync(input.Email, null);
        var jobTitle = JobTitleFrom(input.JobTitle, null);
        if (input.Role == Roles.Manager && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
        if (!Roles.Assignable(actor.RoleCode).Contains(input.Role)) throw new ApiException("role-not-allowed");
        var user = new User
        {
            Id = Ids.New("u"),
            Name = name,
            Email = email,
            RoleCode = input.Role,
            JobTitle = jobTitle,
            MustChangePassword = true,
            PasswordHash = Passwords.Hash(accounts.Value.StartingPassword),
            CreatedAt = Now,
            UpdatedAt = Now,
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user.ToDto();
    }

    [HttpPut("users/{userId}")]
    public async Task<UserDto> UpdateUser(string userId, UserRequest input)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        var self = user.Id == actor.Id;
        if (user.RoleCode == Roles.Admin && !self) throw new ApiException("admin-account");
        var managerInvolved = user.RoleCode == Roles.Manager || input.Role == Roles.Manager;
        if (managerInvolved && actor.RoleCode != Roles.Admin && !self) throw new ApiException("managers-admin-only");
        var name = Validation.RequireText(input.Name, "name-required", Validation.Limits.PersonName);
        var email = await UniqueEmailAsync(input.Email, user.Id);
        var jobTitle = JobTitleFrom(input.JobTitle, user.JobTitle);
        var roleChanges = input.Role != user.RoleCode;
        var deactivating = user.IsActive && !input.Active;
        if (self && (roleChanges || deactivating)) throw new ApiException("own-account");
        if (roleChanges)
        {
            var roles = Roles.Assignable(actor.RoleCode);
            if (!roles.Contains(user.RoleCode) || !roles.Contains(input.Role)) throw new ApiException("role-not-allowed");
            // A new role would change who sees their tasks, so it's only for people with no history.
            if (await HasHistoryAsync(user.Id)) throw new ApiException("role-locked");
        }
        if (deactivating && await db.Tasks.AnyAsync(t => t.DeletedAt == null && t.AssigneeId == user.Id &&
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
        user.UpdatedAt = Now;
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return user.ToDto();
    }

    /// <summary>The job title sent, or the current one when it was left out.</summary>
    private static string? JobTitleFrom(JsonElement value, string? current) => value.ValueKind switch
    {
        JsonValueKind.Undefined => current,
        JsonValueKind.Null => null,
        JsonValueKind.String => Validation.OptionalText(value.GetString(), Validation.Limits.JobTitle),
        _ => throw new ApiException("bad-request"),
    };

    [HttpDelete("users/{userId}")]
    public async Task<NoContentResult> DeleteUser(string userId)
    {
        var actor = await current.RequireAsync(Manage, "admin-only");
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        if (user.Id == actor.Id) throw new ApiException("own-account");
        if (user.RoleCode == Roles.Admin) throw new ApiException("admin-account");
        if (user.RoleCode == Roles.Manager && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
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
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == userId) ?? throw new ApiException("user-not-found");
        if (user.Id == actor.Id) throw new ApiException("own-account");
        if (user.RoleCode == Roles.Admin) throw new ApiException("admin-account");
        if (user.RoleCode == Roles.Manager && actor.RoleCode != Roles.Admin) throw new ApiException("managers-admin-only");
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
        var product = await db.Products.SingleOrDefaultAsync(p => p.Id == productId) ?? throw new ApiException("product-not-found");
        if (await db.Projects.AnyAsync(p => p.ProductId == productId) || await db.ProjectSystems.AnyAsync(s => s.ProductId == productId))
            throw new ApiException("product-in-use");
        db.Products.Remove(product);
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("clients")]
    public async Task<ClientDto> CreateClient(NamedItemRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var client = new Client
        {
            Id = Ids.New("c"),
            Name = Validation.UniqueName(await db.Clients.ToListAsync(), c => c.Id, c => c.Name, input.Name, "client-exists", null),
        };
        db.Clients.Add(client);
        await db.SaveChangesAsync();
        return client.ToDto();
    }

    [HttpPut("clients/{clientId}")]
    public async Task<ClientDto> UpdateClient(string clientId, NamedItemRequest input)
    {
        await current.RequireAsync(Manage, "admin-only");
        var all = await db.Clients.ToListAsync();
        var client = all.SingleOrDefault(c => c.Id == clientId) ?? throw new ApiException("client-not-found");
        client.Name = Validation.UniqueName(all, c => c.Id, c => c.Name, input.Name, "client-exists", client.Id);
        client.IsActive = input.Active;
        await db.SaveChangesAsync();
        return client.ToDto();
    }

    [HttpDelete("clients/{clientId}")]
    public async Task<NoContentResult> DeleteClient(string clientId)
    {
        await current.RequireAsync(Manage, "admin-only");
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
        var project = await db.Projects.Include(p => p.Systems).Include(p => p.Members)
            .SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        await ApplyProjectAsync(project, input, isNew: false);
        if (input["active"] is JsonValue active) project.IsActive = active.GetValue<bool>();
        await db.SaveChangesAsync();
        return await ProjectDtoAsync(project.Id);
    }

    [HttpDelete("projects/{projectId}")]
    public async Task<NoContentResult> DeleteProject(string projectId)
    {
        await current.RequireAsync(Manage, "admin-only");
        var project = await db.Projects.SingleOrDefaultAsync(p => p.Id == projectId) ?? throw new ApiException("project-not-found");
        if (await db.Tasks.AnyAsync(t => t.ProjectId == projectId)) throw new ApiException("project-in-use");
        // Requirements, delays and team daily updates are the project's history: archive it instead.
        if (await db.Requirements.AnyAsync(r => r.ProjectId == projectId) ||
            await db.ProjectDelays.AnyAsync(d => d.ProjectId == projectId) ||
            await db.DailyUpdates.AnyAsync(d => d.ProjectId == projectId))
            throw new ApiException("project-has-records");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Sops.Where(s => s.ProjectId == projectId).ExecuteUpdateAsync(s => s.SetProperty(x => x.ProjectId, (string?)null));
        await db.Meetings.Where(m => m.ProjectId == projectId).ExecuteUpdateAsync(s => s.SetProperty(x => x.ProjectId, (string?)null));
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
            DoneBy = Roles.Engineer,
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
        if (type.DoneBy == Roles.TechSupport) throw new ApiException("type-tech-support");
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
    /// Admin has everything; Admin-only permissions go to nobody else), and unknown ones are dropped.
    /// </summary>
    [HttpPut("role-permissions")]
    public async Task<IReadOnlyDictionary<string, IReadOnlyList<string>>> UpdateRolePermissions(
        Dictionary<string, List<string>> matrix)
    {
        await current.RequireAsync(PermissionCodes.RbacManage, "admin-account");
        var permissions = await db.Permissions.OrderBy(p => p.SortOrder).Select(p => p.Code).ToListAsync();
        var existing = await db.RolePermissions.ToListAsync();
        var clean = new Dictionary<string, IReadOnlyList<string>>();
        foreach (var role in Roles.All)
        {
            var given = matrix.GetValueOrDefault(role) ?? existing.Where(r => r.RoleCode == role).Select(r => r.PermissionCode).ToList();
            clean[role] = permissions
                .Where(p => PermissionCodes.IsLocked(role, p) ? role == Roles.Admin : given.Contains(p))
                .ToList();
        }
        await using var transaction = await db.Database.BeginTransactionAsync();
        db.RolePermissions.RemoveRange(existing);
        await db.SaveChangesAsync();
        db.RolePermissions.AddRange(clean.SelectMany(pair =>
            pair.Value.Select(p => new RolePermission { RoleCode = pair.Key, PermissionCode = p })));
        await db.SaveChangesAsync();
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

    /// <summary>Whether any task, timeline entry, notification or record refers to the person.</summary>
    private async Task<bool> HasHistoryAsync(string userId) =>
        await db.Tasks.AnyAsync(t => t.CreatedById == userId || t.AssigneeId == userId || t.DeletedById == userId) ||
        await db.TaskActivities.AnyAsync(a => a.ActorId == userId || a.AssigneeId == userId || a.PreviousAssigneeId == userId) ||
        await db.Notifications.AnyAsync(n => n.ActorId == userId || n.AssigneeId == userId) ||
        await db.Sops.AnyAsync(s => s.CreatedById == userId || s.UpdatedById == userId || s.ApprovedById == userId) ||
        await db.Meetings.AnyAsync(m => m.CreatedById == userId || m.Attendees.Any(a => a.UserId == userId)) ||
        await db.Requirements.AnyAsync(r => r.CreatedById == userId) ||
        await db.ProjectDelays.AnyAsync(d => d.CreatedById == userId) ||
        await db.DailyUpdates.AnyAsync(d => d.AuthorId == userId || d.UserId == userId) ||
        await db.TaskAttachments.AnyAsync(a => a.UploadedById == userId) ||
        await db.ActivityMentions.AnyAsync(m => m.UserId == userId);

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
                // Active Tech Support members and engineers; people deactivated since may stay.
                var allowed = person is not null && Roles.Team.Contains(person.RoleCode) && (person.IsActive || currentMembers.Contains(id));
                if (!allowed) throw new ApiException("member-invalid");
            }
            project.Members.RemoveAll(m => !ids.Contains(m.UserId));
            project.Members.AddRange(ids.Where(id => !currentMembers.Contains(id))
                .Select(id => new ProjectMember { ProjectId = project.Id, UserId = id }));
        }

        if (Has("phase"))
        {
            var phase = Text("phase")?.Trim();
            project.PhaseId = string.IsNullOrEmpty(phase) ? null : await PhaseIdAsync(Validation.LimitText(phase, Validation.Limits.Title));
        }

        if (Has("targetGoLiveDate")) project.TargetGoLiveDate = Validation.ValidDate(Text("targetGoLiveDate"));
    }

    private async Task<ProjectDto> ProjectDtoAsync(string projectId) =>
        (await db.Projects.AsNoTracking().Include(p => p.Systems).Include(p => p.Members).Include(p => p.Phase)
            .AsSplitQuery().SingleAsync(p => p.Id == projectId)).ToDto();
}
