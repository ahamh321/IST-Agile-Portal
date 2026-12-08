import {
  Client,
  PortalSettings,
  Priority,
  Product,
  Project,
  TaskType,
  User,
  WorkSchedule,
} from '../../models';
import { hashPassword, temporaryPassword } from '../../passwords';
import { PROFILE_LIMITS } from '../../profile';
import { RolePermissions, cleanRolePermissions } from '../../permissions';
import { TEAM_ROLES, assignableRoles, isActive } from '../../task-workflow';
import {
  LabelInput,
  MasterDataApi,
  NamedItemInput,
  NewLabelInput,
  NewNamedItemInput,
  NewProjectInput,
  NewUserInput,
  PortalApiError,
  ProjectInput,
  UserInput,
} from '../portal-api';
import { DEMO_PASSWORD } from '../seed-data';
import { MockDatabase, clone } from './mock-database';
import {
  optionalText,
  requireNamed,
  requireText,
  uniqueName,
  validDueDate,
  validEmail,
  validEstimate,
  validLabel,
  validTime,
} from './validation';

/**
 * Master data (Managers and the Admin). Only the Admin manages Managers, and the one Admin
 * account can't be taken over: only it can edit itself, and it can't be deactivated or deleted.
 */
export class MockMasterData implements MasterDataApi {
  constructor(private readonly db: MockDatabase) {}

  // People

  async createUser(input: NewUserInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const name = requireText(input.name, 'name-required');
    const email = validEmail(this.db.data.users, input.email, null);
    if (input.role === 'manager' && actor.role !== 'admin') {
      throw new PortalApiError('managers-admin-only');
    }
    if (!assignableRoles(actor).includes(input.role)) throw new PortalApiError('role-not-allowed');
    const user: User = {
      id: this.db.newId('u'),
      name,
      email,
      role: input.role,
      active: true,
      // They start with the shared starting password, so they choose their own first.
      mustChangePassword: true,
      phone: null,
      jobTitle: optionalText(input.jobTitle ?? null, PROFILE_LIMITS.jobTitle),
      bio: null,
      avatar: null,
    };
    this.db.data.users.push(user);
    this.db.data.passwords[user.id] = await hashPassword(DEMO_PASSWORD);
    return this.db.saved(user);
  }

