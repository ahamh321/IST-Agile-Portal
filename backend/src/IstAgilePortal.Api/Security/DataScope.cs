using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Security;

/// <summary>The ids someone sees in each list; <see cref="All"/> when they see everything.</summary>
public sealed class ScopeSets
{
    public bool All { get; init; }
    public HashSet<string> Users { get; init; } = [];
    public HashSet<string> Projects { get; init; } = [];
    /// <summary>Other active projects, offered only for new tasks (to people who create tasks), without their team.</summary>
    public HashSet<string> PickProjects { get; init; } = [];
    public HashSet<string> Clients { get; init; } = [];
    public HashSet<string> Products { get; init; } = [];
    public HashSet<string> Meetings { get; init; } = [];
    public HashSet<string> Sops { get; init; } = [];
    public HashSet<string> Requirements { get; init; } = [];
    public HashSet<string> Delays { get; init; } = [];
    public HashSet<string> DailyUpdates { get; init; } = [];

    /// <summary>Whether <paramref name="id"/> is in <paramref name="list"/> (always, when they see everything).</summary>
    public bool Sees(HashSet<string> list, string? id) => All || (id is not null && list.Contains(id));
}

/// <summary>
/// Which of the company's data the signed-in user sees: the port of the frontend's
/// <c>data-scope.ts</c> (<c>dataScope()</c>); change them together.
///
/// People who manage tasks (<c>tasks.manage</c>: the Managers and the Admins) see everything.
/// Everyone else, whatever pages they may open, sees only what is related to them: their tasks and
/// their projects' tasks, those projects (and parents), their main clients and products, the people
/// on those teams and everyone named on what they see, their meetings, their projects' SOPs,
/// requirements and delays (and those they wrote), and their daily updates (with
/// <c>dailyUpdates.team</c>, also those about the people and teams they see). People who create
/// tasks may file one on any active project, so the other active projects come too
/// (<see cref="ScopeSets.PickProjects"/>), without their teams. Holders of
/// <c>masterData.manage</c> also see what isn't linked to anyone yet. Anything else is "not found".
/// Computed once per request.
/// </summary>
public sealed class DataScope(PortalDbContext db, CurrentUser current)
{
    /// <summary>
    /// The ids of the tasks a person sees without tasks.manage: those they're on, those they created and their
    /// projects' tasks. A UNION rather than an OR: with the OR, SQL Server checked TaskAssignees once per task
    /// in the database (11,000 reads at 10,000 tasks, against 1,500), which saturated it under load.
    /// Deleted tasks aren't left out here: callers add DeletedAt == null.
    /// </summary>
    public static IQueryable<string> RelatedTaskIds(PortalDbContext db, string me, IReadOnlyCollection<string> mine) =>
        db.TaskAssignees.Where(a => a.UserId == me).Select(a => a.TaskId)
            .Union(db.Tasks.Where(t => t.CreatedById == me).Select(t => t.Id))
            .Union(db.Tasks.Where(t => mine.Contains(t.ProjectId)).Select(t => t.Id));

    private ScopeSets? sets;

    public static bool SeesAll(User user) => user.IsActive && Roles.CanManage(user);

    public async Task<ScopeSets> GetAsync() => sets ??= await BuildAsync();

    /// <summary>The id of an existing project, archived or not, that the user sees; otherwise "not found".</summary>
    public async Task<string> RequireProjectIdAsync(string? projectId)
    {
        var id = await db.Projects.AsNoTracking().Where(p => p.Id == projectId).Select(p => p.Id).FirstOrDefaultAsync();
        if (id is null || !await SeesAsync(s => s.Projects, id)) throw new ApiException("project-not-found");
        return id;
    }

    /// <summary>Whether <paramref name="id"/> is in the user's scope, in the list <paramref name="list"/> picks.</summary>
    public async Task<bool> SeesAsync(Func<ScopeSets, HashSet<string>> list, string? id)
    {
        var scope = await GetAsync();
        return scope.Sees(list(scope), id);
    }

