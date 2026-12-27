import { TestBed } from '@angular/core/testing';
import { CLIENT_DETAILS, PROJECT_DETAILS, signInAs } from '../../testing/demo-data';
import { addDays, toDateKey } from '../dates';
import { DEMO_DATA } from '../demo-mode';
import { ProjectLookupKind } from '../models';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { NewClientInput, NewTaskInput } from './portal-api';
import { createSeedData } from './seed-data';

/** Main clients' details, project details and subprojects, task dates, people and roles. */
describe('MockPortalApi: master data details and roles', () => {
  let api: MockPortalApi;
  const inDays = (days: number) => toDateKey(addDays(new Date(), days));

  const task = (overrides: Partial<NewTaskInput> = {}): NewTaskInput => ({
    title: 'Plan the rollout',
    description: 'Dates for each site.',
    type: 'feature',
    priority: 'medium',
    projectId: 'p-fleet-eagle-trans',
    dueDate: inDays(10),
    dueTime: null,
    location: null,
    assigneeIds: ['u-karim'],
    estimateMinutes: 120,
    followUpOf: null,
    ...overrides,
  });

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        MockPortalApi,
        { provide: MOCK_LATENCY_MS, useValue: 0 },
        { provide: DEMO_DATA, useValue: createSeedData },
      ],
    });
    api = TestBed.inject(MockPortalApi);
    signInAs('u-islam');
  });

  afterEach(() => localStorage.clear());

  it('needs a main client’s contact details, and keeps its joining date in the past', async () => {
    const client = await api.createClient({ ...CLIENT_DETAILS, name: 'Delta Cargo' });
    expect(client).toMatchObject({ contactName: 'Mona Adel', joinedOn: null, active: true });

    const refusals: [Partial<NewClientInput>, string][] = [
      [{ email: 'nope' }, 'client-email-invalid'],
      [{ phone: '' }, 'client-phone-invalid'],
      [{ address: ' ' }, 'client-address-required'],
      [{ contactName: '' }, 'contact-name-required'],
      [{ contactPhone: 'call me' }, 'contact-phone-invalid'],
      [{ contactEmail: '' }, 'contact-email-invalid'],
    ];
    for (const [change, code] of refusals) {
      await expect(
        api.createClient({ ...CLIENT_DETAILS, ...change, name: `Other ${code}` }),
      ).rejects.toMatchObject({ code });
    }
    await expect(
      api.updateClient(client.id, {
        ...CLIENT_DETAILS,
        name: 'Delta Cargo',
        active: true,
        joinedOn: inDays(1),
      }),
    ).rejects.toMatchObject({ code: 'joined-on-invalid' });
    const updated = await api.updateClient(client.id, {
      ...CLIENT_DETAILS,
      email: '  IT@Delta.example ',
      name: 'Delta Cargo',
      active: true,
      joinedOn: inDays(-30),
    });
    expect(updated.email).toBe('IT@Delta.example');
    expect(updated.joinedOn).toBe(inDays(-30));
  });

  it('keeps the project lists unique per kind, and deletes only unused entries', async () => {
    const gold = await api.createProjectLookup({ kind: 'support-level', name: 'Platinum' });
    await expect(
      api.createProjectLookup({ kind: 'support-level', name: 'platinum' }),
    ).rejects.toMatchObject({ code: 'lookup-exists' });
    // The same name in another list is fine.
    await api.createProjectLookup({ kind: 'programme', name: 'Platinum' });
    await expect(
      api.createProjectLookup({ kind: 'colour' as ProjectLookupKind, name: 'Red' }),
    ).rejects.toMatchObject({ code: 'bad-request' });

    await expect(api.deleteProjectLookup('lk-sl-gold')).rejects.toMatchObject({
      code: 'lookup-in-use',
    });
    await api.updateProjectLookup('lk-sl-gold', { name: 'Gold', active: false });
    // Projects keep an archived entry, but can't newly choose it.
    await api.updateProject('p-fleet-eagle-trans', { name: 'FleetEagleTrans', active: true });
    await expect(
      api.updateProject('p-fleet-egyco', {
        name: 'FleetEgyco',
        active: true,
        supportLevelId: 'lk-sl-gold',
      }),
    ).rejects.toMatchObject({ code: 'lookup-invalid' });
    await expect(
      api.updateProject('p-fleet-egyco', {
        name: 'FleetEgyco',
        active: true,
        managementLevelId: 'lk-sl-silver', // a support level, not a management level
      }),
    ).rejects.toMatchObject({ code: 'lookup-invalid' });
    await api.deleteProjectLookup(gold.id);
  });

  it('needs a new project’s description and start, and checks its dates and phases', async () => {
    const base = { name: 'YardNile', productId: 'pr-yard', clientId: null, memberIds: [] };
    await expect(api.createProject({ ...base, startDate: '2026-01-01' })).rejects.toMatchObject({
      code: 'description-required',
    });
    await expect(api.createProject({ ...base, description: 'Yard' })).rejects.toMatchObject({
      code: 'start-date-required',
    });
    await expect(
      api.createProject({ ...base, ...PROJECT_DETAILS, endDate: '2025-12-31' }),
    ).rejects.toMatchObject({ code: 'project-dates-invalid' });
    await expect(
      api.createProject({ ...base, ...PROJECT_DETAILS, phases: ['Nonsense'] }),
    ).rejects.toMatchObject({ code: 'phase-invalid' });

    const created = await api.createProject({
      ...base,
      ...PROJECT_DETAILS,
      phases: ['uat', 'Discovery', 'UAT'],
      phase: 'UAT',
      programmeIds: ['lk-pg-erp'],
    });
    expect(created.phases).toEqual(['UAT', 'Discovery']);
    // Left out on update, the details stay.
    const renamed = await api.updateProject(created.id, { name: 'YardNile2', active: true });
    expect(renamed).toMatchObject({ description: 'A test project.', startDate: '2026-01-01' });
    expect(renamed.programmeIds).toEqual(['lk-pg-erp']);
    // Dropping the current phase from the list isn't allowed.
    await expect(
      api.updateProject(created.id, { name: 'YardNile2', active: true, phases: ['Discovery'] }),
    ).rejects.toMatchObject({ code: 'phase-invalid' });
  });

  it('makes subprojects one level deep, and keeps parents with subprojects', async () => {
    const base = { ...PROJECT_DETAILS, productId: 'pr-fleet', clientId: null, memberIds: [] };
    const sub = await api.createProject({
      ...base,
      name: 'FleetEagleTrans-Web',
      parentId: 'p-fleet-eagle-trans',
    });
    expect(sub.parentId).toBe('p-fleet-eagle-trans');
    // A subproject can't have its own subprojects.
    await expect(
      api.createProject({ ...base, name: 'Deeper', parentId: sub.id }),
    ).rejects.toMatchObject({ code: 'parent-invalid' });
    // A project with subprojects can't become one.
    await expect(
      api.updateProject('p-fleet-eagle-trans', {
        name: 'FleetEagleTrans',
        active: true,
        parentId: 'p-fleet-egyco',
      }),
    ).rejects.toMatchObject({ code: 'parent-invalid' });
    await expect(
      api.updateProject(sub.id, { name: 'FleetEagleTrans-Web', active: true, parentId: sub.id }),
    ).rejects.toMatchObject({ code: 'parent-invalid' });

    const parentless = await api.createProject({ ...base, name: 'Lonely' });
    const child = await api.createProject({
      ...base,
      name: 'LonelyChild',
      parentId: parentless.id,
    });
    await expect(api.deleteProject(parentless.id)).rejects.toMatchObject({
      code: 'project-has-subprojects',
    });
    // Archived later, the parent stays on its subproject; a new subproject can't choose it.
    await api.updateProject(parentless.id, { name: 'Lonely', active: false });
    expect(
      (await api.updateProject(child.id, { name: 'LonelyChild', active: true })).parentId,
    ).toBe(parentless.id);
    await expect(
      api.createProject({ ...base, name: 'LateChild', parentId: parentless.id }),
    ).rejects.toMatchObject({ code: 'parent-invalid' });
  });

  it('links related projects both ways, never to itself, its family or a closed project', async () => {
    const base = { ...PROJECT_DETAILS, productId: 'pr-fleet', clientId: null, memberIds: [] };
    const related = async (id: string) =>
      (await api.loadAll()).projects.find((project) => project.id === id)!.relatedIds;
    const a = await api.createProject({ ...base, name: 'RelatedA' });
    const b = await api.createProject({ ...base, name: 'RelatedB' });

    // Linked from A: B lists A too. A new project can be linked as it's created.
    expect(
      (await api.updateProject(a.id, { name: 'RelatedA', active: true, relatedIds: [b.id] }))
        .relatedIds,
    ).toEqual([b.id]);
    expect(await related(b.id)).toEqual([a.id]);
    const c = await api.createProject({ ...base, name: 'RelatedC', relatedIds: [a.id] });
    expect(await related(a.id)).toEqual([b.id, c.id]);

    // Left out, the links stay; unticked from B's side, they go from both.
    await api.updateProject(a.id, { name: 'RelatedA', active: true });
    expect(await related(a.id)).toEqual([b.id, c.id]);
    await api.updateProject(b.id, { name: 'RelatedB', active: true, relatedIds: [] });
    expect(await related(a.id)).toEqual([c.id]);

    // Never itself, its parent or subproject, nor an archived or completed project.
    const sub = await api.createProject({ ...base, name: 'RelatedSub', parentId: a.id });
    const archived = await api.createProject({ ...base, name: 'RelatedArchived' });
    await api.updateProject(archived.id, { name: 'RelatedArchived', active: false });
    const done = await api.createProject({ ...base, name: 'RelatedDone' });
    await api.completeProject(done.id);
    for (const [from, to] of [
      [a.id, a.id],
      [a.id, sub.id],
      [sub.id, a.id],
      [a.id, archived.id],
      [a.id, done.id],
      [a.id, 'p-nowhere'],
    ]) {
      const name = from === a.id ? 'RelatedA' : 'RelatedSub';
      await expect(
        api.updateProject(from, { name, active: true, relatedIds: [to] }),
      ).rejects.toMatchObject({ code: 'related-invalid' });
    }

    // Becoming a subproject of a related project turns the link into the parent link.
    await api.updateProject(c.id, { name: 'RelatedC', active: true, parentId: a.id });
    expect(await related(c.id)).toEqual([]);
    expect(await related(a.id)).toEqual([]);

    // At most 20; deleting a project removes its links (they're not history).
    const spokes = [];
    for (let i = 0; i < 21; i++)
      spokes.push((await api.createProject({ ...base, name: `Spoke${i}` })).id);
    await expect(
      api.updateProject(b.id, { name: 'RelatedB', active: true, relatedIds: spokes }),
    ).rejects.toMatchObject({ code: 'too-many-related' });
    await api.updateProject(b.id, {
      name: 'RelatedB',
      active: true,
      relatedIds: spokes.slice(0, 2),
    });
    await api.deleteProject(spokes[0]);
    expect(await related(b.id)).toEqual([spokes[1]]);
  });

  it('remembers the project a new related project was created from, while they stay linked', async () => {
    const base = { ...PROJECT_DETAILS, productId: 'pr-fleet', clientId: null, memberIds: [] };
    const origin = async (id: string) =>
      (await api.loadAll()).projects.find((project) => project.id === id)!.createdFromId;
    const main = await api.createProject({ ...base, name: 'OriginMain' });
    expect(main.createdFromId).toBeNull();

    // It must be linked to the project it's created from.
    await expect(
      api.createProject({ ...base, name: 'OriginLoose', createdFromId: main.id }),
    ).rejects.toMatchObject({ code: 'related-invalid' });
    const made = await api.createProject({
      ...base,
      name: 'OriginMade',
      relatedIds: [main.id],
      createdFromId: main.id,
    });
    expect(made.createdFromId).toBe(main.id);

    // Unlinked from either side, it's a project of its own again.
    await api.updateProject(main.id, { name: 'OriginMain', active: true, relatedIds: [] });
    expect(await origin(made.id)).toBeNull();

    // Deleting the project it was created from clears it too.
    const again = await api.createProject({
      ...base,
      name: 'OriginAgain',
      relatedIds: [main.id],
      createdFromId: main.id,
    });
    expect(again.createdFromId).toBe(main.id);
    await api.deleteProject(main.id);
    expect(await origin(again.id)).toBeNull();
  });

  it('completes a project only without open work, and then gives it no new tasks', async () => {
    const base = { ...PROJECT_DETAILS, productId: 'pr-fleet', clientId: null };
    const project = await api.createProject({
      ...base,
      name: 'FleetWharf',
      memberIds: ['u-karim'],
    });
    expect(project).toMatchObject({ completedAt: null, completedById: null });

    signInAs('u-karim');
    await expect(api.completeProject(project.id)).rejects.toMatchObject({ code: 'admin-only' });
    signInAs('u-islam');

    const { task: open } = await api.createTask(task({ projectId: project.id }));
    await expect(api.completeProject(project.id)).rejects.toMatchObject({
      code: 'project-has-open-tasks',
      params: { count: '1' },
    });

    // Deleted, it no longer counts; but it can't come back into the completed project.
    await api.deleteTask(open.id);
    const completed = await api.completeProject(project.id);
    expect(completed.completedById).toBe('u-islam');
    expect(completed.completedAt).not.toBeNull();
    await expect(api.restoreTask(open.id)).rejects.toMatchObject({
      code: 'restore-project-completed',
    });
    await expect(api.createTask(task({ projectId: project.id }))).rejects.toMatchObject({
      code: 'project-completed',
    });

    const reopened = await api.reopenProject(project.id);
    expect(reopened).toMatchObject({ completedAt: null, completedById: null });
    await api.restoreTask(open.id);

    // A parent waits for its open subprojects.
    const parent = await api.createProject({ ...base, name: 'FleetDocks', memberIds: [] });
    const child = await api.createProject({
      ...base,
      name: 'FleetDocks-North',
      memberIds: [],
      parentId: parent.id,
    });
    await expect(api.completeProject(parent.id)).rejects.toMatchObject({
      code: 'project-has-open-subprojects',
    });
    await api.completeProject(child.id);
    expect((await api.completeProject(parent.id)).completedAt).not.toBeNull();
  });

  it('dates each team member’s joining, today when none is given', async () => {
    const project = await api.updateProject('p-yard-egyco', {
      name: 'YardEgyco',
      active: true,
      memberIds: ['u-blal', 'u-marawan', 'u-karim'],
      memberJoinedOn: { 'u-karim': inDays(-5), 'u-nobody': inDays(-1) },
    });
    expect(project.memberJoinedOn['u-karim']).toBe(inDays(-5));
    expect(project.memberJoinedOn['u-nobody']).toBeUndefined();
    // Blal and Marawan kept their seeded dates.
    expect(project.memberJoinedOn['u-blal']).toBeTruthy();

    const added = await api.updateProject('p-yard-egyco', {
      name: 'YardEgyco',
      active: true,
      memberIds: ['u-blal', 'u-marawan', 'u-karim', 'u-elgabry'],
    });
    expect(added.memberJoinedOn['u-elgabry']).toBe(toDateKey(new Date()));
    await expect(
      api.updateProject('p-yard-egyco', {
        name: 'YardEgyco',
        active: true,
        memberJoinedOn: { 'u-karim': inDays(3) },
      }),
    ).rejects.toMatchObject({ code: 'joined-on-invalid' });
  });

  it('keeps a task’s start before its due date, and its phase one of its project’s', async () => {
    await expect(api.createTask(task({ startDate: inDays(11) }))).rejects.toMatchObject({
      code: 'task-dates-invalid',
    });
    await expect(api.createTask(task({ phase: 'Nonsense' }))).rejects.toMatchObject({
      code: 'phase-invalid',
    });
    const { task: created } = await api.createTask(task({ startDate: inDays(-2), phase: 'uat' }));
    expect(created).toMatchObject({ startDate: inDays(-2), phase: 'UAT' });

    // A trip never has a start date.
    const { task: trip } = await api.createTask(
      task({ type: 'trip', assigneeIds: ['u-blal'], startDate: inDays(1), dueTime: '10:00' }),
    );
    expect(trip.startDate).toBeNull();

    // Moving to a project without its phase clears it.
    const { task: moved } = await api.updateTask(created.id, {
      ...created,
      projectId: 'p-fleet-eagle-trans-mobile',
      startDate: undefined,
      phase: undefined,
    });
    expect(moved.phase).toBe('UAT'); // the subproject has the default phases too
  });

  it('needs a person’s phone, and an active role', async () => {
    const person = { name: 'Nour', email: 'nour@ist.example', role: 'engineer' };
    await expect(api.createUser(person)).rejects.toMatchObject({ code: 'phone-required' });
    await expect(api.createUser({ ...person, phone: 'call me' })).rejects.toMatchObject({
      code: 'phone-invalid',
    });
    await expect(
      api.createUser({ ...person, phone: '+20 100 000 0000', joinedOn: inDays(2) }),
    ).rejects.toMatchObject({ code: 'joined-on-invalid' });
    await expect(
      api.createUser({ ...person, role: 'no-such-role', phone: '+20 100 000 0000' }),
    ).rejects.toMatchObject({ code: 'role-invalid' });
    await expect(
      api.createUser({ ...person, role: 'admin', phone: '+20 100 000 0000' }),
    ).rejects.toMatchObject({ code: 'role-not-allowed' });
    // A Manager can't give a role that manages tasks.
    await expect(
      api.createUser({ ...person, role: 'manager', phone: '+20 100 000 0000' }),
    ).rejects.toMatchObject({ code: 'managers-admin-only' });

    const nour = await api.createUser({
      ...person,
      role: 'qa-engineer',
      phone: '+20 100 000 0000',
      joinedOn: inDays(-100),
    });
    expect(nour).toMatchObject({ role: 'qa-engineer', joinedOn: inDays(-100) });
    expect(nour.permissions).toContain('tasks.work');
    // Given empty, the phone is refused; left out, it's kept.
    await expect(api.updateUser(nour.id, { ...nour, phone: '' })).rejects.toMatchObject({
      code: 'phone-required',
    });
    const { phone: _phone, ...withoutPhone } = nour;
    expect((await api.updateUser(nour.id, withoutPhone)).phone).toBe('+20 100 000 0000');
  });

  it('lets only the Admin add, change and delete roles, named unlike any other role', async () => {
    const input = { name: 'Data Analyst', nameAr: '' };
    await expect(api.createRole(input)).rejects.toMatchObject({ code: 'admin-only' });
    await expect(api.deleteRole('qa-engineer')).rejects.toMatchObject({ code: 'admin-only' });

    signInAs('u-admin');
    for (const name of [
      'engineer',
      'Software Engineer',
      'مهندس برمجيات',
      'مسؤول النظام',
      'tech-support',
      'qa engineer',
      'مهندس ضمان الجودة',
    ]) {
      await expect(api.createRole({ ...input, name })).rejects.toMatchObject({
        code: 'role-exists',
      });
    }
    await expect(api.createRole({ ...input, name: 'X' })).rejects.toMatchObject({
      code: 'role-name-invalid',
    });
    await expect(api.createRole({ ...input, name: '1234' })).rejects.toMatchObject({
      code: 'role-name-invalid',
    });
    // The Admin role is fixed.
    await expect(
      api.updateRole('admin', { name: 'Boss', nameAr: '', active: true }),
    ).rejects.toMatchObject({ code: 'role-fixed' });
    await expect(api.deleteRole('admin')).rejects.toMatchObject({ code: 'role-fixed' });
    await expect(api.deleteRole('no-such-role')).rejects.toMatchObject({
      code: 'role-not-found',
    });

    const analyst = await api.createRole(input);
    expect(analyst).toEqual({ id: 'data-analyst', name: 'Data Analyst', nameAr: '', active: true });
    const data = await api.loadAll();
    expect(data.roles.map((role) => role.id)).toContain('data-analyst');
    // It starts with nothing; rbac.manage stays the Admin's, and unknown roles are dropped.
    expect(data.rolePermissions[analyst.id]).toEqual([]);
    const matrix = await api.updateRolePermissions({
      ...data.rolePermissions,
      [analyst.id]: ['dashboard.view', 'rbac.manage'],
      'role-unknown': ['dashboard.view'],
    });
    expect(matrix[analyst.id]).toEqual(['dashboard.view']);
    expect(matrix['role-unknown']).toBeUndefined();

    const nour = await api.createUser({
      name: 'Nour',
      email: 'nour@ist.example',
      role: analyst.id,
      phone: '+20 100 000 0000',
    });
    // Its holders get its permissions.
    expect(nour.permissions).toEqual(['dashboard.view']);
    await expect(api.deleteRole(analyst.id)).rejects.toMatchObject({ code: 'role-in-use' });

    // Archived, it stays with Nour but can't be given anew.
    const archived = await api.updateRole(analyst.id, { ...input, name: 'Analyst', active: false });
    expect(archived).toMatchObject({ name: 'Analyst', active: false });
    expect((await api.updateUser(nour.id, { ...nour, name: 'Nour A.' })).role).toBe(analyst.id);
    await expect(
      api.createUser({
        name: 'Sara',
        email: 'sara@ist.example',
        role: analyst.id,
        phone: '+20 100 000 0001',
      }),
    ).rejects.toMatchObject({ code: 'role-invalid' });

    await api.updateUser(nour.id, { ...nour, role: 'engineer' });
    await api.deleteRole(analyst.id);
    const after = await api.loadAll();
    expect(after.roles.map((role) => role.id)).not.toContain(analyst.id);
    expect(after.rolePermissions[analyst.id]).toBeUndefined();
  });

  it('lets a role the Admin added do tasks, through its permissions alone', async () => {
    signInAs('u-admin');
    const qa = await api.createRole({ name: 'QA Tester', nameAr: 'مختبر الجودة' });
    let data = await api.loadAll();
    await api.updateRolePermissions({ ...data.rolePermissions, [qa.id]: ['tasks.work'] });
    const nour = await api.createUser({
      name: 'Nour',
      email: 'nour@ist.example',
      role: qa.id,
      phone: '+20 100 000 0000',
    });
    const project = data.projects.find((item) => item.id === 'p-fleet-eagle-trans')!;
    await api.updateProject(project.id, {
      name: project.name,
      active: true,
      memberIds: [...project.memberIds, nour.id],
    });

    signInAs('u-blal');
    const { task: pending } = await api.createTask({ ...task(), assigneeIds: [] });
    signInAs('u-islam');
    const approval = { priority: 'medium', dueDate: inDays(10), estimateMinutes: 60 };
    const { task: approved } = await api.approve(pending.id, {
      ...approval,
      assigneeIds: [nour.id],
    });
    expect(approved).toMatchObject({ status: 'assigned', assigneeIds: [nour.id] });
    signInAs(nour.id);
    expect((await api.confirm(approved.id)).task.status).toBe('in-progress');

    // A role without tasks.work can't be given tasks, even on the team.
    signInAs('u-admin');
    data = await api.loadAll();
    const dana = await api.createUser({
      name: 'Dana',
      email: 'dana@ist.example',
      role: 'manager',
      phone: '+20 100 000 0002',
    });
    signInAs('u-blal');
    const { task: other } = await api.createTask({ ...task(), assigneeIds: [] });
    signInAs('u-islam');
    await expect(
      api.approve(other.id, { ...approval, assigneeIds: [dana.id] }),
    ).rejects.toMatchObject({ code: 'engineer-required' });
  });

  it('keeps people on their teams when their role stops doing tasks', async () => {
    signInAs('u-admin');
    const data = await api.loadAll();
    const onTeams = (all: typeof data, userId: string) =>
      all.projects.filter((project) => project.memberIds.includes(userId)).length;
    expect(onTeams(data, 'u-marawan')).toBeGreaterThan(0);
    const before = onTeams(data, 'u-marawan');
    // Teams take any role: only who can be given a task depends on the role.
    await api.updateRolePermissions({
      ...data.rolePermissions,
      engineer: data.rolePermissions['engineer'].filter((code) => code !== 'tasks.work'),
    });
    const after = await api.loadAll();
    expect(onTeams(after, 'u-marawan')).toBe(before);
    expect(after.users.find((user) => user.id === 'u-marawan')?.permissions).not.toContain(
      'tasks.work',
    );
  });

  it('keeps an additional email on the profile, not the sign-in one', async () => {
    signInAs('u-karim');
    const base = { name: 'Karim Ehab', phone: null, jobTitle: null, bio: null };
    await expect(
      api.updateProfile({ ...base, secondaryEmail: 'not-an-email' }),
    ).rejects.toMatchObject({ code: 'secondary-email-invalid' });
    await expect(
      api.updateProfile({ ...base, secondaryEmail: 'Karim.Ehab@ist.example' }),
    ).rejects.toMatchObject({ code: 'secondary-email-invalid' });
    const saved = await api.updateProfile({ ...base, secondaryEmail: 'karim@home.example' });
    expect(saved.secondaryEmail).toBe('karim@home.example');
    // Left out, it stays.
    expect((await api.updateProfile(base)).secondaryEmail).toBe('karim@home.example');
    expect((await api.updateProfile({ ...base, secondaryEmail: null })).secondaryEmail).toBeNull();
  });
});
