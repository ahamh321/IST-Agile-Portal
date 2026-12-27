import {
  ADMIN_ROLE,
  ORIGINAL_ADMIN_ID,
  Client,
  MAX_RELATED_PROJECTS,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectLookup,
  Role,
  RoleId,
  TaskType,
  User,
  UserAccess,
  WorkSchedule,
} from '../../models';
import { todayKey } from '../../dates';
import { hashPassword, temporaryPassword } from '../../passwords';
import {
  PERMISSIONS,
  PERMISSION_STATES,
  Permission,
  PermissionState,
  RolePermissions,
  canOverride,
  cleanRolePermissions,
  isPowerful,
  isPowerfulPerson,
  permissionsOf,
  roleIdFor,
  validRoleName,
} from '../../permissions';
import { isActive } from '../../task-workflow';
import { openSubprojectsOf, openTasksOf } from '../../project-status';
import {
  ClientInput,
  LabelInput,
  MasterDataApi,
  NamedItemInput,
  NewClientInput,
  NewRoleInput,
  NewProjectLookupInput,
  NewLabelInput,
  NewNamedItemInput,
  NewProjectInput,
  NewUserInput,
  PermissionOverrideInput,
  PortalApiError,
  ProjectInput,
  ProjectLookupInput,
  RoleInput,
  UserInput,
} from '../portal-api';
import { TEXT_LIMITS } from '../../limits';
import { DEMO_PASSWORD } from '../seed-data';
import { MockDatabase, clone, overridesOf } from './mock-database';
import {
  emailShape,
  limitText,
  optionalDay,
  optionalJobTitle,
  optionalPastDay,
  optionalText,
  phoneShape,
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
 * Master data (whoever has masterData.manage). Only Admins give or change roles that run the
 * workflow or the master data (isPowerful), the Admin role included, and only Admins edit Admin
 * accounts. The original Admin account always stays an active Admin. Roles are the Admins' alone.
 */
export class MockMasterData implements MasterDataApi {
  constructor(private readonly db: MockDatabase) {}

  // People

  async createUser(input: NewUserInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const name = requireText(input.name, 'name-required');
    const email = validEmail(this.db.data.users, input.email, null);
    const role = this.givableRole(input.role, null, actor);
    const phone = this.requiredPhone(input.phone);
    const joinedOn = optionalPastDay(input.joinedOn, todayKey());
    const user: User = {
      id: this.db.newId('u'),
      name,
      email,
      role,
      permissions: [],
      active: true,
      // They start with the shared starting password, so they choose their own first.
      mustChangePassword: true,
      phone,
      jobTitle: optionalJobTitle(input.jobTitle),
      bio: null,
      avatar: null,
      secondaryEmail: null,
      joinedOn,
    };
    this.db.data.users.push(user);
    this.db.refreshPermissions();
    this.db.data.passwords[user.id] = await hashPassword(DEMO_PASSWORD);
    return this.db.saved(user);
  }

  async updateUser(userId: string, input: UserInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const user = this.requireUser(userId);
    const self = user.id === actor.id;
    if (user.role === ADMIN_ROLE && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('admin-account');
    }
    // Only Admins make someone an Admin.
    if (input.role === ADMIN_ROLE && user.role !== ADMIN_ROLE && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('role-not-allowed');
    }
    const matrix = this.db.data.rolePermissions;
    const powerful = isPowerfulPerson(user, matrix) || isPowerful(input.role, matrix);
    if (powerful && actor.role !== ADMIN_ROLE && !self) {
      throw new PortalApiError('managers-admin-only');
    }
    const name = requireText(input.name, 'name-required');
    const email = validEmail(this.db.data.users, input.email, user.id);
    const jobTitle =
      input.jobTitle === undefined ? user.jobTitle : optionalJobTitle(input.jobTitle);
    const phone = input.phone === undefined ? user.phone : this.requiredPhone(input.phone);
    const joinedOn =
      input.joinedOn === undefined ? user.joinedOn : optionalPastDay(input.joinedOn, todayKey());
    const roleChanges = input.role !== user.role;
    const deactivating = user.active && !input.active;
    if (self && (roleChanges || deactivating)) throw new PortalApiError('own-account');
    // The original Admin account stays an active Admin, so there is always one.
    if (user.id === ORIGINAL_ADMIN_ID && (roleChanges || deactivating)) {
      throw new PortalApiError('original-admin-fixed');
    }
    if (roleChanges) {
      this.givableRole(input.role, user, actor);
      // A new role would change who sees their tasks, so it's only for people with no history.
      if (this.hasHistory(user.id)) throw new PortalApiError('role-locked');
    }
    if (
      deactivating &&
      // Shared tasks count too: someone on any active task stays until they're taken off it.
      this.db.data.tasks.some((task) => task.assigneeIds.includes(user.id) && isActive(task))
    ) {
      throw new PortalApiError('user-has-active-tasks', { name: user.name });
    }
    // Deactivated people leave their teams.
    if (deactivating) this.leaveTeams(user.id);
    // A deactivated person is signed out everywhere.
    if (deactivating) this.db.closeSessions(user.id);
    Object.assign(user, {
      name,
      email,
      role: input.role,
      active: input.active,
      jobTitle,
      phone,
      joinedOn,
    });
    if (roleChanges) {
      // A new role takes them off every team (the new role may not do the same work).
      this.db.refreshPermissions();
      this.leaveTeams(user.id);
    }
    return this.db.saved(user);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.db.delay();
    const actor = this.db.requirePermission('masterData.manage', 'admin-only');
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.id === ORIGINAL_ADMIN_ID) throw new PortalApiError('original-admin-fixed');
    if (user.role === ADMIN_ROLE && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('admin-account');
    }
    if (isPowerfulPerson(user, this.db.data.rolePermissions) && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('managers-admin-only');
    }
    if (this.hasHistory(user.id)) throw new PortalApiError('user-in-use');
    this.leaveTeams(user.id);
    const data = this.db.data;
    data.users = data.users.filter((item) => item.id !== user.id);
    // Like the database's ON DELETE SET NULL: the completion date stays, without a name.
    for (const project of data.projects) {
      if (project.completedById === user.id) project.completedById = null;
    }
    data.permissionOverrides = data.permissionOverrides.filter((item) => item.userId !== user.id);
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
    const product = requireNamed(
      products,
      productId,
      'product-not-found',
      this.db.sees('productIds', productId),
    );
    product.name = uniqueName(products, input.name, 'product-exists', product.id);
    product.active = input.active;
    return this.db.saved(product);
  }

  async deleteProduct(productId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(
      data.products,
      productId,
      'product-not-found',
      this.db.sees('productIds', productId),
    );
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
      completedAt: null,
      completedById: null,
      relatedIds: [],
      createdFromId: null,
    };
    this.db.data.projects.push(project);
    this.applyRelated(project, input.relatedIds);
    // A new related project remembers the project it was created from, which it's linked to.
    if (input.createdFromId) {
      if (!project.relatedIds.includes(input.createdFromId)) {
        throw new PortalApiError('related-invalid');
      }
      project.createdFromId = input.createdFromId;
    }
    return this.db.saved(project);
  }

  async updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const project = requireNamed(
      this.db.data.projects,
      projectId,
      'project-not-found',
      this.db.sees('projectIds', projectId),
    );
    Object.assign(project, this.validProject(input, project), {
      active: input.active,
    });
    this.applyRelated(project, input.relatedIds);
    return this.db.saved(project);
  }

  async completeProject(projectId: string): Promise<Project> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    const project = requireNamed(
      data.projects,
      projectId,
      'project-not-found',
      this.db.sees('projectIds', projectId),
    );
    if (project.completedAt !== null) return clone(project);
    const open = openTasksOf(projectId, data.tasks).length;
    if (open > 0) throw new PortalApiError('project-has-open-tasks', { count: String(open) });
    const subprojects = openSubprojectsOf(projectId, data.projects).length;
    if (subprojects > 0) {
      throw new PortalApiError('project-has-open-subprojects', { count: String(subprojects) });
    }
    project.completedAt = new Date().toISOString();
    project.completedById = this.db.actor().id;
    return this.db.saved(project);
  }

  async reopenProject(projectId: string): Promise<Project> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const project = requireNamed(
      this.db.data.projects,
      projectId,
      'project-not-found',
      this.db.sees('projectIds', projectId),
    );
    project.completedAt = null;
    project.completedById = null;
    return this.db.saved(project);
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(
      data.projects,
      projectId,
      'project-not-found',
      this.db.sees('projectIds', projectId),
    );
    if (data.tasks.some((task) => task.projectId === projectId)) {
      throw new PortalApiError('project-in-use');
    }
    if (data.projects.some((project) => project.parentId === projectId)) {
      throw new PortalApiError('project-has-subprojects');
    }
    // Requirements, delays and team daily updates are the project's history too: archive it instead.
    const records =
      data.requirements.some((item) => item.projectId === projectId) ||
      data.delays.some((item) => item.projectId === projectId) ||
      data.dailyUpdates.some((item) => item.projectId === projectId);
    if (records) throw new PortalApiError('project-has-records');
    data.projects = data.projects.filter((project) => project.id !== projectId);
    // Its links to related projects go from the other side too (they're not history).
    for (const other of data.projects) {
      other.relatedIds = other.relatedIds.filter((id) => id !== projectId);
      if (other.createdFromId === projectId) other.createdFromId = null;
    }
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

  async createClient(input: NewClientInput): Promise<Client> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const client: Client = {
      id: this.db.newId('c'),
      ...this.validClient(input, null),
      active: true,
    };
    this.db.data.clients.push(client);
    return this.db.saved(client);
  }

  async updateClient(clientId: string, input: ClientInput): Promise<Client> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const client = requireNamed(
      this.db.data.clients,
      clientId,
      'client-not-found',
      this.db.sees('clientIds', clientId),
    );
    Object.assign(client, this.validClient(input, client.id), { active: input.active });
    return this.db.saved(client);
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.clients, clientId, 'client-not-found', this.db.sees('clientIds', clientId));
    if (data.projects.some((project) => project.clientId === clientId)) {
      throw new PortalApiError('client-in-use');
    }
    data.clients = data.clients.filter((client) => client.id !== clientId);
    this.db.persist();
  }

  // Project lookups: management levels, support levels, programmes

  async createProjectLookup(input: NewProjectLookupInput): Promise<ProjectLookup> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    if (!LOOKUP_KINDS.includes(input.kind)) throw new PortalApiError('bad-request');
    const lookups = this.db.data.projectLookups;
    const name = this.uniqueLookupName(input.kind, input.name, null);
    const lookup: ProjectLookup = { id: this.db.newId('lk'), kind: input.kind, name, active: true };
    lookups.push(lookup);
    return this.db.saved(lookup);
  }

  async updateProjectLookup(lookupId: string, input: ProjectLookupInput): Promise<ProjectLookup> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const lookup = requireNamed(this.db.data.projectLookups, lookupId, 'lookup-not-found');
    lookup.name = this.uniqueLookupName(lookup.kind, input.name, lookup.id);
    lookup.active = input.active;
    return this.db.saved(lookup);
  }

  async deleteProjectLookup(lookupId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('masterData.manage', 'admin-only');
    const data = this.db.data;
    requireNamed(data.projectLookups, lookupId, 'lookup-not-found');
    const used = data.projects.some(
      (project) =>
        project.managementLevelId === lookupId ||
        project.supportLevelId === lookupId ||
        project.programmeIds.includes(lookupId),
    );
    if (used) throw new PortalApiError('lookup-in-use');
    data.projectLookups = data.projectLookups.filter((item) => item.id !== lookupId);
    this.db.persist();
  }

  // Roles (the Admin only)

  async createRole(input: NewRoleInput): Promise<Role> {
    await this.db.delay();
    this.db.requirePermission('rbac.manage', 'admin-only');
    const fields = this.validRole(input, null);
    const data = this.db.data;
    const role: Role = {
      id: roleIdFor(
        fields.name,
        data.roles.map((item) => item.id),
      ),
      ...fields,
      active: true,
    };
    data.roles.push(role);
    // It starts with no permissions: the Admin ticks what it may do.
    data.rolePermissions = cleanRolePermissions(
      { ...data.rolePermissions, [role.id]: [] },
      data.roles.map((item) => item.id),
    );
    return this.db.saved(role);
  }

  async updateRole(roleId: string, input: RoleInput): Promise<Role> {
    await this.db.delay();
    this.db.requirePermission('rbac.manage', 'admin-only');
    const role = this.requireRole(roleId);
    if (role.id === ADMIN_ROLE) throw new PortalApiError('role-fixed');
    const fields = this.validRole(input, role.id);
    Object.assign(role, fields, { active: input.active });
    return this.db.saved(role);
  }

  async deleteRole(roleId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('rbac.manage', 'admin-only');
    const role = this.requireRole(roleId);
    if (role.id === ADMIN_ROLE) throw new PortalApiError('role-fixed');
    const data = this.db.data;
    if (data.users.some((user) => user.role === role.id)) throw new PortalApiError('role-in-use');
    data.roles = data.roles.filter((item) => item.id !== role.id);
    const matrix: Record<string, readonly string[]> = { ...data.rolePermissions };
    delete matrix[role.id];
    data.rolePermissions = cleanRolePermissions(
      matrix,
      data.roles.map((item) => item.id),
    );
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
    // Unknown role ids are ignored; missing ones keep what they had.
    const data = this.db.data;
    const ids = data.roles.map((role) => role.id);
    const given: Record<string, readonly string[]> = {};
    for (const id of ids) given[id] = matrix[id] ?? data.rolePermissions[id] ?? [];
    data.rolePermissions = cleanRolePermissions(given, ids);
    // Teams take people of any role, so nobody leaves one over a permission.
    this.db.refreshPermissions();
    return this.db.saved(this.db.data.rolePermissions);
  }

  // Individual permissions (the Admin's)

  async userAccess(userId: string): Promise<UserAccess> {
    await this.db.delay();
    this.db.requirePermission('rbac.manage', 'admin-only');
    return this.accessOf(this.requireUser(userId));
  }

  async setPermissionOverride(userId: string, input: PermissionOverrideInput): Promise<UserAccess> {
    await this.db.delay();
    const { actor, user } = this.editableAccess(userId);
    const permission = input.permission;
    if (!PERMISSIONS.includes(permission)) throw new PortalApiError('permission-invalid');
    if (!PERMISSION_STATES.includes(input.state)) throw new PortalApiError('bad-request');
    // The Admin's column and the Admin-only permissions stay as they are for everyone.
    if (!canOverride(user.role, permission)) throw new PortalApiError('override-not-allowed');
    const reason = optionalText(input.reason, TEXT_LIMITS.accessReason);
    const data = this.db.data;
    const existing = data.permissionOverrides.find(
      (item) => item.userId === user.id && item.permission === permission,
    );
    const previous: PermissionState = existing?.effect ?? 'inherit';
    if (previous === input.state) return this.accessOf(user);
    const now = new Date().toISOString();
    if (input.state === 'inherit') {
      data.permissionOverrides = data.permissionOverrides.filter((item) => item !== existing);
    } else if (existing) {
      Object.assign(existing, {
        effect: input.state,
        grantedById: actor.id,
        reason,
        updatedAt: now,
      });
    } else {
      data.permissionOverrides.push({
        userId: user.id,
        permission,
        effect: input.state,
        reason,
        grantedById: actor.id,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.audit(user.id, permission, previous, input.state, actor.id, reason, now);
    // Their effective permissions follow at once; teams take any role, so they stay on theirs.
    this.db.refreshPermissions();
    this.db.persist();
    return this.accessOf(user);
  }

  async resetPermissionOverrides(userId: string, reason: string | null): Promise<UserAccess> {
    await this.db.delay();
    const { actor, user } = this.editableAccess(userId);
    const why = optionalText(reason, TEXT_LIMITS.accessReason);
    const data = this.db.data;
    const mine = data.permissionOverrides.filter((item) => item.userId === user.id);
    if (mine.length === 0) return this.accessOf(user);
    const now = new Date().toISOString();
    data.permissionOverrides = data.permissionOverrides.filter((item) => item.userId !== user.id);
    for (const item of mine) {
      this.audit(user.id, item.permission, item.effect, 'inherit', actor.id, why, now);
    }
    // Their effective permissions follow at once; teams take any role, so they stay on theirs.
    this.db.refreshPermissions();
    this.db.persist();
    return this.accessOf(user);
  }

  /**
   * An Admin (rbac.manage), and someone whose individual permissions may change: not their own
   * (`own-account`), and never an Admin's (`override-not-allowed`): the Admin role is fixed.
   * Deactivated people may be changed: it applies if they're reactivated.
   */
  private editableAccess(userId: string): { actor: User; user: User } {
    const actor = this.db.requirePermission('rbac.manage', 'admin-only');
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.role === ADMIN_ROLE) throw new PortalApiError('override-not-allowed');
    return { actor, user };
  }

  private audit(
    userId: string,
    permission: Permission,
    previousState: PermissionState,
    newState: PermissionState,
    changedById: string,
    reason: string | null,
    at: string,
  ): void {
    const log = this.db.data.permissionAudit;
    const id = log.reduce((highest, entry) => Math.max(highest, entry.id), 0) + 1;
    log.push({ id, userId, permission, previousState, newState, changedById, reason, at });
  }

  private accessOf(user: User): UserAccess {
    const data = this.db.data;
    const order = (permission: Permission) => PERMISSIONS.indexOf(permission);
    const overrides = overridesOf(data, user.id);
    return clone({
      user: { ...user, hasOverrides: Object.keys(overrides).length > 0 },
      roleDefaults: permissionsOf(user.role, data.rolePermissions),
      overrides: data.permissionOverrides
        .filter((item) => item.userId === user.id)
        .sort((a, b) => order(a.permission) - order(b.permission)),
      audit: data.permissionAudit
        .filter((entry) => entry.userId === user.id)
        .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
        .slice(0, 200),
    });
  }

  /**
   * A new temporary password for someone, returned once to pass on; they choose their own at their
   * next sign-in. Like other changes to people, only Admins do this for Managers and Admins (the
   * original Admin account included), and nobody does it for their own account.
   */
  async resetPassword(userId: string): Promise<string> {
    await this.db.delay();
    const actor = this.db.requirePermission('people.resetPassword', 'admin-only');
    const user = this.requireUser(userId);
    if (user.id === actor.id) throw new PortalApiError('own-account');
    if (user.role === ADMIN_ROLE && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('admin-account');
    }
    if (isPowerfulPerson(user, this.db.data.rolePermissions) && actor.role !== ADMIN_ROLE) {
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
    // People outside the acting user's data scope (data-scope.ts) are "not found" to them.
    if (!user || !this.db.sees('userIds', user.id)) throw new PortalApiError('user-not-found');
    return user;
  }

  /** Whether any task, timeline entry or notification refers to the person. */
  private hasHistory(userId: string): boolean {
    const data = this.db.data;
    return (
      data.tasks.some(
        (task) =>
          task.createdById === userId ||
          task.assigneeIds.includes(userId) ||
          task.request?.byId === userId,
      ) ||
      data.activity.some(
        (entry) =>
          entry.actorId === userId ||
          entry.assigneeIds.includes(userId) ||
          entry.previousAssigneeIds.includes(userId),
      ) ||
      data.notifications.some(
        (notification) => notification.actorId === userId || notification.assigneeId === userId,
      ) ||
      // SOPs, meetings, requirements and delays keep their author (and meetings their guests).
      data.sops.some(
        (sop) =>
          sop.createdById === userId ||
          sop.updatedById === userId ||
          sop.approvedById === userId ||
          sop.revisions.some((revision) => revision.updatedById === userId),
      ) ||
      data.meetings.some(
        (meeting) => meeting.createdById === userId || meeting.assigneeIds.includes(userId),
      ) ||
      data.requirements.some((item) => item.createdById === userId) ||
      data.delays.some((item) => item.createdById === userId) ||
      // Daily updates keep their author and the person they're about.
      data.dailyUpdates.some((item) => item.authorId === userId || item.userId === userId) ||
      // Changes to individual permissions are history too (whoever made them, whoever they were for).
      data.permissionAudit.some(
        (entry) => entry.userId === userId || entry.changedById === userId,
      ) ||
      data.permissionOverrides.some((item) => item.grantedById === userId)
    );
  }

  /** Takes someone off every project's team. */
  private leaveTeams(userId: string): void {
    for (const project of this.db.data.projects) {
      if (project.memberIds.includes(userId)) {
        project.memberIds = project.memberIds.filter((id) => id !== userId);
      }
      if (project.memberJoinedOn[userId] !== undefined) {
        const { [userId]: _left, ...rest } = project.memberJoinedOn;
        project.memberJoinedOn = rest;
      }
    }
  }

  /** A person's phone: required in the People form. */
  private requiredPhone(value: string | null | undefined): string {
    if (!value?.trim()) throw new PortalApiError('phone-required');
    return limitText(phoneShape(value, 'phone-invalid'), TEXT_LIMITS.title);
  }

  private requireRole(id: string): Role {
    const role = this.db.data.roles.find((item) => item.id === id);
    if (!role) throw new PortalApiError('role-not-found');
    return role;
  }

  /**
   * A role `actor` may give someone: an active one (or the one `current` already has); the Admin
   * role only from an Admin (`role-not-allowed`), and any other role that runs the workflow or the
   * master data only from an Admin too (`managers-admin-only`).
   */
  private givableRole(roleId: RoleId, current: User | null, actor: User): RoleId {
    if (roleId === ADMIN_ROLE && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('role-not-allowed');
    }
    const role = this.db.data.roles.find((item) => item.id === roleId);
    if (!role || (!role.active && current?.role !== role.id)) {
      throw new PortalApiError('role-invalid');
    }
    if (isPowerful(role.id, this.db.data.rolePermissions) && actor.role !== ADMIN_ROLE) {
      throw new PortalApiError('managers-admin-only');
    }
    return role.id;
  }

  /** A role's names, checked: 2–40 characters with a letter, unique across every role's names. */
  private validRole(input: NewRoleInput, ownId: string | null): Pick<Role, 'name' | 'nameAr'> {
    const name = (input.name ?? '').trim();
    if (!validRoleName(name)) throw new PortalApiError('role-name-invalid');
    const nameAr = (input.nameAr ?? '').trim();
    if (nameAr.length > 40) throw new PortalApiError('role-name-invalid');
    const taken = (candidate: string) => {
      const wanted = candidate.toLowerCase();
      return this.db.data.roles.some(
        (role) =>
          role.id !== ownId &&
          (role.id.toLowerCase() === wanted ||
            role.name.toLowerCase() === wanted ||
            role.nameAr.toLowerCase() === wanted),
      );
    };
    if (taken(name)) throw new PortalApiError('role-exists', { name });
    if (nameAr && taken(nameAr)) throw new PortalApiError('role-exists', { name: nameAr });
    return { name, nameAr };
  }

  /** A lookup's name: required, unique within its kind (ignoring case). */
  private uniqueLookupName(
    kind: ProjectLookup['kind'],
    value: string,
    ownId: string | null,
  ): string {
    const name = requireText(value ?? '', 'name-required', LOOKUP_NAME_MAX);
    const wanted = name.toLowerCase();
    const other = this.db.data.projectLookups.find(
      (item) => item.kind === kind && item.id !== ownId && item.name.toLowerCase() === wanted,
    );
    if (other) throw new PortalApiError('lookup-exists', { name: other.name });
    return name;
  }

  /** A main client's name and contact details, checked. */
  private validClient(input: NewClientInput, ownId: string | null): Omit<Client, 'id' | 'active'> {
    const name = uniqueName(this.db.data.clients, input.name, 'client-exists', ownId);
    // Client emails are kept as typed (trimmed).
    const email = emailShape(input.email, 'client-email-invalid', true);
    const phone = limitText(phoneShape(input.phone, 'client-phone-invalid'), TEXT_LIMITS.title);
    const address = requireText(input.address ?? '', 'client-address-required', CLIENT_ADDRESS_MAX);
    const contactName = requireText(input.contactName ?? '', 'contact-name-required', 80);
    const contactPhone = limitText(
      phoneShape(input.contactPhone, 'contact-phone-invalid'),
      TEXT_LIMITS.title,
    );
    const contactEmail = emailShape(input.contactEmail, 'contact-email-invalid', true);
    const joinedOn = optionalPastDay(input.joinedOn, todayKey());
    return { name, email, phone, address, contactName, contactPhone, contactEmail, joinedOn };
  }

  /** A lookup id of `kind`: new choices must be active; `kept` ids may stay archived. */
  private validLookup(
    id: string | null,
    kind: ProjectLookup['kind'],
    kept: readonly (string | null)[],
  ): string | null {
    if (!id) return null;
    const lookup = this.db.data.projectLookups.find((item) => item.id === id);
    if (!lookup || lookup.kind !== kind || (!lookup.active && !kept.includes(id))) {
      throw new PortalApiError('lookup-invalid');
    }
    return lookup.id;
  }

  /**
   * A team, checked: active people of any role, each once. `current` may keep members who have
   * been deactivated since. Who can be given the project's tasks is checked when they're given.
   */
  private validMembers(ids: readonly string[], current?: Project): string[] {
    const unique = [...new Set(ids)];
    for (const id of unique) {
      const user = this.db.data.users.find((candidate) => candidate.id === id);
      const allowed =
        user !== undefined && (user.active || (current?.memberIds.includes(id) ?? false));
      if (!allowed) throw new PortalApiError('member-invalid');
    }
    return unique;
  }

  /**
   * Sets a project's related projects, on both sides. A subproject's link with its parent goes (the
   * parent link shows it). Left out (undefined), the links stay. Links to projects this person
   * can't see stay too, since they can't untick them.
   */
  private applyRelated(project: Project, given: readonly string[] | undefined): void {
    const data = this.db.data;
    const byId = (id: string) => data.projects.find((item) => item.id === id);
    const unlink = (ids: readonly string[]) => {
      project.relatedIds = project.relatedIds.filter((id) => !ids.includes(id));
      // Without the link, neither was created from the other any more.
      if (project.createdFromId && ids.includes(project.createdFromId))
        project.createdFromId = null;
      for (const id of ids) {
        const other = byId(id);
        if (!other) continue;
        other.relatedIds = other.relatedIds.filter((item) => item !== project.id);
        if (other.createdFromId === project.id) other.createdFromId = null;
      }
    };
    if (project.parentId && project.relatedIds.includes(project.parentId))
      unlink([project.parentId]);
    if (given === undefined) return;
    const ids = [...new Set(given.filter((id) => id !== ''))];
    // Links to projects outside this person's view stay: they can't see them to untick them.
    const hidden = project.relatedIds.filter((id) => !this.db.sees('projectIds', id));
    const added = ids.filter((id) => !project.relatedIds.includes(id));
    for (const id of added) {
      if (!this.db.sees('projectIds', id) || relatedProblem(project, byId(id))) {
        throw new PortalApiError('related-invalid');
      }
    }
    const kept = [...new Set([...ids, ...hidden])];
    if (kept.length > MAX_RELATED_PROJECTS) throw new PortalApiError('too-many-related');
    unlink(project.relatedIds.filter((id) => !kept.includes(id)));
    for (const id of added) {
      project.relatedIds = [...project.relatedIds, id];
      const other = byId(id)!;
      other.relatedIds = [...other.relatedIds, project.id];
    }
  }

  /**
   * A project's fields, checked: only `name` is required. Systems/product, main client, team,
   * phase, and targetGoLiveDate are all optional and editable later.
   */
  private validProject(
    input: NewProjectInput,
    current?: Project,
  ): Omit<
    Project,
    'id' | 'active' | 'completedAt' | 'completedById' | 'relatedIds' | 'createdFromId'
  > {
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

    // Required on create; left out on update, kept.
    const description =
      input.description === undefined && current
        ? current.description
        : requireText(input.description ?? '', 'description-required', TEXT_LIMITS.description);
    const startDate =
      input.startDate === undefined && current
        ? current.startDate
        : optionalDay(input.startDate, 'start-date-required');
    if (!startDate && (input.startDate !== undefined || !current)) {
      throw new PortalApiError('start-date-required');
    }
    const endDate =
      input.endDate === undefined
        ? (current?.endDate ?? null)
        : optionalDay(input.endDate, 'project-dates-invalid');
    if (startDate && endDate && endDate < startDate) {
      throw new PortalApiError('project-dates-invalid');
    }

    let phases = current?.phases ?? [];
    if (input.phases !== undefined) {
      const chosen: string[] = [];
      for (const raw of input.phases) {
        const known = data.phases.find((item) => item.toLowerCase() === raw.trim().toLowerCase());
        if (!known) throw new PortalApiError('phase-invalid');
        if (!chosen.includes(known)) chosen.push(known);
      }
      phases = chosen;
    }
    if (
      phase &&
      phases.length > 0 &&
      !phases.some((item) => item.toLowerCase() === phase.toLowerCase())
    ) {
      throw new PortalApiError('phase-invalid');
    }

    const managementLevelId =
      input.managementLevelId === undefined
        ? (current?.managementLevelId ?? null)
        : this.validLookup(input.managementLevelId, 'management-level', [
            current?.managementLevelId ?? null,
          ]);
    const supportLevelId =
      input.supportLevelId === undefined
        ? (current?.supportLevelId ?? null)
        : this.validLookup(input.supportLevelId, 'support-level', [
            current?.supportLevelId ?? null,
          ]);
    const programmeIds =
      input.programmeIds === undefined
        ? [...(current?.programmeIds ?? [])]
        : [...new Set(input.programmeIds)].map(
            (id) => this.validLookup(id, 'programme', current?.programmeIds ?? []) as string,
          );

    const parentId =
      input.parentId === undefined ? (current?.parentId ?? null) : input.parentId || null;
    // A new parent is checked; one it already has stays, even if archived since.
    if (parentId && parentId !== current?.parentId) {
      const parent = data.projects.find((item) => item.id === parentId);
      const hasChildren =
        current !== undefined && data.projects.some((item) => item.parentId === current.id);
      if (
        !parent ||
        !parent.active ||
        parent.parentId !== null ||
        parent.id === current?.id ||
        hasChildren
      ) {
        throw new PortalApiError('parent-invalid');
      }
    }

    // Joining dates: only for members; a member without one joined today.
    const today = todayKey();
    const given = input.memberJoinedOn ?? current?.memberJoinedOn ?? {};
    const memberJoinedOn: Record<string, string> = {};
    for (const id of memberIds) {
      const day = Object.prototype.hasOwnProperty.call(given, id) ? given[id] : undefined;
      const valid = day ? optionalPastDay(day, today) : null;
      memberJoinedOn[id] = valid ?? current?.memberJoinedOn[id] ?? today;
    }

    return {
      name,
      productId,
      systemIds,
      clientId,
      memberIds,
      phase,
      targetGoLiveDate,
      description,
      startDate,
      endDate,
      phases,
      managementLevelId,
      supportLevelId,
      programmeIds,
      parentId,
      memberJoinedOn,
    };
  }
}

/**
 * Whether a new link from `project` to `other` is refused: a new link goes to an active, open
 * project other than itself, its parent and its subprojects.
 */
function relatedProblem(project: Project, other: Project | undefined): boolean {
  return (
    !other ||
    other.id === project.id ||
    !other.active ||
    other.completedAt !== null ||
    other.id === project.parentId ||
    other.parentId === project.id
  );
}

const LOOKUP_KINDS: readonly ProjectLookup['kind'][] = [
  'management-level',
  'support-level',
  'programme',
];
const LOOKUP_NAME_MAX = 80;
const CLIENT_ADDRESS_MAX = 300;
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
