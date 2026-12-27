using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Controllers;

public sealed record MarkReadRequest(IReadOnlyList<string>? Ids, bool All = false);

/// <summary>Loading the portal's data, and the signed-in user's notifications.</summary>
[ApiController]
[Route("api")]
[Authorize]
public sealed class DataController(PortalDbContext db, CurrentUser current, TimeProvider clock, TaskWorkspace work, DataScope dataScope) : ControllerBase
{
    /// <summary>
    /// What the signed-in user may see: their data scope (<see cref="DataScope"/>: everything for
    /// people who manage tasks, otherwise what is related to them, deactivated and archived entries
    /// included, since their names stay on tasks), their own tasks and their projects' tasks, the
    /// portal's configuration, and only their own notifications. Anything else doesn't exist for them.
    /// </summary>
    [HttpGet("data")]
    public async Task<PortalDataDto> LoadAll()
    {
        var viewer = current.Actor;
        var manager = Roles.CanManage(viewer);
        await SendDueRemindersAsync(viewer);

        var users = await db.Users.AsNoTracking().OrderBy(u => u.Name).ToListAsync();
        var projects = await db.Projects.AsNoTracking().Include(p => p.Systems).Include(p => p.Members)
            .Include(p => p.Phase).Include(p => p.PhaseLinks).ThenInclude(l => l.Phase).Include(p => p.Programmes)
            .Include(p => p.Related).AsSplitQuery().OrderBy(p => p.Name).ToListAsync();
        var myProjectIds = projects.Where(p => p.Members.Any(m => m.UserId == viewer.Id)).Select(p => p.Id).ToHashSet();

        var visibleTasks = db.Tasks.AsNoTracking().Where(t => t.DeletedAt == null);
        if (!manager)
        {
            var related = DataScope.RelatedTaskIds(db, viewer.Id, myProjectIds);
            visibleTasks = visibleTasks.Where(t => related.Contains(t.Id));
        }
        var tasks = await visibleTasks
            .Include(t => t.Request).Include(t => t.Assignees).Include(t => t.Tags).Include(t => t.Checklist).Include(t => t.Links)
            .Include(t => t.Watchers)
            .AsSplitQuery().OrderBy(t => t.Number).ToListAsync();
        // The visible tasks' ids as a subquery: SQL Server filters with a join, rather than receiving
        // every id as a parameter (thousands for a Manager, 1.9 s at 10,000 tasks in the audit).
        var visibleIds = visibleTasks.Select(t => t.Id);
        // Attachment contents are fetched one at a time (downloadAttachment), never with the list.
        var files = await db.TaskAttachments.AsNoTracking().Where(a => visibleIds.Contains(a.TaskId))
            .Select(a => new TaskAttachment
            {
                Id = a.Id, TaskId = a.TaskId, FileName = a.FileName, ContentType = a.ContentType, SizeBytes = a.SizeBytes,
                UploadedById = a.UploadedById, UploadedAt = a.UploadedAt,
            }).ToListAsync();
        var filesByTask = files.ToLookup(f => f.TaskId);
        foreach (var task in tasks) task.Attachments = filesByTask[task.Id].ToList();
        var deletedIds = (await db.Tasks.AsNoTracking().Where(t => t.DeletedAt != null).Select(t => t.Id).ToListAsync()).ToHashSet();

        var activity = await db.TaskActivities.AsNoTracking().Include(a => a.Mentions).Include(a => a.Assignees)
            .Where(a => visibleIds.Contains(a.TaskId)).OrderBy(a => a.At).AsSplitQuery().ToListAsync();

        var roles = await db.Roles.AsNoTracking().OrderBy(r => r.NameEn).ToListAsync();
        var scope = await dataScope.GetAsync();
        bool In(HashSet<string> list, string id) => scope.Sees(list, id);
        // Who has individual permissions is for the people who manage people or roles only.
        var seesAccess = await current.CanAsync(PermissionCodes.MasterDataManage) ||
                         await current.CanAsync(PermissionCodes.RbacManage);
        var updates = await db.DailyUpdates.AsNoTracking()
            .OrderByDescending(u => u.UpdateDate).ThenByDescending(u => u.UpdatedAt).ToListAsync();
        updates = updates.Where(u => In(scope.DailyUpdates, u.Id)).ToList();

        var settings = await db.PortalSettings.AsNoTracking().SingleAsync();
        var workDays = await db.WorkDays.AsNoTracking().ToListAsync();

        return new PortalDataDto(
            users.Where(u => In(scope.Users, u.Id)).Select(u => u.ToDto(seesAccess)).ToList(),
            (await db.Products.AsNoTracking().OrderBy(p => p.Name).ToListAsync()).Where(p => In(scope.Products, p.Id)).Select(p => p.ToDto()).ToList(),
            projects.Where(p => In(scope.Projects, p.Id) || scope.PickProjects.Contains(p.Id))
                .Select(p =>
                {
                    // Offered for new tasks only: nothing about their team.
                    if (!In(scope.Projects, p.Id)) p.Members = [];
                    // Related projects: only those this person sees.
                    p.Related = In(scope.Projects, p.Id) ? p.Related.Where(r => In(scope.Projects, r.RelatedProjectId)).ToList() : [];
                    if (p.CreatedFromId is { } from && !In(scope.Projects, from)) p.CreatedFromId = null;
                    return p.ToDto();
                }).ToList(),
            (await db.Clients.AsNoTracking().OrderBy(c => c.Name).ToListAsync()).Where(c => In(scope.Clients, c.Id)).Select(c => c.ToDto()).ToList(),
            (await db.TaskTypes.AsNoTracking().OrderBy(t => t.Name).ToListAsync()).Select(t => t.ToDto()).ToList(),
            (await db.Priorities.AsNoTracking().OrderByDescending(p => p.Level).ToListAsync()).Select(p => p.ToDto()).ToList(),
            settings.ToDto(workDays),
            await db.ProjectPhases.AsNoTracking().OrderBy(p => p.SortOrder).Select(p => p.Name).ToListAsync(),
            tasks.Select(t => t.ToDto(deletedIds)).ToList(),
            activity.Select(a => a.ToDto()).ToList(),
            (await db.Notifications.AsNoTracking().Where(n => n.UserId == viewer.Id).OrderByDescending(n => n.At).ToListAsync())
                .Select(n => n.ToDto()).ToList(),
            (await db.Sops.AsNoTracking().Include(s => s.Steps).Include(s => s.Revisions).AsSplitQuery().OrderByDescending(s => s.CreatedAt).ToListAsync())
                .Where(s => In(scope.Sops, s.Id)).Select(s => s.ToDto()).ToList(),
            (await db.Meetings.AsNoTracking().Include(m => m.Attendees).OrderBy(m => m.MeetingDate).ThenBy(m => m.MeetingTime).ToListAsync())
                .Where(m => In(scope.Meetings, m.Id)).Select(m => m.ToDto()).ToList(),
            (await db.Requirements.AsNoTracking().OrderByDescending(r => r.CreatedAt).ToListAsync()).Where(r => In(scope.Requirements, r.Id)).Select(r => r.ToDto()).ToList(),
            (await db.ProjectDelays.AsNoTracking().OrderByDescending(d => d.CreatedAt).ToListAsync()).Where(d => In(scope.Delays, d.Id)).Select(d => d.ToDto()).ToList(),
            (await db.Sprints.AsNoTracking().OrderByDescending(s => s.StartDate).ToListAsync()).Select(s => s.ToDto()).ToList(),
            updates.Select(u => u.ToDto()).ToList(),
            roles.ToDictionary(r => r.Code, r => db.PermissionsOf(r.Code)),
            (await db.ProjectLookups.AsNoTracking().OrderBy(l => l.Kind).ThenBy(l => l.Name).ToListAsync())
                .Select(l => l.ToDto()).ToList(),
            roles.Select(r => r.ToDto()).ToList());
    }

