import { todayKey } from '../../dates';
import { MAX_SUBTASKS, TEXT_LIMITS } from '../../limits';
import { Task, TaskActivity } from '../../models';
import { PortalApiError, SubtaskInput, TaskApi, TaskChange } from '../portal-api';
import { taskExtras } from '../defaults';
import { MockDatabase } from './mock-database';
import { TaskAccess } from './task-access';
import { TaskJournal } from './task-journal';
import { futureDueDate, optionalText, requireText, validEstimate } from './validation';

/**
 * Splitting a task into subtasks (Managers and the Admin, the 'split' action). Each subtask is a
 * task like any other, of the same project and type, assigned straight away to someone the parent
 * could go to (one or more people, like any task); it then follows the normal flow (confirm, work, done). The parent records each new
 * subtask, and can't be marked done while one is still open (see MockTasks.markDone).
 */
export class MockSubtasks implements Pick<TaskApi, 'addSubtasks'> {
  constructor(
    private readonly db: MockDatabase,
    private readonly journal: TaskJournal,
    private readonly access: TaskAccess,
  ) {}

  async addSubtasks(taskId: string, subtasks: readonly SubtaskInput[]): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task: parent } = this.access.authorize('split', taskId);
    if (subtasks.length === 0 || subtasks.length > MAX_SUBTASKS) {
      throw new PortalApiError('subtasks-count', { max: String(MAX_SUBTASKS) });
    }
    const today = todayKey();
    const now = new Date().toISOString();
    const created: Task[] = [];
    const added: TaskActivity[] = [];

    // Everything is checked before anything is saved, so a bad row adds none of them.
    const checked = subtasks.map((input) => {
      const shape = { type: parent.type, projectId: parent.projectId, createdById: actor.id };
      return {
        people: this.access.requireAssignees(input.assigneeIds, shape, actor),
        title: requireText(input.title, 'title-required', TEXT_LIMITS.title),
        description: optionalText(input.description, TEXT_LIMITS.description) ?? parent.description,
        dueDate: input.dueDate === null ? parent.dueDate : futureDueDate(input.dueDate, today),
        estimateMinutes: validEstimate(
          input.estimateMinutes ?? this.db.data.settings.defaultEstimateMinutes,
        ),
      };
    });

    for (const fields of checked) {
      const subtask: Task = {
        ...taskExtras(),
        id: this.db.nextTaskId(),
        title: fields.title,
        description: fields.description,
        type: parent.type,
        priority: parent.priority,
        projectId: parent.projectId,
        dueDate: fields.dueDate,
        dueTime: parent.dueTime,
        location: parent.location,
        status: 'assigned',
        createdById: actor.id,
        assigneeIds: fields.people,
        confirmedIds: [],
        rejectionReason: null,
        followUpOf: null,
        estimateMinutes: fields.estimateMinutes,
        workedMinutes: 0,
        workStartedAt: null,
        request: null,
        tags: [...parent.tags],
        requirementId: parent.requirementId,
        sprintId: parent.sprintId,
        parentId: parent.id,
        // The parent's phase, but no start date of its own.
        phase: parent.phase,
        startDate: null,
        createdAt: now,
        updatedAt: now,
      };
      this.db.data.tasks.push(subtask);
      created.push(subtask);
      added.push(
        this.journal.entry(subtask, 'created', actor),
        this.journal.entry(subtask, 'approved', actor, { assigneeIds: [...fields.people] }),
        this.journal.entry(parent, 'subtask-added', actor, { relatedTaskId: subtask.id }),
      );
    }
    parent.updatedAt = now;
    return this.journal.commit(parent, added, created);
  }
}
