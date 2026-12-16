import { addDays, parseDateValue, toDateKey, todayKey } from '../../dates';
import { doesTasksFor } from '../../permissions';
import { TEXT_LIMITS, cleanTags } from '../../limits';
import { Task, TaskActivity, User } from '../../models';
import { deletionNotifications } from '../../notifications';
import {
  TaskAction,
  canAnswer,
  canCreateTasks,
  canManage,
  canSee,
  isActive,
  isFinal,
  isStarted,
  openQuestions,
  openSubtasks,
  trackerAction,
} from '../../task-workflow';
import { workedMinutes } from '../../time-tracking';
import { taskExtras } from '../defaults';
import {
  ApprovalInput,
  NewTaskInput,
  PortalApiError,
  TaskApi,
  TaskChange,
  TaskInput,
  TrackerTaskStatus,
} from '../portal-api';
import { MockDatabase } from './mock-database';
import { TaskAccess } from './task-access';
import { TaskJournal } from './task-journal';
import {
  futureDueDate,
  optionalText,
  requireText,
  validDueDate,
  validEstimate,
  validTime,
  optionalDay,
} from './validation';

/** How long a deleted task can still be put back by whoever deleted it: 10 minutes. */
export const RESTORE_WINDOW_MS = 10 * 60_000;

const EDITABLE_FIELDS = [
  'title',
  'description',
  'type',
  'priority',
  'projectId',
  'dueDate',
  'dueTime',
  'location',
  'requirementId',
  'recurrence',
  'startDate',
  'phase',
] as const satisfies readonly (keyof TaskInput & keyof Task)[];

/** What the validated form gives a task. */
type TaskFields = Pick<Task, (typeof EDITABLE_FIELDS)[number] | 'tags'>;

/** The work commands `run()` performs, by the action they need. */
type WorkflowCommand = Extract<TaskAction, 'confirm' | 'resume' | 'complete' | 'hold'>;

/**
 * Tasks and their workflow. Every command is checked against availableActions (task-workflow.ts),
 * the same rules that decide which buttons the UI shows.
 */
export class MockTasks implements Pick<
  TaskApi,
  | 'createTask'
  | 'updateTask'
  | 'deleteTask'
  | 'restoreTask'
  | 'approve'
  | 'reject'
  | 'confirm'
  | 'hold'
  | 'resume'
  | 'requestHold'
  | 'requestResume'
  | 'cancelRequest'
  | 'approveRequest'
  | 'declineRequest'
  | 'complete'
  | 'reassign'
  | 'setAssignees'
  | 'comment'
  | 'ask'
  | 'answer'
  | 'setTrackerTaskStatus'
