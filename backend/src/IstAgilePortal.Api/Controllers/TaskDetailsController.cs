using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static IstAgilePortal.Api.Infrastructure.Validation;

namespace IstAgilePortal.Api.Controllers;

public sealed record EntryRequest(string? Text, List<string>? MentionIds);
public sealed record ChecklistItemRequest(string? Id, string? Text, bool Done);
public sealed record ChecklistRequest(List<ChecklistItemRequest>? Items);
public sealed record LinkRequest(string? Type, string? OtherTaskId);
public sealed record WatchingRequest(bool Watching);
public sealed record LogTimeRequest(double Minutes, string? Note);
public sealed record PlanRequest(string? SprintId, double? StoryPoints);
public sealed record AttachmentRequest(string? Name, string? Type, string? DataUrl);
public sealed record AttachmentContentDto(string Name, string Type, string DataUrl);
public sealed record SubtaskRequest(string? Title, string? Description, List<string>? AssigneeIds, double? EstimateMinutes, string? DueDate);
public sealed record SubtasksRequest(List<SubtaskRequest>? Subtasks);

/// <summary>
/// The rest of a task's page: timeline entries, checklist, links, watching, time, planning, files
/// and subtasks. A port of mock-task-details.ts, mock-attachments.ts and mock-subtasks.ts.
/// </summary>
[ApiController]
[Route("api/tasks/{taskId}")]
[Authorize]
public sealed class TaskDetailsController(TaskWorkspace work, CurrentUser current) : ControllerBase
{
    private static readonly string[] LinkTypes = ["blocks", "relates", "duplicates"];
    private const int MaxChecklistItems = 30;
    private const int MaxStoryPoints = 100;
    private const int MaxSubtasks = 10;
    private const int MaxLogMinutes = 24 * 60;

    private PortalDbContext Db => work.Db;
    private DateTime Now => work.Time.UtcNow;

    // ------------------------------------------------------------------ timeline entries

