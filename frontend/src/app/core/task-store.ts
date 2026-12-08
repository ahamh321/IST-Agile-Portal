import { Service, computed, inject, signal } from '@angular/core';
import {
  ApprovalInput,
  AttachmentContent,
  AttachmentUpload,
  ChecklistItemInput,
  DailyUpdateInput,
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
  PortalData,
  ProfileInput,
  ProjectInput,
  RequirementImportItem,
  RequirementInput,
  SopInput,
  SprintInput,
  SubtaskInput,
  TaskChange,
  TaskInput,
  TaskPlanInput,
  TrackerTaskStatus,
  UserInput,
} from './data/portal-api';
import { byNewestDay } from './daily-updates';
import { I18n } from './i18n/i18n';
import {
  Client,
  Label,
  Meeting,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectDelay,
  DailyUpdate,
  Requirement,
  Sop,
  Sprint,
  Task,
  TaskActivity,
  TaskDoneBy,
  TaskLinkType,
  TaskType,
  User,
} from './models';
import { Permission, RolePermissions, defaultRolePermissions, hasPermission } from './permissions';
import { Session } from './session';
import { canAssign, isActive, isOnTeam, openQuestions } from './task-workflow';
import { DEFAULT_ESTIMATE_MINUTES, DEFAULT_WORK_SCHEDULE } from './time-tracking';

/** A project's team, split by role, each list by name. */
export interface ProjectTeamMembers {
  techSupport: User[];
  engineers: User[];
}

/**
 * Who a task can go to (see canAssign): its project's team (plus a trip's creator), and others
 * only the Admin may pick. Each list by name.
 */
export interface AssigneeChoices {
  /** Who does tasks of its type: engineers, or Tech Support for trips. */
  doneBy: TaskDoneBy;
  team: User[];
  others: User[];
}

/** What `assigneeChoices` needs about the task: its type, its project, and who created it. */
export type AssignmentTask = Pick<Task, 'type' | 'projectId'> & { createdById: string | null };

const EMPTY_ACTIVITY: readonly TaskActivity[] = [];

/**
 * Everything the signed-in user may see, as signals, so every screen updates as soon as
 * something changes. Every change goes through PortalApi; the store applies what it returns.
 * Reload (`load()`) whenever the signed-in user changes: each user sees different tasks.
 */
@Service()
export class TaskStore {
  private readonly api = inject(PortalApi);
  private readonly session = inject(Session);
  private readonly i18n = inject(I18n);
  private readonly state = signal<PortalData>({
    users: [],
    products: [],
    projects: [],
    clients: [],
    taskTypes: [],
    priorities: [],
    settings: {
      defaultEstimateMinutes: DEFAULT_ESTIMATE_MINUTES,
      defaultPriorityId: '',
      workSchedule: DEFAULT_WORK_SCHEDULE,
    },
    phases: [],
    tasks: [],
    activity: [],
    notifications: [],
    sops: [],
    meetings: [],
    requirements: [],
    delays: [],
    sprints: [],
    dailyUpdates: [],
    rolePermissions: defaultRolePermissions(),
  });

  constructor() {
    // Someone changed the data in another tab (later: the server pushes a change): reload, so
    // this tab shows it and doesn't act on stale data.
    this.api.onExternalChange(() => {
      if (this.session.currentUser()) void this.load();
    });
  }

  // Master data. The full lists include deactivated and archived entries (their names stay on
  // tasks): use them for names and filters, and the active ones for choices on new tasks.