    /// <summary>Refused with <paramref name="code"/> when <paramref name="id"/> is outside the user's scope.</summary>
    public async Task RequireAsync(Func<ScopeSets, HashSet<string>> list, string? id, string code)
    {
        if (!await SeesAsync(list, id)) throw new ApiException(code);
    }

    private async Task<ScopeSets> BuildAsync()
    {
        var viewer = current.Actor;
        if (SeesAll(viewer)) return new ScopeSets { All = true };
        var setsUp = await current.CanAsync(PermissionCodes.MasterDataManage);
        var me = viewer.Id;

        var projects = await db.Projects.AsNoTracking()
            .Select(p => new
            {
                p.Id, p.ParentId, p.IsActive, p.ClientId, p.ProductId,
                Members = p.Members.Select(m => m.UserId).ToList(),
                Systems = p.Systems.Select(s => s.ProductId).ToList(),
            })
            .ToListAsync();
        var mine = projects.Where(p => p.Members.Contains(me)).Select(p => p.Id).ToHashSet();
        var related = RelatedTaskIds(db, me, mine);

        // The tasks they see (the same rule as GET /api/data and TaskRules.CanSee).
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => t.DeletedAt == null && related.Contains(t.Id))
            .Select(t => new
            {
                t.Id, t.ProjectId, t.CreatedById,
                RequestBy = t.Request == null ? null : t.Request.RequestedById,
                People = t.Assignees.Select(a => a.UserId).ToList(),
                Watchers = t.Watchers.Select(w => w.UserId).ToList(),
                Files = t.Attachments.Select(a => a.UploadedById).ToList(),
            })
            .AsSplitQuery()
            .ToListAsync();

        var projectIds = projects.Where(p => p.Members.Contains(me) || (setsUp && p.Members.Count == 0)).Select(p => p.Id).ToHashSet();
        foreach (var task in tasks) projectIds.Add(task.ProjectId);
        foreach (var project in projects)
            if (projectIds.Contains(project.Id) && project.ParentId is not null) projectIds.Add(project.ParentId);
        var scoped = projects.Where(p => projectIds.Contains(p.Id)).ToList();

        var clientIds = scoped.Where(p => p.ClientId is not null).Select(p => p.ClientId!).ToHashSet();
        var productIds = scoped.SelectMany(p => p.Systems.Append(p.ProductId ?? "")).Where(id => id != "").ToHashSet();
        if (setsUp)
        {
            var usedClients = projects.Where(p => p.ClientId is not null).Select(p => p.ClientId!).ToHashSet();
            var usedProducts = projects.SelectMany(p => p.Systems.Append(p.ProductId ?? "")).ToHashSet();
            clientIds.UnionWith((await db.Clients.AsNoTracking().Select(c => c.Id).ToListAsync()).Where(id => !usedClients.Contains(id)));
            productIds.UnionWith((await db.Products.AsNoTracking().Select(p => p.Id).ToListAsync()).Where(id => !usedProducts.Contains(id)));
        }

        var meetings = await db.Meetings.AsNoTracking()
            .Where(m => m.CreatedById == me || m.Attendees.Any(a => a.UserId == me) || (m.ProjectId != null && mine.Contains(m.ProjectId)))
            .Select(m => new { m.Id, m.CreatedById, People = m.Attendees.Select(a => a.UserId).ToList() })
            .ToListAsync();
        var sops = await db.Sops.AsNoTracking()
            .Where(s => s.CreatedById == me || (s.ProjectId != null && projectIds.Contains(s.ProjectId)))
            .Select(s => new { s.Id, s.CreatedById, s.UpdatedById, s.ApprovedById, Revisions = s.Revisions.Select(r => r.UpdatedById).ToList() })
            .ToListAsync();
        var requirements = await db.Requirements.AsNoTracking()
            .Where(r => r.CreatedById == me || projectIds.Contains(r.ProjectId))
            .Select(r => new { r.Id, r.CreatedById })
            .ToListAsync();
        var delays = await db.ProjectDelays.AsNoTracking()
            .Where(d => projectIds.Contains(d.ProjectId))
            .Select(d => new { d.Id, d.CreatedById })
            .ToListAsync();

