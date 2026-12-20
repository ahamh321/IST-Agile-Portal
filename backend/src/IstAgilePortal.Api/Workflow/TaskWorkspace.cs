using System.Text.Json;
using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Email;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Workflow;

/// <summary>What a task command changed: the task, the timeline entries it added, and any other tasks.</summary>
public sealed record TaskChangeDto(TaskDto Task, IReadOnlyList<TaskActivityDto> Added, IReadOnlyList<TaskDto> Others);

/// <summary>
/// Everything the task commands share, per request: finding a task the user may see, checking an
/// action against the workflow, the teams, the timeline entries and their notifications. The
/// backend's TaskAccess + TaskJournal + Notifier (frontend/src/app/core/data/mock/).
/// </summary>
public sealed class TaskWorkspace(PortalDbContext db, CurrentUser current, PortalTime time, EmailQueue emails)
{
    private List<User>? users;
    private Dictionary<string, TaskType>? types;
    private readonly Dictionary<string, Project?> projects = [];
    private DateTime lastEntryAt;

    public PortalDbContext Db => db;
    public PortalTime Time => time;
    public User Actor => current.Actor;

    // ------------------------------------------------------------------ reference data

    /// <summary>Everyone, deactivated people too (not tracked).</summary>
    public async Task<List<User>> UsersAsync() =>
        users ??= await db.Users.AsNoTracking().ToListAsync();

    public async Task<User?> UserAsync(string? id) =>
        id is null ? null : (await UsersAsync()).FirstOrDefault(u => u.Id == id);

    public async Task<TaskType?> TypeAsync(string typeId)
    {
        types ??= await db.TaskTypes.AsNoTracking().ToDictionaryAsync(t => t.Id);
        return types.GetValueOrDefault(typeId);
    }

    /// <summary>Who does tasks of this type: 'engineer' (tasks.work) unless it says 'tech-support' (trips.work).</summary>
    public async Task<string> DoneByAsync(string typeId) => (await TypeAsync(typeId))?.DoneBy ?? Roles.DoneByWorkers;

    public async Task<Project?> ProjectAsync(string? projectId)
    {
        if (projectId is null) return null;
        if (projects.TryGetValue(projectId, out var cached)) return cached;
        var project = await db.Projects.AsNoTracking().Include(p => p.Members).FirstOrDefaultAsync(p => p.Id == projectId);
        projects[projectId] = project;
        return project;
    }

    public async Task<IReadOnlySet<string>?> TeamAsync(string? projectId) =>
        (await ProjectAsync(projectId))?.Members.Select(m => m.UserId).ToHashSet();

    public async Task<(int Minutes, string PriorityId, IReadOnlyCollection<int> Days, TimeOnly Start, TimeOnly End)> SettingsAsync()
    {
        var settings = await db.PortalSettings.AsNoTracking().SingleAsync();
        var days = await db.WorkDays.AsNoTracking().Select(d => (int)d.DayOfWeek).ToListAsync();
        return (settings.DefaultEstimateMinutes, settings.DefaultPriorityId, days, settings.WorkStart, settings.WorkEnd);
    }

    // ------------------------------------------------------------------ tasks

    /// <summary>Tasks with everything the frontend's Task holds (tracked).</summary>
    public IQueryable<TaskItem> Tasks => db.Tasks
        .Include(t => t.Request).Include(t => t.Assignees).Include(t => t.Tags).Include(t => t.Checklist).Include(t => t.Links)
        .Include(t => t.Watchers).Include(t => t.Attachments)
        .AsSplitQuery();

    /// <summary>A task the signed-in user may see; any other is "not found", deleted ones too.</summary>
    public async Task<TaskItem> RequireTaskAsync(string taskId, User actor)
    {
        var task = await Tasks.FirstOrDefaultAsync(t => t.Id == taskId && t.DeletedAt == null);
        if (task is null || !TaskRules.CanSee(task, actor, await TeamAsync(task.ProjectId)))
            throw ApiException.With("task-not-found", "id", taskId);
        return task;
    }

    public Task<List<TaskActivity>> ActivityOfAsync(string taskId) =>
        db.TaskActivities.Include(a => a.Mentions).Include(a => a.Assignees).Where(a => a.TaskId == taskId).OrderBy(a => a.At).ToListAsync();

    public async Task<List<string>> ActionsAsync(TaskItem task, User actor)
    {
        var open = TaskRules.OpenQuestions(await ActivityOfAsync(task.Id)).Count > 0;
        return TaskRules.AvailableActions(task, actor, open, await TeamAsync(task.ProjectId));
    }

