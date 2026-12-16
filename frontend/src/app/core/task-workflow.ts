import { todayKey } from './dates';
import { ADMIN_ROLE, Project, Task, TaskActivity, TaskDoneBy, User } from './models';
import { createsTasks, doesTasksFor, managesTasks } from './permissions';

/** A task's project, as far as these rules need it: who is on its team. */
export type ProjectTeam = Pick<Project, 'memberIds'> | undefined;

/**
 * Approving, assigning, deciding on requests: whatever this file calls "an Admin" is someone whose
 * role has `tasks.manage` (the Managers and the Admin, to begin with).
 */
export function canManage(user: Pick<User, 'permissions'>): boolean {
  return managesTasks(user);
}

/**
 * The workflow rules, in one place. The roles are the Admin's to define: these rules go by the
 * workflow permissions (see permissions.ts). "Tech Support" below means whoever has `tasks.create`
 * (creating) or `trips.work` (going on trips), "an engineer" whoever has `tasks.work`, and
 * "an Admin" whoever has `tasks.manage`.
 *
 *   Tech Support creates → Pending Approval
 *   Admin approves + assigns one or more people → Assigned   (or rejects, with a reason → Rejected)
 *   An assignee confirms they received it → In Progress ⇄ On Hold → marks it done → Done (final)
 *
 * - Who does it: engineers, or Tech Support for the task types they do (trips, see
 *   TaskType.doneBy). "The assignee" below is any of the people on the task (Task.assigneeIds):
 *   a task can be shared, and everyone on it is equal. Each confirms receipt themselves (the first
 *   confirmation starts it), and any of them asks for holds, asks questions or marks it done.
 * - People on an active task: its creator, anyone on it, or a Manager adds or takes off people
 *   ('assignees'); the last one can't be taken off. A Manager's 'reassign' replaces them all.
 * - Teams: each project has the people responsible for it, of any role.
 * - Visibility: Tech Support sees the tasks they created or were given, an engineer the tasks
 *   assigned to them, and both see every task of the projects they're on. An Admin sees everything.
 * - Assigning: a task can only go to someone on its project's team (Tech Support can also always
 *   take a trip they created). Admins (the Admin role) can bypass the team, for when it's needed.
 * - The assignee can't reject, but can ask questions; the task's creator or an Admin answers.
 * - An Admin can reassign an active task (the new assignee confirms again) and can create tasks
 *   that skip approval.
 * - A Done task can get a follow-up task (Tech Support and Admin).
 * - Deleting: an Admin can delete any task; Tech Support only their own, while still pending.
 * - Time: the countdown (the task's estimate) runs while the task is In Progress. Each person has
 *   at most one task In Progress, counting every task they're on: the first confirmation, while
 *   anyone on the task is busy, puts it On Hold.
 * - On hold: only an Admin puts a task on hold or back in progress. An assignee asks for either
 *   (one open request per task, withdrawn only by whoever asked), and an Admin approves or
 *   declines; putting a task in progress puts each assignee's other one on hold (a shared task
 *   held that way is held for all its people).
 *
 * The UI shows only the actions returned here, and MockPortalApi refuses everything else.
 */
export type TaskAction =
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'confirm'
  | 'complete'
  | 'hold' // Admin: put it on hold
  | 'resume' // Admin: put it in progress
  | 'request-hold' // the assignee asks to put it on hold
  | 'request-resume' // the assignee asks to resume it
  | 'cancel-request' // the assignee withdraws their request
  | 'approve-request' // Admin
  | 'decline-request' // Admin
  | 'reassign' // Admin: replace the people on it
  | 'assignees' // its creator, its people or a Manager: add or take off people
  | 'ask'
  | 'answer'
  | 'follow-up'
  | 'comment'
  | 'duplicate' // start a new task from this one's details
  | 'checklist' // tick or change its subtasks
  | 'attach' // add files
  | 'link' // link it to other tasks
  | 'log-time' // add time worked by hand
  | 'plan' // Admin: put it in a sprint, with story points
  | 'split'; // Admin: split it into subtasks, each with its own engineer

/** The actions about stopping and starting work (see the tracking page). */
export const WORK_ACTIONS: readonly TaskAction[] = [
  'confirm',
  'hold',
  'resume',
  'request-hold',
  'request-resume',
  'cancel-request',
  'approve-request',
  'decline-request',
];

