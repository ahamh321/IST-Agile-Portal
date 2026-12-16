import { TestBed } from '@angular/core/testing';
import {
  CLIENT_DETAILS,
  PROJECT_DETAILS,
  nextWorkingMorning,
  signInAs,
} from '../../testing/demo-data';
import { addDays, toDateKey } from '../dates';
import { DEMO_DATA } from '../demo-mode';
import { LabelColor } from '../models';
import {
  DEMO_DATA_STORAGE_KEY,
  MOCK_LATENCY_MS,
  MockPortalApi,
  PUBLISHED_DATA_STORAGE_KEY,
} from './mock-portal-api';
import { NewTaskInput, PortalApiError } from './portal-api';
import { createSeedData } from './seed-data';
import { DEFAULT_WORK_SCHEDULE } from '../time-tracking';

/** A due date that is always in the future, whenever the spec runs. */
const FUTURE_DAY = toDateKey(addDays(new Date(), 30));

const newTask: NewTaskInput = {
  title: 'Report shows the wrong totals',
  description: 'The totals are off by 3%.',
  type: 'bug',
  priority: 'medium',
  projectId: 'p-fleet-eagle-trans',
  dueDate: null,
  dueTime: null,
  location: null,
  assigneeIds: [],
  estimateMinutes: null,
  followUpOf: null,
};

const MINUTE = 60_000;

