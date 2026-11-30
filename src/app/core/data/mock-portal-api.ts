import { InjectionToken, Service, inject } from '@angular/core';
import { DEMO_DATA } from '../demo-mode';
import { ErrorCode } from '../i18n/translations-en';
import {
  ActivityType,
  Client,
  Label,
  Meeting,
  Notification,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectDelay,
  Requirement,
  Sop,
  SopStep,
  Task,
  TaskActivity,
  TaskDoneBy,
  TaskType,
  User,
} from '../models';
import { NotificationDraft, deletionNotifications, notificationsFor } from '../notifications';
import { Session } from '../session';
import { taskNumber } from '../task-filters';
import { LABEL_COLOR_NAMES } from '../task-meta';
import {
  TEAM_ROLES,
  TaskAction,
  assignableRoles,
  availableActions,
  canAnswer,
  canAssign,
  canCreateTasks,
  canManage,
  canSee,
  isActive,
  openQuestions,
} from '../task-workflow';
import { MAX_ESTIMATE_MINUTES, workedMinutes } from '../time-tracking';
import {
  ApprovalInput,
  DelayInput,
  LabelInput,
  MeetingInput,
  NamedItemInput,
  NewLabelInput,
  NewNamedItemInput,
  NewProjectInput,
  NewTaskInput,
  NewUserInput,
  PortalApi,
  PortalApiError,
  PortalData,
  ProjectInput,
  RequirementImportItem,
  RequirementInput,
  SopInput,
  TaskChange,
  TaskInput,
  TrackerTaskStatus,
  UserInput,
} from './portal-api';
import { DEFAULT_PROJECT_PHASES, DEMO_PASSWORD, createStartingData } from './seed-data';

/** Simulated network delay, so loading and saving states show in the demo. Specs set it to 0. */
export const MOCK_LATENCY_MS = new InjectionToken<number>('MOCK_LATENCY_MS', {
  factory: () => 150,
});

/** Bump the version whenever the seed data changes, so browsers pick up the new demo data. */
export const DEMO_DATA_STORAGE_KEY = 'ist-agile-portal.data.v12';

/**
 * Where the published build keeps its data, apart from the demo's, so a new demo doesn't wipe it.
 * Bump it only when the data's shape or the starting master data changes: that wipes everything
 * people entered on the published site.
 */
export const PUBLISHED_DATA_STORAGE_KEY = 'ist-agile-portal.published.v2';

/** Master data with a name that can be archived: projects, clients, task types, priorities. */
interface NamedItem {
  id: string;
  name: string;
  active: boolean;
}

