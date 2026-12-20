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
    List<string>? AssigneeIds = null, double? EstimateMinutes = null, string? FollowUpOf = null,
    JsonElement StartDate = default, JsonElement Phase = default);

public sealed record ApprovalRequest(List<string>? AssigneeIds, string? Priority, string? DueDate, double EstimateMinutes);
public sealed record ReasonRequest(string? Reason);
public sealed record NoteRequest(string? Note);
public sealed record AssigneesRequest(List<string>? AssigneeIds);
public sealed record CommentRequest(string? Text, List<string>? MentionIds);
public sealed record QuestionRequest(string? Question);
public sealed record AnswerRequest(string? QuestionId, string? Text);
public sealed record TrackerStatusRequest(string? Status);

/// <summary>The task workflow: a port of frontend/src/app/core/data/mock/mock-tasks.ts.</summary>
[ApiController]
[Route("api/tasks")]
[Authorize]
public sealed class TasksController(TaskWorkspace work, DataScope scope) : ControllerBase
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
            var people = await work.RequireAssigneesAsync(input.AssigneeIds, task, actor);
            task.Status = Statuses.Assigned;
            foreach (var userId in people) work.AddAssignee(task, userId, actor);
            task.EstimateMinutes = ValidEstimate(input.EstimateMinutes ?? (await work.SettingsAsync()).Minutes);
            added.Add(work.Entry(task, "approved", actor, e => e.SetAssignees(people)));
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
        var moved = changed.Contains("projectId") || changed.Contains("type");
        // An active task keeps its people, who all have to fit its new type and project too.
        if (TaskRules.IsActive(task) && moved)
        {
            foreach (var userId in task.AssigneeIds())
            {
                if (await work.UserAsync(userId) is not { } assignee) continue;
                if (!TaskRules.DoesType(assignee, await work.DoneByAsync(fields.Type)))
                    throw ApiException.With("type-assignee-mismatch", "name", assignee.Name);
                await work.RequireAssignableAsync(assignee, fields.Type, fields.ProjectId, task.CreatedById, actor);
            }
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
        // A subtask comes back only under an open parent: a Done one can't have open subtasks.
        if (task.ParentId is not null && !TaskRules.IsFinal(task) &&
            !await Db.Tasks.AnyAsync(t => t.Id == task.ParentId && t.DeletedAt == null &&
                t.Status != Statuses.Done && t.Status != Statuses.Rejected))
            throw new ApiException("restore-parent-closed");
        // Its project was marked complete meanwhile: an open task can't come back into it.
        if (!TaskRules.IsFinal(task) &&
            await Db.Projects.AnyAsync(p => p.Id == task.ProjectId && p.CompletedAt != null))
            throw new ApiException("restore-project-completed");
        // Someone on it was deactivated meanwhile: they can't be given work any more.
        if (TaskRules.IsActive(task))
        {
            foreach (var userId in task.AssigneeIds())
                if (await work.UserAsync(userId) is { IsActive: false } gone)
                    throw ApiException.With("restore-assignee-inactive", "name", gone.Name);
        }
        // Someone on it started another task meanwhile: this one waits on hold.
        var waits = task.Status == Statuses.InProgress && await work.BusyTaskOfPeopleAsync(task) is not null;
        task.DeletedAt = null;
        task.DeletedById = null;
        if (waits)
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
        var people = await work.RequireAssigneesAsync(input.AssigneeIds, task, actor);
        var priority = await ValidPriorityAsync(input.Priority, task.PriorityId);
        var dueDate = input.DueDate == Map.Day(task.DueDate) ? ValidDate(input.DueDate) : FutureDate(input.DueDate);
        if (dueDate is null && await work.DoneByAsync(task.TypeId) == Roles.DoneByTrips) throw new ApiException("date-required");
        if (task.StartDate is { } start && dueDate is { } end && start > end) throw new ApiException("task-dates-invalid");
        var estimate = ValidEstimate(input.EstimateMinutes);
        var changed = new List<string>();
        if (task.PriorityId != priority) changed.Add("priority");
        if (task.DueDate != dueDate) changed.Add("dueDate");
        task.Status = Statuses.Assigned;
        foreach (var userId in people) work.AddAssignee(task, userId, actor);
        task.PriorityId = priority;
        task.DueDate = dueDate;
        if (dueDate is null) task.DueTime = null;
        task.EstimateMinutes = estimate;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "approved", actor, e =>
        {
            e.SetAssignees(people);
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
        // A rejected task will never be done: it leaves its sprint for good.
        task.SprintId = null;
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

    /// <summary>Managers: hands the task to a new set of people (those kept stay confirmed).</summary>
    [HttpPost("{taskId}/reassign")]
    public async Task<TaskChangeDto> Reassign(string taskId, AssigneesRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("reassign", taskId);
        return await ChangePeopleAsync(actor, task, input.AssigneeIds, "reassigned");
    }

    /// <summary>Its creator, anyone on it or a Manager adds people or takes them off.</summary>
    [HttpPost("{taskId}/assignees")]
    public async Task<TaskChangeDto> SetAssignees(string taskId, AssigneesRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("assignees", taskId);
        return await ChangePeopleAsync(actor, task, input.AssigneeIds, "assignees-changed");
    }

    /// <summary>
    /// The people on an active task become <paramref name="ids"/>. Those added confirm receipt
    /// themselves; those taken off lose their confirmation (and their open request). With nobody
    /// confirmed left, a started task goes back to Assigned and its countdown stops.
    /// </summary>
    private async Task<TaskChangeDto> ChangePeopleAsync(User actor, TaskItem task, List<string>? ids, string type)
    {
        var people = await work.RequireAssigneesAsync(ids, task, actor);
        var before = task.AssigneeIds();
        var added = people.Where(id => !before.Contains(id)).ToList();
        var removed = before.Where(id => !people.Contains(id)).ToList();
        if (added.Count == 0 && removed.Count == 0)
        {
            if (type == "assignees-changed") return await work.UnchangedAsync(task);
            throw ApiException.With("already-assigned", "name", (await work.UserAsync(people[0]))?.Name ?? "");
        }
        // Nobody who confirmed is left: a started task goes back to Assigned for the new people.
        var restarts = TaskRules.IsStarted(task) &&
                       !task.Assignees.Any(a => a.ConfirmedAt is not null && !removed.Contains(a.UserId));
        // One task in progress per person: someone busy elsewhere can't join a task that stays in
        // progress (a Manager puts their other task on hold first).
        if (task.Status == Statuses.InProgress && !restarts)
        {
            foreach (var userId in added)
                if (await work.TaskInProgressAsync(userId, task.Id) is not null)
                    throw ApiException.With("assignee-busy", "name", (await work.UserAsync(userId))?.Name ?? "");
        }
        await using var transaction = await Db.Database.BeginTransactionAsync();
        task.Assignees.RemoveAll(a => removed.Contains(a.UserId));
        if (task.Request is not null && removed.Contains(task.Request.RequestedById)) task.Request = null;
        if (restarts)
        {
            await work.StopTimerAsync(task);
            task.Status = Statuses.Assigned;
            task.Request = null;
        }
        task.UpdatedAt = Now;
        // The PeopleInProgress index is checked per statement: leave In Progress before adding anyone.
        if (restarts) await Db.SaveChangesAsync();
        foreach (var userId in added) work.AddAssignee(task, userId, actor);
        var change = await work.CommitAsync(task, [work.Entry(task, type, actor, e =>
        {
            if (type == "reassigned")
            {
                e.SetAssignees(people);
                e.SetAssignees(before, previous: true);
            }
            else
            {
                e.SetAssignees(added);
                e.SetAssignees(removed, previous: true);
            }
        })]);
        await transaction.CommitAsync();
        return change;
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

    /// <summary>
    /// The actor received it. The first confirmation starts it: In Progress, unless someone on it
    /// already has a task in progress, then it waits on hold. Later ones are only recorded.
    /// </summary>
    private async Task<TaskChangeDto> ConfirmReceiptAsync(User actor, TaskItem task)
    {
        var now = Now;
        TaskItem? busy = null;
        if (task.Status == Statuses.Assigned)
        {
            busy = await work.BusyTaskOfPeopleAsync(task, actor.Id);
            task.Status = busy is null ? Statuses.InProgress : Statuses.OnHold;
            task.WorkStartedAt = busy is null ? now : null;
        }
        var row = task.Assignees.First(a => a.UserId == actor.Id);
        row.ConfirmedAt = now;
        // Received: no reminder email any more.
        row.NextReminderAt = null;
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
        DateOnly Step(DateOnly from, int count) =>
            task.Recurrence == "weekly" ? from.AddDays(7 * count) : from.AddMonths(count);
        if (task.Recurrence == "none" || task.DueDate is not { } due || task.ParentId is not null) return null;
        // The next date after this one that isn't already past (a task finished late doesn't
        // start its next copy overdue). Months count from this date, so the 31st stays the 31st
        // where the month has one.
        var today = work.Time.Today;
        var step = 1;
        var nextDue = Step(due, step);
        while (nextDue < today) nextDue = Step(due, ++step);
        // The people who can still have it keep it; with nobody left it waits for approval.
        var doneBy = await work.DoneByAsync(task.TypeId);
        var keeps = new List<string>();
        foreach (var userId in task.AssigneeIds())
        {
            if (await work.UserAsync(userId) is { } person && TaskRules.DoesType(person, doneBy) &&
                await work.IsAssignableAsync(person, task.TypeId, task.ProjectId, task.CreatedById, actor))
                keeps.Add(userId);
        }
        var (id, number) = await work.NextTaskIdAsync();
        var now = Now;
        return new TaskItem
        {
            Id = id, Number = number, Title = task.Title, Description = task.Description, TypeId = task.TypeId,
            PriorityId = task.PriorityId, ProjectId = task.ProjectId, DueDate = nextDue, DueTime = task.DueTime,
            // The start moves with the due date, keeping the same length.
            StartDate = task.StartDate?.AddDays(nextDue.DayNumber - due.DayNumber), Phase = task.Phase,
            Location = task.Location, Status = keeps.Count > 0 ? Statuses.Assigned : Statuses.PendingApproval,
            CreatedById = task.CreatedById,
            Assignees = keeps.Select((userId, i) => new TaskAssignee { TaskId = id, UserId = userId, Seq = i + 1, AddedAt = now, AddedById = actor.Id }).ToList(),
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

    /// <summary>
    /// In progress; each person on it works on one task at a time, so their other task in progress
    /// goes on hold, linked to this one (a shared one is held for all its people).
    /// </summary>
    private async Task<TaskChangeDto> PutInProgressAsync(User actor, TaskItem task, string type)
    {
        var now = Now;
        var others = new List<TaskItem>();
        foreach (var userId in task.AssigneeIds())
        {
            if (await work.TaskInProgressAsync(userId, task.Id) is { } other && others.All(o => o.Id != other.Id))
                others.Add(other);
        }
        var added = new List<TaskActivity>();
        await using var transaction = await Db.Database.BeginTransactionAsync();
        foreach (var other in others)
        {
            await work.StopTimerAsync(other);
            other.Status = Statuses.OnHold;
            other.Request = null;
            other.UpdatedAt = now;
            added.Add(work.Entry(other, "paused", actor, e => e.RelatedTaskId = task.Id));
        }
        // The one-task-in-progress index (PeopleInProgress) is checked per statement: put the
        // others on hold first.
        if (others.Count > 0) await Db.SaveChangesAsync();
        task.Status = Statuses.InProgress;
        task.WorkStartedAt = now;
        task.Request = null;
        task.UpdatedAt = now;
        added.Add(work.Entry(task, type, actor));
        var change = await work.CommitAsync(task, added, others);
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
        // A project outside their data scope (DataScope) is one they can't choose.
        if (!(await scope.GetAsync()).PickProjects.Contains(project.Id))
            await scope.RequireAsync(s => s.Projects, project.Id, "project-required");
        if (!project.IsActive && project.Id != current?.ProjectId) throw new ApiException("project-archived");
        // A completed project takes no new work; a task already on it keeps it.
        if (project.CompletedAt is not null && project.Id != current?.ProjectId) throw new ApiException("project-completed");
        var dueDate = current is not null && input.DueDate == Map.Day(current.DueDate) ? ValidDate(input.DueDate) : FutureDate(input.DueDate);
        var techSupport = type.DoneBy == Roles.DoneByTrips;
        if (techSupport && dueDate is null) throw new ApiException("date-required");

        // A start date (never for trips) not after the due date, and one of the project's phases.
        var startDate = techSupport ? null : input.StartDate.ValueKind switch
        {
            JsonValueKind.Undefined => current?.StartDate,
            JsonValueKind.Null => null,
            JsonValueKind.String => ValidDate(input.StartDate.GetString()),
            _ => throw new ApiException("invalid-due-date"),
        };
        if (startDate is { } start && dueDate is { } end && start > end) throw new ApiException("task-dates-invalid");
        var projectPhases = await Db.ProjectPhaseLinks.AsNoTracking().Where(l => l.ProjectId == project.Id)
            .Select(l => l.Phase!.Name).ToListAsync();
        string? phase;
        switch (input.Phase.ValueKind)
        {
            case JsonValueKind.Undefined:
                // Kept while its (new) project still has it.
                phase = current?.Phase is { } kept && projectPhases.Contains(kept, StringComparer.OrdinalIgnoreCase) ? kept : null;
                break;
            case JsonValueKind.Null:
                phase = null;
                break;
            case JsonValueKind.String:
                var name = input.Phase.GetString()?.Trim();
                phase = string.IsNullOrEmpty(name) ? null
                    : projectPhases.FirstOrDefault(p => string.Equals(p, name, StringComparison.OrdinalIgnoreCase))
                      ?? throw new ApiException("phase-invalid");
                break;
            default:
                throw new ApiException("phase-invalid");
        }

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
        // A subtask doesn't repeat: each new one would keep its parent from ever being done.
        if (recurrence != "none" && current?.ParentId is not null) throw new ApiException("recurrence-invalid");

        return new TaskFields(
            title, description, type.Id, priority, project.Id, dueDate,
            techSupport && dueDate is not null ? ValidTime(input.DueTime) : null,
            techSupport ? OptionalText(input.Location, Limits.Location) : null,
            tags, requirementId, recurrence, startDate, phase);
    }
}

/// <summary>The fields a task's form sets (the frontend's EDITABLE_FIELDS and tags).</summary>
public sealed record TaskFields(
    string Title, string Description, string Type, string Priority, string ProjectId, DateOnly? DueDate,
    TimeOnly? DueTime, string? Location, List<string> Tags, string? RequirementId, string Recurrence,
    DateOnly? StartDate, string? Phase)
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
        if (StartDate != task.StartDate) changed.Add("startDate");
        if (Phase != task.Phase) changed.Add("phase");
        var tags = task.Tags.OrderBy(t => t.SortOrder).Select(t => t.Tag);
        // Tags are kept ignoring case (the key's collation), so a change of case alone isn't one.
        if (!Tags.SequenceEqual(tags, StringComparer.OrdinalIgnoreCase)) changed.Add("tags");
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
        task.StartDate = StartDate;
        task.Phase = Phase;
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
