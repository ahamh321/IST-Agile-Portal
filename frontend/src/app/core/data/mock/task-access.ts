import { Task, TaskDoneBy, User } from '../../models';
import { TaskAction, availableActions, canAssign, canSee } from '../../task-workflow';
import { PortalApiError } from '../portal-api';
import { MockDatabase } from './mock-database';
import { TaskJournal } from './task-journal';

/**
 * Who may do what to which task, for the task handlers: finding a task the acting user may see,
 * checking an action against the workflow rules (task-workflow.ts), and who a task may go to.
 */
export class TaskAccess {
  constructor(
    private readonly db: MockDatabase,
    private readonly journal: TaskJournal,
  ) {}

  /** The acting user and the task, when `action` is allowed on it right now. */
  authorize(action: TaskAction, taskId: string): { actor: User; task: Task } {
    const actor = this.db.actor();
    const task = this.requireTask(taskId, actor);
    if (!this.actions(task, actor).includes(action)) throw new PortalApiError('not-allowed');
    return { actor, task };
  }

  /** What `actor` may do with `task` (see availableActions). */
  actions(task: Task, actor: User): TaskAction[] {
    const activity = this.journal.activityOf(task.id);
    return availableActions(task, actor, activity, this.db.projectOf(task));
  }

  /** Tasks the user can't see are "not found", exactly like tasks that don't exist. */
  requireTask(taskId: string, actor: User): Task {
    const task = this.db.data.tasks.find((candidate) => candidate.id === taskId);
    if (!task || !canSee(task, actor, this.db.projectOf(task))) {
      throw new PortalApiError('task-not-found', { id: taskId });
    }
    return task;
  }

  /** Who does the tasks of a type: engineers, or Tech Support (trips). */
  doneBy(typeId: string): TaskDoneBy {
    return this.db.data.taskTypes.find((type) => type.id === typeId)?.doneBy ?? 'engineer';
  }

  /**
   * Someone active with the role `task`'s type is done by: an engineer, or a Tech Support member
   * for a trip. Deactivated people can't be given tasks.
   */
  requirePerson(userId: string | null, task: Pick<Task, 'type'>): User {
    const doneBy = this.doneBy(task.type);
    const person = this.db.data.users.find(
      (user) => user.id === userId && user.role === doneBy && user.active,
    );
    if (!person) {
      throw new PortalApiError(
        doneBy === 'tech-support' ? 'tech-support-required' : 'engineer-required',
      );
    }
    return person;
  }

  /**
   * A project's tasks go to its team (and a trip to whoever created it, too); the Admin can bypass
   * the team (see canAssign).
   */
  requireAssignable(
    person: User,
    task: Pick<Task, 'type' | 'projectId' | 'createdById'>,
    actor: User,
  ): void {
    if (!this.isAssignable(person, task, actor)) {
      throw new PortalApiError('assignee-not-on-team', {
        name: person.name,
        project: this.db.projectOf(task)?.name ?? '',
      });
    }
  }

  isAssignable(
    person: User,
    task: Pick<Task, 'type' | 'projectId' | 'createdById'>,
    actor: Pick<User, 'role'>,
  ): boolean {
    const project = this.db.projectOf(task);
    const context = { doneBy: this.doneBy(task.type), project, createdById: task.createdById };
    return canAssign(person, context, actor);
  }
}
