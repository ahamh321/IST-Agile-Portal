using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Controllers;

public sealed record SwitchUserRequest(string? UserId);

/// <summary>
/// The local copy's testing shortcuts, against the real database: the demo accounts on the
/// sign-in page, "Switch user" (no password) and "Reset demo data". Only with Portal:DemoMode,
/// which Program.cs refuses outside Development; otherwise every call is "not-allowed".
/// </summary>
[ApiController]
[Route("api/demo")]
public sealed class DemoController(PortalDbContext db, SessionStore sessions, IOptions<PortalOptions> options, IOptions<AccountOptions> accounts) : ControllerBase
{
    private void RequireDemoMode()
    {
        if (!options.Value.DemoMode) throw new ApiException("not-allowed");
    }

    [HttpPost("switch-user")]
    [AllowAnonymous]
    public async Task<SignedInResponse> SwitchUser(SwitchUserRequest input)
    {
        RequireDemoMode();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == input.UserId && u.IsActive) ?? throw new ApiException("user-not-found");
        if (sessions.TokenFrom(Request) is { Length: > 0 } old) await sessions.CloseAsync(old);
        var token = await sessions.OpenAsync(user.Id, Request.Headers.UserAgent.ToString());
        sessions.WriteCookie(Response, token);
        return new SignedInResponse(user.ToDto());
    }

    /// <summary>
    /// The "Switch user" list: every active account, for someone signed in. GET /api/data holds
    /// only what the user may see (DataScope), so the menu can't use it.
    /// </summary>
    [HttpGet("accounts")]
    [Authorize]
    public async Task<List<UserDto>> Accounts()
    {
        RequireDemoMode();
        return (await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.Name).ToListAsync()).Select(u => u.ToDto()).ToList();
    }

    /// <summary>
    /// Replaces everything with the frontend's demo data (createSeedData(), sent by the local
    /// copy), every account with the starting password. Sessions of people still there stay.
    /// </summary>
    [HttpPost("reset")]
    [AllowAnonymous]
    [RequestSizeLimit(8 * 1024 * 1024)]
    public async Task<NoContentResult> Reset(PortalDataDto data)
    {
        RequireDemoMode();
        await DemoImport.ReplaceAllAsync(db, data, accounts.Value.StartingPassword);
        return NoContent();
    }
}

/// <summary>Writes a whole PortalData (the frontend's shape) into the database.</summary>
public static class DemoImport
{
    // Children first, so no foreign key is left pointing at a deleted row.
    private static readonly string[] Tables =
    [
        "ActivityAssignees", "ActivityMentions", "TaskActivities", "TaskAssignees", "TaskAttachments", "TaskWatchers", "TaskLinks", "TaskChecklistItems",
        "TaskTags", "TaskWorkRequests", "Notifications", "Tasks", "DailyUpdates", "ProjectDelays", "MeetingAttendees",
        "Meetings", "SopRevisions", "SopSteps", "Sops", "Requirements", "Sprints", "ProjectLinks", "ProjectMembers", "ProjectSystems",
        "ProjectPhaseLinks", "ProjectProgrammes", "Projects", "ProjectLookups", "ProjectPhases", "Clients",
        "PortalSettings", "Priorities", "TaskTypes", "Products", "WorkDays", "RolePermissions",
        "PermissionAuditLog", "UserPermissionOverrides", "LoginAttempts", "UserSessions", "Users", "Roles",
    ];

    /// <summary>The roles the portal starts with (03-reference-data.sql).</summary>
    private static readonly Role[] StartingRoles =
    [
        new() { Code = Roles.TechSupport, NameEn = "Tech Support", NameAr = "الدعم الفني" },
        new() { Code = Roles.Engineer, NameEn = "Engineer", NameAr = "مهندس" },
        new() { Code = Roles.Manager, NameEn = "Manager", NameAr = "المدير" },
        new() { Code = Roles.Admin, NameEn = "Admin", NameAr = "مسؤول النظام" },
    ];

    /// <summary>What the four starting roles could do in the task workflow when it was built on them.</summary>
    private static readonly Dictionary<string, string[]> StartingWorkflow = new()
    {
        [Roles.TechSupport] = [PermissionCodes.TasksCreate, PermissionCodes.TripsWork],
        [Roles.Engineer] = [PermissionCodes.TasksWork],
        [Roles.Manager] = [PermissionCodes.TasksManage],
    };

