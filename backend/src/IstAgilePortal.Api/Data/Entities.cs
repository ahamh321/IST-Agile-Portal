namespace IstAgilePortal.Api.Data;

// One class per table in database/scripts/02-schema.sql. Times are UTC; dates are DateOnly and
// times of day TimeOnly. Ids are the same short strings the frontend uses.

// ------------------------------------------------------------------ People and access

/// <summary>
/// A role the Admin defines. What it may open and do is its column in RolePermissions; 'admin'
/// is fixed and has every permission.
/// </summary>
public sealed class Role
{
    public required string Code { get; set; }
    public required string NameEn { get; set; }
    public string NameAr { get; set; } = "";
    public bool IsActive { get; set; } = true;
}

public sealed class User
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public required string Email { get; set; }
    public required string RoleCode { get; set; }
    public bool IsActive { get; set; } = true;
    public bool MustChangePassword { get; set; } = true;
    public string? PasswordHash { get; set; }
    public DateTime? PasswordChangedAt { get; set; }
    public string? Phone { get; set; }
    public string? JobTitle { get; set; }
    public string? Bio { get; set; }
    public byte[]? Avatar { get; set; }
    public string? AvatarContentType { get; set; }
    public string? SecondaryEmail { get; set; }
    public DateOnly? JoinedOn { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }

    /// <summary>
    /// The context that loaded (or added) this user, which knows the role matrix. Set when EF
    /// reads a user (PortalDbContext's interceptor) and by code that creates one.
    /// </summary>
    internal PortalDbContext? Db { get; set; }

    /// <summary>
    /// Whether they may do <paramref name="permission"/>: their individual setting if they have
    /// one (deny, then allow), otherwise their role's (the Admin has every one but tasks.work and
    /// trips.work), active or not: the workflow rules check IsActive themselves where it matters.
    /// </summary>
    public bool Has(string permission) =>
        RoleCode == Security.Roles.Admin
            ? Security.PermissionCodes.AdminHas(permission)
            : Db?.UserHas(Id, RoleCode, permission) ?? false;
}

public sealed class UserSession
{
    public required byte[] TokenHash { get; set; }
    public required string UserId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime LastSeenAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public string? UserAgent { get; set; }
    public User? User { get; set; }
}