export function isFinal(task: Task): boolean {
  return task.status === 'done' || task.status === 'rejected';
}

/** Assigned to someone and not finished yet. */
export function isActive(task: Task): boolean {
  return task.status === 'assigned' || isStarted(task);
}

/** Confirmed by the assignee and not finished: In Progress or On Hold. */
export function isStarted(task: Task): boolean {
  return task.status === 'in-progress' || task.status === 'on-hold';
}

/** Whether `user` is on the task: an engineer, or a Tech Support member going on a trip. */
export function isAssignee(task: Pick<Task, 'assigneeIds'>, user: Pick<User, 'id'>): boolean {
  return task.assigneeIds.includes(user.id);
}

/** Whether `user` is on the task and has confirmed they received it. */
export function hasConfirmed(task: Pick<Task, 'confirmedIds'>, user: Pick<User, 'id'>): boolean {
  return task.confirmedIds.includes(user.id);
}

/** Whether `user` is on the team of `project`. */
export function isOnTeam(project: ProjectTeam, user: Pick<User, 'id'>): boolean {
  return project?.memberIds.includes(user.id) ?? false;
}

/**
 * Each role sees its own tasks (Tech Support the ones they created or were given, engineers the
 * ones assigned to them) and every task of the projects they're on. An Admin sees everything.
 * `project` is the task's project.
 */
export function canSee(task: Task, user: User, project: ProjectTeam): boolean {
  if (canManage(user)) return true;
  return task.createdById === user.id || isAssignee(task, user) || isOnTeam(project, user);
}

/** What `canAssign` needs to know about the task. */
export interface AssignmentContext {
  /** Who does tasks of its type (TaskType.doneBy). */
  doneBy: TaskDoneBy;
  /** Its project. */
  project: ProjectTeam;
  /** Who created it: Tech Support can always take a trip they created. */
  createdById: string | null;
}

/**
 * Whether `actor` may give the task to `person`: someone active whose role does its type's tasks
 * (`tasks.work`, or `trips.work` for trips), on its project's team. Whoever created a trip can
 * also always go on it. Any Admin (the Admin role) can give it to anyone who does such tasks, to
 * bypass the team when needed.
 */
export function canAssign(
  person: User,
  { doneBy, project, createdById }: AssignmentContext,
  actor: Pick<User, 'role'>,
): boolean {
  if (!doesTasksFor(person, doneBy) || !person.active) return false;
  return actor.role === ADMIN_ROLE || isOnTeam(project, person) || person.id === createdById;
}

export function canCreateTasks(user: Pick<User, 'permissions'>): boolean {
  return createsTasks(user);
}

/** The creator can edit until an Admin acts on the task; an Admin can edit until it's final. */
export function canEdit(task: Task, user: User): boolean {
  if (canManage(user)) return !isFinal(task);
  return canCreateTasks(user) && task.createdById === user.id && task.status === 'pending-approval';
}

/** An Admin can delete any task; Tech Support only their own, while it's still pending. */
export function canDelete(task: Task, user: User): boolean {
  if (canManage(user)) return true;
  return canCreateTasks(user) && task.createdById === user.id && task.status === 'pending-approval';
}

/** Engineers' questions are answered by the task's creator or an Admin. */
export function canAnswer(task: Task, user: User): boolean {
  return canManage(user) || task.createdById === user.id;
}

/** Questions on a task that have no answer yet, oldest first. */
export function openQuestions(activity: readonly TaskActivity[]): TaskActivity[] {
  const answered = new Set(
    activity.filter((entry) => entry.type === 'answer').map((entry) => entry.questionId),
  );
  return activity.filter((entry) => entry.type === 'question' && !answered.has(entry.id));
}

/**
 * What `user` may do with `task` right now. `activity` is the task's own activity, and `project`
 * its project. Someone who sees a task only through its project's team can comment on it, and
 * Tech Support can follow up a done one; the rest stays with its creator, its engineer and the
 * Managers.
 */
