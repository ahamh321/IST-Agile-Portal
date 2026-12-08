import { Role, User } from './models';

/**
 * Role-based access control: what each role may open and do, beyond the task workflow.
 *
 * Every page and feature checks one of these permissions, in the screens (guards, menus, buttons)
 * and in the API. The Admin edits which roles have which permission in Master data → Roles &
 * permissions; the matrix is stored with the data (PortalData.rolePermissions).
 *
 * The task workflow itself (approving, assigning, putting on hold, who creates and does tasks)
 * stays with the roles (see task-workflow.ts): its rules and notifications are built on them.
 */
export const PERMISSIONS = [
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

/** Which permissions each role has. */
export type RolePermissions = Record<Role, Permission[]>;

/** How the Roles & permissions tab groups them. */
export const PERMISSION_GROUPS: {
  key: 'pages' | 'features' | 'administration';
  permissions: readonly Permission[];
}[] = [
  { key: 'pages', permissions: PERMISSIONS.slice(0, 7) },
  { key: 'features', permissions: PERMISSIONS.slice(7, 16) },
  { key: 'administration', permissions: PERMISSIONS.slice(16) },
];

/** Only the Admin account changes the matrix itself, and it can't be given to another role. */
export const ADMIN_ONLY: readonly Permission[] = ['rbac.manage'];

/**
 * The starting matrix: what the portal did before permissions could be edited. The Admin always
 * has everything (see isLocked).
 */
export function defaultRolePermissions(): RolePermissions {
  const shared: Permission[] = ['calendar.view', 'sprints.view', 'sops.view', 'requirements.view'];
  return {
    'tech-support': [
      ...shared,
      'sops.write',
      'requirements.manage',
      'delays.manage',
      'meetings.schedule',
    ],
    engineer: [...shared, 'tracking.view', 'meetings.schedule'],
    manager: PERMISSIONS.filter((permission) => !ADMIN_ONLY.includes(permission)),
    admin: [...PERMISSIONS],
  };
}

/**
 * Settings that can't be changed, so nobody can lock the portal out of its own administration:
 * the Admin has every permission, and the Admin-only ones go to nobody else.
 */
export function isLocked(role: Role, permission: Permission): boolean {
  return role === 'admin' || ADMIN_ONLY.includes(permission);
}

/** A locked setting's fixed value: on for the Admin, off for everyone else. */
function lockedValue(role: Role): boolean {
  return role === 'admin';
}

/**
 * A matrix as it may be saved: only known permissions, each once, with the locked settings put
 * back to their fixed values. Missing roles get their defaults.
 */
export function cleanRolePermissions(
  matrix: Partial<Record<Role, readonly string[]>>,
): RolePermissions {
  const defaults = defaultRolePermissions();
  const roles = Object.keys(defaults) as Role[];
  const clean = {} as RolePermissions;
  for (const role of roles) {
    const given = matrix[role] ?? defaults[role];
    clean[role] = PERMISSIONS.filter((permission) =>
      isLocked(role, permission) ? lockedValue(role) : given.includes(permission),
    );
  }
  return clean;
}

/** Whether `user` may do `permission` under `matrix`. Deactivated people may do nothing. */
export function hasPermission(
  user: Pick<User, 'role' | 'active'> | null,
  permission: Permission,
  matrix: RolePermissions,
): boolean {
  if (!user || !user.active) return false;
  return matrix[user.role]?.includes(permission) ?? false;
}