public sealed class LoginAttempt
{
    public required string Email { get; set; }
    public int Failures { get; set; }
    public DateTime? LockedUntil { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class Permission
{
    public required string Code { get; set; }
    public required string GroupKey { get; set; }
    public int SortOrder { get; set; }
}

public sealed class RolePermission
{
    public required string RoleCode { get; set; }
    public required string PermissionCode { get; set; }
}

/// <summary>
/// An Admin's exception to a person's role for one permission: "allow" or "deny" (no row: the
/// role decides). Never for an Admin or a locked permission.
/// </summary>
public sealed class UserPermissionOverride
{
    public required string UserId { get; set; }
    public required string PermissionCode { get; set; }
    public required string Effect { get; set; }
    public required string GrantedById { get; set; }
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>One change to someone's individual permissions ("inherit", "allow" or "deny").</summary>
public sealed class PermissionAuditEntry
{
    public int Id { get; set; }
    public required string TargetUserId { get; set; }
    public required string PermissionCode { get; set; }
    public required string PreviousState { get; set; }
    public required string NewState { get; set; }
    public required string ChangedById { get; set; }
    public string? Reason { get; set; }
    public DateTime ChangedAt { get; set; }
}

// ------------------------------------------------------------------ Master data

public sealed class Product
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class Client
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public bool IsActive { get; set; } = true;
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Address { get; set; } = "";
    public string ContactName { get; set; } = "";
    public string ContactPhone { get; set; } = "";
    public string ContactEmail { get; set; } = "";
    public DateOnly? JoinedOn { get; set; }
}

/// <summary>A management level, support level or programme (table ProjectLookups).</summary>
public sealed class ProjectLookup
{
    public required string Id { get; set; }
    public required string Kind { get; set; }
    public required string Name { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class ProjectPhase
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public int SortOrder { get; set; }
}

public sealed class Project
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public string? ProductId { get; set; }
    public string? ClientId { get; set; }
    public int? PhaseId { get; set; }
    public DateOnly? TargetGoLiveDate { get; set; }
    public bool IsActive { get; set; } = true;
    public string Description { get; set; } = "";
    public DateOnly? StartDate { get; set; }
    public DateOnly? EndDate { get; set; }
    public string? ManagementLevelId { get; set; }
    public string? SupportLevelId { get; set; }
    public string? ParentId { get; set; }
    /// <summary>When it was marked complete (null while open), and by whom.</summary>
    public DateTime? CompletedAt { get; set; }
    public string? CompletedById { get; set; }
    /// <summary>
    /// The project it was created from as a new related project (the Projects page shows it under
    /// that one). Cleared when their link is removed or that project is deleted.
    /// </summary>
    public string? CreatedFromId { get; set; }
    public ProjectPhase? Phase { get; set; }
    public List<ProjectSystem> Systems { get; set; } = [];
    public List<ProjectMember> Members { get; set; } = [];
    public List<ProjectPhaseLink> PhaseLinks { get; set; } = [];
    public List<ProjectProgramme> Programmes { get; set; } = [];
    /// <summary>Its related projects (two-way: each link is stored in both directions).</summary>
    public List<ProjectLink> Related { get; set; } = [];
}

/// <summary>A related project: a link apart from subprojects, stored once from each side.</summary>
public sealed class ProjectLink
{
    public required string ProjectId { get; set; }
    public required string RelatedProjectId { get; set; }
    public DateTime CreatedAt { get; set; }
    public string? CreatedById { get; set; }
}

public sealed class ProjectPhaseLink
{
    public required string ProjectId { get; set; }
    public int PhaseId { get; set; }
    public int SortOrder { get; set; }
    public ProjectPhase? Phase { get; set; }
}

public sealed class ProjectProgramme
{
    public required string ProjectId { get; set; }
    public required string LookupId { get; set; }
    public int SortOrder { get; set; }
}

public sealed class ProjectSystem
{
    public required string ProjectId { get; set; }
    public required string ProductId { get; set; }
    public int SortOrder { get; set; }
}

public sealed class ProjectMember
{
    public required string ProjectId { get; set; }
    public required string UserId { get; set; }
    public DateOnly? JoinedOn { get; set; }
}

public sealed class TaskType
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public string NameAr { get; set; } = "";
    public required string Color { get; set; }
    public required string DoneBy { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class Priority
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public string NameAr { get; set; } = "";
    public required string Color { get; set; }
    public int Level { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class PortalSettings
{
    public byte Id { get; set; } = 1;
    public int DefaultEstimateMinutes { get; set; }
    public required string DefaultPriorityId { get; set; }
    public TimeOnly WorkStart { get; set; }
    public TimeOnly WorkEnd { get; set; }
}

public sealed class WorkDay
{
    public byte DayOfWeek { get; set; }
}

// ------------------------------------------------------------------ Planning

public sealed class Sprint
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public string Goal { get; set; } = "";
    public DateOnly StartDate { get; set; }
    public DateOnly EndDate { get; set; }
    public required string Status { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class Requirement
{
    public required string Id { get; set; }
    public required string ProjectId { get; set; }
    public required string Code { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public string Module { get; set; } = "";
    public required string PriorityId { get; set; }
    public required string Status { get; set; }
    public required string Source { get; set; }
    public required string CreatedById { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

// ------------------------------------------------------------------ Tasks

/// <summary>A task (table Tasks). Named TaskItem so it doesn't clash with System.Threading.Tasks.Task.</summary>
public sealed class TaskItem
{
    public required string Id { get; set; }
    public int Number { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public required string TypeId { get; set; }
    public required string PriorityId { get; set; }
    public required string ProjectId { get; set; }
    public DateOnly? DueDate { get; set; }
    public DateOnly? StartDate { get; set; }
    public string? Phase { get; set; }
    public TimeOnly? DueTime { get; set; }
    public string? Location { get; set; }
    public required string Status { get; set; }
    public required string CreatedById { get; set; }
    public string? RejectionReason { get; set; }
    public string? FollowUpOfId { get; set; }
    public string? FollowUpOfTitle { get; set; }
    public string? ParentId { get; set; }
    public string? RequirementId { get; set; }
    public string? SprintId { get; set; }
    public int? StoryPoints { get; set; }
    public int? EstimateMinutes { get; set; }
    public int WorkedMinutes { get; set; }
    public DateTime? WorkStartedAt { get; set; }
    public string Recurrence { get; set; } = "none";
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public DateTime? DeletedAt { get; set; }
    public string? DeletedById { get; set; }
    public byte[] RowVersion { get; set; } = [];

    public TaskWorkRequest? Request { get; set; }
    /// <summary>The people on the task (ordered by Seq: use TaskItem.AssigneeIds()).</summary>
    public List<TaskAssignee> Assignees { get; set; } = [];
    public List<TaskTag> Tags { get; set; } = [];
    public List<TaskChecklistItem> Checklist { get; set; } = [];
    public List<TaskLink> Links { get; set; } = [];
    public List<TaskWatcher> Watchers { get; set; } = [];
    public List<TaskAttachment> Attachments { get; set; } = [];
}

/// <summary>Someone on a task (table TaskAssignees): when they were added, by whom, and their confirmation.</summary>
public sealed class TaskAssignee
{
    public required string TaskId { get; set; }
    public required string UserId { get; set; }
    /// <summary>The order people were added: 1, 2, 3… on the task.</summary>
    public int Seq { get; set; }
    public DateTime AddedAt { get; set; }
    public required string AddedById { get; set; }
    public DateTime? ConfirmedAt { get; set; }
    /// <summary>When their next email reminder is due while they haven't confirmed (null: none).</summary>
    public DateTime? NextReminderAt { get; set; }
    /// <summary>0 nothing sent yet, 1 reminded, 2 the Manager alerted (Email/EmailJobs.cs).</summary>
    public byte ReminderStage { get; set; }
}

/// <summary>An email waiting to be sent, or sent (table EmailOutbox; see Email/).</summary>
public sealed class OutboxEmail
{
    public long Id { get; set; }
    public required string Kind { get; set; }
    public required string ToUserId { get; set; }
    public required string ToEmail { get; set; }
    public required string Subject { get; set; }
    public required string BodyHtml { get; set; }
    public required string BodyText { get; set; }
    public string? TaskId { get; set; }
    public string? ProjectId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime NextAttemptAt { get; set; }
    public int Attempts { get; set; }
    public DateTime? ClaimedUntil { get; set; }
    public DateTime? SentAt { get; set; }
    public DateTime? FailedAt { get; set; }
    public string? LastError { get; set; }
}

public sealed class TaskWorkRequest
{
    public required string TaskId { get; set; }
    public required string Type { get; set; }
    public required string RequestedById { get; set; }
    public DateTime RequestedAt { get; set; }
    public string? Reason { get; set; }
}

public sealed class TaskTag
{
    public required string TaskId { get; set; }
    public required string Tag { get; set; }
    public int SortOrder { get; set; }
}

public sealed class TaskChecklistItem
{
    public required string Id { get; set; }
    public required string TaskId { get; set; }
    public required string Text { get; set; }
    public bool IsDone { get; set; }
    public int SortOrder { get; set; }
}

public sealed class TaskLink
{
    public required string TaskId { get; set; }
    public required string LinkType { get; set; }
    public required string OtherTaskId { get; set; }
}

public sealed class TaskWatcher
{
    public required string TaskId { get; set; }
    public required string UserId { get; set; }
}

public sealed class TaskAttachment
{
    public required string Id { get; set; }
    public required string TaskId { get; set; }
    public required string FileName { get; set; }
    public required string ContentType { get; set; }
    public int SizeBytes { get; set; }
    public byte[] Content { get; set; } = [];
    public required string UploadedById { get; set; }
    public DateTime UploadedAt { get; set; }
}

public sealed class TaskActivity
{
    public required string Id { get; set; }
    public required string TaskId { get; set; }
    public required string Type { get; set; }
    public required string ActorId { get; set; }
    public DateTime At { get; set; }
    public string? Text { get; set; }
    public string? QuestionId { get; set; }
    public string? RelatedTaskId { get; set; }
    /// <summary>A JSON array of field names ('updated').</summary>
    public string? ChangedFields { get; set; }
    public int? Minutes { get; set; }
    public DateTime? EditedAt { get; set; }
    public DateTime? DeletedAt { get; set; }
    public List<ActivityMention> Mentions { get; set; } = [];
    /// <summary>The people the entry names (table ActivityAssignees); see TaskActivity.AssigneeIds().</summary>
    public List<ActivityAssignee> Assignees { get; set; } = [];
}

public sealed class ActivityAssignee
{
    public required string ActivityId { get; set; }
    public required string UserId { get; set; }
    /// <summary>'reassigned': the previous set; 'assignees-changed': removed.</summary>
    public bool Previous { get; set; }
    public int Seq { get; set; }
}

public sealed class ActivityMention
{
    public required string ActivityId { get; set; }
    public required string UserId { get; set; }
}

// ------------------------------------------------------------------ SOPs, meetings, delays, daily updates

public sealed class Sop
{
    public required string Id { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public string? ProjectId { get; set; }
    public int Version { get; set; } = 1;
    public required string Status { get; set; }
    public required string CreatedById { get; set; }
    public required string UpdatedById { get; set; }
    public string? ApprovedById { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? RejectionReason { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<SopStep> Steps { get; set; } = [];
    public List<SopRevision> Revisions { get; set; } = [];
}

public sealed class SopStep
{
    public required string Id { get; set; }
    public required string SopId { get; set; }
    public int StepOrder { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public string Note { get; set; } = "";
    public bool IsCompleted { get; set; }
}

public sealed class SopRevision
{
    public long Id { get; set; }
    public required string SopId { get; set; }
    public int Version { get; set; }
    public DateTime UpdatedAt { get; set; }
    public required string UpdatedById { get; set; }
    public required string Summary { get; set; }
    public required string Status { get; set; }
}

public sealed class Meeting
{
    public required string Id { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public DateOnly MeetingDate { get; set; }
    public TimeOnly MeetingTime { get; set; }
    public string? ProjectId { get; set; }
    public string? Location { get; set; }
    public required string Status { get; set; }
    public required string CreatedById { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<MeetingAttendee> Attendees { get; set; } = [];
}

public sealed class MeetingAttendee
{
    public required string MeetingId { get; set; }
    public required string UserId { get; set; }
}

public sealed class ProjectDelay
{
    public required string Id { get; set; }
    public required string ProjectId { get; set; }
    public required string Source { get; set; }
    public required string Reason { get; set; }
    public DateOnly StartDate { get; set; }
    public DateOnly? ExpectedResolutionDate { get; set; }
    public DateOnly? ActualResolutionDate { get; set; }
    public string Notes { get; set; } = "";
    public required string CreatedById { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class DailyUpdate
{
    public required string Id { get; set; }
    public DateOnly UpdateDate { get; set; }
    public string? UserId { get; set; }
    public string? ProjectId { get; set; }
    public required string AuthorId { get; set; }
    public required string Done { get; set; }
    public string Next { get; set; } = "";
    public string Blockers { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

// ------------------------------------------------------------------ Notifications

public sealed class Notification
{
    public required string Id { get; set; }
    public required string UserId { get; set; }
    public required string Type { get; set; }
    public required string Subject { get; set; }
    public required string SubjectId { get; set; }
    public required string SubjectTitle { get; set; }
    /// <summary>Null for reminders the system sends.</summary>
    public string? ActorId { get; set; }
    public string? AssigneeId { get; set; }
    public string? Text { get; set; }
    public DateTime At { get; set; }
    public DateTime? ReadAt { get; set; }
}

/// <summary>The people on tasks and timeline entries, in the order they were added.</summary>
public static class PeopleOnTasks
{
    /// <summary>Everyone on the task (Task.assigneeIds).</summary>
    public static List<string> AssigneeIds(this TaskItem task) =>
        task.Assignees.OrderBy(a => a.Seq).Select(a => a.UserId).ToList();

    /// <summary>Those who confirmed receipt (Task.confirmedIds).</summary>
    public static List<string> ConfirmedIds(this TaskItem task) =>
        task.Assignees.Where(a => a.ConfirmedAt is not null).OrderBy(a => a.Seq).Select(a => a.UserId).ToList();

    public static bool HasAssignee(this TaskItem task, string userId) => task.Assignees.Any(a => a.UserId == userId);

    /// <summary>An entry's people (assigneeIds), or with <paramref name="previous"/> its previousAssigneeIds.</summary>
    public static List<string> AssigneeIds(this TaskActivity entry, bool previous = false) =>
        entry.Assignees.Where(a => a.Previous == previous).OrderBy(a => a.Seq).Select(a => a.UserId).ToList();

    /// <summary>Names the people on a new entry, keeping their order.</summary>
    public static void SetAssignees(this TaskActivity entry, IEnumerable<string> ids, bool previous = false)
    {
        var seq = entry.Assignees.Count;
        foreach (var id in ids)
            entry.Assignees.Add(new ActivityAssignee { ActivityId = entry.Id, UserId = id, Previous = previous, Seq = ++seq });
    }
}
