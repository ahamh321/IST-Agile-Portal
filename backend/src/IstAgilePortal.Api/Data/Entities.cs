namespace IstAgilePortal.Api.Data;

// One class per table in database/scripts/02-schema.sql. Times are UTC; dates are DateOnly and
// times of day TimeOnly. Ids are the same short strings the frontend uses.

// ------------------------------------------------------------------ People and access

public sealed class Role
{
    public required string Code { get; set; }
    public required string NameEn { get; set; }
    public required string NameAr { get; set; }
    public bool CanManage { get; set; }
    public bool CanBeAssigned { get; set; }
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
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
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
    public ProjectPhase? Phase { get; set; }
    public List<ProjectSystem> Systems { get; set; } = [];
    public List<ProjectMember> Members { get; set; } = [];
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
    public TimeOnly? DueTime { get; set; }
    public string? Location { get; set; }
    public required string Status { get; set; }
    public required string CreatedById { get; set; }
    public string? AssigneeId { get; set; }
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
    public List<TaskTag> Tags { get; set; } = [];
    public List<TaskChecklistItem> Checklist { get; set; } = [];
    public List<TaskLink> Links { get; set; } = [];
    public List<TaskWatcher> Watchers { get; set; } = [];
    public List<TaskAttachment> Attachments { get; set; } = [];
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
    public string? AssigneeId { get; set; }
    public string? PreviousAssigneeId { get; set; }
    public string? QuestionId { get; set; }
    public string? RelatedTaskId { get; set; }
    /// <summary>A JSON array of field names ('updated').</summary>
    public string? ChangedFields { get; set; }
    public int? Minutes { get; set; }
    public DateTime? EditedAt { get; set; }
    public DateTime? DeletedAt { get; set; }
    public List<ActivityMention> Mentions { get; set; } = [];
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
