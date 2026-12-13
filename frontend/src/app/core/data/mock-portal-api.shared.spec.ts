import { TestBed } from '@angular/core/testing';
import { signInAs } from '../../testing/demo-data';
import { DEMO_DATA } from '../demo-mode';
import { Task } from '../models';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { NewTaskInput } from './portal-api';
import { createSeedData } from './seed-data';
import { withActivityDefaults, withTaskDefaults } from './defaults';

/**
 * Shared tasks: several people on one task, all equal (Task.assigneeIds). FleetEagleTrans's team
 * has every engineer but Adham Hegazy; in the demo data Marawan, Karim and Ahmed El-Gabry each
 * have one task in progress.
 */
const newTask: NewTaskInput = {
  title: 'Speed up the fleet report',
  description: 'It takes a minute to open.',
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

const approval = { priority: 'medium', dueDate: null, estimateMinutes: 240 };

describe('MockPortalApi: shared tasks', () => {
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

  /** `userId`'s tasks in progress, as the Admin sees them. */
  const inProgressOf = async (userId: string): Promise<Task[]> => {
    signInAs('u-admin');
    return (await api.loadAll()).tasks.filter(
      (task) => task.status === 'in-progress' && task.assigneeIds.includes(userId),
    );
  };

  /** A task Blal created and the Manager approved for `people`. */
  const approvedFor = async (people: string[]): Promise<Task> => {
    signInAs('u-blal');
    const { task } = await api.createTask(newTask);
    signInAs('u-islam');
    return (await api.approve(task.id, { ...approval, assigneeIds: people })).task;
  };

  it('approves a task for two people, who each confirm; the first confirmation starts it', async () => {
    // Karim is free once his current task is on hold; Ahmed El-Gabry is still busy.
    const [karims] = await inProgressOf('u-karim');
    signInAs('u-islam');
    await api.hold(karims.id, null);
    const task = await approvedFor(['u-karim', 'u-elgabry']);
    expect(task).toMatchObject({ assigneeIds: ['u-karim', 'u-elgabry'], confirmedIds: [] });
    const [elgabrys] = await inProgressOf('u-elgabry');

    // Someone on it is busy: the first confirmation only confirms receipt, and it waits on hold.
    signInAs('u-karim');
    const first = await api.confirm(task.id);
    expect(first.task).toMatchObject({ status: 'on-hold', confirmedIds: ['u-karim'] });
    expect(first.added[0]).toMatchObject({ type: 'confirmed', relatedTaskId: elgabrys.id });

    // The second is recorded, and changes nothing else.
    signInAs('u-elgabry');
    const second = await api.confirm(task.id);
    expect(second.task).toMatchObject({
      status: 'on-hold',
      confirmedIds: ['u-karim', 'u-elgabry'],
    });
    expect(second.added[0]).toMatchObject({ type: 'confirmed', relatedTaskId: null });
    await expect(api.confirm(task.id)).rejects.toMatchObject({ code: 'not-allowed' });

    // A Manager starts it: El-Gabry's other task goes on hold, linked to this one.
    signInAs('u-islam');
    const started = await api.resume(task.id);
    expect(started.task.status).toBe('in-progress');
    expect(started.others.map((other) => [other.id, other.status])).toEqual([
      [elgabrys.id, 'on-hold'],
    ]);
    expect(started.added.find((entry) => entry.taskId === elgabrys.id)).toMatchObject({
      type: 'paused',
      relatedTaskId: task.id,
    });
    for (const person of ['u-karim', 'u-elgabry']) {
      expect((await inProgressOf(person)).map((item) => item.id)).toEqual([task.id]);
    }
  });

  it('holds every person’s other task when a Manager starts a shared one', async () => {
    const task = await approvedFor(['u-karim', 'u-elgabry']);
    const busy = [...(await inProgressOf('u-karim')), ...(await inProgressOf('u-elgabry'))];
    expect(busy).toHaveLength(2);
    signInAs('u-karim');
    expect((await api.confirm(task.id)).task.status).toBe('on-hold'); // Karim is busy himself
    signInAs('u-islam');
    const started = await api.resume(task.id);
    expect(started.others.map((other) => other.id).sort()).toEqual(
      busy.map((item) => item.id).sort(),
    );
    expect(started.others.every((other) => other.status === 'on-hold')).toBe(true);
  });

  it('lets anyone on it ask for a hold or mark it done; only the one who asked withdraws', async () => {
    const task = await approvedFor(['u-karim', 'u-elgabry']);
    signInAs('u-karim');
    await api.confirm(task.id);
    signInAs('u-islam');
    await api.resume(task.id);

    signInAs('u-elgabry');
    const asked = await api.requestHold(task.id, 'Waiting for the client.');
    expect(asked.task.request?.byId).toBe('u-elgabry');
    signInAs('u-karim');
    await expect(api.cancelRequest(task.id)).rejects.toMatchObject({ code: 'not-allowed' });
    signInAs('u-elgabry');
    expect((await api.cancelRequest(task.id)).task.request).toBeNull();

    // El-Gabry never confirmed, but is on it: they can still finish it.
    expect((await api.complete(task.id, null)).task.status).toBe('done');
  });

  it('lets its creator, its people and the Managers add and take off people', async () => {
    const task = await approvedFor(['u-marawan']);

    signInAs('u-blal'); // the creator
    const added = await api.setAssignees(task.id, ['u-marawan', 'u-karim']);
    expect(added.task.assigneeIds).toEqual(['u-marawan', 'u-karim']);
    expect(added.added[0]).toMatchObject({
      type: 'assignees-changed',
      assigneeIds: ['u-karim'],
      previousAssigneeIds: [],
    });
    signInAs('u-karim');
    expect(
      (await api.loadAll()).notifications.some(
        (item) => item.subjectId === task.id && item.type === 'task-assigned',
      ),
    ).toBe(true);

    signInAs('u-marawan'); // on it
    await api.setAssignees(task.id, ['u-marawan', 'u-karim', 'u-elgabry']);
    signInAs('u-nasser'); // on the team, but neither on it nor its creator
    await expect(api.setAssignees(task.id, ['u-marawan'])).rejects.toMatchObject({
      code: 'not-allowed',
    });

    signInAs('u-islam');
    await expect(api.setAssignees(task.id, [])).rejects.toMatchObject({
      code: 'assignee-required',
    });
    await expect(
      api.setAssignees(
        task.id,
        Array.from({ length: 11 }, (_, index) => `u-${index}`),
      ),
    ).rejects.toMatchObject({ code: 'too-many-assignees', params: { max: '10' } });
    await expect(api.setAssignees(task.id, ['u-marawan', 'u-adham'])).rejects.toMatchObject({
      code: 'assignee-not-on-team',
    });
    const removed = await api.setAssignees(task.id, ['u-karim']);
    expect(removed.task.assigneeIds).toEqual(['u-karim']);
    expect(removed.added[0]).toMatchObject({
      assigneeIds: [],
      previousAssigneeIds: ['u-marawan', 'u-elgabry'],
    });
    signInAs('u-marawan');
    const told = (await api.loadAll()).notifications.filter((item) => item.subjectId === task.id);
    expect(told.map((item) => item.type)).toContain('task-removed');
    // Nothing changes: no entry.
    signInAs('u-islam');
    expect((await api.setAssignees(task.id, ['u-karim'])).added).toEqual([]);
  });

  it('keeps someone busy elsewhere off a task in progress, and restarts it with nobody confirmed', async () => {
    const task = await approvedFor(['u-marawan']);
    signInAs('u-marawan');
    await api.confirm(task.id);
    signInAs('u-islam');
    expect((await api.resume(task.id)).task.status).toBe('in-progress');

    // Karim has a task in progress: he can't join one that stays in progress.
    await expect(api.setAssignees(task.id, ['u-marawan', 'u-karim'])).rejects.toMatchObject({
      code: 'assignee-busy',
      params: { name: 'Karim Ehab' },
    });
    // Reassigning it to him takes off the only person who confirmed: it goes back to Assigned.
    const reassigned = await api.reassign(task.id, ['u-karim']);
    expect(reassigned.task).toMatchObject({
      status: 'assigned',
      assigneeIds: ['u-karim'],
      confirmedIds: [],
      workStartedAt: null,
    });
    expect(reassigned.added[0]).toMatchObject({
      type: 'reassigned',
      assigneeIds: ['u-karim'],
      previousAssigneeIds: ['u-marawan'],
    });
    await expect(api.reassign(task.id, ['u-karim'])).rejects.toMatchObject({
      code: 'already-assigned',
    });
  });

  it('shows the task to each person on it, and notifies them all but the actor', async () => {
    // The Admin account can bypass the team: Adham isn't on FleetEagleTrans's.
    signInAs('u-admin');
    const { task } = await api.createTask({ ...newTask, assigneeIds: ['u-adham', 'u-karim'] });
    for (const person of ['u-adham', 'u-karim']) {
      signInAs(person);
      expect((await api.loadAll()).tasks.some((item) => item.id === task.id)).toBe(true);
    }
    signInAs('u-karim');
    await api.comment(task.id, 'On it.');
    const notifiedFor = async (userId: string) => {
      signInAs(userId);
      return (await api.loadAll()).notifications.filter(
        (item) => item.subjectId === task.id && item.type === 'comment-added',
      );
    };
    expect(await notifiedFor('u-adham')).toHaveLength(1);
    expect(await notifiedFor('u-admin')).toHaveLength(1); // the creator
    expect(await notifiedFor('u-karim')).toHaveLength(0); // who commented
  });

  it('keeps someone on a shared active task from being deactivated', async () => {
    signInAs('u-admin');
    const { task } = await api.createTask({ ...newTask, assigneeIds: ['u-karim', 'u-adham'] });
    const adham = {
      name: 'Adham Hegazy',
      email: 'adham.hegazy@ist.example',
      role: 'engineer',
      color: 'sky',
      active: false,
    } as const;
    await expect(api.updateUser('u-adham', adham)).rejects.toMatchObject({
      code: 'user-has-active-tasks',
    });
    await api.setAssignees(task.id, ['u-karim']);
    expect((await api.updateUser('u-adham', adham)).active).toBe(false);
  });
});

describe('older saved data (one assignee)', () => {
  it('becomes a task with one person, confirmed once it was started', () => {
    const saved = { status: 'on-hold', assigneeId: 'u-karim' } as unknown as Task;
    expect(withTaskDefaults(saved)).toMatchObject({
      assigneeIds: ['u-karim'],
      confirmedIds: ['u-karim'],
    });
    expect('assigneeId' in withTaskDefaults(saved)).toBe(false);
    const waiting = { status: 'assigned', assigneeId: 'u-karim' } as unknown as Task;
    expect(withTaskDefaults(waiting).confirmedIds).toEqual([]);
    const pending = { status: 'pending-approval', assigneeId: null } as unknown as Task;
    expect(withTaskDefaults(pending)).toMatchObject({ assigneeIds: [], confirmedIds: [] });
  });

  it('gives older timeline entries lists of people', () => {
    const entry = withActivityDefaults({
      type: 'reassigned',
      assigneeId: 'u-karim',
      previousAssigneeId: 'u-marawan',
    } as never);
    expect(entry).toMatchObject({ assigneeIds: ['u-karim'], previousAssigneeIds: ['u-marawan'] });
  });
});
