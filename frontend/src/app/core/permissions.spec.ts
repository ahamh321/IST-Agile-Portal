import { TestBed } from '@angular/core/testing';
import { ProfilePage } from '../features/account/profile-page';
import { RolesSection } from '../features/master-data/roles-section';
import { loadFreshDemoData, provideDemoData, signInAndLoad, signInAs } from '../testing/demo-data';
import { PortalApi } from './data/portal-api';
import {
  PERMISSIONS,
  assignableRoles,
  builtInRoles,
  cleanRolePermissions,
  defaultRolePermissions,
  hasPermission,
  isPowerful,
  permissionsOf,
  roleIdFor,
  validRoleName,
} from './permissions';

/** The Admin's fixed column: everything but doing tasks and going on trips. */
const ADMIN_HAS = PERMISSIONS.filter((code) => code !== 'tasks.work' && code !== 'trips.work');

describe('permissions (pure rules)', () => {
  it('keeps the Admin column fixed, and rbac.manage for the Admin alone', () => {
    const matrix = cleanRolePermissions(
      {
        admin: [],
        manager: [...PERMISSIONS],
        engineer: ['tasks.work', 'dashboard.view', 'not-a-permission'],
      },
      ['tech-support', 'engineer', 'manager', 'admin'],
    );
    expect(matrix['admin']).toEqual(ADMIN_HAS);
    expect(matrix['manager']).not.toContain('rbac.manage');
    expect(matrix['engineer']).toEqual(['tasks.work', 'dashboard.view']);
    // A role left out keeps its defaults.
    expect(matrix['tech-support']).toEqual(defaultRolePermissions()['tech-support']);
  });

  it('gives deactivated people nothing', () => {
    const permissions = permissionsOf('manager', defaultRolePermissions());
    expect(hasPermission({ active: true, permissions }, 'dashboard.view')).toBe(true);
    expect(hasPermission({ active: false, permissions }, 'dashboard.view')).toBe(false);
    expect(hasPermission(null, 'calendar.view')).toBe(false);
  });

  it('gives the built-in roles the workflow powers they had', () => {
    const matrix = defaultRolePermissions();
    expect(matrix['tech-support']).toEqual(expect.arrayContaining(['tasks.create', 'trips.work']));
    expect(matrix['engineer']).toContain('tasks.work');
    expect(matrix['manager']).toContain('tasks.manage');
    expect(matrix['manager']).not.toContain('tasks.work');
    expect(permissionsOf('admin', {})).toEqual(ADMIN_HAS);
    // The Admin isn't on teams or given tasks.
    expect(permissionsOf('admin', {})).not.toContain('tasks.work');
    expect(permissionsOf('unknown', matrix)).toEqual([]);
  });

  it('adds the workflow powers to a matrix saved before they existed', () => {
    const old = defaultRolePermissions();
    for (const role of Object.keys(old)) {
      old[role] = old[role].filter((code) => !code.startsWith('tasks.') && code !== 'trips.work');
    }
    const clean = cleanRolePermissions(old, ['tech-support', 'engineer', 'manager', 'qa']);
    expect(clean['engineer']).toContain('tasks.work');
    expect(clean['tech-support']).toEqual(expect.arrayContaining(['tasks.create', 'trips.work']));
    expect(clean['manager']).toContain('tasks.manage');
    expect(clean['qa']).toEqual([]); // a role nobody saved starts with nothing
  });

  it('makes role ids from names, and checks names', () => {
    expect(roleIdFor('QA Engineer', [])).toBe('qa-engineer');
    expect(roleIdFor('  QA  Engineer! ', ['qa-engineer'])).toBe('qa-engineer-2');
    expect(roleIdFor('QA Engineer', ['qa-engineer', 'qa-engineer-2'])).toBe('qa-engineer-3');
    expect(roleIdFor('مهندس جودة', ['role-1'])).toBe('role-2');
    expect(validRoleName('QA')).toBe(true);
    expect(validRoleName('Q')).toBe(false);
    expect(validRoleName('123')).toBe(false);
    expect(validRoleName('x'.repeat(41))).toBe(false);
  });

  it('lets only Admins give roles that manage tasks or master data, the Admin role included', () => {
    const matrix = { ...defaultRolePermissions(), qa: ['tasks.work' as const] };
    const roles = [...builtInRoles(), { id: 'qa', name: 'QA', nameAr: '', active: true }];
    const actor = (role: string) => ({
      role,
      active: true,
      permissions: permissionsOf(role, matrix),
    });
    const ids = (role: string) =>
      assignableRoles(actor(role), roles, matrix).map((item) => item.id);
    expect(ids('admin')).toEqual(['tech-support', 'engineer', 'manager', 'admin', 'qa']);
    expect(ids('manager')).toEqual(['tech-support', 'engineer', 'qa']);
    expect(ids('engineer')).toEqual([]);
    expect(isPowerful('manager', matrix)).toBe(true);
    expect(isPowerful('qa', matrix)).toBe(false);
    // An archived role can't be given anew.
    roles[4] = { ...roles[4], active: false };
    expect(ids('admin')).not.toContain('qa');
  });
});