    public static async Task ReplaceAllAsync(PortalDbContext db, PortalDataDto data, string password)
    {
        var hash = Passwords.Hash(password);
        var keptSessions = await db.UserSessions.AsNoTracking().ToListAsync();
        await using var transaction = await db.Database.BeginTransactionAsync();
        foreach (var table in Tables)
#pragma warning disable EF1002 // the table names are the constants above
            await db.Database.ExecuteSqlRawAsync($"DELETE FROM dbo.[{table}]");
#pragma warning restore EF1002
        db.ChangeTracker.Clear();

        var now = DateTime.UtcNow;
        // Data saved before a field existed leaves it out: it gets its default.
        // Data saved before roles were the Admin's has none: it gets the four it was built on.
        var roles = data.Roles?.Select(r => new Role { Code = r.Id, NameEn = r.Name, NameAr = r.NameAr ?? "", IsActive = r.Active })
                        .ToList()
                    ?? StartingRoles.Select(r => new Role { Code = r.Code, NameEn = r.NameEn, NameAr = r.NameAr }).ToList();
        if (roles.All(r => r.Code != Roles.Admin)) roles.Add(new Role { Code = Roles.Admin, NameEn = "Admin", NameAr = "مسؤول النظام" });
        db.Roles.AddRange(roles);
        db.Users.AddRange(data.Users.Select(u => new User
        {
            Id = u.Id, Name = u.Name, Email = u.Email.ToLowerInvariant(), RoleCode = u.Role, IsActive = u.Active,
            MustChangePassword = u.MustChangePassword, PasswordHash = hash, PasswordChangedAt = now, Phone = u.Phone,
            JobTitle = u.JobTitle, Bio = u.Bio, SecondaryEmail = u.SecondaryEmail, JoinedOn = Day(u.JoinedOn),
            CreatedAt = now, UpdatedAt = now,
        }));
        db.Products.AddRange(data.Products.Select(p => new Product { Id = p.Id, Name = p.Name, IsActive = p.Active }));
        db.Clients.AddRange(data.Clients.Select(c => new Client
        {
            Id = c.Id, Name = c.Name, IsActive = c.Active, Email = c.Email ?? "", Phone = c.Phone ?? "",
            Address = c.Address ?? "", ContactName = c.ContactName ?? "", ContactPhone = c.ContactPhone ?? "",
            ContactEmail = c.ContactEmail ?? "", JoinedOn = Day(c.JoinedOn),
        }));
        db.ProjectLookups.AddRange((data.ProjectLookups ?? []).Select(l => new ProjectLookup
        {
            Id = l.Id, Kind = l.Kind, Name = l.Name, IsActive = l.Active,
        }));
        var phases = data.Phases.Select((name, i) => new ProjectPhase { Name = name, SortOrder = i + 1 }).ToList();
        db.ProjectPhases.AddRange(phases);
        db.TaskTypes.AddRange(data.TaskTypes.Select(t => new TaskType
        {
            Id = t.Id, Name = t.Name, NameAr = t.NameAr ?? "", Color = t.Color, DoneBy = t.DoneBy, IsActive = t.Active,
        }));
        db.Priorities.AddRange(data.Priorities.Select(p => new Priority
        {
            Id = p.Id, Name = p.Name, NameAr = p.NameAr ?? "", Color = p.Color, Level = p.Level, IsActive = p.Active,
        }));
        await db.SaveChangesAsync();

        db.PortalSettings.Add(new PortalSettings
        {
            Id = 1, DefaultEstimateMinutes = data.Settings.DefaultEstimateMinutes, DefaultPriorityId = data.Settings.DefaultPriorityId,
            WorkStart = TimeOnly.Parse(data.Settings.WorkSchedule.Start), WorkEnd = TimeOnly.Parse(data.Settings.WorkSchedule.End),
        });
        db.WorkDays.AddRange(data.Settings.WorkSchedule.Days.Distinct().Select(d => new WorkDay { DayOfWeek = (byte)d }));
        var known = (await db.Permissions.Select(p => p.Code).ToListAsync()).ToHashSet();
        foreach (var role in roles)
        {
            var given = role.Code == Roles.Admin
                ? known.Where(PermissionCodes.AdminHas).ToList()
                : (data.RolePermissions.GetValueOrDefault(role.Code) ?? []).ToList();
            // Before roles were the Admin's, the workflow went by the four fixed roles.
            if (data.Roles is null && StartingWorkflow.TryGetValue(role.Code, out var workflow)) given.AddRange(workflow);
            db.RolePermissions.AddRange(given.Distinct()
                .Where(code => known.Contains(code) && (role.Code == Roles.Admin ? PermissionCodes.AdminHas(code) : !PermissionCodes.AdminOnly.Contains(code)))
                .Select(code => new RolePermission { RoleCode = role.Code, PermissionCode = code }));
        }
        // Projects without their parents first, so the order they're inserted in doesn't matter.
        var projects = data.Projects.Select(p => new Project
        {
            Id = p.Id, Name = p.Name, ProductId = p.ProductId, ClientId = p.ClientId, IsActive = p.Active,
            PhaseId = null, TargetGoLiveDate = Day(p.TargetGoLiveDate),
            Phase = phases.FirstOrDefault(ph => ph.Name == p.Phase),
            Description = p.Description ?? "", StartDate = Day(p.StartDate), EndDate = Day(p.EndDate),
            ManagementLevelId = p.ManagementLevelId, SupportLevelId = p.SupportLevelId,
            Systems = p.SystemIds.Distinct().Select((id, i) => new ProjectSystem { ProjectId = p.Id, ProductId = id, SortOrder = i }).ToList(),
            Members = p.MemberIds.Distinct().Select(id => new ProjectMember
            {
                ProjectId = p.Id, UserId = id,
                JoinedOn = p.MemberJoinedOn is not null && p.MemberJoinedOn.TryGetValue(id, out var day) ? Day(day) : null,
            }).ToList(),
            PhaseLinks = (p.Phases ?? []).Distinct().Select(name => phases.FirstOrDefault(ph => ph.Name == name)).OfType<ProjectPhase>()
                .Select((ph, i) => new ProjectPhaseLink { ProjectId = p.Id, Phase = ph, SortOrder = i + 1 }).ToList(),
            Programmes = (p.ProgrammeIds ?? []).Distinct()
                .Select((id, i) => new ProjectProgramme { ProjectId = p.Id, LookupId = id, SortOrder = i + 1 }).ToList(),
        }).ToList();
        db.Projects.AddRange(projects);
        db.Sprints.AddRange(data.Sprints.Select(s => new Sprint
        {
            Id = s.Id, Name = s.Name, Goal = s.Goal ?? "", StartDate = Day(s.StartDate)!.Value, EndDate = Day(s.EndDate)!.Value,
            Status = s.Status, CreatedAt = Time(s.CreatedAt), UpdatedAt = Time(s.UpdatedAt),
        }));
        db.Requirements.AddRange(data.Requirements.Select(r => new Requirement
        {
            Id = r.Id, ProjectId = r.ProjectId, Code = r.Code, Title = r.Title, Description = r.Description ?? "",
            Module = r.Module ?? "", PriorityId = r.Priority, Status = r.Status, Source = r.Source, CreatedById = r.CreatedById,
            CreatedAt = Time(r.CreatedAt), UpdatedAt = Time(r.UpdatedAt),
        }));
        await db.SaveChangesAsync();

        foreach (var (project, dto) in projects.Zip(data.Projects))
        {
            project.ParentId = dto.ParentId;
            project.CompletedAt = dto.CompletedAt is { } completedAt ? Time(completedAt) : null;
            project.CompletedById = dto.CompletedAt is null ? null : dto.CompletedById;
        }
        // Related projects, from both sides, once every project is in.
        var projectIds = projects.Select(p => p.Id).ToHashSet();
        foreach (var (project, dto) in projects.Zip(data.Projects))
            project.CreatedFromId = dto.CreatedFromId is { } from && projectIds.Contains(from) && from != project.Id ? from : null;
        var pairs = data.Projects.SelectMany(p => (p.RelatedIds ?? []).Where(id => id != p.Id && projectIds.Contains(id))
                .SelectMany(id => new[] { (p.Id, id), (id, p.Id) }))
            .Distinct();
        db.ProjectLinks.AddRange(pairs.Select(pair => new ProjectLink
        {
            ProjectId = pair.Item1, RelatedProjectId = pair.Item2, CreatedAt = DateTime.UtcNow,
        }));
        await db.SaveChangesAsync();

        // Tasks without their links to other tasks first, so the order they're inserted in doesn't matter.
        var tasks = data.Tasks.Select(ToTask).ToList();
        db.Tasks.AddRange(tasks);
        await db.SaveChangesAsync();
        foreach (var (task, dto) in tasks.Zip(data.Tasks))
        {
            task.ParentId = dto.ParentId;
            task.FollowUpOfId = dto.FollowUpOf?.Id;
            task.FollowUpOfTitle = dto.FollowUpOf?.Title;
            task.Links = dto.Links.Select(l => new TaskLink { TaskId = dto.Id, LinkType = l.Type, OtherTaskId = l.TaskId }).ToList();
        }
        await db.SaveChangesAsync();
        // A follow-up whose original was deleted: keep the title, drop the key.
        foreach (var task in tasks.Where(t => t.FollowUpOfId is not null && tasks.All(o => o.Id != t.FollowUpOfId)))
            task.FollowUpOfId = null;

        // Questions before their answers.
        var activity = data.Activity.OrderBy(a => a.Type == "answer" ? 1 : 0).Select(a => new TaskActivity
        {
            Id = a.Id, TaskId = a.TaskId, Type = a.Type, ActorId = a.ActorId, At = Time(a.At), Text = a.Text,
            QuestionId = a.QuestionId,
            RelatedTaskId = a.RelatedTaskId,
            ChangedFields = a.ChangedFields is null ? null : TaskWorkspace.Fields(a.ChangedFields),
            Minutes = a.Minutes, EditedAt = TimeOrNull(a.EditedAt), DeletedAt = TimeOrNull(a.DeletedAt),
            Mentions = (a.MentionIds ?? []).Distinct().Select(id => new ActivityMention { ActivityId = a.Id, UserId = id }).ToList(),
            Assignees = (a.AssigneeIds ?? []).Distinct().Select((id, i) => new ActivityAssignee { ActivityId = a.Id, UserId = id, Seq = i + 1 })
                .Concat((a.PreviousAssigneeIds ?? []).Distinct().Select((id, i) => new ActivityAssignee { ActivityId = a.Id, UserId = id, Previous = true, Seq = i + 1 }))
                .ToList(),
        }).ToList();
        db.TaskActivities.AddRange(activity.Where(a => a.Type != "answer"));
        await db.SaveChangesAsync();
        db.TaskActivities.AddRange(activity.Where(a => a.Type == "answer"));
        db.Notifications.AddRange(data.Notifications.Select(n => new Notification
        {
            Id = n.Id, UserId = n.UserId, Type = n.Type, Subject = n.Subject, SubjectId = n.SubjectId,
            SubjectTitle = n.SubjectTitle.Length > 200 ? n.SubjectTitle[..200] : n.SubjectTitle,
            ActorId = string.IsNullOrEmpty(n.ActorId) ? null : n.ActorId, AssigneeId = n.AssigneeId, Text = n.Text,
            At = Time(n.At), ReadAt = TimeOrNull(n.ReadAt),
        }));
        db.Sops.AddRange(data.Sops.Select(s => new Sop
        {
            Id = s.Id, Title = s.Title, Description = s.Description ?? "", ProjectId = s.ProjectId, Version = s.Version,
            Status = s.Status, CreatedById = s.CreatedById, UpdatedById = s.UpdatedById, ApprovedById = s.ApprovedById,
            ApprovedAt = TimeOrNull(s.ApprovedAt), RejectionReason = s.RejectionReason, CreatedAt = Time(s.CreatedAt),
            UpdatedAt = Time(s.UpdatedAt),
            Steps = s.Steps.Select((step, i) => new SopStep
            {
                Id = step.Id, SopId = s.Id, StepOrder = i + 1, Title = step.Title, Description = step.Description ?? "",
                Note = step.Note ?? "", IsCompleted = step.Completed,
            }).ToList(),
            Revisions = s.Revisions.Select(r => new SopRevision
            {
                SopId = s.Id, Version = r.Version, UpdatedAt = Time(r.UpdatedAt), UpdatedById = r.UpdatedById,
                Summary = r.Summary, Status = r.Status,
            }).ToList(),
        }));
        db.Meetings.AddRange(data.Meetings.Select(m => new Meeting
        {
            Id = m.Id, Title = m.Title, Description = m.Description ?? "", MeetingDate = Day(m.Date)!.Value,
            MeetingTime = TimeOnly.Parse(m.Time), ProjectId = m.ProjectId, Location = m.Location, Status = m.Status,
            CreatedById = m.CreatedById, CreatedAt = Time(m.CreatedAt), UpdatedAt = Time(m.UpdatedAt),
            Attendees = m.AssigneeIds.Distinct().Select(id => new MeetingAttendee { MeetingId = m.Id, UserId = id }).ToList(),
        }));
        db.ProjectDelays.AddRange(data.Delays.Select(d => new ProjectDelay
        {
            Id = d.Id, ProjectId = d.ProjectId, Source = d.Source, Reason = d.Reason, StartDate = Day(d.StartDate)!.Value,
            ExpectedResolutionDate = Day(d.ExpectedResolutionDate), ActualResolutionDate = Day(d.ActualResolutionDate),
            Notes = d.Notes ?? "", CreatedById = d.CreatedById, CreatedAt = Time(d.CreatedAt), UpdatedAt = Time(d.UpdatedAt),
        }));
        db.DailyUpdates.AddRange(data.DailyUpdates.Select(u => new DailyUpdate
        {
            Id = u.Id, UpdateDate = Day(u.Date)!.Value, UserId = u.UserId, ProjectId = u.ProjectId, AuthorId = u.AuthorId,
            Done = u.Done, Next = u.Next ?? "", Blockers = u.Blockers ?? "", CreatedAt = Time(u.CreatedAt), UpdatedAt = Time(u.UpdatedAt),
        }));
        var userIds = data.Users.Select(u => u.Id).ToHashSet();
        db.UserSessions.AddRange(keptSessions.Where(s => userIds.Contains(s.UserId)).Select(s => new UserSession
        {
            TokenHash = s.TokenHash, UserId = s.UserId, CreatedAt = s.CreatedAt, LastSeenAt = s.LastSeenAt,
            ExpiresAt = s.ExpiresAt, UserAgent = s.UserAgent,
        }));
        await db.SaveChangesAsync();

        // Task numbers continue after the highest one, and are never given twice.
        var next = Math.Max(1001, tasks.Count == 0 ? 1001 : tasks.Max(t => t.Number) + 1);
#pragma warning disable EF1002 // a number, not text
        await db.Database.ExecuteSqlRawAsync($"ALTER SEQUENCE dbo.TaskNumbers RESTART WITH {next}");
#pragma warning restore EF1002
        await transaction.CommitAsync();
        db.ChangeTracker.Clear();
    }

