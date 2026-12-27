import { Service, computed, inject, signal } from '@angular/core';
import { takesNewWork } from './project-status';
import {
  ApprovalInput,
  AttachmentContent,
  AttachmentUpload,
  ChecklistItemInput,
  ClientInput,
  DailyUpdateInput,
  DelayInput,
  LabelInput,
  MeetingInput,
  NamedItemInput,
  NewClientInput,
  NewRoleInput,
  NewLabelInput,
  NewNamedItemInput,
  NewProjectLookupInput,
  NewProjectInput,
  NewTaskInput,
  NewUserInput,
  PortalApi,
  PortalData,
  ProfileInput,
  ProjectInput,
  ProjectLookupInput,
  RoleInput,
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
  PermissionOverrideInput,
} from './data/portal-api';
import { seesAllData } from './data-scope';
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
  ProjectLookup,
  ProjectLookupKind,
  Role,
  RoleId,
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
  UserAccess,
} from './models';
import {
  BUILT_IN_ROLES,
  Permission,
  RolePermissions,
  assignableRoles,
  defaultRolePermissions,
  doesTasks,
  goesOnTrips,
  hasPermission,
  roleLabel,
} from './permissions';
import { Session } from './session';
import { canAssign, isActive, isOnTeam, openQuestions } from './task-workflow';
import { DEFAULT_ESTIMATE_MINUTES, DEFAULT_WORK_SCHEDULE } from './time-tracking';

/** People who share a role, for lists grouped by role (see `TaskStore.groupByRole`). */
export interface RoleGroup {
  roleId: RoleId;
  /** The role's name in the current language. */
  name: string;
  /** By name. */
  people: User[];
}

/**
 * A project's team, each list by name. Anyone can be on a team; `techSupport` and `engineers`
 * are who of them can be given its trips and its other tasks.
 */
export interface ProjectTeamMembers {
  /** Everyone on the team. */
  members: User[];
  /** The same, grouped under their role (see `TaskStore.groupByRole`). */
  byRole: RoleGroup[];
  /** People who go on trips but don't do tasks. */
  techSupport: User[];
  /** People who do tasks. */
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
    projectLookups: [],
    roles: [],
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
  /**
   * The active people who do tasks (tasks.work): who engineers' tasks can be given to. Filters
   * use everyone.
   */
  readonly engineers = computed(() => this.activeUsers().filter((user) => doesTasks(user)));
  /** IST's products: Forwarding, Shipping, Fleet… */
  readonly products = computed(() => this.state().products);
  readonly activeProducts = computed(() => this.products().filter((product) => product.active));
  /** Each project is a product at one company; `clientId` links it to its main client. */
  readonly projects = computed(() => this.state().projects);
  /** Projects new tasks can go on: neither archived nor completed (see project-status.ts). */
  readonly activeProjects = computed(() => this.projects().filter(takesNewWork));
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
  /** Management levels, support levels and programmes, archived ones included. */
  readonly projectLookups = computed(() => this.state().projectLookups);
  /** Every role (see Role), archived ones included, in the order they were added. */
  readonly roles = computed(() => this.state().roles);
  /** The roles that can be given to someone now (the Admin's included: filter it as needed). */
  readonly activeRoles = computed(() => this.roles().filter((role) => role.active));
  /** The roles the signed-in user may give people in Master data (see assignableRoles). */
  readonly assignableRoles = computed(() => {
    const me = this.currentUser();
    return me ? assignableRoles(me, this.roles(), this.rolePermissions()) : [];
  });
  private readonly lookupsById = computed(() => byId(this.projectLookups()));
  private readonly rolesById = computed(() => byId(this.roles()));

