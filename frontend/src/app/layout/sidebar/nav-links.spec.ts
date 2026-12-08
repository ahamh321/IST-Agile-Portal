import { Role, User } from '../../core/models';
import {
  Permission,
  RolePermissions,
  defaultRolePermissions,
  hasPermission,
} from '../../core/permissions';
import { homeFor, navLinksFor } from './nav-links';

function as(role: Role): User {
  return {
    id: 'u',
    name: 'Someone',
    email: 'someone@ist.example',
    role,
    active: true,
    mustChangePassword: false,
    phone: null,
    jobTitle: null,
    bio: null,
    avatar: null,
  };
}

/** The links `user` gets under `matrix` (the default one unless given). */
const urls = (user: User | null, matrix: RolePermissions = defaultRolePermissions()) =>
  navLinksFor((permission: Permission) => hasPermission(user, permission, matrix)).map(
    (link) => link.url,
  );

describe('navLinksFor', () => {
  it('gives Managers and the Admin every page, the dashboard first', () => {
    const all = [
      '/admin',
      '/calendar',
      '/tracking',
      '/projects',
      '/tasks',
      '/daily-updates',
      '/sprints',
      '/sops',
      '/requirements',
      '/master-data',
    ];
    expect(urls(as('manager'))).toEqual(all);
    expect(urls(as('admin'))).toEqual(all);
  });

  it('gives engineers tracking, but no management pages', () => {
    expect(urls(as('engineer'))).toEqual([
      '/calendar',
      '/tracking',
      '/tasks',
      '/daily-updates',
      '/sprints',
      '/sops',
      '/requirements',
    ]);
  });

  it('gives Tech Support the shared pages only', () => {
    expect(urls(as('tech-support'))).toEqual([
      '/calendar',
      '/tasks',
      '/daily-updates',
      '/sprints',
      '/sops',
      '/requirements',
    ]);
  });
});

describe('navLinksFor with an edited matrix', () => {
  it('follows the permissions, not the role', () => {
    const matrix = defaultRolePermissions();
    matrix.engineer = [...matrix.engineer, 'projects.view'];
    expect(urls(as('engineer'), matrix)).toContain('/projects');
    matrix['tech-support'] = matrix['tech-support'].filter((item) => item !== 'sprints.view');
    expect(urls(as('tech-support'), matrix)).not.toContain('/sprints');
  });

  it('shows deactivated people nothing but their tasks and daily updates', () => {
    expect(urls({ ...as('manager'), active: false })).toEqual(['/tasks', '/daily-updates']);
  });
});

describe('homeFor', () => {
  it("is the role's start page", () => {
    expect(homeFor(as('manager'))).toBe('/admin');
    expect(homeFor(as('engineer'))).toBe('/tasks');
    expect(homeFor(null)).toBe('/tasks');
  });
});