    private static TaskItem ToTask(TaskDto t) => new()
    {
        Id = t.Id, Number = int.Parse(t.Id["IST-".Length..]), Title = t.Title, Description = t.Description, TypeId = t.Type,
        PriorityId = t.Priority, ProjectId = t.ProjectId, DueDate = Day(t.DueDate), StartDate = Day(t.StartDate), Phase = t.Phase,
        DueTime = string.IsNullOrEmpty(t.DueTime) || t.DueDate is null ? null : TimeOnly.Parse(t.DueTime),
        Location = t.Location, Status = t.Status, CreatedById = t.CreatedById,
        Assignees = (t.AssigneeIds ?? []).Distinct().Select((id, i) => new TaskAssignee
        {
            TaskId = t.Id, UserId = id, Seq = i + 1, AddedAt = Time(t.CreatedAt), AddedById = t.CreatedById,
            ConfirmedAt = (t.ConfirmedIds ?? []).Contains(id) ? Time(t.UpdatedAt) : null,
        }).ToList(),
        RejectionReason = t.RejectionReason, RequirementId = t.RequirementId, SprintId = t.SprintId,
        StoryPoints = t.StoryPoints, EstimateMinutes = t.EstimateMinutes, WorkedMinutes = t.WorkedMinutes,
        WorkStartedAt = TimeOrNull(t.WorkStartedAt), Recurrence = t.Recurrence ?? "none",
        CreatedAt = Time(t.CreatedAt), UpdatedAt = Time(t.UpdatedAt),
        Request = t.Request is null ? null : new TaskWorkRequest
        {
            TaskId = t.Id, Type = t.Request.Type, RequestedById = t.Request.ById, RequestedAt = Time(t.Request.At), Reason = t.Request.Reason,
        },
        Tags = (t.Tags ?? []).Select((tag, i) => new TaskTag { TaskId = t.Id, Tag = tag, SortOrder = i }).ToList(),
        Checklist = (t.Checklist ?? []).Select((c, i) => new TaskChecklistItem { Id = c.Id, TaskId = t.Id, Text = c.Text, IsDone = c.Done, SortOrder = i }).ToList(),
        Watchers = (t.WatcherIds ?? []).Distinct().Select(id => new TaskWatcher { TaskId = t.Id, UserId = id }).ToList(),
    };

    private static DateOnly? Day(string? value) => string.IsNullOrEmpty(value) ? null : DateOnly.Parse(value);

    private static DateTime Time(string value) =>
        DateTime.Parse(value, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal);

    private static DateTime? TimeOrNull(string? value) => string.IsNullOrEmpty(value) ? null : Time(value);
}
