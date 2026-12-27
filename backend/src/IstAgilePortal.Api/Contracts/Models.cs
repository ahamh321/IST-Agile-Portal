using System.Globalization;
using IstAgilePortal.Api.Data;

namespace IstAgilePortal.Api.Contracts;

// The JSON the frontend receives: field for field the interfaces in frontend/src/app/core/models.ts.
// Times are ISO strings like JavaScript's toISOString() ("2026-12-08T09:30:00.000Z"), days
// 'yyyy-mm-dd' and times of day 'HH:mm', so the frontend's string comparisons keep working.

public sealed record UserDto(
    string Id, string Name, string Email, string Role, bool Active, bool MustChangePassword,
    string? Phone, string? JobTitle, string? Bio, string? Avatar, string? SecondaryEmail, string? JoinedOn,
    IReadOnlyList<string>? Permissions = null, bool HasOverrides = false);

/// <summary>An individual permission (the frontend's PermissionOverride).</summary>
public sealed record PermissionOverrideDto(
    string UserId, string Permission, string Effect, string? Reason, string GrantedById, string CreatedAt, string UpdatedAt);

/// <summary>One change to someone's individual permissions (the frontend's PermissionAuditEntry).</summary>
public sealed record PermissionAuditDto(
    int Id, string UserId, string Permission, string PreviousState, string NewState, string ChangedById,
    string? Reason, string At);

/// <summary>
/// A person's access (the frontend's UserAccess): the user (whose permissions are the effective
/// ones), what their role gives, their individual settings and the history of those, newest first.
/// </summary>
public sealed record UserAccessDto(
    UserDto User, IReadOnlyList<string> RoleDefaults, IReadOnlyList<PermissionOverrideDto> Overrides,
    IReadOnlyList<PermissionAuditDto> Audit);

/// <summary>A role the Admin defines (the frontend's Role).</summary>
public sealed record RoleDto(string Id, string Name, string NameAr, bool Active);

public sealed record ProjectLookupDto(string Id, string Kind, string Name, bool Active);

public sealed record ProductDto(string Id, string Name, bool Active);

// Fields added later are nullable here so older data (the demo reset's JSON) without them still
// binds; the API always sends them filled in.
public sealed record ClientDto(
    string Id, string Name, bool Active, string? Email, string? Phone, string? Address, string? ContactName,
    string? ContactPhone, string? ContactEmail, string? JoinedOn);

public sealed record ProjectDto(
    string Id, string Name, string? ProductId, IReadOnlyList<string> SystemIds, string? ClientId,
    IReadOnlyList<string> MemberIds, string? Phase, string? TargetGoLiveDate, bool Active, string? Description,
    string? StartDate, string? EndDate, IReadOnlyList<string>? Phases, string? ManagementLevelId, string? SupportLevelId,
    IReadOnlyList<string>? ProgrammeIds, string? ParentId, IReadOnlyDictionary<string, string>? MemberJoinedOn,
    string? CompletedAt, string? CompletedById, IReadOnlyList<string>? RelatedIds = null,
    string? CreatedFromId = null);

public sealed record TaskTypeDto(string Id, string Name, string NameAr, string Color, bool Active, string DoneBy);

public sealed record PriorityDto(string Id, string Name, string NameAr, string Color, bool Active, int Level);

public sealed record WorkScheduleDto(IReadOnlyList<int> Days, string Start, string End);

public sealed record PortalSettingsDto(int DefaultEstimateMinutes, string DefaultPriorityId, WorkScheduleDto WorkSchedule);

public sealed record WorkRequestDto(string Type, string ById, string At, string? Reason);

public sealed record FollowUpOfDto(string Id, string Title, bool Deleted);

public sealed record ChecklistItemDto(string Id, string Text, bool Done);

public sealed record TaskLinkDto(string Type, string TaskId);

public sealed record AttachmentDto(string Id, string Name, string Type, int Size, string UploadedById, string At);

public sealed record TaskDto(
    string Id, string Title, string Description, string Type, string Priority, string ProjectId,
    string? DueDate, string? DueTime, string? Location, string Status, string CreatedById,
    IReadOnlyList<string> AssigneeIds, IReadOnlyList<string> ConfirmedIds, string? RejectionReason, FollowUpOfDto? FollowUpOf, int? EstimateMinutes,
    int WorkedMinutes, string? WorkStartedAt, WorkRequestDto? Request, IReadOnlyList<string> Tags,
    IReadOnlyList<ChecklistItemDto> Checklist, IReadOnlyList<TaskLinkDto> Links, string? RequirementId,
    IReadOnlyList<string> WatcherIds, IReadOnlyList<AttachmentDto> Attachments, string Recurrence,
    string? SprintId, int? StoryPoints, string? ParentId, string CreatedAt, string UpdatedAt, string? StartDate,
    string? Phase);

