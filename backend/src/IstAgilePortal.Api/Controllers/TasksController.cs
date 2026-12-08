using System.Text.Json;
using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static IstAgilePortal.Api.Infrastructure.Validation;

namespace IstAgilePortal.Api.Controllers;

/// <summary>
/// The frontend's TaskInput. Fields left out of the JSON keep the task's current value when
/// editing (tags, requirementId, recurrence), so requirementId is a JsonElement: Undefined when
/// left out, Null when cleared.
/// </summary>
public sealed record TaskRequest(
    string? Title, string? Description, string? Type, string? Priority, string? ProjectId, string? DueDate,
    string? DueTime, string? Location, List<string>? Tags, JsonElement RequirementId, string? Recurrence,
    string? AssigneeId = null, double? EstimateMinutes = null, string? FollowUpOf = null);

public sealed record ApprovalRequest(string? AssigneeId, string? Priority, string? DueDate, double EstimateMinutes);
public sealed record ReasonRequest(string? Reason);
public sealed record NoteRequest(string? Note);
public sealed record AssigneeRequest(string? AssigneeId);
public sealed record CommentRequest(string? Text, List<string>? MentionIds);
public sealed record QuestionRequest(string? Question);
public sealed record AnswerRequest(string? QuestionId, string? Text);
public sealed record TrackerStatusRequest(string? Status);

/// <summary>The task workflow: a port of frontend/src/app/core/data/mock/mock-tasks.ts.</summary>
[ApiController]
[Route("api/tasks")]
[Authorize]
public sealed class TasksController(TaskWorkspace work) : ControllerBase
{
    private const int RestoreWindowMinutes = 10;
    private const int MaxTags = 10;

    private PortalDbContext Db => work.Db;
    private DateTime Now => work.Time.UtcNow;

    // ------------------------------------------------------------------ create, edit, delete

    [HttpPost]
    public async Task<TaskChangeDto> Create(TaskRequest input)
    {
        var actor = work.Actor;
        if (!TaskRules.CanCreateTasks(actor)) throw new ApiException("create-not-allowed");
        var fields = await ValidFieldsAsync(input, null);
        var original = input.FollowUpOf is { Length: > 0 } ? await RequireFollowUpOriginalAsync(input.FollowUpOf, actor) : null;
        var (id, number) = await work.NextTaskIdAsync();
        var now = Now;
        var task = new TaskItem
        {
            Id = id, Number = number, Title = fields.Title, TypeId = fields.Type, PriorityId = fields.Priority,
            ProjectId = fields.ProjectId, Status = Statuses.PendingApproval, CreatedById = actor.Id,
            FollowUpOfId = original?.Id, FollowUpOfTitle = original?.Title, CreatedAt = now, UpdatedAt = now,
        };
        fields.ApplyTo(task);
        var added = new List<TaskActivity> { work.Entry(task, "created", actor) };
        if (TaskRules.CanManage(actor))
        {
            var assignee = await work.RequirePersonAsync(input.AssigneeId, task.TypeId);
            await work.RequireAssignableAsync(assignee, task.TypeId, task.ProjectId, task.CreatedById, actor);
            task.Status = Statuses.Assigned;
            task.AssigneeId = assignee.Id;
            task.EstimateMinutes = ValidEstimate(input.EstimateMinutes ?? (await work.SettingsAsync()).Minutes);
            added.Add(work.Entry(task, "approved", actor, e => e.AssigneeId = assignee.Id));
        }
        Db.Tasks.Add(task);
        if (original is not null)
        {
            added.Add(work.Entry(original, "follow-up", actor, e => e.RelatedTaskId = task.Id));
        }
        return await work.CommitAsync(task, added);
    }

