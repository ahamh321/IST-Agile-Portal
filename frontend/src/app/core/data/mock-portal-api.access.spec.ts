import { TestBed } from '@angular/core/testing';
import { signInAs } from '../../testing/demo-data';
import { DEMO_DATA } from '../demo-mode';
import { User } from '../models';
import { Permission, effectivePermissions, permissionSource } from '../permissions';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { PermissionOverrideInput } from './portal-api';
import { createSeedData } from './seed-data';

/**
 * Individual permissions (the Admin's exceptions to a person's role): deny > allow > role, kept
 * through matrix changes, logged, refused where they'd lock anyone out, and applied at once.
 */
describe('MockPortalApi: individual permissions', () => {
  let api: MockPortalApi;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        MockPortalApi,
        { provide: MOCK_LATENCY_MS, useValue: 0 },
        { provide: DEMO_DATA, useValue: createSeedData },
      ],
    });
    api = TestBed.inject(MockPortalApi);
    signInAs('u-admin');
  });

  afterEach(() => localStorage.clear());

  const set = (
    userId: string,
    permission: Permission,
    state: PermissionOverrideInput['state'],
    reason: string | null = null,
  ) => api.setPermissionOverride(userId, { permission, state, reason });

  async function userAs(viewerId: string, userId: string): Promise<User> {
    signInAs(viewerId);
    const data = await api.loadAll();
    return data.users.find((user) => user.id === userId)!;
  }

  it('computes effective permissions: deny, then allow, then the role', () => {
    const matrix = { engineer: ['calendar.view', 'tasks.work'] as Permission[] };
    const overrides = { 'calendar.view': 'deny', 'sprints.manage': 'allow' } as const;
    expect(effectivePermissions('engineer', matrix, overrides)).toEqual([
      'tasks.work',
      'sprints.manage',
    ]);
    expect(permissionSource('engineer', matrix, 'tasks.work', overrides)).toBe('role');
    expect(permissionSource('engineer', matrix, 'calendar.view', overrides)).toBe('denied');
    expect(permissionSource('engineer', matrix, 'sprints.manage', overrides)).toBe('allowed');
    expect(permissionSource('engineer', matrix, 'data.export', overrides)).toBe('none');
    // Locked settings ignore overrides: rbac.manage is the Admin's alone.
    expect(effectivePermissions('engineer', matrix, { 'rbac.manage': 'allow' })).not.toContain(
      'rbac.manage',
    );
  });

  it('allows, denies and inherits for one person only, applying on the next call', async () => {
    let access = await api.userAccess('u-karim');
    expect(access.user.permissions).toEqual(access.roleDefaults);
    expect(access.overrides).toEqual([]);
    expect(access.roleDefaults).not.toContain('sprints.manage');

    // Karim can't plan sprints until the Admin allows it; Marawan (same role) still can't.
    const sprint = {
      name: 'Access sprint',
      goal: '',
      startDate: '2027-02-01',
      endDate: '2027-02-14',
      status: 'planned' as const,
    };
    signInAs('u-karim');
    await expect(api.createSprint(sprint)).rejects.toMatchObject({ code: 'admin-only' });
    signInAs('u-admin');
    access = await set('u-karim', 'sprints.manage', 'allow', 'Plans the releases');
    expect(access.user.permissions).toContain('sprints.manage');
    expect(access.user.hasOverrides).toBe(true);
    expect(access.overrides).toMatchObject([
      { userId: 'u-karim', permission: 'sprints.manage', effect: 'allow', grantedById: 'u-admin' },
    ]);
    signInAs('u-karim');
    await api.createSprint(sprint);
    signInAs('u-marawan');
    await expect(api.createSprint({ ...sprint, name: 'Other' })).rejects.toMatchObject({
      code: 'admin-only',
    });

    // DENY removes what the role gives.
    signInAs('u-admin');
    access = await set('u-karim', 'meetings.schedule', 'deny');
    expect(access.user.permissions).not.toContain('meetings.schedule');
    expect((await userAs('u-karim', 'u-karim')).permissions).not.toContain('meetings.schedule');
    expect((await userAs('u-karim', 'u-marawan')).permissions).toContain('meetings.schedule');

    // INHERIT: the role decides again.
    signInAs('u-admin');
    await set('u-karim', 'meetings.schedule', 'inherit');
    access = await set('u-karim', 'sprints.manage', 'inherit');
    expect(access.user.permissions).toEqual(access.roleDefaults);
    expect(access.user.hasOverrides).toBe(false);
    // No change: nothing logged.
    access = await set('u-karim', 'sprints.manage', 'inherit');

    expect(access.audit.map((entry) => [entry.previousState, entry.newState])).toEqual([
      ['allow', 'inherit'],
      ['deny', 'inherit'],
      ['inherit', 'deny'],
      ['inherit', 'allow'],
    ]);
    expect(access.audit[3]).toMatchObject({
      userId: 'u-karim',
      permission: 'sprints.manage',
      changedById: 'u-admin',
      reason: 'Plans the releases',
    });
  });

  it('keeps individual settings when the role’s permissions change', async () => {
    signInAs('u-admin');
    const before = (await api.loadAll()).rolePermissions;
    await set('u-karim', 'tracking.view', 'deny');
    await set('u-karim', 'data.export', 'allow');
    await set('u-karim', 'sops.approve', 'deny');
    await api.updateRolePermissions({
      ...before,
      engineer: [
        ...before['engineer'].filter((permission) => permission !== 'data.export'),
        'sops.approve',
      ],
    });
    const karim = await userAs('u-karim', 'u-karim');
    expect(karim.permissions).not.toContain('tracking.view');
    expect(karim.permissions).toContain('data.export');
    expect(karim.permissions).not.toContain('sops.approve');
    expect((await userAs('u-karim', 'u-marawan')).permissions).toContain('sops.approve');
  });

  it('lets one Manager approve SOPs while the other is refused', async () => {
    const before = (await api.loadAll()).rolePermissions;
    await api.updateRolePermissions({
      ...before,
      manager: before['manager'].filter((permission) => permission !== 'sops.approve'),
    });
    const second = await api.createUser({
      name: 'Second Manager',
      email: 'second.manager@ist.example',
      role: 'manager',
      phone: '+20 100 000 0000',
    });
    const sop = (title: string) =>
      api.createSop({
        title,
        description: '',
        projectId: null,
        steps: [{ title: 'Step', description: '', note: '', completed: false }],
        status: 'pending-approval',
      });
    const first = await sop('Restart the gateway');
    await set('u-islam', 'sops.approve', 'allow');

    signInAs(second.id);
    await expect(api.approveSop(first.id)).rejects.toMatchObject({ code: 'sop-not-allowed' });
    signInAs('u-islam');
    expect((await api.approveSop(first.id)).status).toBe('approved');

    signInAs('u-admin');
    const next = await sop('Rotate the keys');
    await set('u-islam', 'sops.approve', 'deny');
    signInAs('u-islam');
    await expect(api.approveSop(next.id)).rejects.toMatchObject({ code: 'sop-not-allowed' });
  });

  it('keeps people on their teams when they no longer do tasks: teams take any role', async () => {
    const teams = async () =>
      (await api.loadAll()).projects.filter((project) => project.memberIds.includes('u-karim'));
    const before = (await teams()).length;
    expect(before).toBeGreaterThan(0);
    await set('u-karim', 'tasks.work', 'deny');
    expect((await teams()).length).toBe(before);
    await api.resetPermissionOverrides('u-karim', null);
    expect((await teams()).length).toBe(before);
  });

  it('is the Admin’s alone, never on their own account, the Admin account or a locked permission', async () => {
    signInAs('u-islam');
    await expect(api.userAccess('u-karim')).rejects.toMatchObject({ code: 'admin-only' });
    await expect(set('u-karim', 'sprints.manage', 'allow')).rejects.toMatchObject({
      code: 'admin-only',
    });
    await expect(api.resetPermissionOverrides('u-karim', null)).rejects.toMatchObject({
      code: 'admin-only',
    });

    signInAs('u-admin');
    await expect(set('u-admin', 'sprints.manage', 'deny')).rejects.toMatchObject({
      code: 'own-account',
    });
    await expect(set('u-karim', 'rbac.manage', 'allow')).rejects.toMatchObject({
      code: 'override-not-allowed',
    });
    await expect(set('u-karim', 'nope' as Permission, 'allow')).rejects.toMatchObject({
      code: 'permission-invalid',
    });
    await expect(
      api.setPermissionOverride('u-karim', {
        permission: 'sprints.manage',
        state: 'maybe' as PermissionOverrideInput['state'],
        reason: null,
      }),
    ).rejects.toMatchObject({ code: 'bad-request' });
    await expect(set('u-nobody', 'sprints.manage', 'allow')).rejects.toMatchObject({
      code: 'user-not-found',
    });
    await expect(set('u-karim', 'sprints.manage', 'allow', 'x'.repeat(301))).rejects.toMatchObject({
      code: 'text-too-long',
    });
    expect((await api.userAccess('u-karim')).audit).toEqual([]);
  });

  it('resets every setting, logging each, and shows who has them only to people who manage them', async () => {
    await set('u-karim', 'sprints.manage', 'allow');
    await set('u-karim', 'calendar.view', 'deny');
    expect((await userAs('u-islam', 'u-karim')).hasOverrides).toBe(true);
    expect((await userAs('u-marawan', 'u-karim')).hasOverrides).toBe(false);

    signInAs('u-admin');
    const access = await api.resetPermissionOverrides('u-karim', 'Back to normal');
    expect(access.overrides).toEqual([]);
    expect(access.user.permissions).toEqual(access.roleDefaults);
    expect(access.audit).toHaveLength(4);
    expect(access.audit.slice(0, 2).every((entry) => entry.newState === 'inherit')).toBe(true);
    expect(access.audit[0].reason).toBe('Back to normal');
    expect((await userAs('u-islam', 'u-karim')).hasOverrides).toBe(false);

    // A person with a permission history is kept (deactivated, not deleted).
    signInAs('u-admin');
    const person = await api.createUser({
      name: 'Short Stay',
      email: 'short.stay@ist.example',
      role: 'engineer',
      phone: '+20 100 000 0000',
    });
    await set(person.id, 'data.export', 'allow');
    await expect(api.deleteUser(person.id)).rejects.toMatchObject({ code: 'user-in-use' });
  });
});