public sealed record TaskActivityDto(
    string Id, string TaskId, string Type, string ActorId, string At, string? Text, IReadOnlyList<string> AssigneeIds,
    IReadOnlyList<string> PreviousAssigneeIds, string? QuestionId, string? RelatedTaskId, IReadOnlyList<string>? ChangedFields,
    IReadOnlyList<string>? MentionIds, int? Minutes, string? EditedAt, string? DeletedAt);

public sealed record NotificationDto(
    string Id, string UserId, string Type, string Subject, string SubjectId, string SubjectTitle,
    string ActorId, string? AssigneeId, string? Text, string At, string? ReadAt);

public sealed record SopStepDto(string Id, int Order, string Title, string Description, string Note, bool Completed);

public sealed record SopRevisionDto(int Version, string UpdatedAt, string UpdatedById, string Summary, string Status);

public sealed record SopDto(
    string Id, string Title, string Description, string? ProjectId, int Version, string Status,
    IReadOnlyList<SopStepDto> Steps, string CreatedById, string UpdatedById, string? ApprovedById,
    string? ApprovedAt, string? RejectionReason, IReadOnlyList<SopRevisionDto> Revisions, string CreatedAt,
    string UpdatedAt);

public sealed record MeetingDto(
    string Id, string Title, string Description, string Date, string Time, string? ProjectId,
    IReadOnlyList<string> AssigneeIds, string? Location, string Status, string CreatedById, string CreatedAt,
    string UpdatedAt);

public sealed record RequirementDto(
    string Id, string ProjectId, string Code, string Title, string Description, string Module, string Priority,
    string Status, string Source, string CreatedById, string CreatedAt, string UpdatedAt);

public sealed record ProjectDelayDto(
    string Id, string ProjectId, string Source, string Reason, string StartDate, string? ExpectedResolutionDate,
    string? ActualResolutionDate, string Notes, string CreatedById, string CreatedAt, string UpdatedAt);

public sealed record SprintDto(
    string Id, string Name, string Goal, string StartDate, string EndDate, string Status, string CreatedAt,
    string UpdatedAt);

public sealed record DailyUpdateDto(
    string Id, string Date, string? UserId, string? ProjectId, string AuthorId, string Done, string Next,
    string Blockers, string CreatedAt, string UpdatedAt);

/// <summary>Everything the signed-in user may see (the frontend's PortalData).</summary>
public sealed record PortalDataDto(
    IReadOnlyList<UserDto> Users, IReadOnlyList<ProductDto> Products, IReadOnlyList<ProjectDto> Projects,
    IReadOnlyList<ClientDto> Clients, IReadOnlyList<TaskTypeDto> TaskTypes, IReadOnlyList<PriorityDto> Priorities,
    PortalSettingsDto Settings, IReadOnlyList<string> Phases, IReadOnlyList<TaskDto> Tasks,
    IReadOnlyList<TaskActivityDto> Activity, IReadOnlyList<NotificationDto> Notifications,
    IReadOnlyList<SopDto> Sops, IReadOnlyList<MeetingDto> Meetings, IReadOnlyList<RequirementDto> Requirements,
    IReadOnlyList<ProjectDelayDto> Delays, IReadOnlyList<SprintDto> Sprints,
    IReadOnlyList<DailyUpdateDto> DailyUpdates, IReadOnlyDictionary<string, IReadOnlyList<string>> RolePermissions,
    IReadOnlyList<ProjectLookupDto>? ProjectLookups, IReadOnlyList<RoleDto>? Roles);

/// <summary>Entities to JSON contracts.</summary>
public static class Map
{
    public static string Iso(DateTime value) =>
        DateTime.SpecifyKind(value, DateTimeKind.Utc).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    public static string? Iso(DateTime? value) => value is { } v ? Iso(v) : null;

    public static string Day(DateOnly value) => value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static string? Day(DateOnly? value) => value is { } v ? Day(v) : null;

    public static string Time(TimeOnly value) => value.ToString("HH:mm", CultureInfo.InvariantCulture);

    public static string? Time(TimeOnly? value) => value is { } v ? Time(v) : null;

