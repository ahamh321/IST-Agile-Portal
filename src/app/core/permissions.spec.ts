import { TestBed } from '@angular/core/testing';
import { ProfilePage } from '../features/account/profile-page';
import { RolesSection } from '../features/master-data/roles-section';
import { loadFreshDemoData, provideDemoData, signInAndLoad, signInAs } from '../testing/demo-data';
import { PortalApi } from './data/portal-api';
import {
  PERMISSIONS,
  cleanRolePermissions,
  defaultRolePermissions,
  hasPermission,
} from './permissions';

describe('permissions (pure rules)', () => {
  it('keeps the Admin on every permission, and rbac.manage for the Admin alone', () => {
    const matrix = cleanRolePermissions({
      admin: [],
      manager: [...PERMISSIONS],
      engineer: ['dashboard.view', 'not-a-permission'],
    });
    expect(matrix.admin).toEqual([...PERMISSIONS]);
    expect(matrix.manager).not.toContain('rbac.manage');
    expect(matrix.engineer).toEqual(['dashboard.view']);
    // A role left out keeps its defaults.
    expect(matrix['tech-support']).toEqual(defaultRolePermissions()['tech-support']);
  });

  it('gives deactivated people nothing', () => {
    const matrix = defaultRolePermissions();
    expect(hasPermission({ role: 'manager', active: true }, 'dashboard.view', matrix)).toBe(true);
    expect(hasPermission({ role: 'manager', active: false }, 'dashboard.view', matrix)).toBe(false);
    expect(hasPermission(null, 'calendar.view', matrix)).toBe(false);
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
    matrix.manager = matrix.manager.filter((permission) => permission !== 'sprints.manage');
    matrix['tech-support'] = matrix['tech-support'].filter(
      (permission) => permission !== 'requirements.manage',
    );
    matrix.admin = []; // locked: the Admin keeps everything
    const saved = await api.updateRolePermissions(matrix);
    expect(saved.admin).toEqual([...PERMISSIONS]);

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
    let boxes = [...(fixture.nativeElement as HTMLElement).querySelectorAll('input')];
    expect(boxes.length).toBe(PERMISSIONS.length * 4);
    expect(boxes.every((box) => box.disabled)).toBe(true);
    fixture.destroy();

    await signInAndLoad('u-admin');
    fixture = TestBed.createComponent(RolesSection);
    await fixture.whenStable();
    boxes = [...(fixture.nativeElement as HTMLElement).querySelectorAll('input')];
    // The Admin's column and the rbac.manage row stay locked; the rest can change.
    expect(boxes.filter((box) => !box.disabled).length).toBe((PERMISSIONS.length - 1) * 3);
  });
});