    [HttpPut("{taskId}")]
    public async Task<TaskChangeDto> Update(string taskId, TaskRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("edit", taskId);
        var fields = await ValidFieldsAsync(input, task);
        var changed = fields.ChangedFrom(task);
        if (changed.Count == 0) return await work.UnchangedAsync(task);
        var assignee = await work.UserAsync(task.AssigneeId);
        var moved = changed.Contains("projectId") || changed.Contains("type");
        if (assignee is not null && TaskRules.IsActive(task) && moved)
        {
            if (await work.DoneByAsync(fields.Type) != assignee.RoleCode)
                throw ApiException.With("type-assignee-mismatch", "name", assignee.Name);
            await work.RequireAssignableAsync(assignee, fields.Type, fields.ProjectId, task.CreatedById, actor);
        }
        fields.ApplyTo(task);
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "updated", actor, e => e.ChangedFields = TaskWorkspace.Fields(changed))]);
    }

    /// <summary>
    /// Marks the task deleted. It keeps its timeline and files, so whoever deleted it (or a
    /// Manager) can restore it within 10 minutes; after that it stays deleted, for the history.
    /// </summary>
    [HttpDelete("{taskId}")]
    public async Task<NoContentResult> Delete(string taskId)
    {
        var (actor, task) = await work.AuthorizeAsync("delete", taskId);
        if (await Db.Tasks.AnyAsync(t => t.ParentId == taskId && t.DeletedAt == null)) throw new ApiException("task-has-subtasks");
        task.DeletedAt = Now;
        task.DeletedById = actor.Id;
        await work.NotifyAsync(NotificationRules.Deletion(task, actor.Id), "task", task.Id, task.Title, actor.Id);
        await Db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("{taskId}/restore")]
    public async Task<TaskChangeDto> Restore(string taskId)
    {
        var actor = work.Actor;
        var task = await work.Tasks.FirstOrDefaultAsync(t => t.Id == taskId && t.DeletedAt != null);
        var expired = task?.DeletedAt is not { } deletedAt || deletedAt < Now.AddMinutes(-RestoreWindowMinutes);
        if (task is null || expired || (task.DeletedById != actor.Id && !TaskRules.CanManage(actor)))
            throw new ApiException("restore-expired");
        task.DeletedAt = null;
        task.DeletedById = null;
        // Its engineer started another task meanwhile: this one waits on hold.
        if (task.Status == Statuses.InProgress && task.AssigneeId is not null &&
            await work.TaskInProgressAsync(task.AssigneeId, task.Id) is not null)
        {
            await work.StopTimerAsync(task);
            task.Status = Statuses.OnHold;
        }
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "restored", actor)]);
    }

    // ------------------------------------------------------------------ approval

    [HttpPost("{taskId}/approve")]
    public async Task<TaskChangeDto> Approve(string taskId, ApprovalRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("approve", taskId);
        var assignee = await work.RequirePersonAsync(input.AssigneeId, task.TypeId);
        await work.RequireAssignableAsync(assignee, task.TypeId, task.ProjectId, task.CreatedById, actor);
        var priority = await ValidPriorityAsync(input.Priority, task.PriorityId);
        var dueDate = input.DueDate == Map.Day(task.DueDate) ? ValidDate(input.DueDate) : FutureDate(input.DueDate);
        if (dueDate is null && await work.DoneByAsync(task.TypeId) == Roles.TechSupport) throw new ApiException("date-required");
        var estimate = ValidEstimate(input.EstimateMinutes);
        var changed = new List<string>();
        if (task.PriorityId != priority) changed.Add("priority");
        if (task.DueDate != dueDate) changed.Add("dueDate");
        task.Status = Statuses.Assigned;
        task.AssigneeId = assignee.Id;
        task.PriorityId = priority;
        task.DueDate = dueDate;
        if (dueDate is null) task.DueTime = null;
        task.EstimateMinutes = estimate;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "approved", actor, e =>
        {
            e.AssigneeId = assignee.Id;
            e.ChangedFields = changed.Count > 0 ? TaskWorkspace.Fields(changed) : null;
        })]);
    }

    [HttpPost("{taskId}/reject")]
    public async Task<TaskChangeDto> Reject(string taskId, ReasonRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("reject", taskId);
        var text = RequireText(input.Reason, "reason-required", Limits.Note);
        task.Status = Statuses.Rejected;
        task.RejectionReason = text;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "rejected", actor, e => e.Text = text)]);
    }

    // ------------------------------------------------------------------ work

    [HttpPost("{taskId}/confirm")]
    public Task<TaskChangeDto> Confirm(string taskId) => RunAsync("confirm", taskId, null);

    [HttpPost("{taskId}/hold")]
    public Task<TaskChangeDto> Hold(string taskId, NoteRequest input) => RunAsync("hold", taskId, input.Note);

    [HttpPost("{taskId}/resume")]
    public Task<TaskChangeDto> Resume(string taskId) => RunAsync("resume", taskId, null);

    [HttpPost("{taskId}/complete")]
    public Task<TaskChangeDto> Complete(string taskId, NoteRequest input) => RunAsync("complete", taskId, input.Note);

    [HttpPost("{taskId}/request-hold")]
    public async Task<TaskChangeDto> RequestHold(string taskId, ReasonRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("request-hold", taskId);
        var text = RequireText(input.Reason, "hold-reason-required", Limits.Note);
        var now = Now;
        task.Request = new TaskWorkRequest { TaskId = task.Id, Type = "hold", RequestedById = actor.Id, RequestedAt = now, Reason = text };
        task.UpdatedAt = now;
        return await work.CommitAsync(task, [work.Entry(task, "hold-requested", actor, e => e.Text = text)]);
    }

    [HttpPost("{taskId}/request-resume")]
    public async Task<TaskChangeDto> RequestResume(string taskId)
    {
        var (actor, task) = await work.AuthorizeAsync("request-resume", taskId);
        var now = Now;
        task.Request = new TaskWorkRequest { TaskId = task.Id, Type = "resume", RequestedById = actor.Id, RequestedAt = now };
        task.UpdatedAt = now;
        return await work.CommitAsync(task, [work.Entry(task, "resume-requested", actor)]);
    }

    [HttpPost("{taskId}/cancel-request")]
    public async Task<TaskChangeDto> CancelRequest(string taskId)
    {
        var (actor, task) = await work.AuthorizeAsync("cancel-request", taskId);
        task.Request = null;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "request-cancelled", actor)]);
    }

    [HttpPost("{taskId}/approve-request")]
    public async Task<TaskChangeDto> ApproveRequest(string taskId)
    {
        var (actor, task) = await work.AuthorizeAsync("approve-request", taskId);
        return task.Request?.Type == "hold"
            ? await PutOnHoldAsync(actor, task, "hold-approved", null)
            : await PutInProgressAsync(actor, task, "resume-approved");
    }

    [HttpPost("{taskId}/decline-request")]
    public async Task<TaskChangeDto> DeclineRequest(string taskId, ReasonRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("decline-request", taskId);
        var text = OptionalText(input.Reason, Limits.Note);
        task.Request = null;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "request-declined", actor, e => e.Text = text)]);
    }

    [HttpPost("{taskId}/reassign")]
    public async Task<TaskChangeDto> Reassign(string taskId, AssigneeRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("reassign", taskId);
        var assignee = await work.RequirePersonAsync(input.AssigneeId, task.TypeId);
        if (assignee.Id == task.AssigneeId) throw ApiException.With("already-assigned", "name", assignee.Name);
        await work.RequireAssignableAsync(assignee, task.TypeId, task.ProjectId, task.CreatedById, actor);
        var previous = task.AssigneeId;
        await work.StopTimerAsync(task);
        task.Status = Statuses.Assigned;
        task.AssigneeId = assignee.Id;
        task.Request = null;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "reassigned", actor, e =>
        {
            e.AssigneeId = assignee.Id;
            e.PreviousAssigneeId = previous;
        })]);
    }

    /// <summary>The calendar's quick status, through the workflow's commands.</summary>
    [HttpPost("{taskId}/tracker-status")]
    public async Task<TaskChangeDto> SetTrackerStatus(string taskId, TrackerStatusRequest input)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        if (input.Status is null || !TaskRules.TrackerActions.TryGetValue(input.Status, out var candidates))
            throw new ApiException("not-allowed");
        if (TaskRules.TrackerStatusOf(task) == input.Status) return await work.UnchangedAsync(task);
        var actions = await work.ActionsAsync(task, actor);
        var action = candidates.FirstOrDefault(actions.Contains) ?? throw new ApiException("not-allowed");
        return await RunAsync(action, taskId, null);
    }

    // ------------------------------------------------------------------ conversation

    [HttpPost("{taskId}/comments")]
    public async Task<TaskChangeDto> Comment(string taskId, CommentRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("comment", taskId);
        var body = RequireText(input.Text, "comment-required", Limits.Comment);
        var mentions = await work.ValidMentionsAsync(task, input.MentionIds);
        return await work.CommitAsync(task, [work.Entry(task, "comment", actor, e =>
        {
            e.Text = body;
            e.Mentions = mentions.Select(id => new ActivityMention { ActivityId = e.Id, UserId = id }).ToList();
        })]);
    }

    [HttpPost("{taskId}/questions")]
    public async Task<TaskChangeDto> Ask(string taskId, QuestionRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("ask", taskId);
        var text = RequireText(input.Question, "question-required", Limits.Note);
        return await work.CommitAsync(task, [work.Entry(task, "question", actor, e => e.Text = text)]);
    }

    [HttpPost("{taskId}/answers")]
    public async Task<TaskChangeDto> Answer(string taskId, AnswerRequest input)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        if (!TaskRules.CanAnswer(task, actor)) throw new ApiException("answer-not-allowed");
        var activity = await work.ActivityOfAsync(taskId);
        if (!activity.Any(e => e.Id == input.QuestionId && e.Type == "question")) throw new ApiException("question-not-found");
        if (!TaskRules.OpenQuestions(activity).Any(e => e.Id == input.QuestionId)) throw new ApiException("already-answered");
        var body = RequireText(input.Text, "answer-required", Limits.Note);
        return await work.CommitAsync(task, [work.Entry(task, "answer", actor, e =>
        {
            e.Text = body;
            e.QuestionId = input.QuestionId;
        })]);
    }

    // ------------------------------------------------------------------ the workflow's moves

    private async Task<TaskChangeDto> RunAsync(string action, string taskId, string? note)
    {
        var (actor, task) = await work.AuthorizeAsync(action, taskId);
        return action switch
        {
            "confirm" => await ConfirmReceiptAsync(actor, task),
            "resume" => await PutInProgressAsync(actor, task, "resumed"),
            "hold" => await PutOnHoldAsync(actor, task, "paused", OptionalText(note, Limits.Note)),
            "complete" => await MarkDoneAsync(actor, task, OptionalText(note, Limits.Note)),
            _ => throw new ApiException("not-allowed"),
        };
    }

    /// <summary>In progress, unless the assignee already has a task in progress: then it waits on hold.</summary>
    private async Task<TaskChangeDto> ConfirmReceiptAsync(User actor, TaskItem task)
    {
        var now = Now;
        var busy = await work.TaskInProgressAsync(actor.Id, task.Id);
        task.Status = busy is null ? Statuses.InProgress : Statuses.OnHold;
        task.WorkStartedAt = busy is null ? now : null;
        task.UpdatedAt = now;
        return await work.CommitAsync(task, [work.Entry(task, "confirmed", actor, e => e.RelatedTaskId = busy?.Id)]);
    }

    private async Task<TaskChangeDto> MarkDoneAsync(User actor, TaskItem task, string? note)
    {
        if (await Db.Tasks.AnyAsync(t => t.ParentId == task.Id && t.DeletedAt == null &&
                                         t.Status != Statuses.Done && t.Status != Statuses.Rejected))
            throw new ApiException("subtasks-open");
        await work.StopTimerAsync(task);
        task.Status = Statuses.Done;
        task.Request = null;
        task.UpdatedAt = Now;
        var added = new List<TaskActivity> { work.Entry(task, "completed", actor, e => e.Text = note) };
        var next = await NextOccurrenceAsync(task, actor);
        if (next is not null)
        {
            Db.Tasks.Add(next);
            added.Add(work.Entry(task, "recurred", actor, e => e.RelatedTaskId = next.Id));
            added.Add(work.Entry(next, "created", actor, e => e.RelatedTaskId = task.Id));
        }
        if (task.ParentId is not null)
        {
            var parent = await Db.Tasks.FirstOrDefaultAsync(t => t.Id == task.ParentId && t.DeletedAt == null);
            if (parent is not null) added.Add(work.Entry(parent, "subtask-completed", actor, e => e.RelatedTaskId = task.Id));
        }
        return await work.CommitAsync(task, added, next is null ? [] : [next]);
    }

    /// <summary>A repeating task's next one: a week or a month later, with the same people if still allowed.</summary>
    private async Task<TaskItem?> NextOccurrenceAsync(TaskItem task, User actor)
    {
        if (task.Recurrence == "none" || task.DueDate is not { } due) return null;
        var nextDue = task.Recurrence == "weekly" ? due.AddDays(7) : due.AddMonths(1);
        var assignee = await work.UserAsync(task.AssigneeId);
        var keeps = assignee is not null &&
                    await work.DoneByAsync(task.TypeId) == assignee.RoleCode &&
                    await work.IsAssignableAsync(assignee, task.TypeId, task.ProjectId, task.CreatedById, actor);
        var (id, number) = await work.NextTaskIdAsync();
        var now = Now;
        return new TaskItem
        {
            Id = id, Number = number, Title = task.Title, Description = task.Description, TypeId = task.TypeId,
            PriorityId = task.PriorityId, ProjectId = task.ProjectId, DueDate = nextDue, DueTime = task.DueTime,
            Location = task.Location, Status = keeps ? Statuses.Assigned : Statuses.PendingApproval,
            CreatedById = task.CreatedById, AssigneeId = keeps ? assignee!.Id : null,
            RequirementId = task.RequirementId, StoryPoints = task.StoryPoints, EstimateMinutes = task.EstimateMinutes,
            Recurrence = task.Recurrence, ParentId = task.ParentId, CreatedAt = now, UpdatedAt = now,
            Tags = task.Tags.Select(t => new TaskTag { TaskId = id, Tag = t.Tag, SortOrder = t.SortOrder }).ToList(),
            Checklist = task.Checklist.Select(c => new TaskChecklistItem
            {
                Id = Ids.New("chk"), TaskId = id, Text = c.Text, IsDone = false, SortOrder = c.SortOrder,
            }).ToList(),
            Watchers = task.Watchers.Select(w => new TaskWatcher { TaskId = id, UserId = w.UserId }).ToList(),
        };
    }

    private async Task<TaskChangeDto> PutOnHoldAsync(User actor, TaskItem task, string type, string? note)
    {
        await work.StopTimerAsync(task);
        task.Status = Statuses.OnHold;
        task.Request = null;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, type, actor, e => e.Text = note)]);
    }

    /// <summary>In progress; the assignee's other task in progress goes on hold, linked to this one.</summary>
    private async Task<TaskChangeDto> PutInProgressAsync(User actor, TaskItem task, string type)
    {
        var now = Now;
        var other = task.AssigneeId is null ? null : await work.TaskInProgressAsync(task.AssigneeId, task.Id);
        var added = new List<TaskActivity>();
        await using var transaction = await Db.Database.BeginTransactionAsync();
        if (other is not null)
        {
            await work.StopTimerAsync(other);
            other.Status = Statuses.OnHold;
            other.Request = null;
            other.UpdatedAt = now;
            added.Add(work.Entry(other, "paused", actor, e => e.RelatedTaskId = task.Id));
            // The one-task-in-progress index is checked per statement: put the other on hold first.
            await Db.SaveChangesAsync();
        }
        task.Status = Statuses.InProgress;
        task.WorkStartedAt = now;
        task.Request = null;
        task.UpdatedAt = now;
        added.Add(work.Entry(task, type, actor));
        var change = await work.CommitAsync(task, added, other is null ? [] : [other]);
        await transaction.CommitAsync();
        return change;
    }

    // ------------------------------------------------------------------ input checks

    private DateOnly? FutureDate(string? value)
    {
        var date = ValidDate(value);
        if (date is { } day && day < work.Time.Today) throw new ApiException("due-date-past");
        return date;
    }

    private async Task<TaskItem> RequireFollowUpOriginalAsync(string taskId, User actor)
    {
        var original = await Db.Tasks.FirstOrDefaultAsync(t => t.Id == taskId && t.DeletedAt == null);
        if (original is null || original.Status != Statuses.Done ||
            !TaskRules.CanSee(original, actor, await work.TeamAsync(original.ProjectId)))
            throw new ApiException("follow-up-not-allowed");
        return original;
    }

    private async Task<string> ValidPriorityAsync(string? id, string? kept)
    {
        var priority = await Db.Priorities.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id) ?? throw new ApiException("priority-required");
        if (!priority.IsActive && priority.Id != kept) throw new ApiException("priority-archived");
        return priority.Id;
    }

    /// <summary>The frontend's cleanTags: spaces become dashes, no duplicates (ignoring case), at most 10.</summary>
    public static List<string>? CleanTags(IEnumerable<string?> tags)
    {
        var cleaned = new List<string>();
        foreach (var raw in tags)
        {
            var tag = string.Join('-', (raw ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            if (tag.Length == 0) continue;
            if (tag.Length > Limits.Tag) return null;
            if (!cleaned.Any(t => string.Equals(t, tag, StringComparison.OrdinalIgnoreCase))) cleaned.Add(tag);
        }
        return cleaned.Count > MaxTags ? null : cleaned;
    }

    private async Task<TaskFields> ValidFieldsAsync(TaskRequest input, TaskItem? current)
    {
        var title = RequireText(input.Title, "title-required", Limits.Title);
        var description = RequireText(input.Description, "description-required", Limits.Description);
        var type = await Db.TaskTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == input.Type) ?? throw new ApiException("type-required");
        if (!type.IsActive && type.Id != current?.TypeId) throw new ApiException("type-archived");
        var priority = await ValidPriorityAsync(input.Priority, current?.PriorityId);
        var project = await Db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.Id == input.ProjectId) ?? throw new ApiException("project-required");
        if (!project.IsActive && project.Id != current?.ProjectId) throw new ApiException("project-archived");
        var dueDate = current is not null && input.DueDate == Map.Day(current.DueDate) ? ValidDate(input.DueDate) : FutureDate(input.DueDate);
        var techSupport = type.DoneBy == Roles.TechSupport;
        if (techSupport && dueDate is null) throw new ApiException("date-required");

        var tags = CleanTags(input.Tags ?? current?.Tags.OrderBy(t => t.SortOrder).Select(t => t.Tag).ToList() ?? [])
                   ?? throw new ApiException("tags-invalid");
        var requirementId = input.RequirementId.ValueKind switch
        {
            JsonValueKind.Undefined => current?.RequirementId,
            JsonValueKind.String => input.RequirementId.GetString() is { Length: > 0 } value ? value : null,
            JsonValueKind.Null => null,
            _ => throw new ApiException("requirement-invalid"),
        };
        if (requirementId is not null && !await Db.Requirements.AnyAsync(r => r.Id == requirementId && r.ProjectId == project.Id))
            throw new ApiException("requirement-invalid");
        var recurrence = input.Recurrence ?? current?.Recurrence ?? "none";
        if (recurrence is not ("none" or "weekly" or "monthly")) throw new ApiException("recurrence-invalid");
        if (recurrence != "none" && dueDate is null) throw new ApiException("recurrence-needs-date");

        return new TaskFields(
            title, description, type.Id, priority, project.Id, dueDate,
            techSupport && dueDate is not null ? ValidTime(input.DueTime) : null,
            techSupport ? OptionalText(input.Location, Limits.Location) : null,
            tags, requirementId, recurrence);
    }
}