    /// <summary>
    /// Due-soon and overdue reminders for the signed-in assignee, sent when they load the data:
    /// once per task, type and due date (the date is the notification's text).
    /// </summary>
    private async Task SendDueRemindersAsync(User viewer)
    {
        var today = work.Time.Today;
        var tomorrow = today.AddDays(1);
        var due = await db.Tasks.AsNoTracking()
            .Where(t => t.DeletedAt == null && t.Assignees.Any(a => a.UserId == viewer.Id) && t.DueDate != null && t.DueDate <= tomorrow &&
                        (t.Status == Statuses.Assigned || t.Status == Statuses.InProgress || t.Status == Statuses.OnHold))
            .Select(t => new { t.Id, t.Title, DueDate = t.DueDate!.Value }).ToListAsync();
        if (due.Count == 0) return;
        var ids = due.Select(t => t.Id).ToList();
        var sent = await db.Notifications.AsNoTracking()
            .Where(n => n.UserId == viewer.Id && ids.Contains(n.SubjectId) && (n.Type == "task-overdue" || n.Type == "task-due-soon"))
            .Select(n => new { n.Type, n.SubjectId, n.Text }).ToListAsync();
        var added = false;
        foreach (var task in due)
        {
            var type = task.DueDate < today ? "task-overdue" : "task-due-soon";
            var day = Map.Day(task.DueDate);
            if (sent.Any(n => n.Type == type && n.SubjectId == task.Id && n.Text == day)) continue;
            await work.NotifyAsync([new NotificationDraft(viewer.Id, type, Text: day)], "task", task.Id, task.Title, null);
            added = true;
        }
        if (added) await db.SaveChangesAsync();
    }

    [HttpPost("notifications/read")]
    public async Task<NoContentResult> MarkRead(MarkReadRequest request)
    {
        var viewer = current.Actor;
        var now = clock.GetUtcNow().UtcDateTime;
        var ids = request.Ids ?? [];
        await db.Notifications
            .Where(n => n.UserId == viewer.Id && n.ReadAt == null && (request.All || ids.Contains(n.Id)))
            .ExecuteUpdateAsync(set => set.SetProperty(n => n.ReadAt, now));
        return NoContent();
    }
}