    /// <summary>The signed-in user and the task, if the workflow allows them <paramref name="action"/> now.</summary>
    public async Task<(User Actor, TaskItem Task)> AuthorizeAsync(string action, string taskId)
    {
        var actor = Actor;
        var task = await RequireTaskAsync(taskId, actor);
        if (!(await ActionsAsync(task, actor)).Contains(action)) throw new ApiException("not-allowed");
        return (actor, task);
    }

    /// <summary>
    /// An active person whose role does the type (tasks.work, or trips.work for trips), or
    /// "engineer-required"/"tech-support-required".
    /// </summary>
    public async Task<User> RequirePersonAsync(string? userId, string typeId)
    {
        var doneBy = await DoneByAsync(typeId);
        var person = (await UsersAsync()).FirstOrDefault(u => u.Id == userId && u.IsActive && TaskRules.DoesType(u, doneBy));
        return person ?? throw new ApiException(doneBy == Roles.DoneByTrips ? "tech-support-required" : "engineer-required");
    }

    public async Task<bool> IsAssignableAsync(User person, string typeId, string projectId, string? createdById, User actor) =>
        TaskRules.CanAssign(person, await DoneByAsync(typeId), await TeamAsync(projectId), createdById, actor);

    public async Task RequireAssignableAsync(User person, string typeId, string projectId, string? createdById, User actor)
    {
        if (!await IsAssignableAsync(person, typeId, projectId, createdById, actor))
            throw ApiException.With("assignee-not-on-team", ("name", person.Name), ("project", (await ProjectAsync(projectId))?.Name ?? ""));
    }

    /// <summary>A new task id from the TaskNumbers sequence: numbers are never given twice.</summary>
    public async Task<(string Id, int Number)> NextTaskIdAsync()
    {
        var number = await db.NextTaskNumberAsync();
        return ($"IST-{number}", number);
    }

    /// <summary>The person's task in progress (any task they're on), other than <paramref name="exceptId"/>.</summary>
    public Task<TaskItem?> TaskInProgressAsync(string userId, string exceptId) =>
        Tasks.FirstOrDefaultAsync(t => t.Id != exceptId && t.Assignees.Any(a => a.UserId == userId) &&
                                       t.Status == Statuses.InProgress && t.DeletedAt == null);

    /// <summary>
    /// The first other task in progress of anyone on <paramref name="task"/> (the actor first, if
    /// they're on it), with whose it is.
    /// </summary>
    public async Task<TaskItem?> BusyTaskOfPeopleAsync(TaskItem task, string? first = null)
    {
        var people = task.AssigneeIds();
        if (first is not null && people.Remove(first)) people.Insert(0, first);
        foreach (var userId in people)
            if (await TaskInProgressAsync(userId, task.Id) is { } busy) return busy;
        return null;
    }

    /// <summary>
    /// The people a task is given (approving, creating, subtasks, reassigning, adding people):
    /// duplicates dropped, order kept; at least one and at most TaskRules.MaxAssignees. Everyone
    /// not already on the task must be able to have it (see RequirePersonAsync and
    /// RequireAssignableAsync); those already on it aren't checked again.
    /// </summary>
    public async Task<List<string>> RequireAssigneesAsync(IEnumerable<string?>? ids, TaskItem task, User actor)
    {
        var list = (ids ?? []).Where(id => !string.IsNullOrEmpty(id)).Select(id => id!).Distinct().ToList();
        if (list.Count == 0) throw new ApiException("assignee-required");
        if (list.Count > TaskRules.MaxAssignees)
            throw ApiException.With("too-many-assignees", "max", TaskRules.MaxAssignees.ToString());
        foreach (var id in list.Where(id => !task.HasAssignee(id)))
        {
            var person = await RequirePersonAsync(id, task.TypeId);
            await RequireAssignableAsync(person, task.TypeId, task.ProjectId, task.CreatedById, actor);
        }
        return list;
    }

    /// <summary>Puts someone on the task (not confirmed yet).</summary>
    public void AddAssignee(TaskItem task, string userId, User actor) =>
        task.Assignees.Add(new TaskAssignee
        {
            TaskId = task.Id, UserId = userId, AddedAt = time.UtcNow, AddedById = actor.Id,
            Seq = task.Assignees.Count == 0 ? 1 : task.Assignees.Max(a => a.Seq) + 1,
        });

    /// <summary>Stops the countdown, adding the working time since it started.</summary>
    public async Task StopTimerAsync(TaskItem task)
    {
        if (task.WorkStartedAt is not { } started) return;
        var (_, _, days, start, end) = await SettingsAsync();
        task.WorkedMinutes += (int)Math.Round(time.WorkingMinutesBetween(started, time.UtcNow, days, start, end));
        task.WorkStartedAt = null;
    }

    // ------------------------------------------------------------------ the timeline