  async updateUser(userId: string, input: UserInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const user = this.requireUser(userId);
    const self = user.id === actor.id;
    if (user.role === 'admin' && !self) throw new PortalApiError('admin-account');
    const managerInvolved = user.role === 'manager' || input.role === 'manager';
    if (managerInvolved && actor.role !== 'admin' && !self) {
      throw new PortalApiError('managers-admin-only');
    }
    const name = requireText(input.name, 'name-required');
    const email = validEmail(this.db.data.users, input.email, user.id);
    const jobTitle =
      input.jobTitle === undefined
        ? user.jobTitle
        : optionalText(input.jobTitle, PROFILE_LIMITS.jobTitle);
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
      this.db.data.tasks.some((task) => task.assigneeId === user.id && isActive(task))
    ) {
      throw new PortalApiError('user-has-active-tasks', { name: user.name });
    }
    // Their place on a team was for their old role, and deactivated people can't be given tasks.
    if (roleChanges || deactivating) this.leaveTeams(user.id);
    // A deactivated person is signed out everywhere.
    if (deactivating) this.db.closeSessions(user.id);
    Object.assign(user, {
      name,
      email,
      role: input.role,
      active: input.active,
      jobTitle,
    });
    return this.db.saved(user);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.role === 'admin') throw new PortalApiError('admin-account');
    if (user.role === 'manager' && actor.role !== 'admin') {
      throw new PortalApiError('managers-admin-only');
    }
    if (this.hasHistory(user.id)) throw new PortalApiError('user-in-use');
    this.leaveTeams(user.id);
    const data = this.db.data;
    data.users = data.users.filter((item) => item.id !== user.id);
    data.notifications = data.notifications.filter((item) => item.userId !== user.id);
    delete data.passwords[user.id];
    this.db.closeSessions(user.id);
    this.db.persist();
  }

  // Products

  async createProduct(input: NewNamedItemInput): Promise<Product> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const name = uniqueName(this.db.data.products, input.name, 'product-exists', null);
    const product: Product = { id: this.db.newId('pr'), name, active: true };
    this.db.data.products.push(product);
    return this.db.saved(product);
  }

  async updateProduct(productId: string, input: NamedItemInput): Promise<Product> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const products = this.db.data.products;
    const product = requireNamed(products, productId, 'product-not-found');
    product.name = uniqueName(products, input.name, 'product-exists', product.id);
    product.active = input.active;
    return this.db.saved(product);
  }

  async deleteProduct(productId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.products, productId, 'product-not-found');
    if (
      data.projects.some(
        (project) => project.productId === productId || project.systemIds.includes(productId),
      )
    ) {
      throw new PortalApiError('product-in-use');
    }
    data.products = data.products.filter((product) => product.id !== productId);
    this.db.persist();
  }

  // Projects

  async createProject(input: NewProjectInput): Promise<Project> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const project: Project = {
      id: this.db.newId('p'),
      ...this.validProject(input),
      active: true,
    };
    this.db.data.projects.push(project);
    return this.db.saved(project);
  }

  async updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const project = requireNamed(this.db.data.projects, projectId, 'project-not-found');
    Object.assign(project, this.validProject(input, project), {
      active: input.active,
    });
    return this.db.saved(project);
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.projects, projectId, 'project-not-found');
    if (data.tasks.some((task) => task.projectId === projectId)) {
      throw new PortalApiError('project-in-use');
    }
    // Requirements, delays and team daily updates are the project's history too: archive it instead.
    const records =
      data.requirements.some((item) => item.projectId === projectId) ||
      data.delays.some((item) => item.projectId === projectId) ||
      data.dailyUpdates.some((item) => item.projectId === projectId);
    if (records) throw new PortalApiError('project-has-records');
    data.projects = data.projects.filter((project) => project.id !== projectId);
    data.requirements = data.requirements.filter((req) => req.projectId !== projectId);
    data.delays = data.delays.filter((delay) => delay.projectId !== projectId);
    for (const sop of data.sops) {
      if (sop.projectId === projectId) sop.projectId = null;
    }
    for (const meeting of data.meetings) {
      if (meeting.projectId === projectId) meeting.projectId = null;
    }
    this.db.persist();
  }

  async addProjectPhase(name: string): Promise<string[]> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const phases = this.db.data.phases;
    const phase = requireText(name, 'name-required');
    const exists = phases.some((item) => item.toLowerCase() === phase.toLowerCase());
    if (!exists) {
      phases.push(phase);
      this.db.persist();
    }
    return clone(phases);
  }

  // Main clients

  async createClient(input: NewNamedItemInput): Promise<Client> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const name = uniqueName(this.db.data.clients, input.name, 'client-exists', null);
    const client: Client = { id: this.db.newId('c'), name, active: true };
    this.db.data.clients.push(client);
    return this.db.saved(client);
  }

  async updateClient(clientId: string, input: NamedItemInput): Promise<Client> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const clients = this.db.data.clients;
    const client = requireNamed(clients, clientId, 'client-not-found');
    client.name = uniqueName(clients, input.name, 'client-exists', client.id);
    client.active = input.active;
    return this.db.saved(client);
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.clients, clientId, 'client-not-found');
    if (data.projects.some((project) => project.clientId === clientId)) {
      throw new PortalApiError('client-in-use');
    }
    data.clients = data.clients.filter((client) => client.id !== clientId);
    this.db.persist();
  }

  // Task types

  async createTaskType(input: NewLabelInput): Promise<TaskType> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const fields = validLabel(this.db.data.taskTypes, input, 'type-exists', null);
    // Engineers do new types: Trip is the only type Tech Support do, for now.
    const type: TaskType = {
      id: this.db.newId('t'),
      ...fields,
      doneBy: 'engineer',
      active: true,
    };
    this.db.data.taskTypes.push(type);
    return this.db.saved(type);
  }

  async updateTaskType(typeId: string, input: LabelInput): Promise<TaskType> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const types = this.db.data.taskTypes;
    const type = requireNamed(types, typeId, 'type-not-found');
    const fields = validLabel(types, input, 'type-exists', type.id);
    Object.assign(type, fields, { active: input.active });
    return this.db.saved(type);
  }

  async deleteTaskType(typeId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    const type = requireNamed(data.taskTypes, typeId, 'type-not-found');
    if (data.tasks.some((task) => task.type === typeId)) {
      throw new PortalApiError('type-in-use');
    }
    // New types are always done by engineers, so this one couldn't be made again.
    if (type.doneBy === 'tech-support') throw new PortalApiError('type-tech-support');
    data.taskTypes = data.taskTypes.filter((item) => item.id !== typeId);
    this.db.persist();
  }

  // Priorities

  async createPriority(input: NewLabelInput): Promise<Priority> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const priorities = this.db.data.priorities;
    const fields = validLabel(priorities, input, 'priority-exists', null);
    const level = Math.max(0, ...priorities.map((priority) => priority.level)) + 1;
    const priority: Priority = {
      id: this.db.newId('pr'),
      ...fields,
      active: true,
      level,
    };
    priorities.push(priority);
    return this.db.saved(priority);
  }

  async updatePriority(priorityId: string, input: LabelInput): Promise<Priority> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const priorities = this.db.data.priorities;
    const priority = requireNamed(priorities, priorityId, 'priority-not-found');
    if (!input.active && priority.id === this.db.data.settings.defaultPriorityId) {
      throw new PortalApiError('priority-is-default');
    }
    const fields = validLabel(priorities, input, 'priority-exists', priority.id);
    Object.assign(priority, fields, { active: input.active });
    return this.db.saved(priority);
  }

  async deletePriority(priorityId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.priorities, priorityId, 'priority-not-found');
    if (priorityId === data.settings.defaultPriorityId) {
      throw new PortalApiError('priority-is-default');
    }
    if (data.tasks.some((task) => task.priority === priorityId)) {
      throw new PortalApiError('priority-in-use');
    }
    data.priorities = data.priorities.filter((priority) => priority.id !== priorityId);
    this.db.persist();
  }

  async reorderPriorities(ids: readonly string[]): Promise<Priority[]> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const byId = new Map(this.db.data.priorities.map((priority) => [priority.id, priority]));
    const complete =
      ids.length === byId.size &&
      new Set(ids).size === ids.length &&
      ids.every((id) => byId.has(id));
    if (!complete) throw new PortalApiError('priority-not-found');
    ids.forEach((id, index) => {
      const priority = byId.get(id);
      if (priority) priority.level = ids.length - index; // most urgent first
    });
    this.db.persist();
    return clone(this.db.data.priorities);
  }

  // Settings

  async updateSettings(input: PortalSettings): Promise<PortalSettings> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const defaultEstimateMinutes = validEstimate(input.defaultEstimateMinutes);
    const priority = this.db.data.priorities.find(
      (item) => item.id === input.defaultPriorityId && item.active,
    );
    if (!priority) throw new PortalApiError('priority-required');
    this.db.data.settings = {
      defaultEstimateMinutes,
      defaultPriorityId: priority.id,
      workSchedule: validSchedule(input.workSchedule ?? this.db.data.settings.workSchedule),
    };
    return this.db.saved(this.db.data.settings);
  }

  /** The Admin's role-permission matrix; the locked settings keep their fixed values. */
  async updateRolePermissions(matrix: RolePermissions): Promise<RolePermissions> {
    await this.db.delay();
    this.db.requirePermission('rbac.manage', 'admin-account');
    this.db.data.rolePermissions = cleanRolePermissions(matrix);
    return this.db.saved(this.db.data.rolePermissions);
  }

  /**
   * A new temporary password for someone, returned once for the Admin to pass on; they choose
   * their own at their next sign-in. Like other changes to people, only the Admin does this for
   * Managers, and nobody does it for their own account (they change it themselves).
   */
  async resetPassword(userId: string): Promise<string> {
    await this.db.delay();
    const actor = this.db.requirePermission('people.resetPassword', 'admin-only');
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.role === 'admin') throw new PortalApiError('admin-account');
    if (user.role === 'manager' && actor.role !== 'admin') {
      throw new PortalApiError('managers-admin-only');
    }
    const password = temporaryPassword();
    this.db.data.passwords[user.id] = await hashPassword(password);
    user.mustChangePassword = true;
    // Whoever is signed in with the old password is signed out.
    this.db.closeSessions(user.id);
    this.db.persist();
    return password;
  }

  // Helpers

  private requireUser(userId: string): User {
    const user = this.db.data.users.find((candidate) => candidate.id === userId);
    if (!user) throw new PortalApiError('user-not-found');
    return user;
  }

  /** Whether any task, timeline entry or notification refers to the person. */
  private hasHistory(userId: string): boolean {
    const data = this.db.data;
    return (
      data.tasks.some((task) => task.createdById === userId || task.assigneeId === userId) ||
      data.activity.some(
        (entry) =>
          entry.actorId === userId ||
          entry.assigneeId === userId ||
          entry.previousAssigneeId === userId,
      ) ||
      data.notifications.some(
        (notification) => notification.actorId === userId || notification.assigneeId === userId,
      ) ||
      // SOPs, meetings, requirements and delays keep their author (and meetings their guests).
      data.sops.some((sop) => sop.createdById === userId || sop.approvedById === userId) ||
      data.meetings.some(
        (meeting) => meeting.createdById === userId || meeting.assigneeIds.includes(userId),
      ) ||
      data.requirements.some((item) => item.createdById === userId) ||
      data.delays.some((item) => item.createdById === userId) ||
      // Daily updates keep their author and the person they're about.
      data.dailyUpdates.some((item) => item.authorId === userId || item.userId === userId)
    );
  }

  /** Takes someone off every project's team. */
  private leaveTeams(userId: string): void {
    for (const project of this.db.data.projects) {
      if (project.memberIds.includes(userId)) {
        project.memberIds = project.memberIds.filter((id) => id !== userId);
      }
    }
  }

  /**
   * A team, checked: active Tech Support members and engineers, each once. `current` may keep
   * members who have been deactivated since.
   */
  private validMembers(ids: readonly string[], current?: Project): string[] {
    const unique = [...new Set(ids)];
    for (const id of unique) {
      const user = this.db.data.users.find((candidate) => candidate.id === id);
      const allowed =
        user !== undefined &&
        TEAM_ROLES.includes(user.role) &&
        (user.active || (current?.memberIds.includes(id) ?? false));
      if (!allowed) throw new PortalApiError('member-invalid');
    }
    return unique;
  }

  /**
   * A project's fields, checked: only `name` is required. Systems/product, main client, team,
   * phase, and targetGoLiveDate are all optional and editable later.
   */
  private validProject(input: NewProjectInput, current?: Project): Omit<Project, 'id' | 'active'> {
    const data = this.db.data;
    const name = uniqueName(data.projects, input.name, 'project-exists', current?.id ?? null);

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
      const product = data.products.find((item) => item.id === sysId);
      if (!product) throw new PortalApiError('product-not-found');
      const kept = current?.productId === sysId || (current?.systemIds.includes(sysId) ?? false);
      if (!product.active && !kept) {
        throw new PortalApiError('product-archived');
      }
    }

    let productId: string | null = systemIds[0] ?? null;
    if (input.productId) {
      const primary = data.products.find((item) => item.id === input.productId);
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
      const client = data.clients.find((item) => item.id === clientId);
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
    if (phase && !data.phases.some((item) => item.toLowerCase() === phase.toLowerCase())) {
      data.phases.push(phase);
    }

    const targetGoLiveDate =
      input.targetGoLiveDate === undefined
        ? (current?.targetGoLiveDate ?? null)
        : validDueDate(input.targetGoLiveDate);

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
}

/**
 * Working days (0–6, each once) and hours: valid 'HH:mm' times, the start before the end, and at
 * least one day.
 */
function validSchedule(schedule: WorkSchedule): WorkSchedule {
  const days = [...new Set(schedule.days)].sort((a, b) => a - b);
  const start = validTime(schedule.start);
  const end = validTime(schedule.end);
  const daysValid =
    days.length > 0 && days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (!daysValid || !start || !end || start >= end) throw new PortalApiError('schedule-invalid');
  return { days, start, end };
}