/// <summary>The fields a task's form sets (the frontend's EDITABLE_FIELDS and tags).</summary>
public sealed record TaskFields(
    string Title, string Description, string Type, string Priority, string ProjectId, DateOnly? DueDate,
    TimeOnly? DueTime, string? Location, List<string> Tags, string? RequirementId, string Recurrence)
{
    /// <summary>The frontend names of the fields that differ from <paramref name="task"/>.</summary>
    public List<string> ChangedFrom(TaskItem task)
    {
        var changed = new List<string>();
        if (Title != task.Title) changed.Add("title");
        if (Description != task.Description) changed.Add("description");
        if (Type != task.TypeId) changed.Add("type");
        if (Priority != task.PriorityId) changed.Add("priority");
        if (ProjectId != task.ProjectId) changed.Add("projectId");
        if (DueDate != task.DueDate) changed.Add("dueDate");
        if (DueTime != task.DueTime) changed.Add("dueTime");
        if (Location != task.Location) changed.Add("location");
        if (RequirementId != task.RequirementId) changed.Add("requirementId");
        if (Recurrence != task.Recurrence) changed.Add("recurrence");
        var tags = task.Tags.OrderBy(t => t.SortOrder).Select(t => t.Tag);
        if (!Tags.SequenceEqual(tags)) changed.Add("tags");
        return changed;
    }

    public void ApplyTo(TaskItem task)
    {
        task.Title = Title;
        task.Description = Description;
        task.TypeId = Type;
        task.PriorityId = Priority;
        task.ProjectId = ProjectId;
        task.DueDate = DueDate;
        task.DueTime = DueTime;
        task.Location = Location;
        task.RequirementId = RequirementId;
        task.Recurrence = Recurrence;
        // The tags' key ignores case (the collation): keep a row whose tag only changed case.
        task.Tags.RemoveAll(row => !Tags.Contains(row.Tag, StringComparer.OrdinalIgnoreCase));
        for (var i = 0; i < Tags.Count; i++)
        {
            var row = task.Tags.FirstOrDefault(t => string.Equals(t.Tag, Tags[i], StringComparison.OrdinalIgnoreCase));
            if (row is null) task.Tags.Add(new TaskTag { TaskId = task.Id, Tag = Tags[i], SortOrder = i });
            else row.SortOrder = i;
        }
    }
}
