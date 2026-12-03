import { MAX_CHECKLIST_ITEMS, MAX_STORY_POINTS, TEXT_LIMITS } from '../../limits';
import { Task, TaskActivity, TaskLinkType } from '../../models';
import { canDeleteEntry, canEditEntry, canSee } from '../../task-workflow';
import { MAX_LOG_MINUTES } from '../../time-tracking';
import {
  ChecklistItemInput,
  PortalApiError,
  TaskApi,
  TaskChange,
  TaskPlanInput,
} from '../portal-api';
import { MockDatabase } from './mock-database';
import { TaskAccess } from './task-access';
import { TaskJournal } from './task-journal';
import { limitText, optionalText, requireText } from './validation';

const LINK_TYPES: readonly TaskLinkType[] = ['blocks', 'relates', 'duplicates'];

/**
 * Everything around a task's work: editing and deleting comments, its checklist, links to other
 * tasks, watching it, logging time by hand, and sprint planning.
 */
export class MockTaskDetails implements Pick<
  TaskApi,
  | 'editEntry'
  | 'deleteEntry'
  | 'setChecklist'
  | 'addLink'
  | 'removeLink'
  | 'setWatching'
  | 'logTime'
  | 'planTask'
> {
  constructor(
    private readonly db: MockDatabase,
    private readonly journal: TaskJournal,
    private readonly access: TaskAccess,
  ) {}

  async editEntry(
    taskId: string,
    entryId: string,
    text: string,
    mentionIds: readonly string[] = [],
  ): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    const entry = this.requireEntry(taskId, entryId);
    if (!canEditEntry(entry, actor, this.journal.activityOf(taskId))) {
      throw new PortalApiError('entry-not-allowed');
    }
    const comment = entry.type === 'comment';
    entry.text = comment
      ? requireText(text, 'comment-required', TEXT_LIMITS.comment)
      : requireText(text, 'question-required', TEXT_LIMITS.note);
    if (comment) {
      const project = this.db.projectOf(task);
      const mentions = [...new Set(mentionIds)];
      const valid = mentions.every((id) => {
        const user = this.db.data.users.find((candidate) => candidate.id === id);
        return user !== undefined && user.active && canSee(task, user, project);
      });
      if (!valid) throw new PortalApiError('mention-invalid');
      entry.mentionIds = mentions.length > 0 ? mentions : null;
    }
    entry.editedAt = new Date().toISOString();
    return this.journal.save(task, [entry]);
  }

  async deleteEntry(taskId: string, entryId: string): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    const entry = this.requireEntry(taskId, entryId);
    if (!canDeleteEntry(entry, actor)) throw new PortalApiError('entry-not-allowed');
    entry.text = null;
    entry.mentionIds = null;
    entry.deletedAt = new Date().toISOString();
    return this.journal.save(task, [entry]);
  }

  async setChecklist(taskId: string, items: readonly ChecklistItemInput[]): Promise<TaskChange> {
    await this.db.delay();
    const { task } = this.access.authorize('checklist', taskId);
    if (items.length > MAX_CHECKLIST_ITEMS) throw new PortalApiError('checklist-too-long');
    const known = new Set(task.checklist.map((item) => item.id));
    task.checklist = items
      .map((item) => ({
        // Only ids the task already has are kept; anything else is a new line.
        id: item.id && known.has(item.id) ? item.id : this.db.newId('chk'),
        text: limitText(item.text.trim(), TEXT_LIMITS.checklistItem),
        done: item.done === true,
      }))
      .filter((item) => item.text !== '');
    task.updatedAt = new Date().toISOString();
    return this.journal.save(task);
  }

  async addLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('link', taskId);
    if (!LINK_TYPES.includes(type) || otherTaskId === taskId) {
      throw new PortalApiError('link-invalid');
    }
    // The other task must be one the user can see: a link can't reveal anything else.
    const other = this.access.requireTask(otherTaskId, actor);
    if (this.findLink(task, type, other.id)) throw new PortalApiError('link-exists');
    task.links.push({ type, taskId: other.id });
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'link-added', actor, { relatedTaskId: other.id, text: type }),
    ]);
  }

  /** Removes the link between the two tasks, whichever of them it was added on. */
  async removeLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('link', taskId);
    const found = this.findLink(task, type, otherTaskId);
    if (!found) throw new PortalApiError('link-invalid');
    found.holder.links = found.holder.links.filter((link) => link !== found.link);
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(
      task,
      [this.journal.entry(task, 'link-removed', actor, { relatedTaskId: otherTaskId, text: type })],
      found.holder === task ? [] : [found.holder],
    );
  }

  async setWatching(taskId: string, watching: boolean): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    const others = task.watcherIds.filter((id) => id !== actor.id);
    task.watcherIds = watching ? [...others, actor.id] : others;
    return this.journal.save(task);
  }

  async logTime(taskId: string, minutes: number, note: string | null): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('log-time', taskId);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_LOG_MINUTES) {
      throw new PortalApiError('log-time-invalid');
    }
    task.workedMinutes += minutes;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'time-logged', actor, {
        minutes,
        text: optionalText(note, TEXT_LIMITS.note),
      }),
    ]);
  }

  async planTask(taskId: string, input: TaskPlanInput): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('plan', taskId);
    this.db.requirePermission('sprints.manage', 'not-allowed');
    const { sprintId, storyPoints } = input;
    if (sprintId !== null) {
      const sprint = this.db.data.sprints.find((item) => item.id === sprintId);
      if (!sprint) throw new PortalApiError('sprint-not-found');
      if (sprint.status === 'completed' && sprint.id !== task.sprintId) {
        throw new PortalApiError('sprint-completed');
      }
    }
    if (
      storyPoints !== null &&
      (!Number.isInteger(storyPoints) || storyPoints < 0 || storyPoints > MAX_STORY_POINTS)
    ) {
      throw new PortalApiError('story-points-invalid');
    }
    const changedFields: (keyof Task)[] = [];
    if (task.sprintId !== sprintId) changedFields.push('sprintId');
    if (task.storyPoints !== storyPoints) changedFields.push('storyPoints');
    if (changedFields.length === 0) return this.journal.unchanged(task);
    task.sprintId = sprintId;
    task.storyPoints = storyPoints;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'updated', actor, { changedFields }),
    ]);
  }

  private requireEntry(taskId: string, entryId: string): TaskActivity {
    const entry = this.db.data.activity.find(
      (item) => item.id === entryId && item.taskId === taskId,
    );
    if (!entry) throw new PortalApiError('entry-not-found');
    return entry;
  }

  /**
   * The link of `type` between `task` and `otherId`, on either task. "Relates" goes both ways;
   * "blocks" and "duplicates" have a direction, but the pair can only be linked once that way.
   */
  private findLink(
    task: Task,
    type: TaskLinkType,
    otherId: string,
  ): { holder: Task; link: Task['links'][number] } | null {
    const own = task.links.find((link) => link.type === type && link.taskId === otherId);
    if (own) return { holder: task, link: own };
    const other = this.db.data.tasks.find((item) => item.id === otherId);
    const back = other?.links.find((link) => link.type === type && link.taskId === task.id);
    return other && back ? { holder: other, link: back } : null;
  }
}
