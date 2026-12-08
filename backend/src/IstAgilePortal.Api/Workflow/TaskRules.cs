using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Security;

namespace IstAgilePortal.Api.Workflow;

/// <summary>Task statuses (table Tasks, CK_Tasks_Status).</summary>
public static class Statuses
{
    public const string PendingApproval = "pending-approval";
    public const string Rejected = "rejected";
    public const string Assigned = "assigned";
    public const string InProgress = "in-progress";
    public const string OnHold = "on-hold";
    public const string Done = "done";
}

/// <summary>
/// The workflow rules: a port of the frontend's task-workflow.ts. availableActions decides both
/// which buttons the UI shows and what the API accepts, so keep the two files in step.
/// </summary>
public static class TaskRules
{
    public static bool IsFinal(TaskItem task) => task.Status is Statuses.Done or Statuses.Rejected;

    public static bool IsStarted(TaskItem task) => task.Status is Statuses.InProgress or Statuses.OnHold;

    public static bool IsActive(TaskItem task) => task.Status == Statuses.Assigned || IsStarted(task);

    public static bool CanManage(User user) => Roles.CanManage(user.RoleCode);

    public static bool IsOnTeam(IReadOnlySet<string>? team, string userId) => team?.Contains(userId) ?? false;

    public static bool CanSee(TaskItem task, User user, IReadOnlySet<string>? team) => user.RoleCode switch
    {
        Roles.Manager or Roles.Admin => true,
        Roles.TechSupport => task.CreatedById == user.Id || task.AssigneeId == user.Id || IsOnTeam(team, user.Id),
        Roles.Engineer => task.AssigneeId == user.Id || IsOnTeam(team, user.Id),
        _ => false,
    };

    /// <summary>
    /// Whether <paramref name="person"/> may be given a task of this kind: the right role, active,
    /// and on the project's team (or the trip's creator). The Admin account may bypass the team.
    /// </summary>
    public static bool CanAssign(User person, string doneBy, IReadOnlySet<string>? team, string? createdById, User actor)
    {
        if (person.RoleCode != doneBy || !person.IsActive) return false;
        return actor.RoleCode == Roles.Admin || IsOnTeam(team, person.Id) || person.Id == createdById;
    }

    public static bool CanCreateTasks(User user) => user.RoleCode == Roles.TechSupport || CanManage(user);

    public static bool CanEdit(TaskItem task, User user) => CanManage(user)
        ? !IsFinal(task)
        : user.RoleCode == Roles.TechSupport && task.CreatedById == user.Id && task.Status == Statuses.PendingApproval;

    public static bool CanDelete(TaskItem task, User user) => CanManage(user) ||
        (user.RoleCode == Roles.TechSupport && task.CreatedById == user.Id && task.Status == Statuses.PendingApproval);

    public static bool CanAnswer(TaskItem task, User user) => CanManage(user) || task.CreatedById == user.Id;

    public static bool IsInvolved(TaskItem task, User user) =>
        CanManage(user) || task.CreatedById == user.Id || task.AssigneeId == user.Id;

    /// <summary>The task's questions nobody has answered yet.</summary>
    public static List<TaskActivity> OpenQuestions(IEnumerable<TaskActivity> activity)
    {
        var list = activity as IReadOnlyCollection<TaskActivity> ?? activity.ToList();
        var answered = list.Where(e => e.Type == "answer").Select(e => e.QuestionId).ToHashSet();
        return list.Where(e => e.Type == "question" && !answered.Contains(e.Id)).ToList();
    }

    public static List<string> AvailableActions(TaskItem task, User user, bool hasOpenQuestions, IReadOnlySet<string>? team)
    {
        var actions = new List<string>();
        if (!CanSee(task, user, team)) return actions;
        var admin = CanManage(user);
        var assignee = task.AssigneeId == user.Id;

        if (CanEdit(task, user)) actions.Add("edit");
        if (CanDelete(task, user)) actions.Add("delete");
        if (admin && task.Status == Statuses.PendingApproval) actions.AddRange(["approve", "reject"]);
        if (assignee && task.Status == Statuses.Assigned) actions.Add("confirm");
        if (assignee && task.Status == Statuses.InProgress) actions.Add("complete");
        if (IsStarted(task))
        {
            if (assignee)
            {
                if (task.Request is not null) actions.Add("cancel-request");
                else actions.Add(task.Status == Statuses.InProgress ? "request-hold" : "request-resume");
            }
            if (admin)
            {
                if (task.Request is not null) actions.AddRange(["approve-request", "decline-request"]);
                else actions.Add(task.Status == Statuses.InProgress ? "hold" : "resume");
            }
        }
        if (admin && IsActive(task)) actions.Add("reassign");
        if (assignee && IsActive(task)) actions.Add("ask");
        if (CanAnswer(task, user) && hasOpenQuestions) actions.Add("answer");
        if (task.Status == Statuses.Done && CanCreateTasks(user)) actions.Add("follow-up");
        actions.Add("comment");
        if (CanCreateTasks(user)) actions.Add("duplicate");
        if (IsInvolved(task, user) && !IsFinal(task)) actions.AddRange(["checklist", "link", "attach"]);
        if ((assignee || admin) && IsStarted(task)) actions.Add("log-time");
        if (admin && !IsFinal(task)) actions.Add("plan");
        if (admin && !IsFinal(task) && task.ParentId is null) actions.Add("split");
        return actions;
    }

    public static bool CanEditEntry(TaskActivity entry, User user, IEnumerable<TaskActivity> activity)
    {
        if (entry.ActorId != user.Id || entry.DeletedAt is not null) return false;
        if (entry.Type == "comment") return true;
        return entry.Type == "question" && OpenQuestions(activity).Any(open => open.Id == entry.Id);
    }

    public static bool CanDeleteEntry(TaskActivity entry, User user) =>
        entry.Type == "comment" && entry.DeletedAt is null && (entry.ActorId == user.Id || CanManage(user));

    public static bool CanRemoveAttachment(string uploadedById, User user) => uploadedById == user.Id || CanManage(user);

    /// <summary>The calendar's quick status → the workflow commands that reach it, in order.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> TrackerActions = new Dictionary<string, string[]>
    {
        ["in-progress"] = ["confirm", "resume"],
        ["completed"] = ["complete"],
        ["pending"] = ["hold"],
    };

    public static string TrackerStatusOf(TaskItem task) => task.Status switch
    {
        Statuses.Done => "completed",
        Statuses.InProgress => "in-progress",
        _ => "pending",
    };
}