  /** One kind of lookup list, archived entries included (for names and filters), A to Z. */
  lookups(kind: ProjectLookupKind): ProjectLookup[] {
    return this.projectLookups()
      .filter((item) => item.kind === kind)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The entries of one kind a project can newly choose, A to Z. */
  activeLookups(kind: ProjectLookupKind): ProjectLookup[] {
    return this.lookups(kind).filter((item) => item.active);
  }

  lookup(id: string | null | undefined): ProjectLookup | undefined {
    return id ? this.lookupsById().get(id) : undefined;
  }

  /** A lookup's name, or '—'. */
  lookupName(id: string | null | undefined): string {
    return this.lookup(id)?.name ?? '—';
  }

  /** A project's subprojects (archived ones included), by name. */
  /** Its related projects (two-way links apart from subprojects), A to Z. */
  relatedProjectsOf(projectId: string): Project[] {
    const ids = new Set(this.project(projectId)?.relatedIds ?? []);
    return this.projects()
      .filter((project) => ids.has(project.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  subprojectsOf(projectId: string): Project[] {
    return this.projects()
      .filter((project) => project.parentId === projectId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  role(id: string | null | undefined): Role | undefined {
    return id ? this.rolesById().get(id) : undefined;
  }

  /** A role's name in the current language: of a person (their role) or of a role id. */
  roleName(roleOf: Pick<User, 'role'> | RoleId): string {
    const id = typeof roleOf === 'string' ? roleOf : roleOf.role;
    const role = this.role(id);
    return role ? roleLabel(role, this.i18n.lang()) : id;
  }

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
    // Reading the matrix makes callers update when the Admin changes it (the store reloads).
    this.rolePermissions();
    return hasPermission(user, permission);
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

  /**
   * The overview pages' projects (dashboard, Projects, the Team calendar, the Excel export): every
   * project for people who see all the data (data-scope.ts); for everyone else only their own,
   * the projects of the tasks they see and their parents. The other active projects the data
   * offers task creators (to file tasks on) stay out.
   */
  readonly ownProjects = computed<Project[]>(() => {
    const me = this.currentUser();
    if (seesAllData(me)) return this.projects();
    const ids = new Set(this.myProjectIds());
    for (const task of this.tasks()) ids.add(task.projectId);
    for (const project of this.projects()) {
      if (ids.has(project.id) && project.parentId) ids.add(project.parentId);
    }
    return this.projects().filter((project) => ids.has(project.id));
  });

  /**
   * The overview pages' people: everyone active for people who see all the data; for everyone
   * else themselves and the people on their projects' teams (not everyone named on a task).
   */
  readonly ownPeople = computed<User[]>(() => {
    const me = this.currentUser();
    if (seesAllData(me)) return this.activeUsers();
    const ids = new Set<string>(me ? [me.id] : []);
    for (const project of this.projects()) {
      if (this.myProjectIds().has(project.id)) for (const id of project.memberIds) ids.add(id);
    }
    return this.activeUsers().filter((user) => ids.has(user.id));
  });

  /** How many active tasks (assigned, in progress or on hold) each person has. */
  readonly activeTaskCounts = computed<ReadonlyMap<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const task of this.tasks()) {
      // A shared task counts for each person on it.
      if (!isActive(task)) continue;
      for (const id of task.assigneeIds) counts.set(id, (counts.get(id) ?? 0) + 1);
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

  /** Who is on a project's team: everyone, by role, and who can take its trips and tasks. */
  projectTeam(projectId: string | null): ProjectTeamMembers {
    const members = (this.project(projectId)?.memberIds ?? [])
      .map((id) => this.usersById().get(id))
      .filter((user) => user !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      members,
      byRole: this.groupByRole(members),
      // People who go on trips, then people who do tasks (someone who does both counts there).
      techSupport: members.filter((user) => goesOnTrips(user) && !doesTasks(user)),
      engineers: members.filter((user) => doesTasks(user)),
    };
  }

  /**
   * People grouped under their role, for lists such as the team pickers: the built-in roles
   * first, in their usual order (Tech Support, Software Engineer, Manager, Admin), then the
   * others by name in the current language. Each group by name; roles nobody has are left out.
   */
  groupByRole(people: readonly User[]): RoleGroup[] {
    const groups = new Map<RoleId, User[]>();
    for (const person of people) {
      const list = groups.get(person.role);
      if (list) list.push(person);
      else groups.set(person.role, [person]);
    }
    const builtIn = (id: RoleId) => {
      const index = BUILT_IN_ROLES.findIndex((role) => role.id === id);
      return index === -1 ? BUILT_IN_ROLES.length : index;
    };
    return [...groups]
      .map(([roleId, members]) => ({
        roleId,
        name: this.roleName(roleId),
        people: [...members].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => builtIn(a.roleId) - builtIn(b.roleId) || a.name.localeCompare(b.name));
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

  /** The local copy's "Switch user" list: every active account (the data holds only the user's). */
  demoAccounts(): Promise<User[]> {
    return this.api.demoAccounts();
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
    this.patch({ projects: withRelatedSides([...this.projects(), project], project) });
    return project;
  }

  async updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    const project = await this.api.updateProject(projectId, input);
    this.patch({ projects: withRelatedSides(replace(this.projects(), project), project) });
    return project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.api.deleteProject(projectId);
    await this.load();
  }

  async completeProject(projectId: string): Promise<Project> {
    const project = await this.api.completeProject(projectId);
    this.patch({ projects: replace(this.projects(), project) });
    return project;
  }

  async reopenProject(projectId: string): Promise<Project> {
    const project = await this.api.reopenProject(projectId);
    this.patch({ projects: replace(this.projects(), project) });
    return project;
  }

  async addProjectPhase(name: string): Promise<string[]> {
    const phases = await this.api.addProjectPhase(name);
    this.patch({ phases });
    return phases;
  }

  async createClient(input: NewClientInput): Promise<Client> {
    const client = await this.api.createClient(input);
    this.patch({ clients: [...this.clients(), client] });
    return client;
  }

  async updateClient(clientId: string, input: ClientInput): Promise<Client> {
    const client = await this.api.updateClient(clientId, input);
    this.patch({ clients: replace(this.clients(), client) });
    return client;
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.api.deleteClient(clientId);
    this.patch({ clients: remove(this.clients(), clientId) });
  }

  async createProjectLookup(input: NewProjectLookupInput): Promise<ProjectLookup> {
    const lookup = await this.api.createProjectLookup(input);
    this.patch({ projectLookups: [...this.projectLookups(), lookup] });
    return lookup;
  }

  async updateProjectLookup(lookupId: string, input: ProjectLookupInput): Promise<ProjectLookup> {
    const lookup = await this.api.updateProjectLookup(lookupId, input);
    this.patch({ projectLookups: replace(this.projectLookups(), lookup) });
    return lookup;
  }

  async deleteProjectLookup(lookupId: string): Promise<void> {
    await this.api.deleteProjectLookup(lookupId);
    this.patch({ projectLookups: remove(this.projectLookups(), lookupId) });
  }

  /** Admin: adds a role, then reloads, since it also adds its (empty) column to the matrix. */
  async createRole(input: NewRoleInput): Promise<Role> {
    const role = await this.api.createRole(input);
    await this.load();
    return role;
  }

  /** Admin: renames or archives a role. */
  async updateRole(roleId: string, input: RoleInput): Promise<Role> {
    const role = await this.api.updateRole(roleId, input);
    this.patch({ roles: replace(this.roles(), role) });
    return role;
  }

  /** Admin: deletes a role nobody has, then reloads (its column leaves the matrix). */
  async deleteRole(roleId: string): Promise<void> {
    await this.api.deleteRole(roleId);
    await this.load();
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

  reassign(taskId: string, assigneeIds: readonly string[]): Promise<Task> {
    return this.apply(this.api.reassign(taskId, assigneeIds));
  }

  setAssignees(taskId: string, assigneeIds: readonly string[]): Promise<Task> {
    return this.apply(this.api.setAssignees(taskId, assigneeIds));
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
  /**
   * A sprint's tasks. Rejected ones are left out: they'll never be done, so they'd keep the
   * burndown above zero (rejecting a task also takes it out of its sprint).
   */
  sprintTasks(sprintId: string): Task[] {
    return this.tasks().filter((task) => task.sprintId === sprintId && task.status !== 'rejected');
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
    // Everyone's permissions (and maybe teams) follow the matrix: load them afresh.
    await this.load();
    return rolePermissions;
  }

  /** Admin: someone's access (role defaults, individual settings, their history). */
  userAccess(userId: string): Promise<UserAccess> {
    return this.api.userAccess(userId);
  }

  /**
   * Admin: one individual permission for someone. Their permissions (and maybe their teams)
   * change, so the data is loaded afresh.
   */
  async setPermissionOverride(userId: string, input: PermissionOverrideInput): Promise<UserAccess> {
    const access = await this.api.setPermissionOverride(userId, input);
    await this.load();
    return access;
  }

  /** Admin: back to the role's permissions for someone. */
  async resetPermissionOverrides(userId: string, reason: string | null): Promise<UserAccess> {
    const access = await this.api.resetPermissionOverrides(userId, reason);
    await this.load();
    return access;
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

/**
 * Links are two-way: after a project is saved, the other projects list it exactly when it lists
 * them (the API changed their side too). The store holds only projects this person sees, and the
 * saved project's links are filtered the same way, so this matches the server.
 */
function withRelatedSides(projects: readonly Project[], saved: Project): Project[] {
  const linked = new Set(saved.relatedIds);
  return projects.map((project) => {
    if (project.id === saved.id) return project;
    const has = project.relatedIds.includes(saved.id);
    if (has === linked.has(project.id)) return project;
    return {
      ...project,
      relatedIds: has
        ? project.relatedIds.filter((id) => id !== saved.id)
        : [...project.relatedIds, saved.id],
      // Unlinked: it no longer counts as created from the saved project.
      createdFromId: has && project.createdFromId === saved.id ? null : project.createdFromId,
    };
  });
}
