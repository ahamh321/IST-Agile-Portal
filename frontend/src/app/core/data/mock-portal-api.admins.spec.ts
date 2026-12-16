import { TestBed } from '@angular/core/testing';
import { signInAs } from '../../testing/demo-data';
import { DEMO_DATA } from '../demo-mode';
import { ORIGINAL_ADMIN_ID, User } from '../models';
import { defaultRolePermissions, effectivePermissions, permissionsOf } from '../permissions';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { NewTaskInput } from './portal-api';
import { createSeedData } from './seed-data';

const PHONE = '+20 100 000 0000';

/**
 * Several Admins: any Admin makes others, every Admin has the Admin role's powers, only Admins
 * manage Admin accounts, and the original Admin account always stays an active Admin.
 */
describe('MockPortalApi: several Admins', () => {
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
  });

  afterEach(() => localStorage.clear());

  const fields = (user: User) => ({
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
  });

  async function addPerson(name: string, role: string): Promise<User> {
    signInAs(ORIGINAL_ADMIN_ID);
    const email = `${name.toLowerCase().replace(/ /g, '.')}@ist.example`;
    return api.createUser({ name, email, role, phone: PHONE });
  }

  it('lets an Admin make someone an Admin, who then has every Admin power', async () => {
    const nour = await addPerson('Nour Admin', 'engineer');
    signInAs(ORIGINAL_ADMIN_ID);
    const promoted = await api.updateUser(nour.id, { ...fields(nour), role: 'admin' });
    expect(promoted.role).toBe('admin');
    expect(promoted.permissions).toEqual(permissionsOf('admin', defaultRolePermissions()));

    // Roles, the matrix and individual permissions.
    signInAs(nour.id);
    const role = await api.createRole({ name: 'Auditor', nameAr: '' });
    const matrix = (await api.loadAll()).rolePermissions;
    await api.updateRolePermissions({ ...matrix, [role.id]: ['calendar.view'] });
    expect((await api.userAccess('u-karim')).user.id).toBe('u-karim');
    await api.setPermissionOverride('u-karim', {
      permission: 'sprints.manage',
      state: 'allow',
      reason: null,
    });

    // Giving a task outside the project's team (TokyoMarine's team doesn't have Marawan).
    const task: NewTaskInput = {
      title: 'Report shows the wrong totals',
      description: 'The totals are off by 3%.',
      type: 'bug',
      priority: 'medium',
      projectId: 'p-tokyo-marine',
      dueDate: null,
      dueTime: null,
      location: null,
      assigneeIds: ['u-marawan'],
      estimateMinutes: null,
      followUpOf: null,
    };
    const created = await api.createTask(task);
    expect(created.task).toMatchObject({ status: 'assigned', assigneeIds: ['u-marawan'] });
    signInAs('u-islam');
    await expect(api.createTask(task)).rejects.toMatchObject({ code: 'assignee-not-on-team' });

    // An Admin can make another Admin, too.
    const sara = await addPerson('Sara Admin', 'tech-support');
    signInAs(nour.id);
    expect((await api.updateUser(sara.id, { ...fields(sara), role: 'admin' })).role).toBe('admin');
  });

  it('keeps the Admin role and Admin accounts from Managers', async () => {
    const hany = await addPerson('Hany Engineer', 'engineer');
    const root = await addPerson('Root Admin', 'admin');
    signInAs('u-islam');
    await expect(
      api.createUser({ name: 'X', email: 'x@ist.example', role: 'admin', phone: PHONE }),
    ).rejects.toMatchObject({ code: 'role-not-allowed' });
    await expect(api.updateUser(hany.id, { ...fields(hany), role: 'admin' })).rejects.toMatchObject(
      { code: 'role-not-allowed' },
    );
    await expect(api.updateUser(root.id, { ...fields(root), name: 'R' })).rejects.toMatchObject({
      code: 'admin-account',
    });
    await expect(api.deleteUser(root.id)).rejects.toMatchObject({ code: 'admin-account' });
    await expect(api.resetPassword(root.id)).rejects.toMatchObject({ code: 'admin-account' });
  });

  it('lets an Admin demote, deactivate, reset and delete another Admin, but not themselves', async () => {
    const one = await addPerson('Admin One', 'admin');
    const two = await addPerson('Admin Two', 'admin');
    const three = await addPerson('Admin Three', 'admin');

    signInAs(one.id);
    await expect(api.updateUser(one.id, { ...fields(one), role: 'manager' })).rejects.toMatchObject(
      { code: 'own-account' },
    );
    await expect(api.updateUser(one.id, { ...fields(one), active: false })).rejects.toMatchObject({
      code: 'own-account',
    });
    expect(typeof (await api.resetPassword(two.id))).toBe('string');
    expect((await api.updateUser(two.id, { ...fields(two), role: 'manager' })).role).toBe(
      'manager',
    );
    expect((await api.updateUser(three.id, { ...fields(three), active: false })).active).toBe(
      false,
    );
    await api.deleteUser(three.id);
    expect((await api.loadAll()).users.some((user) => user.id === three.id)).toBe(false);
  });

  it('keeps the original Admin account an active Admin, even for another Admin', async () => {
    const other = await addPerson('Other Admin', 'admin');
    signInAs(other.id);
    const original = (await api.loadAll()).users.find((user) => user.id === ORIGINAL_ADMIN_ID);
    if (!original) throw new Error('No original Admin');
    await expect(
      api.updateUser(ORIGINAL_ADMIN_ID, { ...fields(original), role: 'manager' }),
    ).rejects.toMatchObject({ code: 'original-admin-fixed' });
    await expect(
      api.updateUser(ORIGINAL_ADMIN_ID, { ...fields(original), active: false }),
    ).rejects.toMatchObject({ code: 'original-admin-fixed' });
    await expect(api.deleteUser(ORIGINAL_ADMIN_ID)).rejects.toMatchObject({
      code: 'original-admin-fixed',
    });
    // Other changes are allowed: it's just another Admin account.
    const renamed = await api.updateUser(ORIGINAL_ADMIN_ID, { ...fields(original), name: 'IST' });
    expect(renamed).toMatchObject({ name: 'IST', role: 'admin', active: true });
    expect(typeof (await api.resetPassword(ORIGINAL_ADMIN_ID))).toBe('string');
  });

  it('refuses individual permissions on any Admin, and ignores stored ones', async () => {
    const other = await addPerson('Fixed Admin', 'admin');
    signInAs(ORIGINAL_ADMIN_ID);
    await expect(
      api.setPermissionOverride(other.id, {
        permission: 'calendar.view',
        state: 'deny',
        reason: null,
      }),
    ).rejects.toMatchObject({ code: 'override-not-allowed' });
    await expect(api.resetPermissionOverrides(other.id, null)).rejects.toMatchObject({
      code: 'override-not-allowed',
    });
    // Settings stored before someone became an Admin don't apply to them.
    const matrix = defaultRolePermissions();
    expect(effectivePermissions('admin', matrix, { 'calendar.view': 'deny' })).toEqual(
      permissionsOf('admin', matrix),
    );
  });
});