    /// <summary>
    /// A person as the frontend sees them: <c>permissions</c> are their effective ones (role and
    /// individual settings). Whether they have individual settings is only told to people who
    /// manage master data or roles (<paramref name="showAccess"/>); anyone else gets false.
    /// </summary>
    public static UserDto ToDto(this User u, bool showAccess = false) => new(
        u.Id, u.Name, u.Email, u.RoleCode, u.IsActive, u.MustChangePassword, u.Phone, u.JobTitle, u.Bio,
        u.Avatar is null ? null : $"data:{u.AvatarContentType};base64,{Convert.ToBase64String(u.Avatar)}",
        u.SecondaryEmail, Day(u.JoinedOn), u.Db?.PermissionsOf(u) ?? [],
        showAccess && (u.Db?.HasOverrides(u.Id) ?? false));

    public static PermissionOverrideDto ToDto(this UserPermissionOverride o) =>
        new(o.UserId, o.PermissionCode, o.Effect, o.Reason, o.GrantedById, Iso(o.CreatedAt), Iso(o.UpdatedAt));

    public static PermissionAuditDto ToDto(this PermissionAuditEntry a) =>
        new(a.Id, a.TargetUserId, a.PermissionCode, a.PreviousState, a.NewState, a.ChangedById, a.Reason, Iso(a.ChangedAt));

    public static RoleDto ToDto(this Role r) => new(r.Code, r.NameEn, r.NameAr, r.IsActive);

    public static ProjectLookupDto ToDto(this ProjectLookup l) => new(l.Id, l.Kind, l.Name, l.IsActive);

    public static ProductDto ToDto(this Product p) => new(p.Id, p.Name, p.IsActive);

    public static ClientDto ToDto(this Client c) => new(
        c.Id, c.Name, c.IsActive, c.Email, c.Phone, c.Address, c.ContactName, c.ContactPhone, c.ContactEmail,
        Day(c.JoinedOn));

    public static ProjectDto ToDto(this Project p) => new(
        p.Id, p.Name, p.ProductId,
        p.Systems.OrderBy(s => s.SortOrder).Select(s => s.ProductId).ToList(),
        p.ClientId,
        p.Members.Select(m => m.UserId).Order(StringComparer.Ordinal).ToList(),
        p.Phase?.Name, Day(p.TargetGoLiveDate), p.IsActive, p.Description, Day(p.StartDate), Day(p.EndDate),
        // The phases' names need ProjectPhaseLinks loaded with their Phase.
        p.PhaseLinks.OrderBy(l => l.SortOrder).Select(l => l.Phase?.Name).OfType<string>().ToList(),
        p.ManagementLevelId, p.SupportLevelId,
        p.Programmes.OrderBy(x => x.SortOrder).Select(x => x.LookupId).ToList(),
        p.ParentId,
        p.Members.Where(m => m.JoinedOn is not null).OrderBy(m => m.UserId, StringComparer.Ordinal)
            .ToDictionary(m => m.UserId, m => Day(m.JoinedOn!.Value)),
        Iso(p.CompletedAt), p.CompletedById,
        // Load Related (and filter it to what the viewer sees) before mapping.
        p.Related.Select(r => r.RelatedProjectId).Order(StringComparer.Ordinal).ToList(),
        p.CreatedFromId);

    public static TaskTypeDto ToDto(this TaskType t) => new(t.Id, t.Name, t.NameAr, t.Color, t.IsActive, t.DoneBy);

    public static PriorityDto ToDto(this Priority p) => new(p.Id, p.Name, p.NameAr, p.Color, p.IsActive, p.Level);

    public static PortalSettingsDto ToDto(this PortalSettings s, IEnumerable<WorkDay> days) => new(
        s.DefaultEstimateMinutes, s.DefaultPriorityId,
        new WorkScheduleDto(days.Select(d => (int)d.DayOfWeek).Order().ToList(), Time(s.WorkStart), Time(s.WorkEnd)));

