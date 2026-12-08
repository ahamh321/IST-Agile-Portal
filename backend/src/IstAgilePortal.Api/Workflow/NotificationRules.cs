using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Security;

namespace IstAgilePortal.Api.Workflow;

/// <summary>One notification to send: who gets it, and what it says.</summary>
public sealed record NotificationDraft(string UserId, string Type, string? AssigneeId = null, string? Text = null);

/// <summary>
/// Who is notified of what: a port of the frontend's notifications.ts. The person who acted is
/// never notified, and each person gets at most one notification per event.
/// </summary>
public static class NotificationRules
{
    private static readonly Dictionary<string, string> Watched = new()
    {
        ["comment"] = "comment-added",
        ["updated"] = "task-updated",
        ["completed"] = "task-completed",
        ["paused"] = "task-on-hold",
        ["hold-approved"] = "task-on-hold",
        ["resumed"] = "task-resumed",
        ["resume-approved"] = "task-resumed",
    };

    public static List<string> Managers(IEnumerable<User> users) =>
        users.Where(u => Roles.CanManage(u.RoleCode)).Select(u => u.Id).ToList();

    /// <param name="mentionIds">The entry's mentions (comments).</param>
    /// <param name="questionAuthor">For an answer: who asked the question.</param>
    public static List<NotificationDraft> For(
        TaskActivity entry, TaskItem task, IReadOnlyList<User> users, IReadOnlyCollection<string> mentionIds,
        string? questionAuthor)
    {
        var drafts = new List<NotificationDraft>();
        var admins = Managers(users);
        var creator = task.CreatedById;

        void Add(IEnumerable<string?> recipients, string type, string? assigneeId = null, string? text = null)
        {
            foreach (var userId in recipients)
            {
                if (string.IsNullOrEmpty(userId) || userId == entry.ActorId) continue;
                if (drafts.Any(d => d.UserId == userId)) continue;
                drafts.Add(new NotificationDraft(userId, type, assigneeId, text));
            }
        }

        switch (entry.Type)
        {
            case "created":
                if (entry.RelatedTaskId is not null)
                {
                    if (task.AssigneeId is not null) Add([task.AssigneeId], "task-assigned");
                    else Add(admins, "task-submitted");
                    break;
                }
                if (users.FirstOrDefault(u => u.Id == creator)?.RoleCode == Roles.TechSupport)
                    Add(admins, "task-submitted");
                break;
            case "approved":
                Add([entry.AssigneeId], "task-assigned");
                Add([creator], "task-approved", entry.AssigneeId);
                break;
            case "rejected":
                Add([creator], "task-rejected", text: entry.Text);
                break;
            case "reassigned":
                Add([entry.AssigneeId], "task-assigned");
                Add([entry.PreviousAssigneeId], "task-unassigned", entry.AssigneeId);
                break;
            case "confirmed":
                if (task.Status == Statuses.InProgress) Add([creator], "task-confirmed");
                break;
            case "question":
                Add([creator, .. admins], "question-asked", text: entry.Text);
                break;
            case "answer":
                Add([questionAuthor], "question-answered", text: entry.Text);
                break;
            case "completed":
                Add([creator], "your-task-completed");
                Add(admins, "task-completed");
                break;
            case "comment":
                Add(mentionIds, "mentioned", text: entry.Text);
                Add([creator, task.AssigneeId], "comment-added", text: entry.Text);
                break;
            case "updated":
                Add([task.AssigneeId], "task-updated");
                break;
            case "hold-requested":
                Add(admins, "hold-requested", text: entry.Text);
                break;
            case "resume-requested":
                Add(admins, "resume-requested");
                break;
            case "request-declined":
                Add([task.AssigneeId], "request-declined", text: entry.Text);
                break;
            case "paused":
            case "hold-approved":
                if (entry.RelatedTaskId is null) Add([task.AssigneeId, creator], "task-on-hold", text: entry.Text);
                break;
            case "resumed":
            case "resume-approved":
                Add([task.AssigneeId, creator], "task-resumed");
                break;
            case "subtask-added":
                Add([task.AssigneeId], "subtask-added");
                break;
            case "subtask-completed":
                Add([task.AssigneeId, creator], "subtask-completed");
                break;
        }
        if (Watched.TryGetValue(entry.Type, out var forWatchers) && !(entry.Type == "paused" && entry.RelatedTaskId is not null))
            Add(task.Watchers.Select(w => w.UserId), forWatchers, text: entry.Text);
        return drafts;
    }

    public static List<NotificationDraft> Deletion(TaskItem task, string actorId) =>
        new[] { task.CreatedById, task.AssigneeId }.Distinct()
            .Where(id => id is not null && id != actorId)
            .Select(id => new NotificationDraft(id!, "task-deleted")).ToList();

    public static List<NotificationDraft> Meeting(bool cancelled, IEnumerable<string> attendees, IReadOnlyCollection<string> before, string actorId) =>
        attendees.Where(id => id != actorId)
            .Select(id => new NotificationDraft(id,
                cancelled ? "meeting-cancelled" : before.Contains(id) ? "meeting-updated" : "meeting-invited"))
            .ToList();

    public static List<NotificationDraft> Sop(string sopEvent, Sop sop, IEnumerable<User> users, string actorId)
    {
        var recipients = sopEvent == "submitted" ? Managers(users) : [sop.CreatedById];
        var type = sopEvent switch { "submitted" => "sop-submitted", "approved" => "sop-approved", _ => "sop-rejected" };
        return recipients.Where(id => id != actorId)
            .Select(id => new NotificationDraft(id, type, Text: sopEvent == "rejected" ? sop.RejectionReason : null))
            .ToList();
    }

    public static List<NotificationDraft> Delay(IEnumerable<string> teamIds, string reason, IEnumerable<User> users, string actorId) =>
        teamIds.Concat(Managers(users)).Distinct().Where(id => id != actorId)
            .Select(id => new NotificationDraft(id, "delay-recorded", Text: reason)).ToList();

    public static List<NotificationDraft> DailyUpdate(DailyUpdate update, IEnumerable<string>? teamIds, string actorId)
    {
        var type = update.UserId is not null ? "daily-update-for-you" : "team-daily-update";
        var recipients = update.UserId is not null ? [update.UserId] : teamIds ?? [];
        return recipients.Distinct().Where(id => id != actorId)
            .Select(id => new NotificationDraft(id, type, Text: update.Done)).ToList();
    }
}