  readonly currentUser = this.session.currentUser;
  readonly users = computed(() => this.state().users);
  readonly activeUsers = computed(() => this.users().filter((user) => user.active));
  /** The engineers tasks can be given to (active ones). Filters use every engineer. */
  readonly engineers = computed(() =>
    this.activeUsers().filter((user) => user.role === 'engineer'),
  );
  /** IST's products: Forwarding, Shipping, Fleet… */
  readonly products = computed(() => this.state().products);
  readonly activeProducts = computed(() => this.products().filter((product) => product.active));
  /** Each project is a product at one company; `clientId` links it to its main client. */
  readonly projects = computed(() => this.state().projects);
  readonly activeProjects = computed(() => this.projects().filter((project) => project.active));
  /** Main clients. */
  readonly clients = computed(() => this.state().clients);
  readonly activeClients = computed(() => this.clients().filter((client) => client.active));
  readonly taskTypes = computed(() => this.state().taskTypes);
  readonly activeTaskTypes = computed(() => this.taskTypes().filter((type) => type.active));
  /** Most urgent first. */
  readonly priorities = computed(() =>
    [...this.state().priorities].sort((a, b) => b.level - a.level),
  );
  readonly activePriorities = computed(() =>
    this.priorities().filter((priority) => priority.active),
  );
  /** Priority id → level, for sorting tasks by priority. */
  readonly priorityLevels = computed<ReadonlyMap<string, number>>(
    () => new Map(this.priorities().map((priority) => [priority.id, priority.level])),
  );
  readonly settings = computed(() => this.state().settings);
  readonly phases = computed(() => this.state().phases);

  readonly tasks = computed(() => this.state().tasks);
  readonly activity = computed(() => this.state().activity);
  /** The signed-in user's notifications, newest first. */
  readonly notifications = computed(() => this.state().notifications);
  readonly unreadCount = computed(
    () => this.notifications().filter((notification) => !notification.readAt).length,
  );
  readonly sops = computed(() => this.state().sops);
  readonly meetings = computed(() => this.state().meetings);
  readonly requirements = computed(() => this.state().requirements);
  readonly delays = computed(() => this.state().delays);
  /** Newest first. */
  readonly sprints = computed(() => this.state().sprints);
  /** The daily updates the user may see, newest day first. */
  readonly dailyUpdates = computed(() => this.state().dailyUpdates);

  /** What each role may open and do (see permissions.ts). */
  readonly rolePermissions = computed(() => this.state().rolePermissions);
  /**
   * Whether the signed-in user may open or do `permission`. Reads signals, so templates and
   * computeds update when the Admin changes the matrix.
   */
  can(permission: Permission): boolean {
    const user = this.session.currentUser();
    return hasPermission(user, permission, this.rolePermissions());
  }
  /** The sprint under way, if any (only one at a time). */
  readonly activeSprint = computed(() =>
    this.sprints().find((sprint) => sprint.status === 'active'),
  );
  /** Every tag in use on the tasks the user sees, A to Z. */
  readonly tags = computed(() =>
    [...new Set(this.tasks().flatMap((task) => task.tags))].sort((a, b) => a.localeCompare(b)),
  );

  private readonly usersById = computed(() => byId(this.users()));
  private readonly productsById = computed(() => byId(this.products()));
  /** Every project by id (task filters look up a task's product and main client here). */
  readonly projectsById = computed<ReadonlyMap<string, Project>>(() => byId(this.projects()));
  private readonly clientsById = computed(() => byId(this.clients()));
  private readonly typesById = computed(() => byId(this.taskTypes()));
  private readonly prioritiesById = computed(() => byId(this.priorities()));
  private readonly tasksById = computed(() => byId(this.tasks()));

  /** Each task's activity, oldest first. */
  private readonly activityByTask = computed(() => {
    const byTask = new Map<string, TaskActivity[]>();
    const sorted = [...this.activity()].sort((a, b) => a.at.localeCompare(b.at));
    for (const entry of sorted) {
      const list = byTask.get(entry.taskId);
      if (list) list.push(entry);
      else byTask.set(entry.taskId, [entry]);
    }
    return byTask;
  });

  /** When each task's latest activity happened, for sorting by "Last activity". */
  readonly lastActivityAt = computed<ReadonlyMap<string, string>>(() => {
    const latest = new Map<string, string>();
    for (const [taskId, entries] of this.activityByTask()) {
      latest.set(taskId, entries[entries.length - 1].at);
    }
    return latest;
  });