    public static TaskDto ToDto(this TaskItem t, ISet<string> deletedTaskIds) => new(
        t.Id, t.Title, t.Description, t.TypeId, t.PriorityId, t.ProjectId, Day(t.DueDate), Time(t.DueTime),
        t.Location, t.Status, t.CreatedById, t.AssigneeIds(), t.ConfirmedIds(), t.RejectionReason,
        t.FollowUpOfId is null ? null : new FollowUpOfDto(t.FollowUpOfId, t.FollowUpOfTitle ?? "", deletedTaskIds.Contains(t.FollowUpOfId)),
        t.EstimateMinutes, t.WorkedMinutes, Iso(t.WorkStartedAt),
        t.Request is null ? null : new WorkRequestDto(t.Request.Type, t.Request.RequestedById, Iso(t.Request.RequestedAt), t.Request.Reason),
        t.Tags.OrderBy(x => x.SortOrder).Select(x => x.Tag).ToList(),
        t.Checklist.OrderBy(x => x.SortOrder).Select(x => new ChecklistItemDto(x.Id, x.Text, x.IsDone)).ToList(),
        t.Links.Select(x => new TaskLinkDto(x.LinkType, x.OtherTaskId)).ToList(),
        t.RequirementId,
        t.Watchers.Select(x => x.UserId).ToList(),
        t.Attachments.OrderBy(x => x.UploadedAt)
            .Select(x => new AttachmentDto(x.Id, x.FileName, x.ContentType, x.SizeBytes, x.UploadedById, Iso(x.UploadedAt))).ToList(),
        t.Recurrence, t.SprintId, t.StoryPoints, t.ParentId, Iso(t.CreatedAt), Iso(t.UpdatedAt), Day(t.StartDate),
        t.Phase);

    public static TaskActivityDto ToDto(this TaskActivity a) => new(
        a.Id, a.TaskId, a.Type, a.ActorId, Iso(a.At), a.Text, a.AssigneeIds(), a.AssigneeIds(previous: true), a.QuestionId,
        a.RelatedTaskId,
        a.ChangedFields is null ? null : System.Text.Json.JsonSerializer.Deserialize<List<string>>(a.ChangedFields),
        a.Type == "comment" ? a.Mentions.Select(m => m.UserId).ToList() : null,
        a.Minutes, Iso(a.EditedAt), Iso(a.DeletedAt));

    public static NotificationDto ToDto(this Notification n) => new(
        n.Id, n.UserId, n.Type, n.Subject, n.SubjectId, n.SubjectTitle, n.ActorId ?? "", n.AssigneeId, n.Text,
        Iso(n.At), Iso(n.ReadAt));

    public static SopDto ToDto(this Sop s) => new(
        s.Id, s.Title, s.Description, s.ProjectId, s.Version, s.Status,
        s.Steps.OrderBy(x => x.StepOrder)
            .Select(x => new SopStepDto(x.Id, x.StepOrder, x.Title, x.Description, x.Note, x.IsCompleted)).ToList(),
        s.CreatedById, s.UpdatedById, s.ApprovedById, Iso(s.ApprovedAt), s.RejectionReason,
        s.Revisions.OrderBy(x => x.Id)
            .Select(x => new SopRevisionDto(x.Version, Iso(x.UpdatedAt), x.UpdatedById, x.Summary, x.Status)).ToList(),
        Iso(s.CreatedAt), Iso(s.UpdatedAt));

    public static MeetingDto ToDto(this Meeting m) => new(
        m.Id, m.Title, m.Description, Day(m.MeetingDate), Time(m.MeetingTime), m.ProjectId,
        m.Attendees.Select(a => a.UserId).ToList(), m.Location, m.Status, m.CreatedById, Iso(m.CreatedAt), Iso(m.UpdatedAt));

    public static RequirementDto ToDto(this Requirement r) => new(
        r.Id, r.ProjectId, r.Code, r.Title, r.Description, r.Module, r.PriorityId, r.Status, r.Source, r.CreatedById,
        Iso(r.CreatedAt), Iso(r.UpdatedAt));

    public static ProjectDelayDto ToDto(this ProjectDelay d) => new(
        d.Id, d.ProjectId, d.Source, d.Reason, Day(d.StartDate), Day(d.ExpectedResolutionDate),
        Day(d.ActualResolutionDate), d.Notes, d.CreatedById, Iso(d.CreatedAt), Iso(d.UpdatedAt));

    public static SprintDto ToDto(this Sprint s) => new(
        s.Id, s.Name, s.Goal, Day(s.StartDate), Day(s.EndDate), s.Status, Iso(s.CreatedAt), Iso(s.UpdatedAt));

    public static DailyUpdateDto ToDto(this DailyUpdate d) => new(
        d.Id, Day(d.UpdateDate), d.UserId, d.ProjectId, d.AuthorId, d.Done, d.Next, d.Blockers, Iso(d.CreatedAt),
        Iso(d.UpdatedAt));
}