const EDITABLE_FIELDS = [
  'title',
  'description',
  'type',
  'priority',
  'projectId',
  'dueDate',
  'dueTime',
  'location',
] as const satisfies readonly (keyof TaskInput)[];

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What the "server" stores: the portal data (with everyone's notifications) plus passwords.
 * Passwords never leave this class, and each user only ever gets their own notifications.
 */
interface StoredData extends PortalData {
  /** userId → password */
  passwords: Record<string, string>;
}

/**
 * Stand-in for the backend. Keeps the data in localStorage: the demo data in the local copy, and
 * in the published build only what people enter, on top of the people and master data (see
 * DEMO_DATA). Enforces the same rules the real API will (see task-workflow.ts), including who can
 * see which task, and creates the notifications (see notifications.ts) in the same save as each
 * activity entry. The acting user comes from the Session, the way a server reads it from the login
 * token. Refusals are PortalApiErrors with a code the UI translates.
 */
@Service({ autoProvided: false })
export class MockPortalApi implements PortalApi {
  private readonly session = inject(Session);
  private readonly latency = inject(MOCK_LATENCY_MS);
  /** The local copy's demo data; null in the published build, which starts with master data. */
  private readonly demoData = inject(DEMO_DATA);
  private readonly storageKey = this.demoData ? DEMO_DATA_STORAGE_KEY : PUBLISHED_DATA_STORAGE_KEY;
  private data: StoredData = readStoredData(this.storageKey) ?? this.seed();
  private sequence = 0;

  async signIn(email: string, password: string): Promise<User> {
    await this.delay();
    const wanted = email.trim().toLowerCase();
    const user = this.data.users.find((candidate) => candidate.email.toLowerCase() === wanted);
    if (!user || this.data.passwords[user.id] !== password) {
      throw new PortalApiError('invalid-credentials');
    }
    if (!user.active) throw new PortalApiError('account-inactive');
    return clone(user);
  }

  async loadAll(): Promise<PortalData> {
    await this.delay();
    return this.visibleData();
  }

  async resetDemoData(): Promise<PortalData> {
    await this.delay();
    this.data = this.seed();
    return this.visibleData();
  }

  // Master data (Managers and the Admin). Only the Admin manages Managers, and the one Admin
  // account can't be taken over: only it can edit itself, and it can't be deactivated or deleted.

  async createUser(input: NewUserInput): Promise<User> {
    await this.delay();
    const actor = this.requireAdmin();
    const name = this.requireText(input.name, 'name-required');
    const email = this.validEmail(input.email, null);
    if (input.role === 'manager' && actor.role !== 'admin') {
      throw new PortalApiError('managers-admin-only');
    }
    if (!assignableRoles(actor).includes(input.role)) throw new PortalApiError('role-not-allowed');
    const user: User = { id: this.newId('u'), name, email, role: input.role, active: true };
    this.data.users.push(user);
    this.data.passwords[user.id] = DEMO_PASSWORD;
    return this.saved(user);
  }

  async updateUser(userId: string, input: UserInput): Promise<User> {
    await this.delay();
    const actor = this.requireAdmin();
    const user = this.requireUser(userId);
    const self = user.id === actor.id;
    if (user.role === 'admin' && !self) throw new PortalApiError('admin-account');
    const managerInvolved = user.role === 'manager' || input.role === 'manager';
    if (managerInvolved && actor.role !== 'admin' && !self) {
      throw new PortalApiError('managers-admin-only');
    }
    const name = this.requireText(input.name, 'name-required');
    const email = this.validEmail(input.email, user.id);
    const roleChanges = input.role !== user.role;
    const deactivating = user.active && !input.active;
    if (self && (roleChanges || deactivating)) throw new PortalApiError('own-account');
    if (roleChanges) {
      const roles = assignableRoles(actor);
      if (!roles.includes(user.role) || !roles.includes(input.role)) {
        throw new PortalApiError('role-not-allowed');
      }
      // A new role would change who sees their tasks, so it's only for people with no history.
      if (this.hasHistory(user.id)) throw new PortalApiError('role-locked');
    }
    if (
      deactivating &&
      this.data.tasks.some((task) => task.assigneeId === user.id && isActive(task))
    ) {
      throw new PortalApiError('user-has-active-tasks', { name: user.name });
    }
    // Their place on a team was for their old role, and deactivated people can't be given tasks.
    if (roleChanges || deactivating) this.leaveTeams(user.id);
    Object.assign(user, { name, email, role: input.role, active: input.active });
    return this.saved(user);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.delay();
    const actor = this.requireAdmin();
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.role === 'admin') throw new PortalApiError('admin-account');
    if (user.role === 'manager' && actor.role !== 'admin') {
      throw new PortalApiError('managers-admin-only');
    }
    if (this.hasHistory(user.id)) throw new PortalApiError('user-in-use');
    this.leaveTeams(user.id);
    this.data.users = this.data.users.filter((item) => item.id !== user.id);
    this.data.notifications = this.data.notifications.filter((item) => item.userId !== user.id);
    delete this.data.passwords[user.id];
    this.persist();
  }

  async createProduct(input: NewNamedItemInput): Promise<Product> {
    await this.delay();
    this.requireAdmin();
    const name = this.uniqueName(this.data.products, input.name, 'product-exists', null);
    const product: Product = { id: this.newId('pr'), name, active: true };
    this.data.products.push(product);
    return this.saved(product);
  }

  async updateProduct(productId: string, input: NamedItemInput): Promise<Product> {
    await this.delay();
    this.requireAdmin();
    const product = this.requireNamed(this.data.products, productId, 'product-not-found');
    product.name = this.uniqueName(this.data.products, input.name, 'product-exists', product.id);
    product.active = input.active;
    return this.saved(product);
  }

  async deleteProduct(productId: string): Promise<void> {
    await this.delay();
    this.requireAdmin();
    this.requireNamed(this.data.products, productId, 'product-not-found');
    if (
      this.data.projects.some(
        (project) => project.productId === productId || project.systemIds.includes(productId),
      )
    ) {
      throw new PortalApiError('product-in-use');
    }
    this.data.products = this.data.products.filter((product) => product.id !== productId);
    this.persist();
  }

  async createProject(input: NewProjectInput): Promise<Project> {
    await this.delay();
    this.requireAdmin();
    const project: Project = { id: this.newId('p'), ...this.validProject(input), active: true };
    this.data.projects.push(project);
    return this.saved(project);
  }

  async updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    await this.delay();
    this.requireAdmin();
    const project = this.requireNamed(this.data.projects, projectId, 'project-not-found');
    Object.assign(project, this.validProject(input, project), { active: input.active });
    return this.saved(project);
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.delay();
    this.requireAdmin();
    this.requireNamed(this.data.projects, projectId, 'project-not-found');
    if (this.data.tasks.some((task) => task.projectId === projectId)) {
      throw new PortalApiError('project-in-use');
    }
    this.data.projects = this.data.projects.filter((project) => project.id !== projectId);
    this.data.requirements = this.data.requirements.filter((req) => req.projectId !== projectId);
    this.data.delays = this.data.delays.filter((delay) => delay.projectId !== projectId);
    for (const sop of this.data.sops) {
      if (sop.projectId === projectId) sop.projectId = null;
    }
    for (const meeting of this.data.meetings) {
      if (meeting.projectId === projectId) meeting.projectId = null;
    }
    this.persist();
  }

  async addProjectPhase(name: string): Promise<string[]> {
    await this.delay();
    this.requireAdmin();
    const phase = this.requireText(name, 'name-required');
    const exists = this.data.phases.some((item) => item.toLowerCase() === phase.toLowerCase());
    if (!exists) {
      this.data.phases.push(phase);
      this.persist();
    }
    return clone(this.data.phases);
  }

  async createClient(input: NewNamedItemInput): Promise<Client> {
    await this.delay();
    this.requireAdmin();
    const name = this.uniqueName(this.data.clients, input.name, 'client-exists', null);
    const client: Client = { id: this.newId('c'), name, active: true };
    this.data.clients.push(client);
    return this.saved(client);
  }

  async updateClient(clientId: string, input: NamedItemInput): Promise<Client> {
    await this.delay();
    this.requireAdmin();
    const client = this.requireNamed(this.data.clients, clientId, 'client-not-found');
    client.name = this.uniqueName(this.data.clients, input.name, 'client-exists', client.id);
    client.active = input.active;
    return this.saved(client);
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.delay();
    this.requireAdmin();
    this.requireNamed(this.data.clients, clientId, 'client-not-found');
    if (this.data.projects.some((project) => project.clientId === clientId)) {
      throw new PortalApiError('client-in-use');
    }
    this.data.clients = this.data.clients.filter((client) => client.id !== clientId);
    this.persist();
  }

  async createTaskType(input: NewLabelInput): Promise<TaskType> {
    await this.delay();
    this.requireAdmin();
    const fields = this.validLabel(this.data.taskTypes, input, 'type-exists', null);
    // Engineers do new types: Trip is the only type Tech Support do, for now.
    const type: TaskType = { id: this.newId('t'), ...fields, doneBy: 'engineer', active: true };
    this.data.taskTypes.push(type);
    return this.saved(type);
  }

  async updateTaskType(typeId: string, input: LabelInput): Promise<TaskType> {
    await this.delay();
    this.requireAdmin();
    const type = this.requireNamed(this.data.taskTypes, typeId, 'type-not-found');
    const fields = this.validLabel(this.data.taskTypes, input, 'type-exists', type.id);
    Object.assign(type, fields, { active: input.active });
    return this.saved(type);
  }

  async deleteTaskType(typeId: string): Promise<void> {
    await this.delay();
    this.requireAdmin();
    const type = this.requireNamed(this.data.taskTypes, typeId, 'type-not-found');
    if (this.data.tasks.some((task) => task.type === typeId)) {
      throw new PortalApiError('type-in-use');
    }
    // New types are always done by engineers, so this one couldn't be made again.
    if (type.doneBy === 'tech-support') throw new PortalApiError('type-tech-support');
    this.data.taskTypes = this.data.taskTypes.filter((type) => type.id !== typeId);
    this.persist();
  }

  async createPriority(input: NewLabelInput): Promise<Priority> {
    await this.delay();
    this.requireAdmin();
    const fields = this.validLabel(this.data.priorities, input, 'priority-exists', null);
    const level = Math.max(0, ...this.data.priorities.map((priority) => priority.level)) + 1;
    const priority: Priority = { id: this.newId('pr'), ...fields, active: true, level };
    this.data.priorities.push(priority);
    return this.saved(priority);
  }

  async updatePriority(priorityId: string, input: LabelInput): Promise<Priority> {
    await this.delay();
    this.requireAdmin();
    const priority = this.requireNamed(this.data.priorities, priorityId, 'priority-not-found');
    if (!input.active && priority.id === this.data.settings.defaultPriorityId) {
      throw new PortalApiError('priority-is-default');
    }
    const fields = this.validLabel(this.data.priorities, input, 'priority-exists', priority.id);
    Object.assign(priority, fields, { active: input.active });
    return this.saved(priority);
  }

  async deletePriority(priorityId: string): Promise<void> {
    await this.delay();
    this.requireAdmin();
    this.requireNamed(this.data.priorities, priorityId, 'priority-not-found');
    if (priorityId === this.data.settings.defaultPriorityId) {
      throw new PortalApiError('priority-is-default');
    }
    if (this.data.tasks.some((task) => task.priority === priorityId)) {
      throw new PortalApiError('priority-in-use');
    }
    this.data.priorities = this.data.priorities.filter((priority) => priority.id !== priorityId);
    this.persist();
  }

  async reorderPriorities(ids: readonly string[]): Promise<Priority[]> {
    await this.delay();
    this.requireAdmin();
    const byId = new Map(this.data.priorities.map((priority) => [priority.id, priority]));
    const complete =
      ids.length === byId.size &&
      new Set(ids).size === ids.length &&
      ids.every((id) => byId.has(id));
    if (!complete) throw new PortalApiError('priority-not-found');
    ids.forEach((id, index) => {
      const priority = byId.get(id);
      if (priority) priority.level = ids.length - index; // most urgent first
    });
    this.persist();
    return clone(this.data.priorities);
  }

  async updateSettings(input: PortalSettings): Promise<PortalSettings> {
    await this.delay();
    this.requireAdmin();
    const defaultEstimateMinutes = this.validEstimate(input.defaultEstimateMinutes);
    const priority = this.data.priorities.find(
      (item) => item.id === input.defaultPriorityId && item.active,
    );
    if (!priority) throw new PortalApiError('priority-required');
    this.data.settings = { defaultEstimateMinutes, defaultPriorityId: priority.id };
    return this.saved(this.data.settings);
  }

  async markNotificationsRead(ids: readonly string[] | 'all'): Promise<void> {
    await this.delay();
    const actor = this.actor();
    const now = new Date().toISOString();
    for (const notification of this.data.notifications) {
      const wanted = ids === 'all' || ids.includes(notification.id);
      if (notification.userId === actor.id && wanted && !notification.readAt) {
        notification.readAt = now;
      }
    }
    this.persist();
  }

  // Tasks

  async createTask(input: NewTaskInput): Promise<TaskChange> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('create-not-allowed');
    const fields = this.validFields(input);
    const original = input.followUpOf
      ? this.requireFollowUpOriginal(input.followUpOf, actor)
      : null;
    const now = new Date().toISOString();
    const task: Task = {
      id: this.nextTaskId(),
      ...fields,
      status: 'pending-approval',
      createdById: actor.id,
      assigneeId: null,
      rejectionReason: null,
      followUpOf: original ? { id: original.id, title: original.title, deleted: false } : null,
      estimateMinutes: null,
      workedMinutes: 0,
      workStartedAt: null,
      request: null,
      createdAt: now,
      updatedAt: now,
    };
    const added = [this.entry(task, 'created', actor)];
    if (canManage(actor)) {
      // Tasks (and follow-ups) created by an Admin skip approval, so they go straight to someone.
      const assignee = this.requirePerson(input.assigneeId, task);
      this.requireAssignable(assignee, task, actor);
      task.status = 'assigned';
      task.assigneeId = assignee.id;
      task.estimateMinutes = this.validEstimate(
        input.estimateMinutes ?? this.data.settings.defaultEstimateMinutes,
      );
      added.push(this.entry(task, 'approved', actor, { assigneeId: assignee.id }));
    }
    if (original) added.push(this.entry(original, 'follow-up', actor, { relatedTaskId: task.id }));
    this.data.tasks.push(task);
    return this.commit(task, added);
  }

  async updateTask(taskId: string, input: TaskInput): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('edit', taskId);
    const fields = this.validFields(input, task);
    const changedFields = EDITABLE_FIELDS.filter((field) => task[field] !== fields[field]);
    if (changedFields.length === 0) return { task: clone(task), added: [], others: [] };
    // An assigned task keeps its assignee, who has to fit its new type and project too.
    const assignee = this.data.users.find((user) => user.id === task.assigneeId);
    const moved = changedFields.includes('projectId') || changedFields.includes('type');
    if (assignee && isActive(task) && moved) {
      const next = { ...task, ...fields };
      if (this.doneBy(next.type) !== assignee.role) {
        throw new PortalApiError('type-assignee-mismatch', { name: assignee.name });
      }
      this.requireAssignable(assignee, next, actor);
    }
    Object.assign(task, fields);
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [
      this.entry(task, 'updated', actor, { changedFields: [...changedFields] }),
    ]);
  }

  async deleteTask(taskId: string): Promise<void> {
    await this.delay();
    const { actor, task } = this.authorize('delete', taskId);
    this.addNotifications(deletionNotifications(task, actor.id), taskSubject(task), actor.id);
    this.data.tasks = this.data.tasks.filter((item) => item.id !== taskId);
    this.data.activity = this.data.activity.filter((entry) => entry.taskId !== taskId);
    // Follow-ups keep pointing at the deleted task, marked as deleted.
    for (const item of this.data.tasks) {
      if (item.followUpOf?.id === taskId) item.followUpOf = { ...item.followUpOf, deleted: true };
    }
    this.persist();
  }

  async approve(taskId: string, input: ApprovalInput): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('approve', taskId);
    const assignee = this.requirePerson(input.assigneeId, task);
    this.requireAssignable(assignee, task, actor);
    const priority = this.validPriority(input.priority, task.priority);
    const dueDate = this.validDueDate(input.dueDate);
    if (!dueDate && this.doneBy(task.type) === 'tech-support') {
      throw new PortalApiError('date-required');
    }
    const estimate = this.validEstimate(input.estimateMinutes);
    const changedFields: (keyof Task)[] = [];
    if (task.priority !== priority) changedFields.push('priority');
    if (task.dueDate !== dueDate) changedFields.push('dueDate');
    task.status = 'assigned';
    task.assigneeId = assignee.id;
    task.priority = priority;
    task.dueDate = dueDate;
    task.estimateMinutes = estimate;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [
      this.entry(task, 'approved', actor, {
        assigneeId: assignee.id,
        changedFields: changedFields.length > 0 ? changedFields : null,
      }),
    ]);
  }

  async reject(taskId: string, reason: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('reject', taskId);
    const text = this.requireText(reason, 'reason-required');
    task.status = 'rejected';
    task.rejectionReason = text;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [this.entry(task, 'rejected', actor, { text })]);
  }

  async confirm(taskId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('confirm', taskId);
    const now = new Date().toISOString();
    // One task in progress per person: when they're busy, this one waits on hold for an Admin.
    const busy = this.taskInProgress(actor.id, task.id);
    task.status = busy ? 'on-hold' : 'in-progress';
    task.workStartedAt = busy ? null : now; // the countdown starts
    task.updatedAt = now;
    return this.commit(task, [
      this.entry(task, 'confirmed', actor, { relatedTaskId: busy?.id ?? null }),
    ]);
  }

  async hold(taskId: string, note: string | null): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('hold', taskId);
    return this.putOnHold(actor, task, 'paused', note);
  }

  async resume(taskId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('resume', taskId);
    return this.putInProgress(actor, task, 'resumed');
  }

  async requestHold(taskId: string, reason: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('request-hold', taskId);
    const text = this.requireText(reason, 'hold-reason-required');
    const now = new Date().toISOString();
    task.request = { type: 'hold', byId: actor.id, at: now, reason: text };
    task.updatedAt = now;
    return this.commit(task, [this.entry(task, 'hold-requested', actor, { text })]);
  }

  async requestResume(taskId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('request-resume', taskId);
    const now = new Date().toISOString();
    task.request = { type: 'resume', byId: actor.id, at: now, reason: null };
    task.updatedAt = now;
    return this.commit(task, [this.entry(task, 'resume-requested', actor)]);
  }

  async cancelRequest(taskId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('cancel-request', taskId);
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [this.entry(task, 'request-cancelled', actor)]);
  }

  async approveRequest(taskId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('approve-request', taskId);
    return task.request?.type === 'hold'
      ? this.putOnHold(actor, task, 'hold-approved', null)
      : this.putInProgress(actor, task, 'resume-approved');
  }

  async declineRequest(taskId: string, reason: string | null): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('decline-request', taskId);
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [
      this.entry(task, 'request-declined', actor, { text: reason?.trim() || null }),
    ]);
  }

  async complete(taskId: string, note: string | null): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('complete', taskId);
    stopTimer(task);
    task.status = 'done';
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [
      this.entry(task, 'completed', actor, { text: note?.trim() || null }),
    ]);
  }

  async reassign(taskId: string, assigneeId: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('reassign', taskId);
    const assignee = this.requirePerson(assigneeId, task);
    if (assignee.id === task.assigneeId) {
      throw new PortalApiError('already-assigned', { name: assignee.name });
    }
    this.requireAssignable(assignee, task, actor);
    const previousAssigneeId = task.assigneeId;
    // The new assignee has to confirm they received it; their confirmation restarts the timer.
    stopTimer(task);
    task.status = 'assigned';
    task.assigneeId = assignee.id;
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [
      this.entry(task, 'reassigned', actor, { assigneeId: assignee.id, previousAssigneeId }),
    ]);
  }

  async comment(taskId: string, text: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('comment', taskId);
    const body = this.requireText(text, 'comment-required');
    return this.commit(task, [this.entry(task, 'comment', actor, { text: body })]);
  }

  async ask(taskId: string, question: string): Promise<TaskChange> {
    await this.delay();
    const { actor, task } = this.authorize('ask', taskId);
    const text = this.requireText(question, 'question-required');
    return this.commit(task, [this.entry(task, 'question', actor, { text })]);
  }

  async answer(taskId: string, questionId: string, text: string): Promise<TaskChange> {
    await this.delay();
    const actor = this.actor();
    const task = this.requireTask(taskId, actor);
    if (!canAnswer(task, actor)) throw new PortalApiError('answer-not-allowed');
    const question = this.data.activity.find(
      (entry) => entry.id === questionId && entry.taskId === taskId && entry.type === 'question',
    );
    if (!question) throw new PortalApiError('question-not-found');
    const open = openQuestions(this.activityOf(taskId)).some((entry) => entry.id === questionId);
    if (!open) throw new PortalApiError('already-answered');
    const body = this.requireText(text, 'answer-required');
    return this.commit(task, [this.entry(task, 'answer', actor, { text: body, questionId })]);
  }

  async setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange> {
    await this.delay();
    const actor = this.actor();
    const task = this.requireTask(taskId, actor);
    const canAct = canManage(actor) || task.assigneeId === actor.id;
    if (!canAct) throw new PortalApiError('not-allowed');

    const now = new Date().toISOString();
    if (status === 'completed') {
      if (task.status === 'done') return { task: clone(task), added: [], others: [] };
      stopTimer(task);
      task.status = 'done';
      task.request = null;
      task.updatedAt = now;
      return this.commit(task, [this.entry(task, 'completed', actor)]);
    }

    if (status === 'in-progress') {
      if (task.status === 'in-progress') return { task: clone(task), added: [], others: [] };
      if (!task.assigneeId) {
        if (!canManage(actor)) throw new PortalApiError('not-allowed');
        const project = this.projectOf(task);
        const fallbackAssignee = project?.memberIds[0] ?? actor.id;
        task.assigneeId = fallbackAssignee;
        task.estimateMinutes = task.estimateMinutes ?? this.data.settings.defaultEstimateMinutes;
      }
      if (task.status === 'assigned' && task.assigneeId === actor.id) {
        const busy = this.taskInProgress(actor.id, task.id);
        if (!busy) {
          task.status = 'in-progress';
          task.workStartedAt = now;
          task.updatedAt = now;
          return this.commit(task, [this.entry(task, 'confirmed', actor)]);
        }
      }
      return this.putInProgress(actor, task, 'resumed');
    }

    // status === 'pending'
    if (task.status === 'pending-approval' || task.status === 'assigned' || task.status === 'on-hold') {
      return { task: clone(task), added: [], others: [] };
    }
    if (task.status === 'in-progress') {
      return this.putOnHold(actor, task, 'paused', null);
    }
    // Reopening from done/rejected
    stopTimer(task);
    task.status = task.workedMinutes > 0 ? 'on-hold' : task.assigneeId ? 'assigned' : 'pending-approval';
    task.request = null;
    task.updatedAt = now;
    return this.commit(task, [
      this.entry(task, 'updated', actor, { changedFields: ['status'] }),
    ]);
  }

  // SOP & Approvals (Req 2)

  async createSop(input: SopInput): Promise<Sop> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('sop-not-allowed');
    const title = this.requireText(input.title, 'title-required');
    const steps = this.validSopSteps(input.steps);
    const projectId = input.projectId ? this.validOptionalProjectId(input.projectId) : null;
    const requestedStatus = input.status ?? 'draft';
    if (requestedStatus === 'approved' && !canManage(actor)) {
      throw new PortalApiError('sop-not-allowed');
    }
    const status =
      requestedStatus === 'rejected'
        ? 'draft'
        : requestedStatus === 'approved' && canManage(actor)
          ? 'approved'
          : requestedStatus;
    const now = new Date().toISOString();
    const sop: Sop = {
      id: this.newId('sop'),
      title,
      description: input.description.trim(),
      projectId,
      version: 1,
      status,
      steps,
      createdById: actor.id,
      updatedById: actor.id,
      approvedById: status === 'approved' ? actor.id : null,
      approvedAt: status === 'approved' ? now : null,
      rejectionReason: null,
      revisions: [
        {
          version: 1,
          updatedAt: now,
          updatedById: actor.id,
          summary: input.revisionSummary?.trim() || 'Initial version',
          status,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    this.data.sops.unshift(sop);
    return this.saved(sop);
  }

  async updateSop(sopId: string, input: SopInput): Promise<Sop> {
    await this.delay();
    const actor = this.actor();
    const sop = this.requireSop(sopId);
    const canEditSop =
      canManage(actor) ||
      (canCreateTasks(actor) &&
        sop.createdById === actor.id &&
        (sop.status === 'draft' || sop.status === 'rejected'));
    if (!canEditSop) throw new PortalApiError('sop-not-allowed');

    const title = this.requireText(input.title, 'title-required');
    const steps = this.validSopSteps(input.steps);
    const projectId = input.projectId ? this.validOptionalProjectId(input.projectId) : null;
    const nextStatus = input.status ?? sop.status;
    if (nextStatus === 'approved' && !canManage(actor)) {
      throw new PortalApiError('sop-not-allowed');
    }

    const now = new Date().toISOString();
    sop.title = title;
    sop.description = input.description.trim();
    sop.projectId = projectId;
    sop.steps = steps;
    sop.version += 1;
    sop.status = nextStatus;
    if (nextStatus === 'approved' && canManage(actor)) {
      sop.approvedById = actor.id;
      sop.approvedAt = now;
      sop.rejectionReason = null;
    } else if (nextStatus === 'draft' || nextStatus === 'pending-approval') {
      sop.rejectionReason = null;
    }
    sop.updatedById = actor.id;
    sop.updatedAt = now;
    sop.revisions.push({
      version: sop.version,
      updatedAt: now,
      updatedById: actor.id,
      summary: input.revisionSummary?.trim() || `Updated to v${sop.version}`,
      status: sop.status,
    });
    return this.saved(sop);
  }

  async submitSop(sopId: string): Promise<Sop> {
    await this.delay();
    const actor = this.actor();
    const sop = this.requireSop(sopId);
    if (!canManage(actor) && sop.createdById !== actor.id) {
      throw new PortalApiError('sop-not-allowed');
    }
    if (sop.steps.length === 0) throw new PortalApiError('sop-steps-required');
    const now = new Date().toISOString();
    sop.status = 'pending-approval';
    sop.rejectionReason = null;
    sop.updatedById = actor.id;
    sop.updatedAt = now;
    sop.revisions.push({
      version: sop.version,
      updatedAt: now,
      updatedById: actor.id,
      summary: 'Submitted for approval',
      status: 'pending-approval',
    });
    return this.saved(sop);
  }

  async approveSop(sopId: string): Promise<Sop> {
    await this.delay();
    const actor = this.requireAdmin();
    const sop = this.requireSop(sopId);
    const now = new Date().toISOString();
    sop.status = 'approved';
    sop.approvedById = actor.id;
    sop.approvedAt = now;
    sop.rejectionReason = null;
    sop.updatedById = actor.id;
    sop.updatedAt = now;
    sop.revisions.push({
      version: sop.version,
      updatedAt: now,
      updatedById: actor.id,
      summary: 'Approved SOP',
      status: 'approved',
    });
    return this.saved(sop);
  }

  async rejectSop(sopId: string, reason: string): Promise<Sop> {
    await this.delay();
    const actor = this.requireAdmin();
    const sop = this.requireSop(sopId);
    const text = this.requireText(reason, 'reason-required');
    const now = new Date().toISOString();
    sop.status = 'rejected';
    sop.rejectionReason = text;
    sop.approvedById = null;
    sop.approvedAt = null;
    sop.updatedById = actor.id;
    sop.updatedAt = now;
    sop.revisions.push({
      version: sop.version,
      updatedAt: now,
      updatedById: actor.id,
      summary: `Rejected: ${text}`,
      status: 'rejected',
    });
    return this.saved(sop);
  }

  async deleteSop(sopId: string): Promise<void> {
    await this.delay();
    const actor = this.actor();
    const sop = this.requireSop(sopId);
    const allowed =
      canManage(actor) ||
      (canCreateTasks(actor) && sop.createdById === actor.id && sop.status === 'draft');
    if (!allowed) throw new PortalApiError('sop-not-allowed');
    this.data.sops = this.data.sops.filter((item) => item.id !== sopId);
    this.persist();
  }

  // Meetings (Req 3)

  async createMeeting(input: MeetingInput): Promise<Meeting> {
    await this.delay();
    const actor = this.actor();
    const fields = this.validMeeting(input);
    const now = new Date().toISOString();
    const meeting: Meeting = {
      id: this.newId('mtg'),
      ...fields,
      status: input.status ?? 'scheduled',
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.data.meetings.push(meeting);
    return this.saved(meeting);
  }

  async updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting> {
    await this.delay();
    const actor = this.actor();
    const meeting = this.data.meetings.find((item) => item.id === meetingId);
    if (!meeting) throw new PortalApiError('meeting-not-found');
    const canEditMeeting =
      canManage(actor) ||
      meeting.createdById === actor.id ||
      meeting.assigneeIds.includes(actor.id);
    if (!canEditMeeting) throw new PortalApiError('meeting-not-allowed');

    const fields = this.validMeeting(input, meeting);
    Object.assign(meeting, fields, {
      status: input.status ?? meeting.status,
      updatedAt: new Date().toISOString(),
    });
    return this.saved(meeting);
  }

  async deleteMeeting(meetingId: string): Promise<void> {
    await this.delay();
    const actor = this.actor();
    const meeting = this.data.meetings.find((item) => item.id === meetingId);
    if (!meeting) throw new PortalApiError('meeting-not-found');
    if (!canManage(actor) && meeting.createdById !== actor.id) {
      throw new PortalApiError('meeting-not-allowed');
    }
    this.data.meetings = this.data.meetings.filter((item) => item.id !== meetingId);
    this.persist();
  }

  // Requirements & Excel Import (Req 7)

  async createRequirement(input: RequirementInput): Promise<Requirement> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const project = this.validOptionalProjectId(input.projectId);
    const title = this.requireText(input.title, 'title-required');
    const code = input.code.trim() || this.nextRequirementCode(project);
    this.assertNoRequirementDuplicate(project, title, code, null);
    const now = new Date().toISOString();
    const requirement: Requirement = {
      id: this.newId('req'),
      projectId: project,
      code,
      title,
      description: input.description.trim(),
      module: input.module.trim(),
      priority: input.priority.trim() || 'Medium',
      status: input.status,
      source: 'manual',
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.data.requirements.unshift(requirement);
    return this.saved(requirement);
  }

  async importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const project = this.validOptionalProjectId(projectId);
    const now = new Date().toISOString();
    const created: Requirement[] = [];
    const seenTitles = new Set(
      this.data.requirements
        .filter((item) => item.projectId === project)
        .map((item) => item.title.trim().toLowerCase()),
    );
    const seenCodes = new Set(
      this.data.requirements
        .filter((item) => item.projectId === project && item.code.trim() !== '')
        .map((item) => item.code.trim().toLowerCase()),
    );

    let seq = this.data.requirements.filter((item) => item.projectId === project).length + 1;
    for (const item of items) {
      const title = this.requireText(item.title, 'title-required');
      const titleKey = title.toLowerCase();
      let code = item.code.trim();
      if (!code) {
        code = `REQ-${String(seq++).padStart(3, '0')}`;
        while (seenCodes.has(code.toLowerCase())) {
          code = `REQ-${String(seq++).padStart(3, '0')}`;
        }
      }
      const codeKey = code.toLowerCase();
      if (seenTitles.has(titleKey) || seenCodes.has(codeKey)) {
        throw new PortalApiError('requirement-duplicate');
      }
      seenTitles.add(titleKey);
      seenCodes.add(codeKey);
      created.push({
        id: this.newId('req'),
        projectId: project,
        code,
        title,
        description: item.description.trim(),
        module: item.module.trim(),
        priority: item.priority.trim() || 'Medium',
        status: item.status,
        source: 'excel',
        createdById: actor.id,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.data.requirements.unshift(...created);
    this.persist();
    return clone(created);
  }

  async updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const req = this.data.requirements.find((item) => item.id === requirementId);
    if (!req) throw new PortalApiError('requirement-not-found');
    const project = this.validOptionalProjectId(input.projectId);
    const title = this.requireText(input.title, 'title-required');
    const code = input.code.trim() || req.code;
    this.assertNoRequirementDuplicate(project, title, code, req.id);
    Object.assign(req, {
      projectId: project,
      code,
      title,
      description: input.description.trim(),
      module: input.module.trim(),
      priority: input.priority.trim() || 'Medium',
      status: input.status,
      updatedAt: new Date().toISOString(),
    });
    return this.saved(req);
  }

  async deleteRequirement(requirementId: string): Promise<void> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const exists = this.data.requirements.some((item) => item.id === requirementId);
    if (!exists) throw new PortalApiError('requirement-not-found');
    this.data.requirements = this.data.requirements.filter((item) => item.id !== requirementId);
    this.persist();
  }

  // Project Delays (Req 8)

  async createDelay(input: DelayInput): Promise<ProjectDelay> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const fields = this.validDelay(input);
    const now = new Date().toISOString();
    const delayRecord: ProjectDelay = {
      id: this.newId('dly'),
      ...fields,
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.data.delays.unshift(delayRecord);
    return this.saved(delayRecord);
  }

  async updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const delayRecord = this.data.delays.find((item) => item.id === delayId);
    if (!delayRecord) throw new PortalApiError('delay-not-found');
    const fields = this.validDelay(input);
    Object.assign(delayRecord, fields, { updatedAt: new Date().toISOString() });
    return this.saved(delayRecord);
  }

  async deleteDelay(delayId: string): Promise<void> {
    await this.delay();
    const actor = this.actor();
    if (!canCreateTasks(actor)) throw new PortalApiError('not-allowed');
    const exists = this.data.delays.some((item) => item.id === delayId);
    if (!exists) throw new PortalApiError('delay-not-found');
    this.data.delays = this.data.delays.filter((item) => item.id !== delayId);
    this.persist();
  }

  // Helpers

  private delay(): Promise<void> {
    if (this.latency <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, this.latency));
  }

  private newId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${(this.sequence++).toString(36)}`;
  }

  /** Fresh data, saved: the demo data, or (published build) the people and master data only. */
  private seed(): StoredData {
    const start = this.demoData?.() ?? createStartingData();
    const data: StoredData = {
      ...start,
      passwords: Object.fromEntries(start.users.map((user) => [user.id, DEMO_PASSWORD])),
    };
    writeStoredData(this.storageKey, data);
    return data;
  }

  private persist(): void {
    writeStoredData(this.storageKey, this.data);
  }

  /** Writes everything and returns a copy of `item`, so callers can't change stored data. */
  private saved<T>(item: T): T {
    this.persist();
    return clone(item);
  }

  /**
   * What the signed-in user may see: all master data (deactivated and archived entries too,
   * since their names stay on tasks), their own tasks and their projects' tasks (Admin: all), and
   * only their own notifications.
   */
  private visibleData(): PortalData {
    const signedIn = this.session.currentUser();
    const viewer =
      signedIn && this.data.users.find((user) => user.id === signedIn.id && user.active);
    const tasks = viewer
      ? this.data.tasks.filter((task) => canSee(task, viewer, this.projectOf(task)))
      : [];
    const visibleIds = new Set(tasks.map((task) => task.id));
    return clone({
      users: this.data.users,
      products: this.data.products,
      projects: this.data.projects,
      clients: this.data.clients,
      taskTypes: this.data.taskTypes,
      priorities: this.data.priorities,
      settings: this.data.settings,
      phases: this.data.phases,
      tasks,
      activity: this.data.activity.filter((entry) => visibleIds.has(entry.taskId)),
      notifications: viewer
        ? this.data.notifications
            .filter((notification) => notification.userId === viewer.id)
            .sort((a, b) => b.at.localeCompare(a.at))
        : [],
      sops: viewer ? this.data.sops : [],
      meetings: viewer ? this.data.meetings : [],
      requirements: viewer ? this.data.requirements : [],
      delays: viewer ? this.data.delays : [],
    });
  }

  /** The signed-in user, as the "server" knows them. A deactivated account can't do anything. */
  private actor(): User {
    const signedIn = this.session.currentUser();
    const user = signedIn && this.data.users.find((candidate) => candidate.id === signedIn.id);
    if (!user || !user.active) throw new PortalApiError('sign-in-required');
    return user;
  }

  private requireAdmin(): User {
    const actor = this.actor();
    if (!canManage(actor)) throw new PortalApiError('admin-only');
    return actor;
  }

  private requireUser(userId: string): User {
    const user = this.data.users.find((candidate) => candidate.id === userId);
    if (!user) throw new PortalApiError('user-not-found');
    return user;
  }

  /** A valid email nobody else uses (`ownerId` may keep their own), in lower case. */
  private validEmail(value: string, ownerId: string | null): string {
    const email = value.trim().toLowerCase();
    if (!EMAIL.test(email)) throw new PortalApiError('email-invalid');
    const taken = this.data.users.some(
      (user) => user.id !== ownerId && user.email.toLowerCase() === email,
    );
    if (taken) throw new PortalApiError('email-taken');
    return email;
  }

  /** Whether any task, timeline entry or notification refers to the person. */
  private hasHistory(userId: string): boolean {
    return (
      this.data.tasks.some((task) => task.createdById === userId || task.assigneeId === userId) ||
      this.data.activity.some(
        (entry) =>
          entry.actorId === userId ||
          entry.assigneeId === userId ||
          entry.previousAssigneeId === userId,
      ) ||
      this.data.notifications.some(
        (notification) => notification.actorId === userId || notification.assigneeId === userId,
      )
    );
  }

  private requireNamed<T extends NamedItem>(list: readonly T[], id: string, missing: ErrorCode): T {
    const item = list.find((candidate) => candidate.id === id);
    if (!item) throw new PortalApiError(missing);
    return item;
  }

  /** The trimmed name, unless another item in `list` already has it (ignoring case). */
  private uniqueName(
    list: readonly NamedItem[],
    value: string,
    taken: ErrorCode,
    ownId: string | null,
  ): string {
    const name = this.requireText(value, 'name-required');
    const wanted = name.toLowerCase();
    const other = list.find((item) => item.id !== ownId && item.name.toLowerCase() === wanted);
    if (other) throw new PortalApiError(taken, { name: other.name });
    return name;
  }

  /** A task type's or priority's names and color, checked. */
  private validLabel(
    list: readonly Label[],
    input: NewLabelInput,
    taken: ErrorCode,
    ownId: string | null,
  ): NewLabelInput {
    const name = this.uniqueName(list, input.name, taken, ownId);
    if (!LABEL_COLOR_NAMES.includes(input.color)) throw new PortalApiError('color-invalid');
    return { name, nameAr: input.nameAr.trim(), color: input.color };
  }

  private authorize(action: TaskAction, taskId: string): { actor: User; task: Task } {
    const actor = this.actor();
    const task = this.requireTask(taskId, actor);
    const actions = availableActions(task, actor, this.activityOf(taskId), this.projectOf(task));
    if (!actions.includes(action)) throw new PortalApiError('not-allowed');
    return { actor, task };
  }

  /** Tasks the user can't see are "not found", exactly like tasks that don't exist. */
  private requireTask(taskId: string, actor: User): Task {
    const task = this.data.tasks.find((candidate) => candidate.id === taskId);
    if (!task || !canSee(task, actor, this.projectOf(task))) {
      throw new PortalApiError('task-not-found', { id: taskId });
    }
    return task;
  }

  private requireFollowUpOriginal(taskId: string, actor: User): Task {
    const original = this.data.tasks.find((candidate) => candidate.id === taskId);
    if (
      !original ||
      !canSee(original, actor, this.projectOf(original)) ||
      original.status !== 'done'
    ) {
      throw new PortalApiError('follow-up-not-allowed');
    }
    return original;
  }

  private projectOf(task: Task): Project | undefined {
    return this.data.projects.find((project) => project.id === task.projectId);
  }

  /** Who does the tasks of a type: engineers, or Tech Support (trips). */
  private doneBy(typeId: string): TaskDoneBy {
    return this.data.taskTypes.find((type) => type.id === typeId)?.doneBy ?? 'engineer';
  }

  /**
   * Someone active with the role `task`'s type is done by: an engineer, or a Tech Support member
   * for a trip. Deactivated people can't be given tasks.
   */
  private requirePerson(userId: string | null, task: Pick<Task, 'type'>): User {
    const doneBy = this.doneBy(task.type);
    const person = this.data.users.find(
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
  private requireAssignable(
    person: User,
    task: Pick<Task, 'type' | 'projectId' | 'createdById'>,
    actor: User,
  ): void {
    const project = this.data.projects.find((item) => item.id === task.projectId);
    const context = { doneBy: this.doneBy(task.type), project, createdById: task.createdById };
    if (!canAssign(person, context, actor)) {
      throw new PortalApiError('assignee-not-on-team', {
        name: person.name,
        project: project?.name ?? '',
      });
    }
  }

  /**
   * A team, checked: active Tech Support members and engineers, each once. `current` may keep
   * members who have been deactivated since.
   */
  private validMembers(ids: readonly string[], current?: Project): string[] {
    const unique = [...new Set(ids)];
    for (const id of unique) {
      const user = this.data.users.find((candidate) => candidate.id === id);
      const allowed =
        user !== undefined &&
        TEAM_ROLES.includes(user.role) &&
        (user.active || (current?.memberIds.includes(id) ?? false));
      if (!allowed) throw new PortalApiError('member-invalid');
    }
    return unique;
  }

  /** Takes someone off every project's team. */
  private leaveTeams(userId: string): void {
    for (const project of this.data.projects) {
      if (project.memberIds.includes(userId)) {
        project.memberIds = project.memberIds.filter((id) => id !== userId);
      }
    }
  }

  private requireText(value: string, code: ErrorCode): string {
    const text = value.trim();
    if (!text) throw new PortalApiError(code);
    return text;
  }

  private validEstimate(minutes: number): number {
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_ESTIMATE_MINUTES) {
      throw new PortalApiError('invalid-estimate');
    }
    return Math.round(minutes);
  }

  private validDueDate(value: string | null): string | null {
    if (value === null || value === '') return null;
    if (!DATE_KEY.test(value)) throw new PortalApiError('invalid-due-date');
    return value;
  }

  /** 'HH:mm', or null when left empty. */
  private validTime(value: string | null): string | null {
    if (value === null || value === '') return null;
    if (!TIME.test(value)) throw new PortalApiError('invalid-time');
    return value;
  }

  /** An active priority, or the one the task already has (`kept`), even if archived since. */
  private validPriority(id: string, kept?: string): string {
    const priority = this.data.priorities.find((item) => item.id === id);
    if (!priority) throw new PortalApiError('priority-required');
    if (!priority.active && priority.id !== kept) throw new PortalApiError('priority-archived');
    return priority.id;
  }

  /** An active project, or the one already in use (`kept`), even if archived since. */
  private validProjectId(id: string | null, kept?: string | null): Project {
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) throw new PortalApiError('project-required');
    if (!project.active && project.id !== kept) throw new PortalApiError('project-archived');
    return project;
  }

  /**
   * A project's fields, checked: only `name` is required. Systems/product, main client, team,
   * phase, and targetGoLiveDate are all optional and editable later.
   */
  private validProject(
    input: NewProjectInput,
    current?: Project,
  ): Omit<Project, 'id' | 'active'> {
    const name = this.uniqueName(
      this.data.projects,
      input.name,
      'project-exists',
      current?.id ?? null,
    );

    const existingSystems = current?.systemIds ?? (current?.productId ? [current.productId] : []);
    let systemIds: string[];
    if (input.systemIds !== undefined) {
      systemIds = [...new Set(input.systemIds.filter((id) => id !== ''))];
    } else if (input.productId !== undefined) {
      systemIds = input.productId ? [input.productId] : [];
    } else {
      systemIds = [...existingSystems];
    }

    for (const sysId of systemIds) {
      const product = this.data.products.find((item) => item.id === sysId);
      if (!product) throw new PortalApiError('product-not-found');
      const kept = current?.productId === sysId || (current?.systemIds.includes(sysId) ?? false);
      if (!product.active && !kept) {
        throw new PortalApiError('product-archived');
      }
    }

    let productId: string | null = systemIds[0] ?? null;
    if (input.productId) {
      const primary = this.data.products.find((item) => item.id === input.productId);
      if (!primary) throw new PortalApiError('product-not-found');
      const kept =
        current?.productId === primary.id || (current?.systemIds.includes(primary.id) ?? false);
      if (!primary.active && !kept) {
        throw new PortalApiError('product-archived');
      }
      productId = primary.id;
      if (!systemIds.includes(primary.id)) {
        systemIds = [primary.id, ...systemIds];
      }
    }

    const clientId =
      input.clientId === undefined ? (current?.clientId ?? null) : input.clientId || null;
    if (clientId) {
      const client = this.data.clients.find((item) => item.id === clientId);
      if (!client) throw new PortalApiError('client-not-found');
      if (!client.active && client.id !== current?.clientId) {
        throw new PortalApiError('client-archived');
      }
    }

    const memberIds =
      input.memberIds === undefined
        ? [...(current?.memberIds ?? [])]
        : this.validMembers(input.memberIds, current);

    const phase =
      input.phase === undefined ? (current?.phase ?? null) : input.phase?.trim() || null;
    if (phase && !this.data.phases.some((item) => item.toLowerCase() === phase.toLowerCase())) {
      this.data.phases.push(phase);
    }

    const targetGoLiveDate =
      input.targetGoLiveDate === undefined
        ? (current?.targetGoLiveDate ?? null)
        : this.validDueDate(input.targetGoLiveDate);

    return {
      name,
      productId,
      systemIds,
      clientId,
      memberIds,
      phase,
      targetGoLiveDate,
    };
  }

  private requireSop(sopId: string): Sop {
    const sop = this.data.sops.find((item) => item.id === sopId);
    if (!sop) throw new PortalApiError('sop-not-found');
    return sop;
  }

  private validSopSteps(steps: SopInput['steps']): SopStep[] {
    const cleaned = steps
      .map((step, index) => ({
        id: step.id?.trim() || this.newId('step'),
        order: index + 1,
        title: step.title.trim(),
        description: step.description.trim(),
        note: step.note.trim(),
        completed: Boolean(step.completed),
      }))
      .filter((step) => step.title !== '');
    if (cleaned.length === 0) throw new PortalApiError('sop-steps-required');
    return cleaned;
  }

  private validOptionalProjectId(projectId: string): string {
    const project = this.data.projects.find((item) => item.id === projectId);
    if (!project) throw new PortalApiError('project-not-found');
    return project.id;
  }

  private validMeeting(input: MeetingInput, current?: Meeting) {
    const title = this.requireText(input.title, 'title-required');
    const date = this.validDueDate(input.date);
    if (!date) throw new PortalApiError('date-required');
    const time = this.validTime(input.time) ?? '09:00';
    const projectId = input.projectId ? this.validOptionalProjectId(input.projectId) : null;
    const assigneeIds = [...new Set(input.assigneeIds)];
    for (const id of assigneeIds) {
      const user = this.data.users.find((candidate) => candidate.id === id);
      const kept = current?.assigneeIds.includes(id) ?? false;
      if (!user || (!user.active && !kept)) throw new PortalApiError('user-not-found');
    }
    return {
      title,
      description: input.description.trim(),
      date,
      time,
      projectId,
      assigneeIds,
      location: input.location?.trim() || null,
    };
  }

  private nextRequirementCode(projectId: string): string {
    const count = this.data.requirements.filter((item) => item.projectId === projectId).length + 1;
    let candidate = `REQ-${String(count).padStart(3, '0')}`;
    let step = count;
    while (
      this.data.requirements.some(
        (item) =>
          item.projectId === projectId && item.code.toLowerCase() === candidate.toLowerCase(),
      )
    ) {
      step += 1;
      candidate = `REQ-${String(step).padStart(3, '0')}`;
    }
    return candidate;
  }

  private assertNoRequirementDuplicate(
    projectId: string,
    title: string,
    code: string,
    ownId: string | null,
  ): void {
    const tKey = title.trim().toLowerCase();
    const cKey = code.trim().toLowerCase();
    const dup = this.data.requirements.some(
      (item) =>
        item.id !== ownId &&
        item.projectId === projectId &&
        (item.title.trim().toLowerCase() === tKey ||
          (cKey !== '' && item.code.trim().toLowerCase() === cKey)),
    );
    if (dup) throw new PortalApiError('requirement-duplicate');
  }

  private validDelay(input: DelayInput) {
    const projectId = this.validOptionalProjectId(input.projectId);
    const reason = this.requireText(input.reason, 'delay-reason-required');
    const startDate = this.validDueDate(input.startDate);
    if (!startDate) throw new PortalApiError('date-required');
    const expectedResolutionDate = this.validDueDate(input.expectedResolutionDate);
    const actualResolutionDate = this.validDueDate(input.actualResolutionDate);
    if (
      (expectedResolutionDate && expectedResolutionDate < startDate) ||
      (actualResolutionDate && actualResolutionDate < startDate)
    ) {
      throw new PortalApiError('delay-dates-invalid');
    }
    return {
      projectId,
      source: input.source,
      reason,
      startDate,
      expectedResolutionDate,
      actualResolutionDate,
      notes: input.notes.trim(),
    };
  }

  /**
   * The task's fields, checked. New tasks need an active type, priority and project; a task
   * being edited (`current`) may keep the ones it already has after they've been archived.
   * Tech Support's types (trips) happen on a given day, maybe at a time and a place; the other
   * types have neither a time nor a place.
   */
  private validFields(input: TaskInput, current?: Task): TaskInput {
    const title = this.requireText(input.title, 'title-required');
    const description = this.requireText(input.description, 'description-required');
    const type = this.data.taskTypes.find((item) => item.id === input.type);
    if (!type) throw new PortalApiError('type-required');
    if (!type.active && type.id !== current?.type) throw new PortalApiError('type-archived');
    const priority = this.validPriority(input.priority, current?.priority);
    const project = this.validProjectId(input.projectId, current?.projectId);
    const dueDate = this.validDueDate(input.dueDate);
    const techSupport = type.doneBy === 'tech-support';
    if (techSupport && !dueDate) throw new PortalApiError('date-required');
    return {
      title,
      description,
      type: type.id,
      priority,
      projectId: project.id,
      dueDate,
      dueTime: techSupport ? this.validTime(input.dueTime) : null,
      location: techSupport ? input.location?.trim() || null : null,
    };
  }

  private activityOf(taskId: string): TaskActivity[] {
    return this.data.activity.filter((entry) => entry.taskId === taskId);
  }

  private taskInProgress(assigneeId: string, exceptId: string): Task | undefined {
    return this.data.tasks.find(
      (task) =>
        task.id !== exceptId && task.assigneeId === assigneeId && task.status === 'in-progress',
    );
  }

  private putOnHold(
    actor: User,
    task: Task,
    type: 'paused' | 'hold-approved',
    note: string | null,
  ): TaskChange {
    stopTimer(task);
    task.status = 'on-hold';
    task.request = null;
    task.updatedAt = new Date().toISOString();
    return this.commit(task, [this.entry(task, type, actor, { text: note?.trim() || null })]);
  }

  /**
   * In progress again, with the countdown running. The assignee works on one task at a time, so
   * their other task in progress goes on hold; that entry points at this task.
   */
  private putInProgress(actor: User, task: Task, type: 'resumed' | 'resume-approved'): TaskChange {
    const now = new Date().toISOString();
    const other = task.assigneeId ? this.taskInProgress(task.assigneeId, task.id) : undefined;
    const added: TaskActivity[] = [];
    if (other) {
      stopTimer(other);
      other.status = 'on-hold';
      other.request = null;
      other.updatedAt = now;
      added.push(this.entry(other, 'paused', actor, { relatedTaskId: task.id }));
    }
    task.status = 'in-progress';
    task.workStartedAt = now;
    task.request = null;
    task.updatedAt = now;
    added.push(this.entry(task, type, actor));
    return this.commit(task, added, other ? [other] : []);
  }

  private nextTaskId(): string {
    const highest = Math.max(1000, ...this.data.tasks.map((task) => taskNumber(task.id)));
    return `IST-${highest + 1}`;
  }

  private entry(
    task: Task,
    type: ActivityType,
    actor: User,
    extra: Partial<TaskActivity> = {},
  ): TaskActivity {
    return {
      id: this.newId('act'),
      taskId: task.id,
      type,
      actorId: actor.id,
      at: new Date().toISOString(),
      text: null,
      assigneeId: null,
      previousAssigneeId: null,
      questionId: null,
      relatedTaskId: null,
      changedFields: null,
      ...extra,
    };
  }

  /** `about`: the task the notifications are about. */
  private addNotifications(
    drafts: readonly NotificationDraft[],
    about: { subject: Notification['subject']; id: string; title: string },
    actorId: string,
  ): void {
    const at = new Date().toISOString();
    for (const draft of drafts) {
      // Deactivated people can't sign in to read them.
      if (!this.data.users.some((user) => user.id === draft.userId && user.active)) continue;
      const notification: Notification = {
        id: this.newId('n'),
        ...draft,
        subject: about.subject,
        subjectId: about.id,
        subjectTitle: about.title,
        actorId,
        at,
        readAt: null,
      };
      this.data.notifications.push(notification);
    }
  }

  /**
   * Saves the new activity, creates the notifications it causes (in the same save, the way the
   * backend will), and returns copies so callers can't change the stored data by accident.
   * `others` are further tasks the command changed (see TaskChange).
   */
  private commit(task: Task, added: TaskActivity[], others: Task[] = []): TaskChange {
    this.data.activity.push(...added);
    for (const entry of added) {
      const subject =
        entry.taskId === task.id
          ? task
          : this.data.tasks.find((candidate) => candidate.id === entry.taskId);
      if (!subject) continue;
      const drafts = notificationsFor(entry, subject, this.activityOf(subject.id), this.data.users);
      this.addNotifications(drafts, taskSubject(subject), entry.actorId);
    }
    this.persist();
    return { task: clone(task), added: clone(added), others: clone(others) };
  }
}

function taskSubject(task: Task): { subject: 'task'; id: string; title: string } {
  return { subject: 'task', id: task.id, title: task.title };
}

/** Adds the current run to the minutes worked and stops the countdown. */
function stopTimer(task: Task): void {
  if (!task.workStartedAt) return;
  task.workedMinutes = Math.round(workedMinutes(task, Date.now()));
  task.workStartedAt = null;
}

function readStoredData(key: string): StoredData | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredData>;
    const lists = [
      data.users,
      data.products,
      data.projects,
      data.clients,
      data.taskTypes,
      data.priorities,
      data.tasks,
      data.activity,
      data.notifications,
    ];
    const isObject = (value: unknown) => typeof value === 'object' && value !== null;
    const complete =
      lists.every((list) => Array.isArray(list)) &&
      isObject(data.settings) &&
      isObject(data.passwords);
    if (!complete) return null;

    // Safely normalize legacy projects or missing feature collections.
    const projects = (data.projects ?? []).map((p) => ({
      ...p,
      productId: p.productId ?? null,
      systemIds: Array.isArray(p.systemIds)
        ? p.systemIds
        : p.productId
          ? [p.productId]
          : [],
      phase: p.phase ?? null,
      targetGoLiveDate: p.targetGoLiveDate ?? null,
    }));

    return {
      ...(data as StoredData),
      projects,
      phases: Array.isArray(data.phases) && data.phases.length > 0
        ? data.phases
        : [...DEFAULT_PROJECT_PHASES],
      sops: Array.isArray(data.sops) ? data.sops : [],
      meetings: Array.isArray(data.meetings) ? data.meetings : [],
      requirements: Array.isArray(data.requirements) ? data.requirements : [],
      delays: Array.isArray(data.delays) ? data.delays : [],
    };
  } catch {
    return null;
  }
}

function writeStoredData(key: string, data: StoredData): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // Storage unavailable (e.g. private mode): changes last until the page is reloaded.
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