  /** Ids of tasks with at least one unanswered question. */
  readonly openQuestionTaskIds = computed<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const [taskId, entries] of this.activityByTask()) {
      if (openQuestions(entries).length > 0) ids.add(taskId);
    }
    return ids;
  });

  /** Ids of the projects whose team the signed-in user is on. */
  readonly myProjectIds = computed<ReadonlySet<string>>(() => {
    const me = this.currentUser();
    if (!me) return new Set();
    return new Set(
      this.projects()
        .filter((project) => isOnTeam(project, me))
        .map((project) => project.id),
    );
  });

  /** How many active tasks (assigned, in progress or on hold) each person has. */
  readonly activeTaskCounts = computed<ReadonlyMap<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const task of this.tasks()) {
      if (task.assigneeId && isActive(task)) {
        counts.set(task.assigneeId, (counts.get(task.assigneeId) ?? 0) + 1);
      }
    }
    return counts;
  });

  task(id: string): Task | undefined {
    return this.tasksById().get(id);
  }

  activityFor(taskId: string): readonly TaskActivity[] {
    return this.activityByTask().get(taskId) ?? EMPTY_ACTIVITY;
  }

  /** The follow-up tasks created for `taskId` that the user can see. */
  followUpsOf(taskId: string): Task[] {
    return this.tasks().filter((task) => task.followUpOf?.id === taskId);
  }

  user(id: string | null): User | undefined {
    return id ? this.usersById().get(id) : undefined;
  }

  userName(id: string | null): string {
    return this.user(id)?.name ?? '—';
  }

  project(id: string | null): Project | undefined {
    return id ? this.projectsById().get(id) : undefined;
  }

  projectName(id: string): string {
    return this.projectsById().get(id)?.name ?? '—';
  }

  productName(id: string | null): string {
    return (id && this.productsById().get(id)?.name) || '—';
  }

  /** All systems/products linked to a project (supports multi-system projects). */
  projectSystems(project: Project | undefined): Product[] {
    if (!project) return [];
    const ids =
      project.systemIds.length > 0
        ? project.systemIds
        : project.productId
          ? [project.productId]
          : [];
    return ids
      .map((id) => this.productsById().get(id))
      .filter((item): item is Product => item !== undefined);
  }

  projectDelays(projectId: string): ProjectDelay[] {
    return this.delays().filter((item) => item.projectId === projectId);
  }

  activeProjectDelays(projectId: string): ProjectDelay[] {
    return this.delays().filter(
      (item) => item.projectId === projectId && item.actualResolutionDate === null,
    );
  }

  projectRequirements(projectId: string): Requirement[] {
    return this.requirements().filter((item) => item.projectId === projectId);
  }

  clientName(id: string | null): string {
    return (id && this.clientsById().get(id)?.name) || '—';
  }

  /** The main client of a project, if its company has one. */
  projectClient(projectId: string | null): Client | undefined {
    const clientId = this.project(projectId)?.clientId;
    return clientId ? this.clientsById().get(clientId) : undefined;
  }

  /** Who is on a project's team, Tech Support and engineers apart, by name. */
  projectTeam(projectId: string | null): ProjectTeamMembers {
    const members = (this.project(projectId)?.memberIds ?? [])
      .map((id) => this.usersById().get(id))
      .filter((user) => user !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      techSupport: members.filter((user) => user.role === 'tech-support'),
      engineers: members.filter((user) => user.role === 'engineer'),
    };
  }

  /** The projects whose team `userId` is on, by name. */
  projectsOf(userId: string): Project[] {
    return this.projects()
      .filter((project) => project.memberIds.includes(userId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Who does the tasks of a type: engineers, or Tech Support (trips). */
  doneBy(typeId: string): TaskDoneBy {
    return this.taskType(typeId)?.doneBy ?? 'engineer';
  }

  /**
   * Who the signed-in user can give `task` to (see canAssign): the active people with the role
   * its type is done by (engineers, or Tech Support for trips) on its project's team, plus a
   * trip's creator; and for the Admin, who can bypass the team, everyone else with that role.
   */
  assigneeChoices(task: AssignmentTask): AssigneeChoices {
    const doneBy = this.doneBy(task.type);
    const project = this.project(task.projectId);
    const me = this.currentUser();
    const context = { doneBy, project, createdById: task.createdById };
    const allowed = this.activeUsers()
      .filter((person) => me && canAssign(person, context, { role: me.role }))
      .sort((a, b) => a.name.localeCompare(b.name));
    // The Admin's choices beyond the team are kept apart; a trip's creator counts as the team.
    const ownTeam = (person: User) => isOnTeam(project, person) || person.id === task.createdById;
    return {
      doneBy,
      team: allowed.filter(ownTeam),
      others: allowed.filter((person) => !ownTeam(person)),
    };
  }

  taskType(id: string): TaskType | undefined {
    return this.typesById().get(id);
  }

  priority(id: string): Priority | undefined {
    return this.prioritiesById().get(id);
  }

  /** A task type's or priority's name in the current language. */
  labelName(label: Label | undefined): string {
    if (!label) return '—';
    return this.i18n.lang() === 'ar' && label.nameAr ? label.nameAr : label.name;
  }

  typeName(id: string): string {
    return this.labelName(this.taskType(id));
  }

  priorityName(id: string): string {
    return this.labelName(this.priority(id));
  }

  async load(): Promise<void> {
    const data = await this.api.loadAll();
    this.state.set(data);
    // The header shows the signed-in user's name, which an Admin may have changed.
    const me = data.users.find((user) => user.id === this.session.currentUser()?.id);
    if (me) this.session.refresh(me);
  }

  /** Checks the email and password, signs the user in and loads what they may see. */
  async signIn(email: string, password: string): Promise<User> {
    const { user, token } = await this.api.signIn(email, password);
    this.session.signIn(user, token);
    await this.load();
    return user;
  }

  /** The local copy's "Switch user" (no password; the published build refuses it). */
  async switchUser(userId: string): Promise<User> {
    const { user, token } = await this.api.switchUser(userId);
    this.session.signIn(user, token);
    await this.load();
    return user;
  }

  /** Ends the session on the server too, so its token stops working, then forgets it here. */
  async signOut(): Promise<void> {
    try {
      await this.api.signOut();
    } finally {
      this.session.signOut();
      await this.load();
    }
  }

  /** Marks notifications as read right away on screen, then tells the API. */
  async markRead(ids: readonly string[] | 'all'): Promise<void> {
    const readAt = new Date().toISOString();
    this.state.update((data) => ({
      ...data,
      notifications: data.notifications.map((notification) =>
        !notification.readAt && (ids === 'all' || ids.includes(notification.id))
          ? { ...notification, readAt }
          : notification,
      ),
    }));
    await this.api.markNotificationsRead(ids);
  }

  async resetDemoData(): Promise<void> {
    this.state.set(await this.api.resetDemoData());
  }

  // Master data, Admin only (see PortalApi for the rules).

  async createUser(input: NewUserInput): Promise<User> {
    const user = await this.api.createUser(input);
    this.patch({ users: [...this.users(), user] });
    return user;
  }

  async updateUser(userId: string, input: UserInput): Promise<User> {
    const user = await this.api.updateUser(userId, input);
    this.patch({ users: replace(this.users(), user) });
    this.session.refresh(user);
    return user;
  }

  async deleteUser(userId: string): Promise<void> {
    await this.api.deleteUser(userId);
    this.patch({ users: remove(this.users(), userId) });
  }

  async createProduct(input: NewNamedItemInput): Promise<Product> {
    const product = await this.api.createProduct(input);
    this.patch({ products: [...this.products(), product] });
    return product;
  }

  async updateProduct(productId: string, input: NamedItemInput): Promise<Product> {
    const product = await this.api.updateProduct(productId, input);
    this.patch({ products: replace(this.products(), product) });
    return product;
  }

  async deleteProduct(productId: string): Promise<void> {
    await this.api.deleteProduct(productId);
    this.patch({ products: remove(this.products(), productId) });
  }

  async createProject(input: NewProjectInput): Promise<Project> {
    const project = await this.api.createProject(input);
    this.patch({ projects: [...this.projects(), project] });
    return project;
  }

  async updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    const project = await this.api.updateProject(projectId, input);
    this.patch({ projects: replace(this.projects(), project) });
    return project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.api.deleteProject(projectId);
    await this.load();
  }

  async addProjectPhase(name: string): Promise<string[]> {
    const phases = await this.api.addProjectPhase(name);
    this.patch({ phases });
    return phases;
  }

  async createClient(input: NewNamedItemInput): Promise<Client> {
    const client = await this.api.createClient(input);
    this.patch({ clients: [...this.clients(), client] });
    return client;
  }

  async updateClient(clientId: string, input: NamedItemInput): Promise<Client> {
    const client = await this.api.updateClient(clientId, input);
    this.patch({ clients: replace(this.clients(), client) });
    return client;
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.api.deleteClient(clientId);
    this.patch({ clients: remove(this.clients(), clientId) });
  }

  async createTaskType(input: NewLabelInput): Promise<TaskType> {
    const type = await this.api.createTaskType(input);
    this.patch({ taskTypes: [...this.taskTypes(), type] });
    return type;
  }

  async updateTaskType(typeId: string, input: LabelInput): Promise<TaskType> {
    const type = await this.api.updateTaskType(typeId, input);
    this.patch({ taskTypes: replace(this.taskTypes(), type) });
    return type;
  }

  async deleteTaskType(typeId: string): Promise<void> {
    await this.api.deleteTaskType(typeId);
    this.patch({ taskTypes: remove(this.taskTypes(), typeId) });
  }

  async createPriority(input: NewLabelInput): Promise<Priority> {
    const priority = await this.api.createPriority(input);
    this.patch({ priorities: [...this.priorities(), priority] });
    return priority;
  }

  async updatePriority(priorityId: string, input: LabelInput): Promise<Priority> {
    const priority = await this.api.updatePriority(priorityId, input);
    this.patch({ priorities: replace(this.priorities(), priority) });
    return priority;
  }

  async deletePriority(priorityId: string): Promise<void> {
    await this.api.deletePriority(priorityId);
    this.patch({ priorities: remove(this.priorities(), priorityId) });
  }

  /** `ids`: every priority, most urgent first. */
  async reorderPriorities(ids: readonly string[]): Promise<void> {
    this.patch({ priorities: await this.api.reorderPriorities(ids) });
  }

  async updateSettings(input: PortalSettings): Promise<PortalSettings> {
    const settings = await this.api.updateSettings(input);
    this.patch({ settings });
    return settings;
  }

  // Tasks

  createTask(input: NewTaskInput): Promise<Task> {
    return this.apply(this.api.createTask(input));
  }

  updateTask(taskId: string, input: TaskInput): Promise<Task> {
    return this.apply(this.api.updateTask(taskId, input));
  }

  /** Deleting can touch other tasks (follow-ups get marked), so reload afterwards. */
  async deleteTask(taskId: string): Promise<void> {
    await this.api.deleteTask(taskId);
    await this.load();
  }

  approve(taskId: string, input: ApprovalInput): Promise<Task> {
    return this.apply(this.api.approve(taskId, input));
  }

  reject(taskId: string, reason: string): Promise<Task> {
    return this.apply(this.api.reject(taskId, reason));
  }

  confirm(taskId: string): Promise<Task> {
    return this.apply(this.api.confirm(taskId));
  }

  hold(taskId: string, note: string | null): Promise<Task> {
    return this.apply(this.api.hold(taskId, note));
  }

  resume(taskId: string): Promise<Task> {
    return this.apply(this.api.resume(taskId));
  }

  requestHold(taskId: string, reason: string): Promise<Task> {
    return this.apply(this.api.requestHold(taskId, reason));
  }

  requestResume(taskId: string): Promise<Task> {
    return this.apply(this.api.requestResume(taskId));
  }

  cancelRequest(taskId: string): Promise<Task> {
    return this.apply(this.api.cancelRequest(taskId));
  }

  approveRequest(taskId: string): Promise<Task> {
    return this.apply(this.api.approveRequest(taskId));
  }

  declineRequest(taskId: string, reason: string | null): Promise<Task> {
    return this.apply(this.api.declineRequest(taskId, reason));
  }

  complete(taskId: string, note: string | null): Promise<Task> {
    return this.apply(this.api.complete(taskId, note));
  }

  reassign(taskId: string, assigneeId: string): Promise<Task> {
    return this.apply(this.api.reassign(taskId, assigneeId));
  }

  comment(taskId: string, text: string): Promise<Task> {
    return this.apply(this.api.comment(taskId, text));
  }

  ask(taskId: string, question: string): Promise<Task> {
    return this.apply(this.api.ask(taskId, question));
  }

  answer(taskId: string, questionId: string, text: string): Promise<Task> {
    return this.apply(this.api.answer(taskId, questionId, text));
  }

  setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<Task> {
    return this.apply(this.api.setTrackerTaskStatus(taskId, status));
  }

  /** Puts back a task deleted a moment ago (the Undo after deleting). */
  async restoreTask(taskId: string): Promise<Task> {
    await this.api.restoreTask(taskId);
    // Restoring can touch other tasks (follow-ups get unmarked), so reload.
    await this.load();
    const task = this.task(taskId);
    if (!task) throw new Error(`Task ${taskId} is missing after restoring it.`);
    return task;
  }

  commentWithMentions(taskId: string, text: string, mentionIds: readonly string[]): Promise<Task> {
    return this.apply(this.api.comment(taskId, text, mentionIds));
  }

  editEntry(
    taskId: string,
    entryId: string,
    text: string,
    mentionIds: readonly string[] = [],
  ): Promise<Task> {
    return this.apply(this.api.editEntry(taskId, entryId, text, mentionIds));
  }

  deleteEntry(taskId: string, entryId: string): Promise<Task> {
    return this.apply(this.api.deleteEntry(taskId, entryId));
  }

  setChecklist(taskId: string, items: readonly ChecklistItemInput[]): Promise<Task> {
    return this.apply(this.api.setChecklist(taskId, items));
  }

  addLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<Task> {
    return this.apply(this.api.addLink(taskId, type, otherTaskId));
  }

  removeLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<Task> {
    return this.apply(this.api.removeLink(taskId, type, otherTaskId));
  }

  setWatching(taskId: string, watching: boolean): Promise<Task> {
    return this.apply(this.api.setWatching(taskId, watching));
  }

  addAttachment(taskId: string, file: AttachmentUpload): Promise<Task> {
    return this.apply(this.api.addAttachment(taskId, file));
  }

  removeAttachment(taskId: string, attachmentId: string): Promise<Task> {
    return this.apply(this.api.removeAttachment(taskId, attachmentId));
  }

  /** The file's content, fetched only when someone opens it. */
  downloadAttachment(taskId: string, attachmentId: string): Promise<AttachmentContent> {
    return this.api.downloadAttachment(taskId, attachmentId);
  }

  logTime(taskId: string, minutes: number, note: string | null): Promise<Task> {
    return this.apply(this.api.logTime(taskId, minutes, note));
  }

  planTask(taskId: string, input: TaskPlanInput): Promise<Task> {
    return this.apply(this.api.planTask(taskId, input));
  }

  /** Admin: splits the task; the new subtasks join the list (see TaskChange.others). */
  addSubtasks(taskId: string, subtasks: readonly SubtaskInput[]): Promise<Task> {
    return this.apply(this.api.addSubtasks(taskId, subtasks));
  }

  /** A task's subtasks, oldest first. */
  subtasksOf(taskId: string): Task[] {
    return this.tasks().filter((task) => task.parentId === taskId);
  }

  // Sprints

  async createSprint(input: SprintInput): Promise<Sprint> {
    const sprint = await this.api.createSprint(input);
    this.patch({ sprints: [sprint, ...this.sprints()] });
    return sprint;
  }

  /** Completing a sprint sends its unfinished tasks to the backlog, so reload. */
  async updateSprint(sprintId: string, input: SprintInput): Promise<Sprint> {
    const sprint = await this.api.updateSprint(sprintId, input);
    await this.load();
    return sprint;
  }

  async deleteSprint(sprintId: string): Promise<void> {
    await this.api.deleteSprint(sprintId);
    await this.load();
  }

  /** The tasks planned in a sprint. */
  sprintTasks(sprintId: string): Task[] {
    return this.tasks().filter((task) => task.sprintId === sprintId);
  }

  // The signed-in user's account

  /** Changes the signed-in user's password; afterwards they no longer have to. */
  async changePassword(currentPassword: string, newPassword: string): Promise<User> {
    const user = await this.api.changePassword(currentPassword, newPassword);
    this.patch({ users: replace(this.users(), user) });
    this.session.refresh(user);
    return user;
  }

  /** The signed-in user's own name and profile. */
  async updateProfile(input: ProfileInput): Promise<User> {
    const user = await this.api.updateProfile(input);
    this.patch({ users: replace(this.users(), user) });
    this.session.refresh(user);
    return user;
  }

  /** The signed-in user's picture (a data URL), or null to remove it. */
  async setProfilePicture(dataUrl: string | null): Promise<User> {
    const user = await this.api.setProfilePicture(dataUrl);
    this.patch({ users: replace(this.users(), user) });
    return user;
  }

  /** Admin: what each role may open and do. */
  async updateRolePermissions(matrix: RolePermissions): Promise<RolePermissions> {
    const rolePermissions = await this.api.updateRolePermissions(matrix);
    this.patch({ rolePermissions });
    return rolePermissions;
  }

  /** Admin: a new temporary password for someone, to pass on to them. */
  async resetPassword(userId: string): Promise<string> {
    const password = await this.api.resetPassword(userId);
    this.patch({
      users: this.users().map((user) =>
        user.id === userId ? { ...user, mustChangePassword: true } : user,
      ),
    });
    return password;
  }

  // SOP & Approvals (Req 2)

  async createSop(input: SopInput): Promise<Sop> {
    const sop = await this.api.createSop(input);
    this.patch({ sops: [sop, ...this.sops()] });
    return sop;
  }

  async updateSop(sopId: string, input: SopInput): Promise<Sop> {
    const sop = await this.api.updateSop(sopId, input);
    this.patch({ sops: replace(this.sops(), sop) });
    return sop;
  }

  async submitSop(sopId: string): Promise<Sop> {
    const sop = await this.api.submitSop(sopId);
    this.patch({ sops: replace(this.sops(), sop) });
    return sop;
  }

  async approveSop(sopId: string): Promise<Sop> {
    const sop = await this.api.approveSop(sopId);
    this.patch({ sops: replace(this.sops(), sop) });
    return sop;
  }

  async rejectSop(sopId: string, reason: string): Promise<Sop> {
    const sop = await this.api.rejectSop(sopId, reason);
    this.patch({ sops: replace(this.sops(), sop) });
    return sop;
  }

  async deleteSop(sopId: string): Promise<void> {
    await this.api.deleteSop(sopId);
    this.patch({ sops: remove(this.sops(), sopId) });
  }

  // Meetings (Req 3)

  async createMeeting(input: MeetingInput): Promise<Meeting> {
    const meeting = await this.api.createMeeting(input);
    this.patch({ meetings: [...this.meetings(), meeting] });
    return meeting;
  }

  async updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting> {
    const meeting = await this.api.updateMeeting(meetingId, input);
    this.patch({ meetings: replace(this.meetings(), meeting) });
    return meeting;
  }

  async deleteMeeting(meetingId: string): Promise<void> {
    await this.api.deleteMeeting(meetingId);
    this.patch({ meetings: remove(this.meetings(), meetingId) });
  }

  // Requirements (Req 7)

  async createRequirement(input: RequirementInput): Promise<Requirement> {
    const requirement = await this.api.createRequirement(input);
    this.patch({ requirements: [requirement, ...this.requirements()] });
    return requirement;
  }

  async importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]> {
    const created = await this.api.importRequirements(projectId, items);
    this.patch({ requirements: [...created, ...this.requirements()] });
    return created;
  }

  async updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement> {
    const requirement = await this.api.updateRequirement(requirementId, input);
    this.patch({ requirements: replace(this.requirements(), requirement) });
    return requirement;
  }

  async deleteRequirement(requirementId: string): Promise<void> {
    await this.api.deleteRequirement(requirementId);
    this.patch({ requirements: remove(this.requirements(), requirementId) });
  }

  // Project Delays (Req 8)

  async createDelay(input: DelayInput): Promise<ProjectDelay> {
    const delayRecord = await this.api.createDelay(input);
    this.patch({ delays: [delayRecord, ...this.delays()] });
    return delayRecord;
  }

  async updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay> {
    const delayRecord = await this.api.updateDelay(delayId, input);
    this.patch({ delays: replace(this.delays(), delayRecord) });
    return delayRecord;
  }

  async deleteDelay(delayId: string): Promise<void> {
    await this.api.deleteDelay(delayId);
    this.patch({ delays: remove(this.delays(), delayId) });
  }

  // Daily updates

  async createDailyUpdate(input: DailyUpdateInput): Promise<DailyUpdate> {
    const update = await this.api.createDailyUpdate(input);
    this.patch({ dailyUpdates: [update, ...this.dailyUpdates()].sort(byNewestDay) });
    return update;
  }

  async updateDailyUpdate(updateId: string, input: DailyUpdateInput): Promise<DailyUpdate> {
    const update = await this.api.updateDailyUpdate(updateId, input);
    this.patch({ dailyUpdates: replace(this.dailyUpdates(), update).sort(byNewestDay) });
    return update;
  }

  async deleteDailyUpdate(updateId: string): Promise<void> {
    await this.api.deleteDailyUpdate(updateId);
    this.patch({ dailyUpdates: remove(this.dailyUpdates(), updateId) });
  }

  private patch(changes: Partial<PortalData>): void {
    this.state.update((data) => ({ ...data, ...changes }));
  }

  /** Puts the changed task (new or updated) and any other task the command touched in place. */
  private async apply(request: Promise<TaskChange>): Promise<Task> {
    const { task, added, others } = await request;
    const changed = new Map([...others, task].map((item) => [item.id, item]));
    this.state.update((data) => {
      const tasks = data.tasks.map((existing) => changed.get(existing.id) ?? existing);
      for (const item of changed.values()) {
        if (!data.tasks.some((existing) => existing.id === item.id)) tasks.push(item);
      }
      return { ...data, tasks, activity: upsert(data.activity, added) };
    });
    return task;
  }
}

function byId<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  return new Map(list.map((item) => [item.id, item]));
}

/** `list` with the item that has `item`'s id swapped for `item`. */
function replace<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.map((existing) => (existing.id === item.id ? item : existing));
}

function remove<T extends { id: string }>(list: readonly T[], id: string): T[] {
  return list.filter((existing) => existing.id !== id);
}

/** `list` with `items` in place: those it has are replaced, the others added at the end. */
function upsert<T extends { id: string }>(list: T[], items: readonly T[]): T[] {
  if (items.length === 0) return list;
  const byItemId = new Map(items.map((item) => [item.id, item]));
  const updated = list.map((existing) => {
    const item = byItemId.get(existing.id);
    if (item) byItemId.delete(existing.id);
    return item ?? existing;
  });
  return [...updated, ...byItemId.values()];
}
