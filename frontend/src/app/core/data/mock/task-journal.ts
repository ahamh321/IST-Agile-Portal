import { ActivityType, Task, TaskActivity, User } from '../../models';
import { NotificationDraft, notificationsFor } from '../../notifications';
import { activityExtras } from '../defaults';
import { TaskChange } from '../portal-api';
import { MockDatabase, clone } from './mock-database';
import { notify } from './notifier';

/**
 * Records what happens to tasks: timeline entries, and the notifications they cause, saved
 * together the way the backend will (see notifications.ts for who is told what).
 */
export class TaskJournal {
  constructor(private readonly db: MockDatabase) {}

  /** A new timeline entry about `task`, by `actor`. */
  entry(
    task: Task,
    type: ActivityType,
    actor: User,
    extra: Partial<TaskActivity> = {},
  ): TaskActivity {
    return {
      id: this.db.newId('act'),
      taskId: task.id,
      type,
      actorId: actor.id,
      at: new Date().toISOString(),
      text: null,
      assigneeIds: [],
      previousAssigneeIds: [],
      questionId: null,
      relatedTaskId: null,
      changedFields: null,
      ...activityExtras(),
      ...extra,
    };
  }

  /** The task's timeline. */
  activityOf(taskId: string): TaskActivity[] {
    return this.db.data.activity.filter((entry) => entry.taskId === taskId);
  }

  /** Stores notifications about `task` (it isn't saved yet: commit or persist after). */
  notify(drafts: readonly NotificationDraft[], task: Task, actorId: string): void {
    notify(this.db, drafts, { subject: 'task', id: task.id, title: task.title }, actorId);
  }

  /**
   * Saves the new activity, creates the notifications it causes (in the same save, the way the
   * backend will), and returns copies so callers can't change the stored data by accident.
   * `others` are further tasks the command changed (see TaskChange).
   */
  commit(task: Task, added: TaskActivity[], others: Task[] = []): TaskChange {
    const data = this.db.data;
    data.activity.push(...added);
    for (const entry of added) {
      const subject =
        entry.taskId === task.id
          ? task
          : data.tasks.find((candidate) => candidate.id === entry.taskId);
      if (!subject) continue;
      const project = data.projects.find((item) => item.id === subject.projectId);
      const drafts = notificationsFor(
        entry,
        subject,
        this.activityOf(subject.id),
        data.users,
        project,
      );
      this.notify(drafts, subject, entry.actorId);
    }
    this.db.persist();
    return { task: clone(task), added: clone(added), others: clone(others) };
  }

  /**
   * Saves a change to the task alone (no new entry), or to entries it already has (`changed`,
   * such as an edited comment), and returns it like `commit`.
   */
  save(task: Task, changed: TaskActivity[] = []): TaskChange {
    this.db.persist();
    return { task: clone(task), added: clone(changed), others: [] };
  }

  /** The result of a command that changed nothing. */
  unchanged(task: Task): TaskChange {
    return { task: clone(task), added: [], others: [] };
  }
}
