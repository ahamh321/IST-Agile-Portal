import { ADMIN_ROLE, Role, RoleId, TaskDoneBy, User } from './models';

/**
 * Role-based access control: what each role may open and do, the task workflow included.
 *
 * Roles are master data the Admin defines (PortalData.roles). Every page, feature and workflow
 * power checks one of these permissions, in the screens (guards, menus, buttons) and in the API.
 * The Admin edits which roles have which permission in Master data → Roles & permissions; the
 * matrix is stored with the data (PortalData.rolePermissions). The Admin role is fixed: it has
 * every permission but tasks.work and trips.work, and `rbac.manage` is its alone.
 *
 * The Admin may also give one person an exception to their role (PermissionOverrides): 'allow' or
 * 'deny' a single permission. Deny wins over allow, and both over the role (effectivePermissions);
 * changing the matrix never touches them. User.permissions is always the effective set.
 */
export const PERMISSIONS = [
  // Tasks workflow
  'tasks.create',
  'tasks.manage',
  'tasks.work',
  'trips.work',
  // Pages
  'dashboard.view',
  'projects.view',
  'tracking.view',
  'calendar.view',
  'sprints.view',
  'sops.view',
  'requirements.view',
  // Features
  'sprints.manage',
  'sops.write',
  'sops.approve',
  'requirements.manage',
  'delays.manage',
  'meetings.schedule',
  'dailyUpdates.team',
  'tasks.bulkEdit',
  'data.export',
  // Administration
  'masterData.manage',
  'people.resetPassword',
  'rbac.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Which permissions each role has, by role id. */
export type RolePermissions = Record<RoleId, Permission[]>;

/** The workflow powers (see task-workflow.ts). */
export const WORKFLOW_PERMISSIONS: readonly Permission[] = PERMISSIONS.slice(0, 4);

/** How the Roles & permissions tab groups them. */
export const PERMISSION_GROUPS: {
  key: 'workflow' | 'pages' | 'features' | 'administration';
  permissions: readonly Permission[];
}[] = [
  { key: 'workflow', permissions: PERMISSIONS.slice(0, 4) },
  { key: 'pages', permissions: PERMISSIONS.slice(4, 11) },
  { key: 'features', permissions: PERMISSIONS.slice(11, 20) },
  { key: 'administration', permissions: PERMISSIONS.slice(20) },
];

/** Only Admins (the Admin role) change the matrix itself, and it can't be given to another role. */
export const ADMIN_ONLY: readonly Permission[] = ['rbac.manage'];

/**
 * What the Admin never has: the Admin isn't on teams and isn't given tasks (but may assign anyone,
 * see canAssign).
 */
export const NOT_FOR_ADMIN: readonly Permission[] = ['tasks.work', 'trips.work'];

/** The Admin's fixed permissions: everything but doing tasks and going on trips. */
function adminPermissions(): Permission[] {
  return PERMISSIONS.filter((permission) => !NOT_FOR_ADMIN.includes(permission));
}

/**
 * The roles every portal starts with: the Admin (fixed) and three ordinary roles the Admin may
 * rename, archive or delete. Their ids stay as they were when roles were fixed, so stored data
 * keeps working.
 */
export const BUILT_IN_ROLES: readonly Role[] = [
  { id: 'tech-support', name: 'Tech Support', nameAr: 'الدعم الفني', active: true },
  { id: 'engineer', name: 'Software Engineer', nameAr: 'مهندس برمجيات', active: true },
  { id: 'manager', name: 'Manager', nameAr: 'مدير', active: true },
  { id: ADMIN_ROLE, name: 'Admin', nameAr: 'مسؤول النظام', active: true },
];

/** A fresh copy of the built-in roles. */
export function builtInRoles(): Role[] {
  return BUILT_IN_ROLES.map((role) => ({ ...role }));
}

/**
 * The starting matrix: what the portal did before roles and permissions could be edited. The
 * Admin always has everything (see isLocked).
 */
export function defaultRolePermissions(): RolePermissions {
  const shared: Permission[] = ['calendar.view', 'sprints.view', 'sops.view', 'requirements.view'];
  return {
    'tech-support': [
      'tasks.create',
      'trips.work',
      ...shared,
      'sops.write',
      'requirements.manage',
      'delays.manage',
      'meetings.schedule',
    ],
    engineer: ['tasks.work', ...shared, 'tracking.view', 'meetings.schedule'],
    manager: PERMISSIONS.filter(
      (permission) =>
        !ADMIN_ONLY.includes(permission) &&
        permission !== 'tasks.create' &&
        permission !== 'tasks.work' &&
        permission !== 'trips.work',
    ),
    [ADMIN_ROLE]: adminPermissions(),
  };
}

/**
 * Settings that can't be changed, so nobody can lock the portal out of its own administration:
 * the Admin's column is fixed (everything but doing tasks and going on trips), and the Admin-only
 * permissions go to nobody else.
 */
export function isLocked(role: RoleId, permission: Permission): boolean {
  return role === ADMIN_ROLE || ADMIN_ONLY.includes(permission);
}

/** A locked setting's fixed value. */
function lockedValue(role: RoleId, permission: Permission): boolean {
  return role === ADMIN_ROLE && !NOT_FOR_ADMIN.includes(permission);
}

/**
 * A matrix as it may be saved: an entry for each of `roleIds` (the Admin's always), with only
 * known permissions, each once, and the locked settings put back to their fixed values. A role
 * missing from `matrix` gets nothing, except the built-in ones, which get their defaults.
 *
 * Data saved before the workflow powers were permissions has none of them: the built-in roles
 * then get theirs from the defaults, so nobody loses what their role did.
 */
export function cleanRolePermissions(
  matrix: Partial<Record<string, readonly string[]>>,
  roleIds: readonly RoleId[],
): RolePermissions {
  const defaults = defaultRolePermissions();
  const saved = Object.values(matrix).filter((list): list is readonly string[] =>
    Array.isArray(list),
  );
  const beforeWorkflow =
    saved.length > 0 &&
    !saved.some((list) => list.some((code) => WORKFLOW_PERMISSIONS.includes(code as Permission)));
  const clean: RolePermissions = {};
  for (const role of new Set([...roleIds, ADMIN_ROLE])) {
    const fallback: readonly string[] = defaults[role] ?? [];
    let given: readonly string[] = matrix[role] ?? fallback;
    if (beforeWorkflow) {
      given = [
        ...given,
        ...fallback.filter((code) => WORKFLOW_PERMISSIONS.includes(code as Permission)),
      ];
    }
    clean[role] = PERMISSIONS.filter((permission) =>
      isLocked(role, permission) ? lockedValue(role, permission) : given.includes(permission),
    );
  }
  return clean;
}

/** What a role allows under `matrix`: the Admin its fixed set, an unknown role nothing. */
export function permissionsOf(role: RoleId, matrix: RolePermissions): Permission[] {
  if (role === ADMIN_ROLE) return adminPermissions();
  return [...(matrix[role] ?? [])];
}

// Individual permissions: the Admin's exceptions to a person's role (UserPermissionOverrides).

/** An individual setting: allow gives what the role lacks, deny takes away what it gives. */
export type PermissionEffect = 'allow' | 'deny';

/** A person's setting for one permission; 'inherit' means none: the role decides. */
export type PermissionState = 'inherit' | PermissionEffect;

export const PERMISSION_STATES: readonly PermissionState[] = ['inherit', 'allow', 'deny'];

/** A person's individual settings, by permission (a permission left out inherits). */
export type PermissionOverrides = Partial<Record<Permission, PermissionEffect>>;

/** Where a person's access to a permission comes from (the Access section's "Source"). */
export type PermissionSource = 'role' | 'allowed' | 'denied' | 'none';

/**
 * Whether `permission` may have an individual setting for someone with `role`: never for an Admin
 * (the Admin role is fixed) or for a locked permission (rbac.manage is the Admin role's alone).
 */
export function canOverride(role: RoleId, permission: Permission): boolean {
  return role !== ADMIN_ROLE && !isLocked(role, permission);
}

/**
 * Whether someone with `role` and `overrides` may do `permission`: deny wins, then allow, then
 * the role. Settings that can't exist (see canOverride) are ignored.
 */
export function permissionSource(
  role: RoleId,
  matrix: RolePermissions,
  permission: Permission,
  overrides: PermissionOverrides,
): PermissionSource {
  const effect = canOverride(role, permission) ? overrides[permission] : undefined;
  if (effect === 'deny') return 'denied';
  if (effect === 'allow') return 'allowed';
  return permissionsOf(role, matrix).includes(permission) ? 'role' : 'none';
}

/**
 * What someone may do (User.permissions, as the API fills it): their role's permissions under
 * `matrix`, with their individual settings applied (see permissionSource).
 */
export function effectivePermissions(
  role: RoleId,
  matrix: RolePermissions,
  overrides: PermissionOverrides,
): Permission[] {
  return PERMISSIONS.filter((permission) => {
    const source = permissionSource(role, matrix, permission, overrides);
    return source === 'role' || source === 'allowed';
  });
}

/** Whether `user` may do `permission` (User.permissions). Deactivated people may do nothing. */
export function hasPermission(
  user: Pick<User, 'active' | 'permissions'> | null,
  permission: Permission,
): boolean {
  if (!user || !user.active) return false;
  return granted(user).includes(permission);
}

/** A user's permissions; a session saved by an older version may not have them yet. */
function granted(user: Pick<User, 'permissions'>): readonly Permission[] {
  return Array.isArray(user.permissions) ? user.permissions : [];
}

// The workflow powers, as the task rules use them. These don't look at `active`: rules about who
// did what stay true after someone is deactivated (assigning checks `active` itself).

/** Approving, assigning, holds, deleting any task, creating tasks that skip approval. */
export function managesTasks(user: Pick<User, 'permissions'>): boolean {
  return granted(user).includes('tasks.manage');
}

/** Creating tasks that wait for approval (or, with tasks.manage, that skip it). */
export function createsTasks(user: Pick<User, 'permissions'>): boolean {
  return granted(user).includes('tasks.create') || managesTasks(user);
}

/**
 * Whether `user` can be given tasks of types done by `doneBy` (see TaskDoneBy): trips need
 * trips.work, any other type tasks.work.
 */
export function doesTasksFor(user: Pick<User, 'permissions'>, doneBy: TaskDoneBy): boolean {
  return granted(user).includes(doneBy === 'tech-support' ? 'trips.work' : 'tasks.work');
}

/** People who do tasks (tasks.work). */
export function doesTasks(user: Pick<User, 'permissions'>): boolean {
  return granted(user).includes('tasks.work');
}

/** People who go on trips (trips.work). */
export function goesOnTrips(user: Pick<User, 'permissions'>): boolean {
  return granted(user).includes('trips.work');
}

/**
 * Whether someone does work: tasks or trips. Project teams take anyone; only such people are
 * given tasks.
 */
export function doesWork(user: Pick<User, 'permissions'>): boolean {
  return doesTasks(user) || goesOnTrips(user);
}

/**
 * Which kind of work someone does: tasks ('engineer'), or only trips ('tech-support'); null when
 * they do neither.
 */
export function workSide(user: Pick<User, 'permissions'>): TaskDoneBy | null {
  if (doesTasks(user)) return 'engineer';
  if (goesOnTrips(user)) return 'tech-support';
  return null;
}

/** A role only Admins may give: one that runs the workflow or the master data (the Admin role too). */
export function isPowerful(role: RoleId, matrix: RolePermissions): boolean {
  const granted = permissionsOf(role, matrix);
  return (
    granted.includes('tasks.manage') ||
    granted.includes('masterData.manage') ||
    granted.includes('rbac.manage')
  );
}

/**
 * Whether a person runs things, by their role or by permissions given to them individually: only
 * Admins manage such people.
 */
export function isPowerfulPerson(
  user: Pick<User, 'role' | 'permissions'>,
  matrix: RolePermissions,
): boolean {
  if (isPowerful(user.role, matrix)) return true;
  const mine = granted(user);
  return (
    mine.includes('tasks.manage') ||
    mine.includes('masterData.manage') ||
    mine.includes('rbac.manage')
  );
}

/**
 * The roles `actor` may give people in Master data: an Admin any active role, the Admin role
 * included; anyone else who manages master data only active roles that don't run the workflow or
 * the master data (isPowerful), so never the Admin role.
 */
export function assignableRoles(
  actor: Pick<User, 'role' | 'permissions' | 'active'>,
  roles: readonly Role[],
  matrix: RolePermissions,
): Role[] {
  const usable = roles.filter((role) => role.active);
  if (actor.role === ADMIN_ROLE) return usable;
  if (!hasPermission(actor, 'masterData.manage')) return [];
  return usable.filter((role) => role.id !== ADMIN_ROLE && !isPowerful(role.id, matrix));
}

/** A role's name in a language (nameAr falls back to name). */
export function roleLabel(role: Pick<Role, 'name' | 'nameAr'>, lang: string): string {
  return lang === 'ar' && role.nameAr.trim() ? role.nameAr : role.name;
}

/** Role names are 2–40 characters with at least one letter (`role-name-invalid`). */
export const ROLE_NAME_MAX = 40;

export function validRoleName(name: string): boolean {
  const text = name.trim();
  return text.length >= 2 && text.length <= ROLE_NAME_MAX && /\p{L}/u.test(text);
}

/**
 * The id a new role gets from its name: lower case, everything but letters and digits as '-',
 * made unique with -2, -3…; a name with no Latin letter or digit gives 'role-<n>'.
 */
export function roleIdFor(name: string, taken: readonly string[]): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!base) {
    let n = 1;
    while (taken.includes(`role-${n}`)) n++;
    return `role-${n}`;
  }
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