describe('role-based access control and profiles (API)', () => {
  let api: PortalApi;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
    api = TestBed.inject(PortalApi);
  });

  it('lets only the Admin change the matrix, and the API follows it at once', async () => {
    signInAs('u-islam');
    const matrix = defaultRolePermissions();
    await expect(api.updateRolePermissions(matrix)).rejects.toMatchObject({
      code: 'admin-account',
    });

    signInAs('u-admin');
    matrix['manager'] = matrix['manager'].filter((permission) => permission !== 'sprints.manage');
    matrix['tech-support'] = matrix['tech-support'].filter(
      (permission) => permission !== 'requirements.manage',
    );
    matrix['admin'] = []; // locked: the Admin keeps everything
    const saved = await api.updateRolePermissions(matrix);
    expect(saved['admin']).toEqual(ADMIN_HAS);

    signInAs('u-islam');
    await expect(
      api.createSprint({
        name: 'Not allowed',
        goal: '',
        startDate: '2030-01-01',
        endDate: '2030-01-10',
        status: 'planned',
      }),
    ).rejects.toMatchObject({ code: 'admin-only' });

    signInAs('u-blal');
    await expect(
      api.createRequirement({
        projectId: 'p-fleet-eagle-trans',
        code: '',
        title: 'Driver app login',
        description: '',
        module: '',
        priority: 'medium',
        status: 'draft',
      }),
    ).rejects.toMatchObject({ code: 'not-allowed' });
  });

  it('lets people edit their own profile, not their email or role', async () => {
    signInAs('u-karim');
    await expect(
      api.updateProfile({ name: 'Karim Ehab', phone: 'call me', jobTitle: null, bio: null }),
    ).rejects.toMatchObject({ code: 'phone-invalid' });
    const user = await api.updateProfile({
      name: 'Karim Ehab',
      phone: '+20 100 123 4567',
      jobTitle: 'Senior engineer',
      bio: 'Fleet and GPS.',
    });
    expect(user).toMatchObject({
      phone: '+20 100 123 4567',
      jobTitle: 'Senior engineer',
      email: 'karim.ehab@ist.example',
      role: 'engineer',
    });
  });

  it('accepts small pictures of image types only', async () => {
    signInAs('u-karim');
    await expect(api.setProfilePicture('data:image/svg+xml;base64,PHN2Zz4=')).rejects.toMatchObject(
      { code: 'picture-type' },
    );
    await expect(
      api.setProfilePicture(`data:image/png;base64,${'A'.repeat(300_000)}`),
    ).rejects.toMatchObject({ code: 'picture-too-large' });
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    expect((await api.setProfilePicture(png)).avatar).toBe(png);
    expect((await api.setProfilePicture(null)).avatar).toBeNull();
  });
});

describe('profile and roles screens', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('shows the profile, with what the role allows', async () => {
    await signInAndLoad('u-karim');
    const fixture = TestBed.createComponent(ProfilePage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('karim.ehab@ist.example');
    expect(root.textContent).toContain('Tracking'); // engineers see the tracking page
    expect(root.textContent).not.toContain('Master data');
  });

  it('shows the matrix read-only to Managers and editable to the Admin', async () => {
    await signInAndLoad('u-islam');
    let fixture = TestBed.createComponent(RolesSection);
    await fixture.whenStable();
    // The four built-in roles, plus the role the demo's Admin added (QA Engineer).
    let boxes = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody input[type="checkbox"]'),
    ] as HTMLInputElement[];
    expect(boxes.length).toBe(PERMISSIONS.length * 5);
    expect(boxes.every((box) => box.disabled)).toBe(true);
    fixture.destroy();

    await signInAndLoad('u-admin');
    fixture = TestBed.createComponent(RolesSection);
    await fixture.whenStable();
    boxes = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody input[type="checkbox"]'),
    ] as HTMLInputElement[];
    // The Admin's column and the rbac.manage row stay locked; the rest can change.
    expect(boxes.filter((box) => !box.disabled).length).toBe((PERMISSIONS.length - 1) * 4);
    // Each other column has its "Select all" above the matrix (the Admin's has none).
    const selectAll = (fixture.nativeElement as HTMLElement).querySelectorAll(
      'thead input[type="checkbox"]',
    );
    expect(selectAll.length).toBe(4);
  });
});