    [HttpPut("entries/{entryId}")]
    public async Task<TaskChangeDto> EditEntry(string taskId, string entryId, EntryRequest input)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        var activity = await work.ActivityOfAsync(taskId);
        var entry = activity.FirstOrDefault(e => e.Id == entryId) ?? throw new ApiException("entry-not-found");
        if (!TaskRules.CanEditEntry(entry, actor, activity)) throw new ApiException("entry-not-allowed");
        var comment = entry.Type == "comment";
        entry.Text = comment
            ? RequireText(input.Text, "comment-required", Limits.Comment)
            : RequireText(input.Text, "question-required", Limits.Note);
        if (comment)
        {
            var mentions = await work.ValidMentionsAsync(task, input.MentionIds);
            entry.Mentions.RemoveAll(m => !mentions.Contains(m.UserId));
            foreach (var id in mentions.Where(id => entry.Mentions.All(m => m.UserId != id)))
                entry.Mentions.Add(new ActivityMention { ActivityId = entry.Id, UserId = id });
        }
        entry.EditedAt = Now;
        return await work.SaveAsync(task, [entry]);
    }

    [HttpDelete("entries/{entryId}")]
    public async Task<TaskChangeDto> DeleteEntry(string taskId, string entryId)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        var entry = (await work.ActivityOfAsync(taskId)).FirstOrDefault(e => e.Id == entryId)
                    ?? throw new ApiException("entry-not-found");
        if (!TaskRules.CanDeleteEntry(entry, actor)) throw new ApiException("entry-not-allowed");
        entry.Text = null;
        entry.Mentions.Clear();
        entry.DeletedAt = Now;
        return await work.SaveAsync(task, [entry]);
    }

    // ------------------------------------------------------------------ checklist, links, watching

    [HttpPut("checklist")]
    public async Task<TaskChangeDto> SetChecklist(string taskId, ChecklistRequest input)
    {
        var (_, task) = await work.AuthorizeAsync("checklist", taskId);
        var items = input.Items ?? [];
        if (items.Count > MaxChecklistItems) throw new ApiException("checklist-too-long");
        var cleaned = items
            .Select(item => (item.Id, Text: LimitText((item.Text ?? "").Trim(), Limits.ChecklistItem), item.Done))
            .Where(item => item.Text.Length > 0).ToList();
        var kept = new HashSet<string>();
        for (var i = 0; i < cleaned.Count; i++)
        {
            var (id, text, done) = cleaned[i];
            var row = id is null || kept.Contains(id) ? null : task.Checklist.FirstOrDefault(c => c.Id == id);
            if (row is null)
            {
                row = new TaskChecklistItem { Id = Ids.New("chk"), TaskId = task.Id, Text = text };
                task.Checklist.Add(row);
            }
            row.Text = text;
            row.IsDone = done;
            row.SortOrder = i;
            kept.Add(row.Id);
        }
        task.Checklist.RemoveAll(row => !kept.Contains(row.Id));
        task.UpdatedAt = Now;
        return await work.SaveAsync(task);
    }

    [HttpPost("links")]
    public async Task<TaskChangeDto> AddLink(string taskId, LinkRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("link", taskId);
        if (input.Type is null || !LinkTypes.Contains(input.Type) || input.OtherTaskId is null || input.OtherTaskId == taskId)
            throw new ApiException("link-invalid");
        var other = await work.RequireTaskAsync(input.OtherTaskId, actor);
        if (FindLink(task, input.Type, other) is not null) throw new ApiException("link-exists");
        task.Links.Add(new TaskLink { TaskId = task.Id, LinkType = input.Type, OtherTaskId = other.Id });
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "link-added", actor, e =>
        {
            e.RelatedTaskId = other.Id;
            e.Text = input.Type;
        })]);
    }

    /// <summary>Removes the link, whichever of the two tasks holds it.</summary>
    [HttpDelete("links/{type}/{otherTaskId}")]
    public async Task<TaskChangeDto> RemoveLink(string taskId, string type, string otherTaskId)
    {
        var (actor, task) = await work.AuthorizeAsync("link", taskId);
        var other = await work.Tasks.FirstOrDefaultAsync(t => t.Id == otherTaskId);
        var found = FindLink(task, type, other) ?? throw new ApiException("link-invalid");
        var holder = found.TaskId == task.Id ? task : other!;
        holder.Links.Remove(found);
        task.UpdatedAt = Now;
        return await work.CommitAsync(task,
            [work.Entry(task, "link-removed", actor, e => { e.RelatedTaskId = otherTaskId; e.Text = type; })],
            holder == task ? [] : [holder]);
    }

    private static TaskLink? FindLink(TaskItem task, string type, TaskItem? other) =>
        task.Links.FirstOrDefault(l => l.LinkType == type && l.OtherTaskId == other?.Id)
        ?? other?.Links.FirstOrDefault(l => l.LinkType == type && l.OtherTaskId == task.Id);

    [HttpPut("watching")]
    public async Task<TaskChangeDto> SetWatching(string taskId, WatchingRequest input)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        var row = task.Watchers.FirstOrDefault(w => w.UserId == actor.Id);
        if (input.Watching && row is null) task.Watchers.Add(new TaskWatcher { TaskId = task.Id, UserId = actor.Id });
        if (!input.Watching && row is not null) task.Watchers.Remove(row);
        return await work.SaveAsync(task);
    }

    // ------------------------------------------------------------------ time and planning

    [HttpPost("time")]
    public async Task<TaskChangeDto> LogTime(string taskId, LogTimeRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("log-time", taskId);
        if (input.Minutes != Math.Floor(input.Minutes) || input.Minutes < 1 || input.Minutes > MaxLogMinutes)
            throw new ApiException("log-time-invalid");
        var minutes = (int)input.Minutes;
        task.WorkedMinutes += minutes;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "time-logged", actor, e =>
        {
            e.Minutes = minutes;
            e.Text = OptionalText(input.Note, Limits.Note);
        })]);
    }

    [HttpPut("plan")]
    public async Task<TaskChangeDto> Plan(string taskId, PlanRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("plan", taskId);
        await current.RequireAsync("sprints.manage", "not-allowed");
        if (input.SprintId is not null)
        {
            var sprint = await Db.Sprints.AsNoTracking().FirstOrDefaultAsync(s => s.Id == input.SprintId)
                         ?? throw new ApiException("sprint-not-found");
            if (sprint.Status == "completed" && sprint.Id != task.SprintId) throw new ApiException("sprint-completed");
        }
        if (input.StoryPoints is { } points && (points != Math.Floor(points) || points < 0 || points > MaxStoryPoints))
            throw new ApiException("story-points-invalid");
        var storyPoints = input.StoryPoints is { } value ? (int)value : (int?)null;
        var changed = new List<string>();
        if (task.SprintId != input.SprintId) changed.Add("sprintId");
        if (task.StoryPoints != storyPoints) changed.Add("storyPoints");
        if (changed.Count == 0) return await work.UnchangedAsync(task);
        task.SprintId = input.SprintId;
        task.StoryPoints = storyPoints;
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "updated", actor, e => e.ChangedFields = TaskWorkspace.Fields(changed))]);
    }

    // ------------------------------------------------------------------ files

    [HttpPost("attachments")]
    public async Task<TaskChangeDto> AddAttachment(string taskId, AttachmentRequest input)
    {
        var (actor, task) = await work.AuthorizeAsync("attach", taskId);
        if (task.Attachments.Count >= FileChecks.MaxAttachmentsPerTask)
            throw ApiException.With("attachment-limit", "max", FileChecks.MaxAttachmentsPerTask.ToString());
        var type = input.Type ?? "";
        if (!FileChecks.Extensions.ContainsKey(type)) throw new ApiException("attachment-type");
        var parsed = FileChecks.ParseDataUrl(input.DataUrl ?? "");
        if (parsed is not { } file || file.Type != type) throw new ApiException("attachment-type");
        var bytes = file.Bytes;
        if (bytes.Length > FileChecks.MaxAttachmentBytes) throw new ApiException("attachment-too-large");
        if (bytes.Length == 0 || !FileChecks.ContentMatchesType(bytes, type)) throw new ApiException("attachment-type");
        var attachment = new TaskAttachment
        {
            Id = Ids.New("att"), TaskId = task.Id, FileName = FileChecks.AttachmentName(input.Name ?? "", type),
            ContentType = type, SizeBytes = bytes.Length, Content = bytes, UploadedById = actor.Id, UploadedAt = Now,
        };
        task.Attachments.Add(attachment);
        task.UpdatedAt = attachment.UploadedAt;
        return await work.CommitAsync(task, [work.Entry(task, "attachment-added", actor, e => e.Text = attachment.FileName)]);
    }

    [HttpDelete("attachments/{attachmentId}")]
    public async Task<TaskChangeDto> RemoveAttachment(string taskId, string attachmentId)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        var attachment = task.Attachments.FirstOrDefault(a => a.Id == attachmentId) ?? throw new ApiException("attachment-not-found");
        if (!TaskRules.CanRemoveAttachment(attachment.UploadedById, actor)) throw new ApiException("not-allowed");
        task.Attachments.Remove(attachment);
        task.UpdatedAt = Now;
        return await work.CommitAsync(task, [work.Entry(task, "attachment-removed", actor, e => e.Text = attachment.FileName)]);
    }

    /// <summary>A file's contents, as a data URL (the frontend previews pictures and downloads the rest).</summary>
    [HttpGet("attachments/{attachmentId}")]
    public async Task<AttachmentContentDto> DownloadAttachment(string taskId, string attachmentId)
    {
        var actor = work.Actor;
        var task = await work.RequireTaskAsync(taskId, actor);
        var attachment = task.Attachments.FirstOrDefault(a => a.Id == attachmentId) ?? throw new ApiException("attachment-not-found");
        return new AttachmentContentDto(attachment.FileName, attachment.ContentType,
            $"data:{attachment.ContentType};base64,{Convert.ToBase64String(attachment.Content)}");
    }

    // ------------------------------------------------------------------ subtasks

    [HttpPost("subtasks")]
    public async Task<TaskChangeDto> AddSubtasks(string taskId, SubtasksRequest input)
    {
        var (actor, parent) = await work.AuthorizeAsync("split", taskId);
        var subtasks = input.Subtasks ?? [];
        if (subtasks.Count is 0 or > MaxSubtasks) throw ApiException.With("subtasks-count", "max", MaxSubtasks.ToString());
        var defaultEstimate = (await work.SettingsAsync()).Minutes;
        var today = work.Time.Today;
        // Who a subtask may go to: whoever the parent could, as a task this Manager creates.
        var shape = new TaskItem
        {
            Id = "", Title = "", TypeId = parent.TypeId, PriorityId = parent.PriorityId, ProjectId = parent.ProjectId,
            Status = Statuses.Assigned, CreatedById = actor.Id,
        };
        var checkedInputs = new List<(List<string> People, string Title, string Description, DateOnly? DueDate, int Estimate)>();
        foreach (var item in subtasks)
        {
            var people = await work.RequireAssigneesAsync(item.AssigneeIds, shape, actor);
            DateOnly? due = parent.DueDate;
            if (item.DueDate is not null)
            {
                due = ValidDate(item.DueDate);
                if (due is { } day && day < today) throw new ApiException("due-date-past");
            }
            checkedInputs.Add((people,
                RequireText(item.Title, "title-required", Limits.Title),
                OptionalText(item.Description, Limits.Description) ?? parent.Description,
                due,
                ValidEstimate(item.EstimateMinutes ?? defaultEstimate)));
        }

        var now = Now;
        var created = new List<TaskItem>();
        var added = new List<TaskActivity>();
        foreach (var fields in checkedInputs)
        {
            var (id, number) = await work.NextTaskIdAsync();
            var subtask = new TaskItem
            {
                Id = id, Number = number, Title = fields.Title, Description = fields.Description, TypeId = parent.TypeId,
                PriorityId = parent.PriorityId, ProjectId = parent.ProjectId, DueDate = fields.DueDate,
                DueTime = fields.DueDate is null ? null : parent.DueTime, Location = parent.Location,
                Status = Statuses.Assigned, CreatedById = actor.Id,
                EstimateMinutes = fields.Estimate, RequirementId = parent.RequirementId, SprintId = parent.SprintId,
                ParentId = parent.Id, CreatedAt = now, UpdatedAt = now, Phase = parent.Phase,
                Tags = parent.Tags.Select(t => new TaskTag { TaskId = id, Tag = t.Tag, SortOrder = t.SortOrder }).ToList(),
            };
            foreach (var userId in fields.People) work.AddAssignee(subtask, userId, actor);
            Db.Tasks.Add(subtask);
            created.Add(subtask);
            added.Add(work.Entry(subtask, "created", actor));
            added.Add(work.Entry(subtask, "approved", actor, e => e.SetAssignees(fields.People)));
            added.Add(work.Entry(parent, "subtask-added", actor, e => e.RelatedTaskId = subtask.Id));
        }
        parent.UpdatedAt = now;
        return await work.CommitAsync(parent, added, created);
    }
}