export function availableActions(
  task: Task,
  user: User,
  activity: readonly TaskActivity[],
  project: ProjectTeam,
): TaskAction[] {
  if (!canSee(task, user, project)) return [];
  const actions: TaskAction[] = [];
  const admin = canManage(user);
  const assignee = isAssignee(task, user);

  if (canEdit(task, user)) actions.push('edit');
  if (canDelete(task, user)) actions.push('delete');
  if (admin && task.status === 'pending-approval') actions.push('approve', 'reject');
  // Each person on it confirms their own receipt; the first confirmation starts it.
  if (assignee && isActive(task) && !hasConfirmed(task, user)) actions.push('confirm');
  if (assignee && task.status === 'in-progress') actions.push('complete');
  if (isStarted(task)) {
    // Engineers don't stop or restart work themselves: they ask, and an Admin decides.
    // One open request per task: only whoever asked withdraws it.
    if (assignee) {
      if (task.request) {
        if (task.request.byId === user.id) actions.push('cancel-request');
      } else actions.push(task.status === 'in-progress' ? 'request-hold' : 'request-resume');
    }
    if (admin) {
      if (task.request) actions.push('approve-request', 'decline-request');
      else actions.push(task.status === 'in-progress' ? 'hold' : 'resume');
    }
  }
  if (admin && isActive(task)) actions.push('reassign');
  if (isActive(task) && (admin || assignee || task.createdById === user.id)) {
    actions.push('assignees');
  }
  if (assignee && isActive(task)) actions.push('ask');
  if (canAnswer(task, user) && openQuestions(activity).length > 0) actions.push('answer');
  if (task.status === 'done' && canCreateTasks(user)) actions.push('follow-up');
  actions.push('comment');
  // Starting a new task from this one's details: anyone who creates tasks.
  if (canCreateTasks(user)) actions.push('duplicate');
  // The rest change the task, so they're for the people involved, while it's open (final tasks
  // are read-only, and seeing a task only through its team allows comments only).
  if (isInvolved(task, user) && !isFinal(task)) actions.push('checklist', 'link', 'attach');
  if ((assignee || admin) && isStarted(task)) actions.push('log-time');
  if (admin && !isFinal(task)) actions.push('plan');
  // Subtasks are assigned at once, so only an approved, open task is split: never one still
  // waiting for approval, which could then be rejected with its subtasks running. One level only.
  if (admin && isActive(task) && task.parentId === null) actions.push('split');
  return actions;
}

/** Its creator, its assignees, or a Manager: the people who look after a task. */
export function isInvolved(task: Task, user: User): boolean {
  return canManage(user) || task.createdById === user.id || isAssignee(task, user);
}

/** A task's subtasks that aren't finished yet: the parent can't be marked done until they are. */
export function openSubtasks(task: Pick<Task, 'id'>, tasks: readonly Task[]): Task[] {
  return tasks.filter((item) => item.parentId === task.id && !isFinal(item));
}

/** Comments and questions: only their author changes the text, while nobody has answered. */
export function canEditEntry(
  entry: TaskActivity,
  user: User,
  activity: readonly TaskActivity[],
): boolean {
  if (entry.actorId !== user.id || entry.deletedAt) return false;
  if (entry.type === 'comment') return true;
  return entry.type === 'question' && openQuestions(activity).some((open) => open.id === entry.id);
}

/** Comments are deleted by their author or a Manager (questions stay, as the answer needs them). */
export function canDeleteEntry(entry: TaskActivity, user: User): boolean {
  return (
    entry.type === 'comment' && !entry.deletedAt && (entry.actorId === user.id || canManage(user))
  );
}

/** An attachment is removed by whoever added it, or a Manager. */
export function canRemoveAttachment(uploadedById: string, user: User): boolean {
  return uploadedById === user.id || canManage(user);
}

/**
 * The calendar's quick status choices, as workflow actions: each is offered only when that action
 * is allowed. Pausing for the assignee is a request with a reason, so the task page handles it.
 */
export const TRACKER_ACTIONS = {
  'in-progress': ['confirm', 'resume'],
  completed: ['complete'],
  pending: ['hold'],
} as const satisfies Record<string, readonly TaskAction[]>;

export type TrackerStatus = keyof typeof TRACKER_ACTIONS;

/** The action behind moving a task to `status` from the calendar, if `actions` allow it. */
export function trackerAction(
  status: TrackerStatus,
  actions: readonly TaskAction[],
): TaskAction | null {
  return TRACKER_ACTIONS[status].find((action) => actions.includes(action)) ?? null;
}

/** Past its due date and not finished. */
export function isOverdue(task: Task, today: string = todayKey()): boolean {
  return task.dueDate !== null && task.dueDate < today && !isFinal(task);
}