describe('MockPortalApi', () => {
  let api: MockPortalApi;

  /** `demo`: the local copy's demo data (true) or the published build's start (false). */
  function createApi(demo = true): MockPortalApi {
    TestBed.configureTestingModule({
      providers: [
        MockPortalApi,
        { provide: MOCK_LATENCY_MS, useValue: 0 },
        { provide: DEMO_DATA, useValue: demo ? createSeedData : null },
      ],
    });
    return TestBed.inject(MockPortalApi);
  }

  beforeEach(() => {
    localStorage.clear();
    api = createApi();
  });

  it('runs the whole flow: create → approve → confirm → question → answer → start → done', async () => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);
    expect(task).toMatchObject({ status: 'pending-approval', createdById: 'u-blal' });

    signInAs('u-islam');
    const approved = await api.approve(task.id, {
      assigneeIds: ['u-marawan'],
      priority: 'high',
      dueDate: FUTURE_DAY,
      estimateMinutes: 360,
    });
    expect(approved.task).toMatchObject({
      status: 'assigned',
      assigneeIds: ['u-marawan'],
      priority: 'high',
      dueDate: FUTURE_DAY,
      estimateMinutes: 360,
    });
    expect(approved.added[0].changedFields).toEqual(['priority', 'dueDate']);

    // Marawan is busy with another task, so this one waits on hold until an Admin starts it.
    signInAs('u-marawan');
    expect((await api.confirm(task.id)).task.status).toBe('on-hold');
    const asked = await api.ask(task.id, 'Which report exactly?');

    signInAs('u-blal');
    await api.answer(task.id, asked.added[0].id, 'The monthly fuel report.');

    signInAs('u-islam');
    expect((await api.resume(task.id)).task.status).toBe('in-progress');

    signInAs('u-marawan');
    const done = await api.complete(task.id, 'Fixed the rounding.');
    expect(done.task.status).toBe('done');

    const data = await api.loadAll();
    const types = data.activity
      .filter((entry) => entry.taskId === task.id)
      .map((entry) => entry.type);
    expect(types).toEqual([
      'created',
      'approved',
      'confirmed',
      'question',
      'answer',
      'resumed',
      'completed',
    ]);
  });

  it('gives each role its own tasks and its projects’ tasks, and an Admin everything', async () => {
    signInAs('u-islam');
    const data = await api.loadAll();
    const all = data.tasks;
    const teamOf = (projectId: string) =>
      data.projects.find((project) => project.id === projectId)?.memberIds ?? [];

    signInAs('u-blal');
    const blal = (await api.loadAll()).tasks;
    expect(blal.length).toBeGreaterThan(0);
    expect(
      blal.every(
        (task) => task.createdById === 'u-blal' || teamOf(task.projectId).includes('u-blal'),
      ),
    ).toBe(true);
    // Including a colleague's task on one of Blal's projects.
    expect(blal.some((task) => task.createdById === 'u-nasser')).toBe(true);

    signInAs('u-karim');
    const karim = await api.loadAll();
    expect(
      karim.tasks.every(
        (task) =>
          task.assigneeIds.includes('u-karim') || teamOf(task.projectId).includes('u-karim'),
      ),
    ).toBe(true);
    expect(karim.tasks.some((task) => task.assigneeIds.includes('u-elgabry'))).toBe(true);
    const visible = new Set(karim.tasks.map((task) => task.id));
    expect(karim.activity.every((entry) => visible.has(entry.taskId))).toBe(true);

    expect(all.length).toBeGreaterThan(blal.length);
    expect(all.length).toBeGreaterThan(karim.tasks.length);

    // Someone else's task on another team's project is "not found", like a task that doesn't exist.
    const othersTask = all.find(
      (task) => task.createdById === 'u-nasser' && !teamOf(task.projectId).includes('u-blal'),
    );
    if (!othersTask)
      throw new Error('No task of Nasser’s outside Blal’s projects in the demo data');
    signInAs('u-blal');
    await expect(api.comment(othersTask.id, 'Hello')).rejects.toMatchObject({
      code: 'task-not-found',
    });
  });

  it('lets a project’s team comment on its tasks, but not do the engineer’s or creator’s part', async () => {
    signInAs('u-islam');
    const all = (await api.loadAll()).tasks;
    // Elgabry's confirmed task on TokyoMarine, whose team Karim is on too.
    const elgabrys = all.find(
      (task) =>
        task.projectId === 'p-tokyo-marine' &&
        task.assigneeIds.includes('u-elgabry') &&
        (task.status === 'in-progress' || task.status === 'on-hold'),
    );
    if (!elgabrys) throw new Error('No confirmed task of Elgabry’s on TokyoMarine');

    signInAs('u-karim');
    expect((await api.comment(elgabrys.id, 'I can help with this.')).task.id).toBe(elgabrys.id);
    await expect(api.complete(elgabrys.id, null)).rejects.toMatchObject({ code: 'not-allowed' });
    await expect(api.requestHold(elgabrys.id, 'Why not')).rejects.toMatchObject({
      code: 'not-allowed',
    });
  });

  it('gives a project’s tasks only to its team’s engineers, unless the Admin does it', async () => {
    // TokyoMarine's engineers are Karim and Elgabry, not Marawan.
    const tokyo = { ...newTask, projectId: 'p-tokyo-marine' };
    signInAs('u-blal');
    const first = (await api.createTask(tokyo)).task;
    const second = (await api.createTask(tokyo)).task;

    signInAs('u-islam');
    const approval = { priority: 'medium', dueDate: null, estimateMinutes: 240 };
    await expect(
      api.approve(first.id, { ...approval, assigneeIds: ['u-marawan'] }),
    ).rejects.toMatchObject({
      code: 'assignee-not-on-team',
      params: { name: 'Marawan Ali', project: 'TokyoMarine' },
    });
    await api.approve(first.id, { ...approval, assigneeIds: ['u-karim'] });
    await expect(api.reassign(first.id, ['u-marawan'])).rejects.toMatchObject({
      code: 'assignee-not-on-team',
    });
    await expect(api.createTask({ ...tokyo, assigneeIds: ['u-marawan'] })).rejects.toMatchObject({
      code: 'assignee-not-on-team',
    });
    // Moving an active task to a project whose team doesn't have its engineer is refused too.
    const { title, description, type, priority, dueDate, dueTime, location } = first;
    const fields = { title, description, type, priority, dueDate, dueTime, location };
    await expect(
      api.updateTask(first.id, { ...fields, projectId: 'p-forwarding-unifreight' }),
    ).rejects.toMatchObject({ code: 'assignee-not-on-team' });

    // The Admin account can bypass the team when it's needed.
    signInAs('u-admin');
    await api.approve(second.id, { ...approval, assigneeIds: ['u-marawan'] });
    expect((await api.reassign(first.id, ['u-marawan'])).task.assigneeIds).toEqual(['u-marawan']);
    const created = await api.createTask({ ...tokyo, assigneeIds: ['u-marawan'] });
    expect(created.task).toMatchObject({ status: 'assigned', assigneeIds: ['u-marawan'] });
  });

  it('takes anyone active on a team, and gives its tasks only to those whose role does them', async () => {
    signInAs('u-islam');
    const base = { name: 'YardNile', productId: 'pr-yard', clientId: null };
    await expect(
      api.createProject({ ...PROJECT_DETAILS, ...base, memberIds: ['u-nobody'] }),
    ).rejects.toMatchObject({ code: 'member-invalid' });
    // Any role: a Manager is on the team too.
    const yard = await api.createProject({
      ...PROJECT_DETAILS,
      ...base,
      memberIds: ['u-blal', 'u-marawan', 'u-marawan', 'u-islam'],
    });
    expect(yard.memberIds).toEqual(['u-blal', 'u-marawan', 'u-islam']);

    // On the team, but a Manager doesn't do tasks, so the task can't go to them.
    signInAs('u-blal');
    const { task } = await api.createTask({ ...newTask, projectId: yard.id });
    signInAs('u-islam');
    const approval = { priority: 'medium', dueDate: null, estimateMinutes: 240 };
    await expect(
      api.approve(task.id, { ...approval, assigneeIds: ['u-islam'] }),
    ).rejects.toMatchObject({ code: 'engineer-required' });
    expect(
      (await api.approve(task.id, { ...approval, assigneeIds: ['u-marawan'] })).task.status,
    ).toBe('assigned');

    // A new engineer on the team, who then leaves: deactivating takes them off every team.
    const temp = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Temp',
      email: 'temp@ist.example',
      role: 'engineer',
    });
    const withTemp = await api.updateProject(yard.id, {
      ...base,
      memberIds: [...yard.memberIds, temp.id],
      active: true,
    });
    expect(withTemp.memberIds).toContain(temp.id);
    await api.updateUser(temp.id, { ...temp, active: false });
    const teams = (await api.loadAll()).projects;
    expect(teams.some((project) => project.memberIds.includes(temp.id))).toBe(false);
    await expect(
      api.updateProject(yard.id, { ...base, memberIds: [temp.id], active: true }),
    ).rejects.toMatchObject({ code: 'member-invalid' });

    // A role change takes them off too (it's only possible before they have any history).
    const other = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Other',
      email: 'other@ist.example',
      role: 'engineer',
    });
    await api.updateProject(yard.id, { ...base, memberIds: [other.id], active: true });
    await api.updateUser(other.id, { ...other, role: 'tech-support' });
    expect(
      (await api.loadAll()).projects.find((project) => project.id === yard.id)?.memberIds,
    ).toEqual([]);
  });

  it('refuses actions that the role or the status does not allow, with an error code', async () => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);

    signInAs('u-marawan');
    await expect(api.createTask(newTask)).rejects.toMatchObject({ code: 'create-not-allowed' });

    signInAs('u-islam');
    await expect(api.confirm(task.id)).rejects.toMatchObject({ code: 'not-allowed' });
    await expect(api.confirm('IST-9999')).rejects.toMatchObject({
      code: 'task-not-found',
      params: { id: 'IST-9999' },
    });
  });

  it('requires a reason to reject, and rejected tasks are final', async () => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);

    signInAs('u-islam');
    await expect(api.reject(task.id, '   ')).rejects.toMatchObject({ code: 'reason-required' });
    const rejected = await api.reject(task.id, 'Out of scope.');
    expect(rejected.task).toMatchObject({ status: 'rejected', rejectionReason: 'Out of scope.' });
    await expect(
      api.approve(task.id, {
        assigneeIds: ['u-marawan'],
        priority: 'low',
        dueDate: null,
        estimateMinutes: 240,
      }),
    ).rejects.toMatchObject({ code: 'not-allowed' });
  });

  it('sends tasks created by an Admin straight to the chosen engineer', async () => {
    signInAs('u-islam');
    await expect(api.createTask(newTask)).rejects.toMatchObject({ code: 'assignee-required' });

    const created = await api.createTask({ ...newTask, assigneeIds: ['u-karim'] });
    expect(created.task).toMatchObject({
      status: 'assigned',
      assigneeIds: ['u-karim'],
      estimateMinutes: 240, // the default 4 hours
    });
    expect(created.added.map((entry) => entry.type)).toEqual(['created', 'approved']);
  });

  it('counts the estimate down while in progress; only an Admin stops and restarts work', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // In working hours: the countdown only runs then (Settings → working days and hours).
      const start = nextWorkingMorning();
      vi.setSystemTime(start);
      signInAs('u-islam');
      for (const estimateMinutes of [0, 200 * 60 + 1, Number.NaN]) {
        await expect(
          api.createTask({ ...newTask, assigneeIds: ['u-karim'], estimateMinutes }),
        ).rejects.toMatchObject({ code: 'invalid-estimate' });
      }
      const { task } = await api.createTask({
        ...newTask,
        assigneeIds: ['u-karim'],
        estimateMinutes: 120,
      });
      expect(task).toMatchObject({ estimateMinutes: 120, workedMinutes: 0, request: null });
      // Karim is free once the Admin puts his current task on hold.
      const busy = (await api.loadAll()).tasks.find(
        (item) => item.assigneeIds.includes('u-karim') && item.status === 'in-progress',
      );
      if (!busy) throw new Error('No task in progress for Karim in the demo data');
      await api.hold(busy.id, null);

      signInAs('u-karim');
      const started = await api.confirm(task.id);
      expect(started.task).toMatchObject({
        status: 'in-progress',
        workStartedAt: new Date(start).toISOString(),
      });
      // Engineers don't stop or restart work themselves.
      await expect(api.hold(task.id, null)).rejects.toMatchObject({ code: 'not-allowed' });

      vi.setSystemTime(start + 45 * MINUTE);
      signInAs('u-islam');
      const held = await api.hold(task.id, 'The client asked us to wait.');
      expect(held.task).toMatchObject({
        status: 'on-hold',
        workedMinutes: 45,
        workStartedAt: null,
      });
      expect(held.added[0]).toMatchObject({ type: 'paused', text: 'The client asked us to wait.' });
      await expect(api.hold(task.id, null)).rejects.toMatchObject({ code: 'not-allowed' });

      vi.setSystemTime(start + 3 * 60 * MINUTE); // the time on hold doesn't count
      await api.resume(task.id);
      vi.setSystemTime(start + 3 * 60 * MINUTE + 30 * MINUTE);
      signInAs('u-karim');
      const done = await api.complete(task.id, null);
      expect(done.task).toMatchObject({ status: 'done', workedMinutes: 75, workStartedAt: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps one task in progress per engineer', async () => {
    signInAs('u-islam');
    const first = (await api.createTask({ ...newTask, assigneeIds: ['u-marawan'] })).task;

    signInAs('u-marawan');
    const inProgress = async () =>
      (await api.loadAll()).tasks
        .filter((task) => task.status === 'in-progress' && task.assigneeIds.includes('u-marawan'))
        .map((task) => task.id);
    const [current] = await inProgress();
    expect(current).toBeDefined(); // the demo data has Marawan working on something

    // Confirmed while busy: the new task waits on hold, and the current one keeps going.
    const confirmed = await api.confirm(first.id);
    expect(confirmed.task).toMatchObject({ status: 'on-hold', workStartedAt: null });
    expect(confirmed.added[0]).toMatchObject({ type: 'confirmed', relatedTaskId: current });
    expect(confirmed.others).toEqual([]);
    expect(await inProgress()).toEqual([current]);

    // An Admin starts it: the task in progress goes on hold, pointing at the new one.
    signInAs('u-islam');
    const resumed = await api.resume(first.id);
    expect(resumed.task.status).toBe('in-progress');
    expect(resumed.others).toEqual([
      expect.objectContaining({ id: current, status: 'on-hold', workStartedAt: null }),
    ]);
    expect(resumed.added.find((entry) => entry.taskId === current)).toMatchObject({
      type: 'paused',
      relatedTaskId: first.id,
    });
    signInAs('u-marawan');
    expect(await inProgress()).toEqual([first.id]);
  });

  it('lets the engineer ask to stop or restart work, and an Admin decide', async () => {
    signInAs('u-marawan');
    const current = (await api.loadAll()).tasks.find(
      (task) => task.status === 'in-progress' && task.assigneeIds.includes('u-marawan'),
    );
    if (!current) throw new Error('No task in progress for Marawan in the demo data');
    await expect(api.requestHold(current.id, '  ')).rejects.toMatchObject({
      code: 'hold-reason-required',
    });
    const asked = await api.requestHold(current.id, 'Waiting for the client.');
    expect(asked.task.request).toMatchObject({
      type: 'hold',
      byId: 'u-marawan',
      reason: 'Waiting for the client.',
    });
    expect(asked.task.status).toBe('in-progress'); // nothing changes until an Admin decides
    await expect(api.requestHold(current.id, 'Again')).rejects.toMatchObject({
      code: 'not-allowed',
    });
    expect((await api.cancelRequest(current.id)).task.request).toBeNull();
    await api.requestHold(current.id, 'Waiting for the client.');

    // The Admins hear about it, and decide on the request rather than acting directly.
    signInAs('u-islam');
    const told = (await api.loadAll()).notifications.filter(
      (item) => item.subjectId === current.id && item.type === 'hold-requested',
    );
    expect(told.length).toBeGreaterThan(0);
    await expect(api.hold(current.id, null)).rejects.toMatchObject({ code: 'not-allowed' });
    const declined = await api.declineRequest(current.id, 'Please finish it first.');
    expect(declined.task).toMatchObject({ status: 'in-progress', request: null });

    signInAs('u-marawan');
    const notifications = (await api.loadAll()).notifications;
    expect(
      notifications.some(
        (item) => item.subjectId === current.id && item.type === 'request-declined',
      ),
    ).toBe(true);
    await api.requestHold(current.id, 'Still waiting for the client.');
    signInAs('u-islam');
    const approved = await api.approveRequest(current.id);
    expect(approved.task).toMatchObject({ status: 'on-hold', request: null, workStartedAt: null });
    expect(approved.added.map((entry) => entry.type)).toEqual(['hold-approved']);

    // Asking to resume, approved: in progress again.
    signInAs('u-marawan');
    await api.requestResume(current.id);
    signInAs('u-islam');
    const back = await api.approveRequest(current.id);
    expect(back.task).toMatchObject({ status: 'in-progress', request: null });
    expect(back.task.workStartedAt).toBeTruthy();

    // Only the engineer asks, and only an Admin decides.
    signInAs('u-nasser');
    await expect(api.requestHold(current.id, 'Mine')).rejects.toMatchObject({
      code: 'not-allowed',
    });
    await expect(api.resume(current.id)).rejects.toMatchObject({ code: 'not-allowed' });
  });

  it('lets an Admin manage task types, priorities and the defaults', async () => {
    signInAs('u-islam');
    // Task types
    const training = await api.createTaskType({
      name: ' Training ',
      nameAr: ' تدريب ',
      color: 'pink',
    });
    expect(training).toMatchObject({
      name: 'Training',
      nameAr: 'تدريب',
      color: 'pink',
      active: true,
    });
    await expect(
      api.createTaskType({ name: 'bug', nameAr: '', color: 'red' }),
    ).rejects.toMatchObject({ code: 'type-exists', params: { name: 'Bug' } });
    await expect(
      api.createTaskType({ name: 'Other', nameAr: '', color: 'gold' as LabelColor }),
    ).rejects.toMatchObject({ code: 'color-invalid' });
    const forTraining = { ...newTask, type: training.id, assigneeIds: ['u-karim'] };
    expect((await api.createTask(forTraining)).task.type).toBe(training.id);
    await expect(api.deleteTaskType(training.id)).rejects.toMatchObject({ code: 'type-in-use' });
    await api.updateTaskType(training.id, {
      name: 'Training',
      nameAr: 'تدريب',
      color: 'pink',
      active: false,
    });
    await expect(api.createTask(forTraining)).rejects.toMatchObject({ code: 'type-archived' });
    const unused = await api.createTaskType({ name: 'Unused', nameAr: '', color: 'blue' });
    await api.deleteTaskType(unused.id);
    expect((await api.loadAll()).taskTypes.some((type) => type.id === unused.id)).toBe(false);

    // Priorities: a new one starts as the most urgent, and the order sets the levels.
    const urgent = await api.createPriority({ name: 'Urgent', nameAr: 'عاجلة', color: 'pink' });
    expect(urgent.level).toBe(5);
    const reordered = await api.reorderPriorities(['critical', urgent.id, 'high', 'medium', 'low']);
    expect(Object.fromEntries(reordered.map((priority) => [priority.id, priority.level]))).toEqual({
      critical: 5,
      [urgent.id]: 4,
      high: 3,
      medium: 2,
      low: 1,
    });
    await expect(api.reorderPriorities(['critical'])).rejects.toMatchObject({
      code: 'priority-not-found',
    });
    const medium = { name: 'Medium', nameAr: 'متوسطة', color: 'blue', active: false } as const;
    await expect(api.updatePriority('medium', medium)).rejects.toMatchObject({
      code: 'priority-is-default',
    });
    await expect(api.deletePriority('medium')).rejects.toMatchObject({
      code: 'priority-is-default',
    });
    await expect(api.deletePriority('high')).rejects.toMatchObject({ code: 'priority-in-use' });

    // Settings: the defaults for new tasks.
    await expect(
      api.updateSettings({
        defaultEstimateMinutes: 0,
        defaultPriorityId: 'low',
        workSchedule: DEFAULT_WORK_SCHEDULE,
      }),
    ).rejects.toMatchObject({ code: 'invalid-estimate' });
    await expect(
      api.updateSettings({
        defaultEstimateMinutes: 120,
        defaultPriorityId: 'nope',
        workSchedule: DEFAULT_WORK_SCHEDULE,
      }),
    ).rejects.toMatchObject({ code: 'priority-required' });
    const settings = await api.updateSettings({
      defaultEstimateMinutes: 120,
      defaultPriorityId: urgent.id,
      workSchedule: DEFAULT_WORK_SCHEDULE,
    });
    expect(settings).toEqual({
      defaultEstimateMinutes: 120,
      defaultPriorityId: urgent.id,
      workSchedule: DEFAULT_WORK_SCHEDULE,
    });
    expect(
      (await api.createTask({ ...newTask, assigneeIds: ['u-karim'] })).task.estimateMinutes,
    ).toBe(120);
    // No longer the default, Medium can be archived; new tasks can't use it then.
    await api.updatePriority('medium', medium);
    await expect(
      api.createTask({ ...newTask, priority: 'medium', assigneeIds: ['u-karim'] }),
    ).rejects.toMatchObject({ code: 'priority-archived' });

    signInAs('u-blal');
    await expect(
      api.createTaskType({ name: 'Mine', nameAr: '', color: 'red' }),
    ).rejects.toMatchObject({ code: 'admin-only' });
    await expect(api.updateSettings(settings)).rejects.toMatchObject({ code: 'admin-only' });
  });

  it('notifies the people involved, never the person who acted', async () => {
    const notificationsFor = async (userId: string, taskId: string) => {
      signInAs(userId);
      return (await api.loadAll()).notifications.filter((item) => item.subjectId === taskId);
    };

    signInAs('u-blal');
    const { task } = await api.createTask(newTask);
    expect(await notificationsFor('u-islam', task.id)).toEqual([
      expect.objectContaining({ type: 'task-submitted', actorId: 'u-blal', readAt: null }),
    ]);
    expect(await notificationsFor('u-blal', task.id)).toEqual([]);

    signInAs('u-islam');
    await api.approve(task.id, {
      assigneeIds: ['u-marawan'],
      priority: 'medium',
      dueDate: null,
      estimateMinutes: 240,
    });
    expect((await notificationsFor('u-marawan', task.id)).map((item) => item.type)).toEqual([
      'task-assigned',
    ]);
    expect(await notificationsFor('u-blal', task.id)).toEqual([
      expect.objectContaining({
        type: 'task-approved',
        actorId: 'u-islam',
        assigneeId: 'u-marawan',
      }),
    ]);

    signInAs('u-marawan');
    const asked = await api.ask(task.id, 'Which report?');
    const question = (await notificationsFor('u-blal', task.id)).find(
      (item) => item.type === 'question-asked',
    );
    expect(question).toMatchObject({ text: 'Which report?', actorId: 'u-marawan' });

    signInAs('u-blal');
    await api.answer(task.id, asked.added[0].id, 'The monthly one.');
    expect((await notificationsFor('u-marawan', task.id)).map((item) => item.type)).toContain(
      'question-answered',
    );
    // Each person only ever gets their own.
    signInAs('u-marawan');
    expect((await api.loadAll()).notifications.every((item) => item.userId === 'u-marawan')).toBe(
      true,
    );
  });

  it('marks notifications as read for the signed-in user only', async () => {
    signInAs('u-blal');
    const blalUnread = (await api.loadAll()).notifications.filter((item) => !item.readAt).length;

    signInAs('u-islam');
    const unread = (await api.loadAll()).notifications.filter((item) => !item.readAt);
    expect(unread.length).toBeGreaterThan(1);
    await api.markNotificationsRead([unread[0].id]);
    const after = (await api.loadAll()).notifications;
    expect(after.find((item) => item.id === unread[0].id)?.readAt).toBeTruthy();
    expect(after.filter((item) => !item.readAt)).toHaveLength(unread.length - 1);

    await api.markNotificationsRead('all');
    expect((await api.loadAll()).notifications.every((item) => item.readAt)).toBe(true);

    signInAs('u-blal');
    expect((await api.loadAll()).notifications.filter((item) => !item.readAt)).toHaveLength(
      blalUnread,
    );
  });

  it('tells the creator and the engineer when a task is deleted', async () => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);
    signInAs('u-islam');
    await api.approve(task.id, {
      assigneeIds: ['u-karim'],
      priority: 'low',
      dueDate: null,
      estimateMinutes: 240,
    });
    await api.deleteTask(task.id);

    for (const userId of ['u-blal', 'u-karim']) {
      signInAs(userId);
      const deleted = (await api.loadAll()).notifications.find(
        (item) => item.subjectId === task.id && item.type === 'task-deleted',
      );
      expect(deleted).toMatchObject({ actorId: 'u-islam', subjectTitle: newTask.title });
    }
  });

  it('makes the new engineer confirm again after a reassignment', async () => {
    signInAs('u-islam');
    const { task } = await api.createTask({ ...newTask, assigneeIds: ['u-karim'] });
    signInAs('u-karim');
    await api.confirm(task.id);

    signInAs('u-islam');
    await expect(api.reassign(task.id, ['u-karim'])).rejects.toMatchObject({
      code: 'already-assigned',
      params: { name: 'Karim Ehab' },
    });
    const reassigned = await api.reassign(task.id, ['u-elgabry']);
    expect(reassigned.task).toMatchObject({ status: 'assigned', assigneeIds: ['u-elgabry'] });

    // The previous engineer no longer sees it.
    signInAs('u-karim');
    await expect(api.complete(task.id, null)).rejects.toThrow(PortalApiError);
  });

  it('lets Tech Support delete their own task only while it is pending; Admin always', async () => {
    signInAs('u-blal');
    const pending = (await api.createTask(newTask)).task;
    const later = (await api.createTask(newTask)).task;
    await api.deleteTask(pending.id);
    expect((await api.loadAll()).tasks.some((task) => task.id === pending.id)).toBe(false);

    signInAs('u-islam');
    await api.approve(later.id, {
      assigneeIds: ['u-marawan'],
      priority: 'low',
      dueDate: null,
      estimateMinutes: 240,
    });
    signInAs('u-blal');
    await expect(api.deleteTask(later.id)).rejects.toMatchObject({ code: 'not-allowed' });

    signInAs('u-marawan');
    await expect(api.deleteTask(later.id)).rejects.toMatchObject({ code: 'not-allowed' });

    signInAs('u-islam');
    await api.deleteTask(later.id);
    const data = await api.loadAll();
    expect(data.tasks.some((task) => task.id === later.id)).toBe(false);
    expect(data.activity.some((entry) => entry.taskId === later.id)).toBe(false);
  });

  it('creates follow-ups of Done tasks, linked both ways', async () => {
    signInAs('u-nasser');
    const done = (await api.loadAll()).tasks.find((task) => task.status === 'done');
    if (!done) throw new Error('No done task for Ahmed Nasser in the demo data');

    const created = await api.createTask({ ...newTask, followUpOf: done.id });
    expect(created.task.followUpOf).toEqual({ id: done.id, title: done.title, deleted: false });
    expect(created.added.find((entry) => entry.taskId === done.id)).toMatchObject({
      type: 'follow-up',
      relatedTaskId: created.task.id,
    });

    // Only Done tasks can be followed up.
    const open = (await api.loadAll()).tasks.find((task) => task.status === 'pending-approval');
    await expect(api.createTask({ ...newTask, followUpOf: open?.id ?? '' })).rejects.toMatchObject({
      code: 'follow-up-not-allowed',
    });

    // Deleting the original marks the link on the follow-up.
    signInAs('u-islam');
    await api.deleteTask(done.id);
    const followUp = (await api.loadAll()).tasks.find((task) => task.id === created.task.id);
    expect(followUp?.followUpOf).toMatchObject({ id: done.id, deleted: true });
  });

  it('checks the email and password, and never hands out passwords', async () => {
    const { user } = await api.signIn(' ISLAM.TAREK@ist.example ', '123456');
    expect(user).toMatchObject({ id: 'u-islam', role: 'manager' });
    expect((await api.signIn('admin@ist.example', '123456')).user).toMatchObject({ role: 'admin' });
    await expect(api.signIn('islam.tarek@ist.example', '654321')).rejects.toMatchObject({
      code: 'invalid-credentials',
    });
    await expect(api.signIn('nobody@ist.example', '123456')).rejects.toMatchObject({
      code: 'invalid-credentials',
    });
    expect(JSON.stringify(await api.loadAll())).not.toContain('123456');
  });

  it('lets Managers add engineers and Tech Support, who can then sign in', async () => {
    const person = {
      phone: '+20 100 000 0000',
      name: 'New Engineer',
      email: 'New.Engineer@ist.example',
      role: 'engineer',
    } as const;

    signInAs('u-blal');
    await expect(api.createUser(person)).rejects.toMatchObject({ code: 'admin-only' });

    signInAs('u-islam');
    await expect(api.createUser({ ...person, role: 'admin' })).rejects.toMatchObject({
      code: 'role-not-allowed',
    });
    await expect(api.createUser({ ...person, role: 'manager' })).rejects.toMatchObject({
      code: 'managers-admin-only',
    });
    await expect(
      api.createUser({ ...person, email: 'karim.ehab@ist.example' }),
    ).rejects.toMatchObject({ code: 'email-taken' });
    await expect(api.createUser({ ...person, email: 'not-an-email' })).rejects.toMatchObject({
      code: 'email-invalid',
    });

    const created = await api.createUser(person);
    expect(created).toMatchObject({
      email: 'new.engineer@ist.example',
      role: 'engineer',
      active: true,
    });
    expect((await api.signIn('new.engineer@ist.example', '123456')).user.id).toBe(created.id);
  });

  it('keeps the Managers and Admin accounts for Admins to change', async () => {
    const admin = {
      name: 'Admin',
      email: 'admin@ist.example',
      role: 'admin',
      active: true,
    } as const;
    const islam = {
      name: 'Islam Tarek',
      email: 'islam.tarek@ist.example',
      role: 'manager',
      active: true,
    } as const;

    // Only Admins add Managers and Admins.
    signInAs('u-admin');
    const mona = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Mona',
      email: 'mona@ist.example',
      role: 'manager',
    });
    expect(mona.role).toBe('manager');
    const root = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Root',
      email: 'root@ist.example',
      role: 'admin',
    });
    expect(root.role).toBe('admin');

    // A Manager can't touch an Admin account or the other Managers, or make a Manager.
    signInAs('u-islam');
    await expect(api.updateUser('u-admin', { ...admin, name: 'Root' })).rejects.toMatchObject({
      code: 'admin-account',
    });
    await expect(api.deleteUser('u-admin')).rejects.toMatchObject({
      code: 'original-admin-fixed',
    });
    await expect(api.deleteUser(root.id)).rejects.toMatchObject({ code: 'admin-account' });
    await expect(api.updateUser(mona.id, { ...mona, name: 'Mona M.' })).rejects.toMatchObject({
      code: 'managers-admin-only',
    });
    await expect(api.deleteUser(mona.id)).rejects.toMatchObject({ code: 'managers-admin-only' });
    const temp = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Temp',
      email: 'temp@ist.example',
      role: 'engineer',
    });
    await expect(api.updateUser(temp.id, { ...temp, role: 'manager' })).rejects.toMatchObject({
      code: 'managers-admin-only',
    });
    // Their own account is theirs to rename.
    expect((await api.updateUser('u-islam', { ...islam, name: 'Islam T.' })).name).toBe('Islam T.');

    // The Admin can do all that, but the Admin account itself stays the Admin, and active.
    signInAs('u-admin');
    expect((await api.updateUser(mona.id, { ...mona, name: 'Mona M.' })).name).toBe('Mona M.');
    expect((await api.updateUser(temp.id, { ...temp, role: 'manager' })).role).toBe('manager');
    await api.deleteUser(mona.id);
    await expect(api.updateUser('u-islam', { ...islam, role: 'engineer' })).rejects.toMatchObject({
      code: 'role-locked', // Islam has history
    });
    await expect(api.updateUser('u-admin', { ...admin, role: 'manager' })).rejects.toMatchObject({
      code: 'own-account',
    });
    await expect(api.updateUser('u-admin', { ...admin, active: false })).rejects.toMatchObject({
      code: 'own-account',
    });
    await expect(api.deleteUser('u-admin')).rejects.toMatchObject({ code: 'own-account' });
    expect((await api.updateUser('u-admin', { ...admin, name: 'IST Admin' })).name).toBe(
      'IST Admin',
    );
  });

  it('lets an Admin edit people, deactivate them, and delete only those with no history', async () => {
    signInAs('u-islam');
    const karim = {
      name: 'Karim Ehab',
      email: 'karim.ehab@ist.example',
      role: 'engineer',
      active: true,
    } as const;

    // Name and email can change (the email stays unique); the role can't once they have tasks.
    const renamed = await api.updateUser('u-karim', {
      ...karim,
      name: 'Karim M. Ehab',
      email: ' Karim@IST.example ',
    });
    expect(renamed).toMatchObject({ name: 'Karim M. Ehab', email: 'karim@ist.example' });
    await expect(
      api.updateUser('u-karim', { ...karim, email: 'blal.eid@ist.example' }),
    ).rejects.toMatchObject({ code: 'email-taken' });
    await expect(
      api.updateUser('u-karim', { ...karim, role: 'tech-support' }),
    ).rejects.toMatchObject({ code: 'role-locked' });

    // An engineer stays active until their active tasks are reassigned, and history stops deletes.
    await expect(api.updateUser('u-karim', { ...karim, active: false })).rejects.toMatchObject({
      code: 'user-has-active-tasks',
      params: { name: 'Karim M. Ehab' },
    });
    await expect(api.deleteUser('u-karim')).rejects.toMatchObject({ code: 'user-in-use' });

    // Your own account keeps its role and stays active.
    const islam = {
      name: 'Islam Tarek',
      email: 'islam.tarek@ist.example',
      role: 'manager',
      active: true,
    } as const;
    await expect(api.updateUser('u-islam', { ...islam, active: false })).rejects.toMatchObject({
      code: 'own-account',
    });
    await expect(api.deleteUser('u-islam')).rejects.toMatchObject({ code: 'own-account' });
    expect((await api.updateUser('u-islam', { ...islam, name: 'Islam T.' })).name).toBe('Islam T.');

    // Someone new has no history: their role can change, and they can be deleted.
    const temp = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Temp',
      email: 'temp@ist.example',
      role: 'engineer',
    });
    const moved = await api.updateUser(temp.id, {
      name: 'Temp',
      email: 'temp@ist.example',
      role: 'tech-support',
      active: true,
    });
    expect(moved.role).toBe('tech-support');
    await expect(api.updateUser(temp.id, { ...moved, role: 'admin' })).rejects.toMatchObject({
      code: 'role-not-allowed',
    });
    await api.deleteUser(temp.id);
    expect((await api.loadAll()).users.some((user) => user.id === temp.id)).toBe(false);
    await expect(api.signIn('temp@ist.example', '123456')).rejects.toMatchObject({
      code: 'invalid-credentials',
    });

    signInAs('u-nasser');
    await expect(api.updateUser('u-karim', karim)).rejects.toMatchObject({ code: 'admin-only' });
    await expect(api.deleteUser('u-blal')).rejects.toMatchObject({ code: 'admin-only' });
  });

  it('keeps deactivated people out: no sign-in, no tasks, no notifications', async () => {
    const blal = {
      name: 'Blal Eid',
      email: 'blal.eid@ist.example',
      role: 'tech-support',
      active: false,
    } as const;
    // Blal first finishes the trip they go on: people keep the tasks given to them until then.
    signInAs('u-blal');
    // The trip in progress (shared with Nasser) first, so the others can start.
    const trips = (await api.loadAll()).tasks
      .filter(
        (task) =>
          task.assigneeIds.includes('u-blal') && ['assigned', 'in-progress'].includes(task.status),
      )
      .sort((a, b) => Number(b.status === 'in-progress') - Number(a.status === 'in-progress'));
    for (const trip of trips) {
      if (trip.status === 'assigned') await api.confirm(trip.id);
      await api.complete(trip.id, null);
    }

    signInAs('u-islam');
    // Tech Support can be deactivated with open requests: an Admin can answer for them.
    expect((await api.updateUser('u-blal', blal)).active).toBe(false);
    const all = await api.loadAll();
    expect(all.users.find((user) => user.id === 'u-blal')?.active).toBe(false); // still named
    const pending = all.tasks.find(
      (task) =>
        task.createdById === 'u-blal' && task.status === 'pending-approval' && task.type !== 'trip',
    );
    if (!pending) throw new Error('No pending task from Blal in the demo data');
    const team = all.projects.find((project) => project.id === pending.projectId)?.memberIds;
    const engineer = all.users.find((user) => user.role === 'engineer' && team?.includes(user.id));
    if (!engineer) throw new Error('No engineer on the pending task’s project');
    await api.approve(pending.id, {
      assigneeIds: [engineer.id],
      priority: 'medium',
      dueDate: null,
      estimateMinutes: 240,
    });
    await expect(api.signIn('blal.eid@ist.example', '123456')).rejects.toMatchObject({
      code: 'account-inactive',
    });

    // A session from before the deactivation can't see or do anything.
    signInAs('u-blal');
    const shut = await api.loadAll();
    expect(shut.tasks).toEqual([]);
    expect(shut.notifications).toEqual([]);
    await expect(api.createTask(newTask)).rejects.toMatchObject({ code: 'sign-in-required' });

    // Deactivated engineers can't be given tasks.
    signInAs('u-islam');
    const temp = await api.createUser({
      phone: '+20 100 000 0000',
      name: 'Temp',
      email: 'temp@ist.example',
      role: 'engineer',
    });
    await api.updateUser(temp.id, { ...temp, active: false });
    await expect(api.createTask({ ...newTask, assigneeIds: [temp.id] })).rejects.toMatchObject({
      code: 'engineer-required',
    });

    // Back again: everything is there, but nothing was sent while they were away.
    await api.updateUser('u-blal', { ...blal, active: true });
    signInAs('u-blal');
    const back = await api.loadAll();
    expect(back.tasks.some((task) => task.id === pending.id)).toBe(true);
    expect(back.notifications.some((item) => item.subjectId === pending.id)).toBe(false);
  });

  it('lets a Manager manage products, and projects as a product for one company', async () => {
    signInAs('u-islam');
    const warehouse = await api.createProduct({ name: '  Warehouse  ' });
    expect(warehouse).toMatchObject({ name: 'Warehouse', active: true });
    await expect(api.createProduct({ name: 'FLEET' })).rejects.toMatchObject({
      code: 'product-exists',
      params: { name: 'Fleet' },
    });
    await expect(api.createProduct({ name: ' ' })).rejects.toMatchObject({ code: 'name-required' });

    // With a main client when the company uses several products, or with none.
    const nile = await api.createProject({
      ...PROJECT_DETAILS,
      name: ' WarehouseNile ',
      productId: warehouse.id,
      clientId: null,
      memberIds: [],
    });
    expect(nile).toMatchObject({ name: 'WarehouseNile', productId: warehouse.id, clientId: null });
    const eagle = await api.createProject({
      ...PROJECT_DETAILS,
      name: 'WarehouseEagleTrans',
      productId: warehouse.id,
      clientId: 'c-eagle-trans',
      memberIds: ['u-nasser', 'u-karim'],
    });
    expect(eagle).toMatchObject({
      clientId: 'c-eagle-trans',
      memberIds: ['u-nasser', 'u-karim'],
    });
    const fleet = { productId: 'pr-fleet', clientId: null, memberIds: [] };
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        ...fleet,
        name: 'fleeteagletrans',
      }),
    ).rejects.toMatchObject({
      code: 'project-exists',
      params: { name: 'FleetEagleTrans' },
    });
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        ...fleet,
        name: ' ',
      }),
    ).rejects.toMatchObject({
      code: 'name-required',
    });
    const minimal = await api.createProject({
      ...PROJECT_DETAILS,
      name: 'MinimalProject',
      productId: '',
      clientId: null,
      memberIds: [],
    });
    expect(minimal).toMatchObject({
      name: 'MinimalProject',
      productId: null,
      systemIds: [],
      clientId: null,
      phase: null,
      targetGoLiveDate: null,
    });
    await api.deleteProject(minimal.id);
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        ...fleet,
        name: 'Nowhere',
        clientId: 'c-unknown',
      }),
    ).rejects.toMatchObject({ code: 'client-not-found' });

    // A product that projects use can only be archived: its projects keep it, new ones can't.
    await expect(api.deleteProduct(warehouse.id)).rejects.toMatchObject({
      code: 'product-in-use',
    });
    await api.updateProduct(warehouse.id, { name: 'Warehouse', active: false });
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        name: 'WarehouseEgyco',
        productId: warehouse.id,
        clientId: 'c-egyco',
        memberIds: [],
      }),
    ).rejects.toMatchObject({ code: 'product-archived' });
    const renamed = await api.updateProject(nile.id, {
      name: 'WarehouseNileCo',
      productId: warehouse.id,
      clientId: null,
      memberIds: [],
      active: true,
    });
    expect(renamed.name).toBe('WarehouseNileCo');
    // Unused projects can be deleted, and then the product too.
    await api.deleteProject(nile.id);
    await api.deleteProject(eagle.id);
    await api.deleteProduct(warehouse.id);
    expect((await api.loadAll()).products.some((item) => item.id === warehouse.id)).toBe(false);

    // A project that tasks use can only be archived: its tasks keep it, new tasks can't have it.
    const fleetEagle = {
      name: 'FleetEagleTrans',
      productId: 'pr-fleet',
      clientId: 'c-eagle-trans',
      memberIds: ['u-blal', 'u-nasser', 'u-marawan', 'u-karim', 'u-elgabry'],
    };
    await expect(api.deleteProject('p-fleet-eagle-trans')).rejects.toMatchObject({
      code: 'project-in-use',
    });
    await api.updateProject('p-fleet-eagle-trans', { ...fleetEagle, active: false });
    await expect(
      api.createTask({ ...newTask, assigneeIds: ['u-karim'], projectId: 'p-fleet-eagle-trans' }),
    ).rejects.toMatchObject({ code: 'project-archived' });
    const onIt = (await api.loadAll()).tasks.find(
      (task) =>
        task.projectId === 'p-fleet-eagle-trans' &&
        task.status !== 'done' &&
        task.status !== 'rejected',
    );
    if (!onIt) throw new Error('No open task on FleetEagleTrans in the demo data');
    const { title, description, type, priority, projectId, dueDate, dueTime, location } = onIt;
    const edited = await api.updateTask(onIt.id, {
      title: `${title} (edited)`,
      description,
      type,
      priority,
      projectId,
      dueDate,
      dueTime,
      location,
    });
    expect(edited.task.projectId).toBe('p-fleet-eagle-trans');

    signInAs('u-karim');
    await expect(api.createProduct({ name: 'Mine' })).rejects.toMatchObject({ code: 'admin-only' });
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        name: 'Mine',
        productId: 'pr-fleet',
        clientId: null,
        memberIds: [],
      }),
    ).rejects.toMatchObject({ code: 'admin-only' });
  });

  it('lets a Manager manage main clients, archived while projects use them', async () => {
    signInAs('u-islam');
    const delta = await api.createClient({ ...CLIENT_DETAILS, name: 'Delta Cargo' });
    await expect(
      api.createClient({ ...CLIENT_DETAILS, name: 'delta cargo' }),
    ).rejects.toMatchObject({
      code: 'client-exists',
    });
    await api.deleteClient(delta.id); // nothing uses it
    await expect(api.deleteClient('c-egyco')).rejects.toMatchObject({ code: 'client-in-use' });

    await api.updateClient('c-egyco', { ...CLIENT_DETAILS, name: 'Egyco', active: false });
    await expect(
      api.createProject({
        ...PROJECT_DETAILS,
        name: 'ShippingEgyco',
        productId: 'pr-shipping',
        clientId: 'c-egyco',
        memberIds: [],
      }),
    ).rejects.toMatchObject({ code: 'client-archived' });
    // Its projects keep it.
    const fleetEgyco = await api.updateProject('p-fleet-egyco', {
      name: 'FleetEgyco',
      productId: 'pr-fleet',
      clientId: 'c-egyco',
      memberIds: ['u-blal', 'u-marawan', 'u-elgabry'],
      active: true,
    });
    expect(fleetEgyco.clientId).toBe('c-egyco');

    signInAs('u-karim');
    await expect(api.deleteClient('c-egyco')).rejects.toMatchObject({ code: 'admin-only' });
  });

  it('keeps changes in browser storage, and can reset to the demo data', async () => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);
    expect(localStorage.getItem(DEMO_DATA_STORAGE_KEY)).toContain(task.id);

    TestBed.resetTestingModule();
    const reloaded = createApi();
    expect((await reloaded.loadAll()).tasks.some((item) => item.id === task.id)).toBe(true);

    const reset = await reloaded.resetDemoData();
    expect(reset.tasks.some((item) => item.id === task.id)).toBe(false);
  });

  it('starts the published build with only the people and the master data', async () => {
    TestBed.resetTestingModule();
    localStorage.clear();
    const published = createApi(false);
    signInAs('u-islam');
    const data = await published.loadAll();
    expect(data.tasks).toEqual([]);
    expect(data.notifications).toEqual([]);
    expect(data.users.map((user) => user.id)).toEqual(
      expect.arrayContaining(['u-admin', 'u-islam', 'u-blal', 'u-karim']),
    );
    expect(data.projects.length).toBeGreaterThan(0);
    expect(data.taskTypes.length).toBeGreaterThan(0);
    // The demo teams were made up, so the real ones are set in Master data.
    expect(data.projects.every((project) => project.memberIds.length === 0)).toBe(true);
    // Everyone signs in with the starting password.
    expect((await published.signIn('admin@ist.example', '123456')).user.role).toBe('admin');

    // It has storage of its own, so a new demo version doesn't wipe what people entered.
    expect(localStorage.getItem(PUBLISHED_DATA_STORAGE_KEY)).not.toBeNull();
    expect(localStorage.getItem(DEMO_DATA_STORAGE_KEY)).toBeNull();
    signInAs('u-blal');
    const { task } = await published.createTask(newTask);
    expect(localStorage.getItem(PUBLISHED_DATA_STORAGE_KEY)).toContain(task.id);
  });

  describe('trips (a task type done by Tech Support)', () => {
    const dayKey = (days: number) => toDateKey(addDays(new Date(), days));
    /** FleetEgyco's team: Blal (Tech Support), Marawan and Ahmed El-Gabry (engineers). */
    const visit: NewTaskInput = {
      ...newTask,
      title: 'Review the fleet reports with Egyco',
      type: 'trip',
      projectId: 'p-fleet-egyco',
      dueDate: dayKey(2),
      dueTime: '10:00',
      location: 'Egyco head office',
    };
    const approval = (assigneeId: string) => ({
      assigneeIds: [assigneeId],
      priority: 'medium',
      dueDate: dayKey(2),
      estimateMinutes: 180,
    });

    it('goes to Tech Support on the project’s team, and its creator goes by default', async () => {
      signInAs('u-blal');
      const { task } = await api.createTask(visit);
      expect(task).toMatchObject({ status: 'pending-approval', dueTime: '10:00' });
      expect(task.location).toBe('Egyco head office');

      signInAs('u-islam');
      await expect(api.approve(task.id, approval('u-marawan'))).rejects.toMatchObject({
        code: 'tech-support-required',
      });
      // Nasser is Tech Support, but not on FleetEgyco's team.
      await expect(api.approve(task.id, approval('u-nasser'))).rejects.toMatchObject({
        code: 'assignee-not-on-team',
        params: { name: 'Ahmed Nasser', project: 'FleetEgyco' },
      });
      // A trip needs its day.
      await expect(
        api.approve(task.id, { ...approval('u-blal'), dueDate: null }),
      ).rejects.toMatchObject({ code: 'date-required' });
      const approved = await api.approve(task.id, approval('u-blal'));
      expect(approved.task).toMatchObject({ status: 'assigned', assigneeIds: ['u-blal'] });

      // Blal goes: confirms on the day, then marks it done with how it went. Blal is already on
      // a trip in progress (shared with Nasser), so this one waits until a Manager starts it.
      signInAs('u-blal');
      expect((await api.confirm(task.id)).task.status).toBe('on-hold');
      signInAs('u-islam');
      expect((await api.resume(task.id)).task.status).toBe('in-progress');
      signInAs('u-blal');
      const done = await api.complete(task.id, 'They want the reports every week.');
      expect(done.task.status).toBe('done');
      expect(done.added[0].text).toBe('They want the reports every week.');
    });

    it('can always go to whoever created it, even when they aren’t on the team', async () => {
      // ForwardingNewTrans's team is Nasser and Karim: not Blal.
      signInAs('u-blal');
      const { task } = await api.createTask({ ...visit, projectId: 'p-forwarding-new-trans' });

      signInAs('u-islam');
      await api.approve(task.id, approval('u-blal'));

      // Blal sees it (they go on it), and so does Nasser, who is on the project's team.
      signInAs('u-blal');
      expect((await api.loadAll()).tasks.some((item) => item.id === task.id)).toBe(true);
      signInAs('u-nasser');
      expect((await api.loadAll()).tasks.some((item) => item.id === task.id)).toBe(true);
    });

    it('needs a date, and keeps a time and place for trips only', async () => {
      signInAs('u-blal');
      await expect(api.createTask({ ...visit, dueDate: null })).rejects.toMatchObject({
        code: 'date-required',
      });
      await expect(api.createTask({ ...visit, dueTime: '25:00' })).rejects.toMatchObject({
        code: 'invalid-time',
      });
      const bug = await api.createTask({ ...newTask, dueTime: '10:00', location: 'Somewhere' });
      expect(bug.task).toMatchObject({ dueTime: null, location: null });
    });

    it('lets an assigned task change only to a type done by the same people', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask({ ...newTask, assigneeIds: ['u-karim'] });
      const { title, description, priority, projectId, dueDate, dueTime, location } = task;
      const fields = { title, description, priority, projectId, dueDate, dueTime, location };
      await expect(
        api.updateTask(task.id, { ...fields, type: 'trip', dueDate: dayKey(3) }),
      ).rejects.toMatchObject({ code: 'type-assignee-mismatch' });
      expect((await api.updateTask(task.id, { ...fields, type: 'feature' })).task.type).toBe(
        'feature',
      );
    });

    it('keeps Trip as the only type Tech Support do, for now', async () => {
      signInAs('u-islam');
      const type = await api.createTaskType({ name: 'Training', nameAr: '', color: 'teal' });
      expect(type.doneBy).toBe('engineer');

      // Nothing uses Trip on a freshly published site, and it still can't be deleted.
      TestBed.resetTestingModule();
      localStorage.clear();
      const published = createApi(false);
      signInAs('u-islam');
      await expect(published.deleteTaskType('trip')).rejects.toMatchObject({
        code: 'type-tech-support',
      });
    });
  });
});
