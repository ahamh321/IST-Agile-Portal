import { TestBed } from '@angular/core/testing';
import { PROJECT_DETAILS, signInAs } from '../../testing/demo-data';
import { DEMO_DATA } from '../demo-mode';
import { ORIGINAL_ADMIN_ID, User } from '../models';
import { Permission } from '../permissions';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { createSeedData } from './seed-data';

const PHONE = '+20 100 000 0000';

/**
 * The data scope (data-scope.ts): Managers and Admins see all the company's data; everyone else,
 * whatever pages they may open, sees only what is related to them, and anything else is "not
 * found". People who create tasks still get the other active projects, without their teams.
 */
describe('MockPortalApi: data scope', () => {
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

  async function addPerson(name: string, role: string): Promise<User> {
    signInAs(ORIGINAL_ADMIN_ID);
    const email = `${name.toLowerCase().replace(/ /g, '.')}@ist.example`;
    return api.createUser({ name, email, role, phone: PHONE });
  }

  async function addProject(name: string, memberIds: string[]): Promise<string> {
    signInAs(ORIGINAL_ADMIN_ID);
    return (await api.createProject({ ...PROJECT_DETAILS, name, memberIds })).id;
  }

  async function allow(userId: string, ...permissions: Permission[]): Promise<void> {
    signInAs(ORIGINAL_ADMIN_ID);
    for (const permission of permissions) {
      await api.setPermissionOverride(userId, { permission, state: 'allow', reason: null });
    }
  }

  it('shows someone with every page only their projects, their people and their work', async () => {
    const mine = await addPerson('Scope Mine', 'engineer');
    const teammate = await addPerson('Scope Teammate', 'engineer');
    const stranger = await addPerson('Scope Stranger', 'engineer');
    const ours = await addProject('ScopeOurs', [mine.id, teammate.id]);
    const theirs = await addProject('ScopeTheirs', [stranger.id]);
    await allow(mine.id, 'dashboard.view', 'projects.view', 'tracking.view', 'data.export');

    signInAs(mine.id);
    const data = await api.loadAll();
    const projectIds = data.projects.map((project) => project.id);
    expect(projectIds).toContain(ours);
    expect(projectIds).not.toContain(theirs);
    const userIds = data.users.map((user) => user.id);
    expect(userIds).toEqual(expect.arrayContaining([mine.id, teammate.id]));
    expect(userIds).not.toContain(stranger.id);
    expect(
      data.tasks.every((task) => task.projectId === ours || task.createdById === mine.id),
    ).toBe(true);
    expect(data.meetings.length + data.sops.length + data.delays.length).toBe(0);

    // A Manager sees everything.
    signInAs('u-islam');
    const all = await api.loadAll();
    expect(all.projects.map((project) => project.id)).toContain(theirs);
    expect(all.users.map((user) => user.id)).toContain(stranger.id);
  });

  it('treats what is outside the scope as not found, even with the permission', async () => {
    const editor = await addPerson('Scope Editor', 'engineer');
    const other = await addPerson('Scope Other', 'engineer');
    const theirs = await addProject('ScopeElsewhere', [other.id]);
    await addProject('ScopeEditorOwn', [editor.id]);
    await allow(editor.id, 'masterData.manage', 'meetings.schedule');

    signInAs(editor.id);
    await expect(
      api.updateProject(theirs, { ...PROJECT_DETAILS, name: 'Renamed', active: true }),
    ).rejects.toMatchObject({ code: 'project-not-found' });
    await expect(
      api.updateUser(other.id, {
        name: 'Renamed',
        email: other.email,
        role: other.role,
        active: true,
      }),
    ).rejects.toMatchObject({ code: 'user-not-found' });
    await expect(
      api.createMeeting({
        title: 'Sync',
        description: '',
        date: '2999-01-01',
        time: '10:00',
        projectId: theirs,
        assigneeIds: [],
        location: null,
      }),
    ).rejects.toMatchObject({ code: 'project-not-found' });
  });

  it('lets task creators file on any active project without seeing its team', async () => {
    const tech = await addPerson('Scope Tech', 'tech-support');
    const engineer = await addPerson('Scope Engineer', 'engineer');
    const elsewhere = await addProject('ScopeFileHere', [engineer.id]);

    signInAs(tech.id);
    const before = await api.loadAll();
    expect(before.projects.find((project) => project.id === elsewhere)?.memberIds).toEqual([]);
    expect(before.users.map((user) => user.id)).not.toContain(engineer.id);

    await api.createTask({
      title: 'Scanner is offline',
      description: 'The yard scanner stopped syncing.',
      type: 'bug',
      priority: 'medium',
      projectId: elsewhere,
      dueDate: null,
      dueTime: null,
      location: null,
      assigneeIds: [],
      estimateMinutes: null,
      followUpOf: null,
    });
    // Their task makes the project related to them, team and all.
    const after = await api.loadAll();
    expect(after.projects.find((project) => project.id === elsewhere)?.memberIds).toContain(
      engineer.id,
    );
    expect(after.users.map((user) => user.id)).toContain(engineer.id);
  });

  it('lists every account for the local copy’s "Switch user", but only signed in', async () => {
    const engineer = await addPerson('Scope Lonely', 'engineer');
    signInAs(engineer.id);
    const accounts = await api.demoAccounts();
    expect(accounts.map((user) => user.id)).toContain(ORIGINAL_ADMIN_ID);
    expect((await api.loadAll()).users.map((user) => user.id)).not.toContain(ORIGINAL_ADMIN_ID);
  });
});