        // People: the teams, then everyone named on what they see.
        var userIds = new HashSet<string> { me };
        void Add(IEnumerable<string?> ids)
        {
            foreach (var id in ids) if (!string.IsNullOrEmpty(id)) userIds.Add(id);
        }
        foreach (var project in scoped) Add(project.Members);
        if (setsUp)
        {
            var onTeams = projects.SelectMany(p => p.Members).ToHashSet();
            Add((await db.Users.AsNoTracking().Select(u => u.Id).ToListAsync()).Where(id => !onTeams.Contains(id)));
        }
        foreach (var task in tasks) Add([task.CreatedById, task.RequestBy, .. task.People, .. task.Watchers, .. task.Files]);
        // The same tasks as a subquery (not a parameter per id).
        var visibleIds = db.Tasks.Where(t => t.DeletedAt == null && related.Contains(t.Id)).Select(t => t.Id);
        var entries = await db.TaskActivities.AsNoTracking()
            .Where(a => visibleIds.Contains(a.TaskId))
            .Select(a => new { a.ActorId, People = a.Assignees.Select(x => x.UserId).ToList(), Mentions = a.Mentions.Select(x => x.UserId).ToList() })
            .AsSplitQuery()
            .ToListAsync();
        foreach (var entry in entries) Add([entry.ActorId, .. entry.People, .. entry.Mentions]);
        foreach (var meeting in meetings) Add([meeting.CreatedById, .. meeting.People]);
        foreach (var sop in sops) Add([sop.CreatedById, sop.UpdatedById, sop.ApprovedById, .. sop.Revisions]);
        foreach (var requirement in requirements) Add([requirement.CreatedById]);
        foreach (var delay in delays) Add([delay.CreatedById]);
        Add(await db.Notifications.AsNoTracking().Where(n => n.UserId == me).Select(n => n.ActorId).ToListAsync());

        // Daily updates: their own and their teams', and with dailyUpdates.team the ones about the
        // people and teams they see.
        var writesForOthers = await current.CanAsync(PermissionCodes.DailyUpdatesTeam);
        var candidates = await db.DailyUpdates.AsNoTracking()
            .Select(u => new { u.Id, u.AuthorId, u.UserId, u.ProjectId })
            .ToListAsync();
        var updates = candidates.Where(u =>
                u.AuthorId == me || u.UserId == me ||
                (u.ProjectId is not null && mine.Contains(u.ProjectId)) ||
                (writesForOthers && ((u.UserId is not null && userIds.Contains(u.UserId)) ||
                                     (u.ProjectId is not null && projectIds.Contains(u.ProjectId)))))
            .ToList();
        foreach (var update in updates) Add([update.AuthorId, update.UserId]);

        var createsTasks = await current.CanAsync(PermissionCodes.TasksCreate);
        return new ScopeSets
        {
            Users = userIds,
            Projects = projectIds,
            PickProjects = createsTasks ? projects.Where(p => p.IsActive && !projectIds.Contains(p.Id)).Select(p => p.Id).ToHashSet() : [],
            Clients = clientIds,
            Products = productIds,
            Meetings = meetings.Select(m => m.Id).ToHashSet(),
            Sops = sops.Select(s => s.Id).ToHashSet(),
            Requirements = requirements.Select(r => r.Id).ToHashSet(),
            Delays = delays.Select(d => d.Id).ToHashSet(),
            DailyUpdates = updates.Select(u => u.Id).ToHashSet(),
        };
    }
}