    /// <summary>A new timeline entry (not yet added). Entries made in one request keep their order.</summary>
    public TaskActivity Entry(TaskItem task, string type, User actor, Action<TaskActivity>? fill = null)
    {
        var at = time.UtcNow;
        if (at <= lastEntryAt) at = lastEntryAt.AddMilliseconds(1);
        lastEntryAt = at;
        var entry = new TaskActivity { Id = Ids.New("act"), TaskId = task.Id, Type = type, ActorId = actor.Id, At = at };
        fill?.Invoke(entry);
        return entry;
    }

    public static string Fields(IEnumerable<string> names) => JsonSerializer.Serialize(names);

    /// <summary>
    /// Saves the entries with their notifications (and emails), in one save: the frontend's TaskJournal.commit.
    /// </summary>
    public async Task<TaskChangeDto> CommitAsync(TaskItem task, IReadOnlyList<TaskActivity> added, IReadOnlyList<TaskItem>? others = null)
    {
        others ??= [];
        db.TaskActivities.AddRange(added);
        var everyone = await UsersAsync();
        foreach (var entry in added)
        {
            var subject = entry.TaskId == task.Id ? task
                : others.FirstOrDefault(t => t.Id == entry.TaskId)
                  ?? await Tasks.FirstOrDefaultAsync(t => t.Id == entry.TaskId);
            if (subject is null) continue;
            string? questionAuthor = null;
            if (entry.Type == "answer")
            {
                questionAuthor = await db.TaskActivities.Where(a => a.Id == entry.QuestionId).Select(a => a.ActorId).FirstOrDefaultAsync();
            }
            var mentions = entry.Mentions.Select(m => m.UserId).ToList();
            var team = await TeamAsync(subject.ProjectId);
            var drafts = NotificationRules.For(entry, subject, everyone, mentions, questionAuthor, team);
            await NotifyAsync(drafts, "task", subject.Id, subject.Title, entry.ActorId);
            // The emails go with the same save: someone given the task, or a task done.
            await emails.TaskEventAsync(entry, subject, drafts, everyone);
        }
        await db.SaveChangesAsync();
        return await ChangeAsync(task, added, others);
    }

    /// <summary>Saves a change that adds no timeline entry (or edits existing ones).</summary>
    public async Task<TaskChangeDto> SaveAsync(TaskItem task, IReadOnlyList<TaskActivity>? changed = null)
    {
        await db.SaveChangesAsync();
        return await ChangeAsync(task, changed ?? [], []);
    }

    public Task<TaskChangeDto> UnchangedAsync(TaskItem task) => ChangeAsync(task, [], []);

    private async Task<TaskChangeDto> ChangeAsync(TaskItem task, IReadOnlyList<TaskActivity> added, IReadOnlyList<TaskItem> others)
    {
        var followed = new[] { task }.Concat(others).Select(t => t.FollowUpOfId).OfType<string>().ToList();
        var deleted = (await db.Tasks.AsNoTracking().Where(t => followed.Contains(t.Id) && t.DeletedAt != null)
            .Select(t => t.Id).ToListAsync()).ToHashSet();
        return new TaskChangeDto(task.ToDto(deleted), added.Select(a => a.ToDto()).ToList(),
            others.Select(t => t.ToDto(deleted)).ToList());
    }

    /// <summary>
    /// Adds notifications (saved with the next save). Deactivated people get none. A null actor is
    /// the system (reminders).
    /// </summary>
    public async Task NotifyAsync(IEnumerable<NotificationDraft> drafts, string subject, string subjectId, string title, string? actorId)
    {
        var everyone = await UsersAsync();
        var at = time.UtcNow;
        foreach (var draft in drafts)
        {
            if (!everyone.Any(u => u.Id == draft.UserId && u.IsActive)) continue;
            db.Notifications.Add(new Notification
            {
                Id = Ids.New("n"),
                UserId = draft.UserId,
                Type = draft.Type,
                Subject = subject,
                SubjectId = subjectId,
                SubjectTitle = title.Length > 200 ? title[..200] : title,
                ActorId = string.IsNullOrEmpty(actorId) ? null : actorId,
                AssigneeId = draft.AssigneeId,
                Text = draft.Text,
                At = at,
            });
        }
    }

    /// <summary>The people mentioned in a comment: active, and able to see the task.</summary>
    public async Task<List<string>> ValidMentionsAsync(TaskItem task, IEnumerable<string>? ids)
    {
        var unique = (ids ?? []).Distinct().ToList();
        var team = await TeamAsync(task.ProjectId);
        foreach (var id in unique)
        {
            var user = await UserAsync(id);
            if (user is null || !user.IsActive || !TaskRules.CanSee(task, user, team)) throw new ApiException("mention-invalid");
        }
        return unique;
    }
}
