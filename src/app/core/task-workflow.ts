import { todayKey } from './dates';
import { Project, Role, Task, TaskActivity, TaskDoneBy, User } from './models';

/** The roles that run the workflow: Managers, and the Admin account to fall back on. */
export const MANAGING_ROLES: readonly Role[] = ['manager', 'admin'];

/** The roles a project's team is made of (see Project.memberIds). */
export const TEAM_ROLES: readonly Role[] = ['tech-support', 'engineer'];

/** A task's project, as far as these rules need it: who is on its team. */
export type ProjectTeam = Pick<Project, 'memberIds'> | undefined;

/**
 * Approving, assigning, deciding on requests, master data: whatever this file calls "an Admin" is
 * a Manager or the Admin. Only managing the Managers is the Admin's alone.
 */
export function canManage(user: Pick<User, 'role'>): boolean {
  return MANAGING_ROLES.includes(user.role);
}

/**
 * The roles `actor` can give people in Master data. Only the Admin adds or changes Managers, and
 * nobody can make another Admin: the one Admin account is the one to fall back on.
 */
export function assignableRoles(actor: Pick<User, 'role'>): Role[] {
  if (actor.role === 'admin') return ['tech-support', 'manager', 'engineer'];
  return canManage(actor) ? ['tech-support', 'engineer'] : [];
}

/**
 * The workflow rules, in one place:
 *
 *   Tech Support creates → Pending Approval
 *   Admin approves + assigns someone → Assigned   (or rejects, with a reason → Rejected, final)
 *   The assignee confirms they received it → In Progress ⇄ On Hold → marks it done → Done (final)
 *
 * - Who does it: engineers, or Tech Support for the task types they do (trips, see
 *   TaskType.doneBy). "The assignee" below is whichever of them has the task.
 * - Teams: each project has the Tech Support members and engineers responsible for it.
 * - Visibility: Tech Support sees the tasks they created or were given, an engineer the tasks
 *   assigned to them, and both see every task of the projects they're on. An Admin sees everything.
 * - Assigning: a task can only go to someone on its project's team (Tech Support can also always
 *   take a trip they created). The Admin account can bypass the team, for when it's needed.
 * - The assignee can't reject, but can ask questions; the task's creator or an Admin answers.
 * - An Admin can reassign an active task (the new assignee confirms again) and can create tasks
 *   that skip approval.
 * - A Done task can get a follow-up task (Tech Support and Admin).
 * - Deleting: an Admin can delete any task; Tech Support only their own, while still pending.
 * - Time: the countdown (the task's estimate) runs while the task is In Progress. Each person has
 *   at most one task In Progress: confirming while busy puts the new task On Hold.
 * - On hold: only an Admin puts a task on hold or back in progress. The assignee asks for either,
 *   and an Admin approves or declines; putting a task in progress puts the assignee's other one
 *   on hold.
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
  | 'reassign'
  | 'ask'
  | 'answer'
  | 'follow-up'
  | 'comment';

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

/** Whether `user` has the task: the engineer, or the Tech Support member going on a trip. */
export function isAssignee(task: Task, user: User): boolean {
  return task.assigneeId === user.id;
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
  switch (user.role) {
    case 'manager':
    case 'admin':
      return true;
    case 'tech-support':
      return task.createdById === user.id || task.assigneeId === user.id || isOnTeam(project, user);
    case 'engineer':
      return task.assigneeId === user.id || isOnTeam(project, user);
  }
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
 * Whether `actor` may give the task to `person`: someone active with the role its type is done by
 * (an engineer, or Tech Support for trips), on its project's team. Whoever created a trip can also
 * always go on it. The Admin account can give it to anyone with that role, to bypass the team when
 * needed.
 */
export function canAssign(
  person: User,
  { doneBy, project, createdById }: AssignmentContext,
  actor: Pick<User, 'role'>,
): boolean {
  if (person.role !== doneBy || !person.active) return false;
  return actor.role === 'admin' || isOnTeam(project, person) || person.id === createdById;
}

export function canCreateTasks(user: User): boolean {
  return user.role === 'tech-support' || canManage(user);
}

/** The creator can edit until an Admin acts on the task; an Admin can edit until it's final. */
export function canEdit(task: Task, user: User): boolean {
  if (canManage(user)) return !isFinal(task);
  return (
    user.role === 'tech-support' &&
    task.createdById === user.id &&
    task.status === 'pending-approval'
  );
}

/** An Admin can delete any task; Tech Support only their own, while it's still pending. */
export function canDelete(task: Task, user: User): boolean {
  if (canManage(user)) return true;
  return (
    user.role === 'tech-support' &&
    task.createdById === user.id &&
    task.status === 'pending-approval'
  );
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
  if (assignee && task.status === 'assigned') actions.push('confirm');
  if (assignee && task.status === 'in-progress') actions.push('complete');
  if (isStarted(task)) {
    // Engineers don't stop or restart work themselves: they ask, and an Admin decides.
    if (assignee) {
      if (task.request) actions.push('cancel-request');
      else actions.push(task.status === 'in-progress' ? 'request-hold' : 'request-resume');
    }
    if (admin) {
      if (task.request) actions.push('approve-request', 'decline-request');
      else actions.push(task.status === 'in-progress' ? 'hold' : 'resume');
    }
  }
  if (admin && isActive(task)) actions.push('reassign');
  if (assignee && isActive(task)) actions.push('ask');
  if (canAnswer(task, user) && openQuestions(activity).length > 0) actions.push('answer');
  if (task.status === 'done' && canCreateTasks(user)) actions.push('follow-up');
  actions.push('comment');
  return actions;
}

/** Past its due date and not finished. */
export function isOverdue(task: Task, today: string = todayKey()): boolean {
  return task.dueDate !== null && task.dueDate < today && !isFinal(task);
}
