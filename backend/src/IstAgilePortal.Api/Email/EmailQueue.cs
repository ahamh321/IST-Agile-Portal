using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Workflow;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Email;

/// <summary>
/// Puts emails in the outbox, saved with the change that caused them (the caller's next save):
/// - someone is given a task: "task-assigned", and their reminder is due one working day later;
/// - a task is done: "task-thanks" to everyone on it;
/// - a project is marked complete: "project-thanks" to everyone related to it.
/// The reminders and Manager alerts come from EmailJobs. Nothing is queued with email off, and
/// deactivated people get nothing.
/// </summary>
public sealed class EmailQueue(PortalDbContext db, IOptions<EmailOptions> options, PortalTime time)
{
    private readonly HashSet<(string Kind, string UserId, string About)> queued = [];

    public bool Enabled => options.Value.Enabled;

    /// <summary>A task timeline entry's emails, from the notifications it gives (TaskWorkspace.CommitAsync).</summary>
    public async Task TaskEventAsync(TaskActivity entry, TaskItem task, IReadOnlyList<NotificationDraft> drafts, IReadOnlyList<User> users)
    {
        if (!Enabled) return;
        var given = drafts.Where(d => d.Type == "task-assigned").Select(d => d.UserId).ToList();
        if (given.Count == 0 && entry.Type != "completed") return;
        var facts = await FactsAsync(task);
        if (given.Count > 0)
        {
            var by = users.FirstOrDefault(u => u.Id == entry.ActorId)?.Name;
            var remindAt = await OneWorkingDayAfterAsync(time.UtcNow);
            foreach (var person in Active(users, given))
            {
                // Their reminder clock starts now (again, if they were given it once before).
                if (task.Assignees.FirstOrDefault(a => a.UserId == person.Id) is { ConfirmedAt: null } row)
                {
                    row.NextReminderAt = remindAt;
                    row.ReminderStage = 0;
                }
                Add(person, "task-assigned", EmailTemplates.Assigned(person.Name, facts, by), task.Id, null);
            }
        }
        if (entry.Type == "completed")
            foreach (var person in Active(users, task.AssigneeIds()))
                Add(person, "task-thanks", EmailTemplates.TaskThanks(person.Name, facts), task.Id, null);
    }

    /// <summary>
    /// A project marked complete: a thank-you to its team and to everyone who had a task on it,
    /// but not to whoever marked it.
    /// </summary>
    public async Task ProjectCompletedAsync(Project project, User actor)
    {
        if (!Enabled) return;
        var team = await db.ProjectMembers.Where(m => m.ProjectId == project.Id).Select(m => m.UserId).ToListAsync();
        var workers = await db.TaskAssignees
            .Where(a => db.Tasks.Any(t => t.Id == a.TaskId && t.ProjectId == project.Id && t.DeletedAt == null))
            .Select(a => a.UserId).Distinct().ToListAsync();
        var ids = team.Concat(workers).Distinct().Where(id => id != actor.Id).ToList();
        var people = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive).ToListAsync();
        var url = Link("projects", project.Id);
        foreach (var person in people.OrderBy(u => u.Name))
            Add(person, "project-thanks", EmailTemplates.ProjectThanks(person.Name, project.Name, url), null, project.Id);
    }

    /// <summary>An email in the outbox (saved with the next save). At most one of a kind per person and subject per request.</summary>
    public void Add(User to, string kind, EmailContent content, string? taskId, string? projectId)
    {
        if (!queued.Add((kind, to.Id, taskId ?? projectId ?? ""))) return;
        var now = time.UtcNow;
        db.EmailOutbox.Add(new OutboxEmail
        {
            Kind = kind, ToUserId = to.Id, ToEmail = to.Email, Subject = content.Subject, BodyHtml = content.Html,
            BodyText = content.Text, TaskId = taskId, ProjectId = projectId, CreatedAt = now, NextAttemptAt = now,
        });
    }

    /// <summary>The time one working day (the schedule's length of a day) after <paramref name="fromUtc"/>.</summary>
    public async Task<DateTime> OneWorkingDayAfterAsync(DateTime fromUtc)
    {
        var settings = await db.PortalSettings.AsNoTracking().SingleAsync();
        var days = await db.WorkDays.AsNoTracking().Select(d => (int)d.DayOfWeek).ToListAsync();
        var length = settings.WorkEnd > settings.WorkStart ? (settings.WorkEnd - settings.WorkStart).TotalMinutes : 24 * 60;
        return time.AddWorkingMinutes(fromUtc, length, days, settings.WorkStart, settings.WorkEnd);
    }

    public async Task<TaskFacts> FactsAsync(TaskItem task)
    {
        var project = await db.Projects.AsNoTracking().Where(p => p.Id == task.ProjectId).Select(p => p.Name).FirstOrDefaultAsync();
        return new TaskFacts(task.Id, task.Title, project ?? "", task.DueDate, Link("tasks", task.Id));
    }

    public string Link(string page, string id) => $"{options.Value.SiteUrl.TrimEnd('/')}/{page}/{Uri.EscapeDataString(id)}";

    private static IEnumerable<User> Active(IReadOnlyList<User> users, IEnumerable<string> ids) =>
        ids.Distinct().Select(id => users.FirstOrDefault(u => u.Id == id)).OfType<User>().Where(u => u.IsActive);
}