> {
  constructor(
    private readonly db: MockDatabase,
    private readonly journal: TaskJournal,
    private readonly access: TaskAccess,
  ) {}

  async createTask(input: NewTaskInput): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('create-not-allowed');
    const fields = this.validFields(input);
    const original = input.followUpOf
      ? this.requireFollowUpOriginal(input.followUpOf, actor)
      : null;
    const now = new Date().toISOString();
    const task: Task = {
      id: this.db.nextTaskId(),
      ...taskExtras(),
      ...fields,
      status: 'pending-approval',
      createdById: actor.id,
      assigneeIds: [],
      confirmedIds: [],
      rejectionReason: null,
      followUpOf: original ? { id: original.id, title: original.title, deleted: false } : null,
      estimateMinutes: null,
      workedMinutes: 0,
      workStartedAt: null,
      request: null,
      createdAt: now,
      updatedAt: now,
    };
    const added = [this.journal.entry(task, 'created', actor)];
    if (canManage(actor)) {
      // Tasks (and follow-ups) created by an Admin skip approval, so they go straight to people.
      const people = this.access.requireAssignees(input.assigneeIds, task, actor);
      task.status = 'assigned';
      task.assigneeIds = people;
      task.estimateMinutes = validEstimate(
        input.estimateMinutes ?? this.db.data.settings.defaultEstimateMinutes,
      );
      added.push(this.journal.entry(task, 'approved', actor, { assigneeIds: [...people] }));
    }
    if (original) {
      added.push(this.journal.entry(original, 'follow-up', actor, { relatedTaskId: task.id }));
    }
    this.db.data.tasks.push(task);
    return this.journal.commit(task, added);
  }

  async updateTask(taskId: string, input: TaskInput): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('edit', taskId);
    const fields = this.validFields(input, task);
    const changedFields: (keyof Task)[] = EDITABLE_FIELDS.filter(
      (field) => task[field] !== fields[field],
    );
    // Tags ignore case (as in the database), so a change of case alone isn't one.
    const tagKey = (tags: readonly string[]) => tags.join('\n').toLowerCase();
    if (tagKey(fields.tags) !== tagKey(task.tags)) changedFields.push('tags');
    if (changedFields.length === 0) return this.journal.unchanged(task);
    // An active task keeps its people, who all have to fit its new type and project too.
    const moved = changedFields.includes('projectId') || changedFields.includes('type');
    if (isActive(task) && moved) {
      const next = { ...task, ...fields };
      for (const assignee of this.usersOf(task.assigneeIds)) {
        if (!doesTasksFor(assignee, this.access.doneBy(next.type))) {
          throw new PortalApiError('type-assignee-mismatch', { name: assignee.name });
        }
        this.access.requireAssignable(assignee, next, actor);
      }
    }
    Object.assign(task, fields);
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'updated', actor, { changedFields }),
    ]);
  }

  /**
   * Deletes the task, keeping it (with its timeline and files) for RESTORE_WINDOW_MS so its
   * deleter can undo. Its creator and assignees are told.
   */
  async deleteTask(taskId: string): Promise<void> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('delete', taskId);
    const data = this.db.data;
    // Its subtasks would be left without their parent: they go first.
    if (data.tasks.some((item) => item.parentId === taskId)) {
      throw new PortalApiError('task-has-subtasks');
    }
    this.purgeTrash();
    const files = Object.fromEntries(
      task.attachments.map((file) => [file.id, data.files[file.id] ?? '']),
    );
    data.trash.push({
      task,
      activity: this.journal.activityOf(taskId),
      files,
      deletedById: actor.id,
      deletedAt: new Date().toISOString(),
    });
    for (const file of task.attachments) delete data.files[file.id];
    this.journal.notify(deletionNotifications(task, actor.id), task, actor.id);
    data.tasks = data.tasks.filter((item) => item.id !== taskId);
    data.activity = data.activity.filter((entry) => entry.taskId !== taskId);
    // Follow-ups keep pointing at the deleted task, marked as deleted.
    for (const item of data.tasks) {
      if (item.followUpOf?.id === taskId) item.followUpOf = { ...item.followUpOf, deleted: true };
    }
    this.db.persist();
  }

  async restoreTask(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    this.purgeTrash();
    const data = this.db.data;
    const index = data.trash.findIndex((entry) => entry.task.id === taskId);
    const entry = data.trash[index];
    if (!entry || (entry.deletedById !== actor.id && !canManage(actor))) {
      throw new PortalApiError('restore-expired');
    }
    const { task } = entry;
    // A subtask comes back only under an open parent: a Done one can't have open subtasks.
    if (task.parentId !== null && !isFinal(task)) {
      const parent = data.tasks.find((item) => item.id === task.parentId);
      if (!parent || isFinal(parent)) throw new PortalApiError('restore-parent-closed');
    }
    // Its project was completed meanwhile: an open task can't come back into it.
    if (!isFinal(task) && this.db.data.projects.find((p) => p.id === task.projectId)?.completedAt) {
      throw new PortalApiError('restore-project-completed');
    }
    // Someone on it was deactivated meanwhile: they can't be given work any more.
    if (isActive(task)) {
      const gone = this.usersOf(task.assigneeIds).find((user) => !user.active);
      if (gone) throw new PortalApiError('restore-assignee-inactive', { name: gone.name });
    }
    data.trash.splice(index, 1);
    // Someone on it started another task meanwhile: this one waits on hold.
    if (task.status === 'in-progress' && this.busyTaskOfPeople(task)) {
      this.stopTimer(task);
      task.status = 'on-hold';
    }
    data.tasks.push(task);
    data.activity.push(...entry.activity);
    Object.assign(data.files, entry.files);
    for (const item of data.tasks) {
      if (item.followUpOf?.id === taskId) item.followUpOf = { ...item.followUpOf, deleted: false };
    }
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [this.journal.entry(task, 'restored', actor)]);
  }

  async approve(taskId: string, input: ApprovalInput): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('approve', taskId);
    const people = this.access.requireAssignees(input.assigneeIds, task, actor);
    const priority = this.validPriority(input.priority, task.priority);
    const dueDate =
      input.dueDate === task.dueDate
        ? validDueDate(input.dueDate)
        : futureDueDate(input.dueDate, todayKey());
    // The start date stays on or before the due date.
    if (task.startDate && dueDate && task.startDate > dueDate) {
      throw new PortalApiError('task-dates-invalid');
    }
    if (!dueDate && this.access.doneBy(task.type) === 'tech-support') {
      throw new PortalApiError('date-required');
    }
    const estimate = validEstimate(input.estimateMinutes);
    const changedFields: (keyof Task)[] = [];
    if (task.priority !== priority) changedFields.push('priority');
    if (task.dueDate !== dueDate) changedFields.push('dueDate');
    task.status = 'assigned';
    task.assigneeIds = people;
    task.confirmedIds = [];
    task.priority = priority;
    task.dueDate = dueDate;
    task.estimateMinutes = estimate;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'approved', actor, {
        assigneeIds: [...people],
        changedFields: changedFields.length > 0 ? changedFields : null,
      }),
    ]);
  }

  async reject(taskId: string, reason: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('reject', taskId);
    const text = requireText(reason, 'reason-required', TEXT_LIMITS.note);
    task.status = 'rejected';
    task.rejectionReason = text;
    // A rejected task will never be done: it leaves its sprint for good.
    task.sprintId = null;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [this.journal.entry(task, 'rejected', actor, { text })]);
  }

  async confirm(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    return this.run('confirm', taskId);
  }

  async hold(taskId: string, note: string | null): Promise<TaskChange> {
    await this.db.delay();
    return this.run('hold', taskId, note);
  }

  async resume(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    return this.run('resume', taskId);
  }

  async requestHold(taskId: string, reason: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('request-hold', taskId);
    const text = requireText(reason, 'hold-reason-required', TEXT_LIMITS.note);
    const now = new Date().toISOString();
    task.request = { type: 'hold', byId: actor.id, at: now, reason: text };
    task.updatedAt = now;
    return this.journal.commit(task, [this.journal.entry(task, 'hold-requested', actor, { text })]);
  }

  async requestResume(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('request-resume', taskId);
    const now = new Date().toISOString();
    task.request = { type: 'resume', byId: actor.id, at: now, reason: null };
    task.updatedAt = now;
    return this.journal.commit(task, [this.journal.entry(task, 'resume-requested', actor)]);
  }

  async cancelRequest(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('cancel-request', taskId);
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [this.journal.entry(task, 'request-cancelled', actor)]);
  }

  async approveRequest(taskId: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('approve-request', taskId);
    return task.request?.type === 'hold'
      ? this.putOnHold(actor, task, 'hold-approved', null)
      : this.putInProgress(actor, task, 'resume-approved');
  }

  async declineRequest(taskId: string, reason: string | null): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('decline-request', taskId);
    const text = optionalText(reason, TEXT_LIMITS.note);
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'request-declined', actor, { text }),
    ]);
  }

  async complete(taskId: string, note: string | null): Promise<TaskChange> {
    await this.db.delay();
    return this.run('complete', taskId, note);
  }

  async reassign(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('reassign', taskId);
    return this.changePeople(actor, task, assigneeIds, 'reassigned');
  }

  async setAssignees(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('assignees', taskId);
    return this.changePeople(actor, task, assigneeIds, 'assignees-changed');
  }

  async comment(
    taskId: string,
    text: string,
    mentionIds: readonly string[] = [],
  ): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('comment', taskId);
    const body = requireText(text, 'comment-required', TEXT_LIMITS.comment);
    const mentions = this.validMentions(task, mentionIds);
    return this.journal.commit(task, [
      this.journal.entry(task, 'comment', actor, {
        text: body,
        mentionIds: mentions.length > 0 ? mentions : null,
      }),
    ]);
  }

  async ask(taskId: string, question: string): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('ask', taskId);
    const text = requireText(question, 'question-required', TEXT_LIMITS.note);
    return this.journal.commit(task, [this.journal.entry(task, 'question', actor, { text })]);
  }

  async answer(taskId: string, questionId: string, text: string): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    if (!canAnswer(task, actor)) throw new PortalApiError('answer-not-allowed');
    const question = this.db.data.activity.find(
      (entry) => entry.id === questionId && entry.taskId === taskId && entry.type === 'question',
    );
    if (!question) throw new PortalApiError('question-not-found');
    const open = openQuestions(this.journal.activityOf(taskId)).some(
      (entry) => entry.id === questionId,
    );
    if (!open) throw new PortalApiError('already-answered');
    const body = requireText(text, 'answer-required', TEXT_LIMITS.note);
    return this.journal.commit(task, [
      this.journal.entry(task, 'answer', actor, { text: body, questionId }),
    ]);
  }

  /**
   * The calendar's quick change, through the same rules as the task page: In Progress is
   * confirming (the assignee) or resuming (an Admin), Completed is marking it done, Pending is an
   * Admin putting it on hold. Anything else is refused, like on the task page.
   */
  async setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    if (trackerStatusOf(task) === status) return this.journal.unchanged(task);
    const action = trackerAction(status, this.access.actions(task, actor));
    if (!action) throw new PortalApiError('not-allowed');
    return this.run(action as WorkflowCommand, taskId);
  }

  // Helpers

  /** Performs one of the work commands, once `action` is allowed. */
  private run(action: WorkflowCommand, taskId: string, note: string | null = null): TaskChange {
    const { actor, task } = this.access.authorize(action, taskId);
    switch (action) {
      case 'confirm':
        return this.confirmReceipt(actor, task);
      case 'resume':
        return this.putInProgress(actor, task, 'resumed');
      case 'hold':
        return this.putOnHold(actor, task, 'paused', optionalText(note, TEXT_LIMITS.note));
      case 'complete':
        return this.markDone(actor, task, optionalText(note, TEXT_LIMITS.note));
    }
  }

  /**
   * The actor received it. The first confirmation starts it: In Progress, unless someone on it
   * already has a task in progress (one per person), then it waits on hold for an Admin. Later
   * confirmations are only recorded.
   */
  private confirmReceipt(actor: User, task: Task): TaskChange {
    const now = new Date().toISOString();
    let busy: Task | undefined;
    if (task.status === 'assigned') {
      busy = this.busyTaskOfPeople(task, actor.id);
      task.status = busy ? 'on-hold' : 'in-progress';
      task.workStartedAt = busy ? null : now; // the countdown starts
    }
    task.confirmedIds = task.assigneeIds.filter(
      (id) => id === actor.id || task.confirmedIds.includes(id),
    );
    task.updatedAt = now;
    return this.journal.commit(task, [
      this.journal.entry(task, 'confirmed', actor, { relatedTaskId: busy?.id ?? null }),
    ]);
  }

  /** Done; a recurring task also gets its next occurrence. */
  private markDone(actor: User, task: Task, note: string | null): TaskChange {
    // A task split into subtasks is done once they all are.
    if (openSubtasks(task, this.db.data.tasks).length > 0) {
      throw new PortalApiError('subtasks-open');
    }
    this.stopTimer(task);
    task.status = 'done';
    task.request = null;
    task.updatedAt = new Date().toISOString();
    const added = [this.journal.entry(task, 'completed', actor, { text: note })];
    const next = this.nextOccurrence(task, actor);
    if (next) {
      this.db.data.tasks.push(next);
      added.push(this.journal.entry(task, 'recurred', actor, { relatedTaskId: next.id }));
      added.push(this.journal.entry(next, 'created', actor, { relatedTaskId: task.id }));
    }
    // A subtask's parent records it, and its assignee and creator hear about it.
    const parent = this.db.data.tasks.find((item) => item.id === task.parentId);
    if (parent) {
      added.push(
        this.journal.entry(parent, 'subtask-completed', actor, { relatedTaskId: task.id }),
      );
    }
    return this.journal.commit(task, added, next ? [next] : []);
  }

  /**
   * The next occurrence of a recurring task: the same work a week or a month after its due date.
   * It goes straight back to the same person when they can still have it; otherwise it waits for
   * approval like a new task. Its checklist starts unticked.
   */
  private nextOccurrence(task: Task, actor: User): Task | null {
    if (task.recurrence === 'none' || !task.dueDate || task.parentId) return null;
    // The next date after this one that isn't already past (a task finished late doesn't start
    // its next copy overdue). Months count from this date, so the 31st stays the 31st where the
    // month has one.
    const due = parseDateValue(task.dueDate);
    const step = (count: number) =>
      task.recurrence === 'weekly' ? addDays(due, 7 * count) : addMonths(due, count);
    const today = todayKey();
    let count = 1;
    let nextDue = step(count);
    while (toDateKey(nextDue) < today) nextDue = step(++count);
    // The people who can still have it keep it; with nobody left it waits for approval.
    const keeps = this.usersOf(task.assigneeIds)
      .filter(
        (person) =>
          doesTasksFor(person, this.access.doneBy(task.type)) &&
          this.access.isAssignable(person, task, actor),
      )
      .map((person) => person.id);
    const now = new Date().toISOString();
    return {
      ...task,
      id: this.db.nextTaskId(),
      dueDate: toDateKey(nextDue),
      // The start moves with the due date, keeping the same lead time.
      startDate: task.startDate
        ? toDateKey(
            addDays(
              parseDateValue(task.startDate),
              Math.round((nextDue.getTime() - due.getTime()) / 86_400_000),
            ),
          )
        : null,
      status: keeps.length > 0 ? 'assigned' : 'pending-approval',
      assigneeIds: keeps,
      confirmedIds: [],
      rejectionReason: null,
      followUpOf: null,
      workedMinutes: 0,
      workStartedAt: null,
      request: null,
      checklist: task.checklist.map((item) => ({
        ...item,
        id: this.db.newId('chk'),
        done: false,
      })),
      links: [],
      attachments: [],
      sprintId: null,
      tags: [...task.tags],
      watcherIds: [...task.watcherIds],
      createdAt: now,
      updatedAt: now,
    };
  }

  private requireFollowUpOriginal(taskId: string, actor: User): Task {
    const original = this.db.data.tasks.find((candidate) => candidate.id === taskId);
    if (
      !original ||
      !canSee(original, actor, this.db.projectOf(original)) ||
      original.status !== 'done'
    ) {
      throw new PortalApiError('follow-up-not-allowed');
    }
    return original;
  }

  /**
   * The people a comment mentions, checked: each must be active and able to see the task (so a
   * mention can't reveal it to anyone else).
   */
  private validMentions(task: Task, ids: readonly string[]): string[] {
    const unique = [...new Set(ids)];
    const project = this.db.projectOf(task);
    for (const id of unique) {
      const user = this.db.data.users.find((candidate) => candidate.id === id);
      if (!user || !user.active || !canSee(task, user, project)) {
        throw new PortalApiError('mention-invalid');
      }
    }
    return unique;
  }

  /** An active priority, or the one the task already has (`kept`), even if archived since. */
  private validPriority(id: string, kept?: string): string {
    const priority = this.db.data.priorities.find((item) => item.id === id);
    if (!priority) throw new PortalApiError('priority-required');
    if (!priority.active && priority.id !== kept) throw new PortalApiError('priority-archived');
    return priority.id;
  }

  /**
   * The task's fields, checked. New tasks need an active type, priority and project; a task
   * being edited (`current`) may keep the ones it already has after they've been archived.
   * Tech Support's types (trips) happen on a given day, maybe at a time and a place; the other
   * types have neither a time nor a place. A new or changed due date can't be in the past.
   */
  private validFields(input: TaskInput, current?: Task): TaskFields {
    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const description = requireText(
      input.description,
      'description-required',
      TEXT_LIMITS.description,
    );
    const type = this.db.data.taskTypes.find((item) => item.id === input.type);
    if (!type) throw new PortalApiError('type-required');
    if (!type.active && type.id !== current?.type) throw new PortalApiError('type-archived');
    const priority = this.validPriority(input.priority, current?.priority);
    const project = this.db.data.projects.find((item) => item.id === input.projectId);
    // A project outside their data scope (data-scope.ts) is one they can't choose.
    const offered = project && this.db.sees('pickProjectIds', project.id);
    if (!project || !(offered || this.db.sees('projectIds', project.id))) {
      throw new PortalApiError('project-required');
    }
    if (!project.active && project.id !== current?.projectId) {
      throw new PortalApiError('project-archived');
    }
    if (project.completedAt !== null && project.id !== current?.projectId) {
      throw new PortalApiError('project-completed');
    }
    const dueDate =
      current && input.dueDate === current.dueDate
        ? validDueDate(input.dueDate)
        : futureDueDate(input.dueDate, todayKey());
    const techSupport = type.doneBy === 'tech-support';
    if (techSupport && !dueDate) throw new PortalApiError('date-required');

    const tags = cleanTags(input.tags ?? current?.tags ?? []);
    if (!tags) throw new PortalApiError('tags-invalid');
    const requirementId =
      input.requirementId === undefined ? (current?.requirementId ?? null) : input.requirementId;
    if (
      requirementId &&
      !this.db.data.requirements.some(
        (item) => item.id === requirementId && item.projectId === project.id,
      )
    ) {
      throw new PortalApiError('requirement-invalid');
    }
    const recurrence = input.recurrence ?? current?.recurrence ?? 'none';
    if (!['none', 'weekly', 'monthly'].includes(recurrence)) {
      throw new PortalApiError('recurrence-invalid');
    }
    if (recurrence !== 'none' && !dueDate) throw new PortalApiError('recurrence-needs-date');
    // A subtask doesn't repeat: each new one would keep its parent from ever being done.
    if (recurrence !== 'none' && current?.parentId) throw new PortalApiError('recurrence-invalid');

    // When work starts (never for trips), not after the due date; may be in the past.
    const startDate = techSupport
      ? null
      : input.startDate === undefined
        ? (current?.startDate ?? null)
        : optionalDay(input.startDate, 'invalid-due-date');
    if (startDate && dueDate && startDate > dueDate) {
      throw new PortalApiError('task-dates-invalid');
    }
    // One of its project's phases; a kept one that the new project lacks is cleared.
    const projectPhase = (name: string | null | undefined) =>
      name
        ? project.phases.find((item) => item.toLowerCase() === name.trim().toLowerCase())
        : undefined;
    let phase: string | null;
    if (input.phase === undefined) {
      phase = projectPhase(current?.phase) ?? null;
    } else if (input.phase === null || input.phase.trim() === '') {
      phase = null;
    } else {
      const known = projectPhase(input.phase);
      if (!known) throw new PortalApiError('phase-invalid');
      phase = known;
    }

    return {
      title,
      description,
      type: type.id,
      priority,
      projectId: project.id,
      dueDate,
      dueTime: techSupport ? validTime(input.dueTime) : null,
      location: techSupport ? optionalText(input.location, TEXT_LIMITS.location) : null,
      tags,
      requirementId,
      recurrence,
      startDate,
      phase,
    };
  }

  /** `userId`'s task in progress (any task they're on), other than `exceptId`. */
  private taskInProgress(userId: string, exceptId: string): Task | undefined {
    return this.db.data.tasks.find(
      (task) =>
        task.id !== exceptId && task.assigneeIds.includes(userId) && task.status === 'in-progress',
    );
  }

  /** The first other task in progress of anyone on `task` (`first` is checked first). */
  private busyTaskOfPeople(task: Task, first?: string): Task | undefined {
    const people = first
      ? [first, ...task.assigneeIds.filter((id) => id !== first)]
      : task.assigneeIds;
    for (const userId of people) {
      const busy = this.taskInProgress(userId, task.id);
      if (busy) return busy;
    }
    return undefined;
  }

  /** The people with these ids, in that order (unknown ids are skipped). */
  private usersOf(ids: readonly string[]): User[] {
    return ids
      .map((id) => this.db.data.users.find((user) => user.id === id))
      .filter((user): user is User => user !== undefined);
  }

  /**
   * The people on an active task become `ids` (reassigning replaces them all, the people dialog
   * adds and takes off). Those added confirm receipt themselves; those taken off lose their
   * confirmation and their open request. With nobody confirmed left, a started task goes back to
   * Assigned and its countdown stops. Someone busy elsewhere can't join a task that stays in
   * progress: a Manager puts their other task on hold first.
   */
  private changePeople(
    actor: User,
    task: Task,
    ids: readonly string[],
    type: 'reassigned' | 'assignees-changed',
  ): TaskChange {
    const people = this.access.requireAssignees(ids, task, actor);
    const before = [...task.assigneeIds];
    const added = people.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !people.includes(id));
    if (added.length === 0 && removed.length === 0) {
      if (type === 'assignees-changed') return this.journal.unchanged(task);
      const name = this.usersOf(people)[0]?.name ?? '';
      throw new PortalApiError('already-assigned', { name });
    }
    const confirmed = task.confirmedIds.filter((id) => !removed.includes(id));
    const restarts = isStarted(task) && confirmed.length === 0;
    if (task.status === 'in-progress' && !restarts) {
      const busy = this.usersOf(added).find((person) => this.taskInProgress(person.id, task.id));
      if (busy) throw new PortalApiError('assignee-busy', { name: busy.name });
    }
    task.assigneeIds = [...before.filter((id) => !removed.includes(id)), ...added];
    task.confirmedIds = confirmed;
    if (task.request && removed.includes(task.request.byId)) task.request = null;
    if (restarts) {
      this.stopTimer(task);
      task.status = 'assigned';
      task.request = null;
    }
    task.updatedAt = new Date().toISOString();
    const entry =
      type === 'reassigned'
        ? { assigneeIds: [...task.assigneeIds], previousAssigneeIds: before }
        : { assigneeIds: added, previousAssigneeIds: removed };
    return this.journal.commit(task, [this.journal.entry(task, type, actor, entry)]);
  }

  private putOnHold(
    actor: User,
    task: Task,
    type: 'paused' | 'hold-approved',
    note: string | null,
  ): TaskChange {
    this.stopTimer(task);
    task.status = 'on-hold';
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [this.journal.entry(task, type, actor, { text: note })]);
  }

  /**
   * In progress again, with the countdown running. Each person on it works on one task at a time,
   * so their other task in progress goes on hold (a shared one for all its people); that entry
   * points at this task.
   */
  private putInProgress(actor: User, task: Task, type: 'resumed' | 'resume-approved'): TaskChange {
    const now = new Date().toISOString();
    const others: Task[] = [];
    for (const userId of task.assigneeIds) {
      const other = this.taskInProgress(userId, task.id);
      if (other && !others.includes(other)) others.push(other);
    }
    const added: TaskActivity[] = [];
    for (const other of others) {
      this.stopTimer(other);
      other.status = 'on-hold';
      other.request = null;
      other.updatedAt = now;
      added.push(this.journal.entry(other, 'paused', actor, { relatedTaskId: task.id }));
    }
    task.status = 'in-progress';
    task.workStartedAt = now;
    task.request = null;
    task.updatedAt = now;
    added.push(this.journal.entry(task, type, actor));
    return this.journal.commit(task, added, others);
  }

  /** Adds the current run (its working hours only) to the minutes worked and stops the countdown. */
  private stopTimer(task: Task): void {
    if (!task.workStartedAt) return;
    const schedule = this.db.data.settings.workSchedule;
    task.workedMinutes = Math.round(workedMinutes(task, Date.now(), schedule));
    task.workStartedAt = null;
  }

  /** Drops deleted tasks that can no longer be restored. */
  private purgeTrash(): void {
    const oldest = Date.now() - RESTORE_WINDOW_MS;
    this.db.data.trash = this.db.data.trash.filter(
      (entry) => Date.parse(entry.deletedAt) >= oldest,
    );
  }
}

/** Where the calendar shows a task: Completed, In Progress, or Pending (everything else). */
function trackerStatusOf(task: Task): TrackerTaskStatus {
  if (task.status === 'done') return 'completed';
  return task.status === 'in-progress' ? 'in-progress' : 'pending';
}

/** The same day `months` later, or the month's last day when it's shorter (Jan 31 → Feb 28). */
function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(date.getDate(), lastDay));
  return result;
}
