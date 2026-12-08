import { TestBed } from '@angular/core/testing';
import { TaskStore } from '../../core/task-store';
import {
  findButton,
  loadFreshDemoData,
  nextWorkingMorning,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TaskDetailsPage } from './task-details-page';

describe('TaskDetailsPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [TaskDetailsPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(taskId: string) {
    const fixture = TestBed.createComponent(TaskDetailsPage);
    fixture.componentRef.setInput('id', taskId);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  /** The first task with status that isn't a trip: an engineer's own, when signed in as one. */
  function firstTask(store: TaskStore, status: string) {
    const me = store.currentUser();
    const task = store
      .tasks()
      .find(
        (item) =>
          item.status === status &&
          item.type !== 'trip' &&
          (me?.role !== 'engineer' || item.assigneeId === me.id),
      );
    if (!task) throw new Error(`No ${status} task for this user in the demo data`);
    return task;
  }

  it('lets the assigned engineer confirm a task, which waits on hold while they’re busy', async () => {
    const store = await signInAndLoad('u-marawan');
    const busyWith = firstTask(store, 'in-progress');
    const task = firstTask(store, 'assigned');
    const { fixture, root } = await render(task.id);
    expect(root.textContent).toContain(
      `You’re working on ${busyWith.id}, so this task will wait on hold until a Manager starts it.`,
    );

    findButton(root, 'Confirm receipt').click();
    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('on-hold'));
    await fixture.whenStable();

    expect(root.textContent).toContain(`It waits on hold while ${busyWith.id} is in progress.`);
    expect(root.textContent).toContain('Ask to resume');
    expect(store.task(busyWith.id)?.status).toBe('in-progress');
  });

  it('starts the countdown right away when the engineer is free', async () => {
    const admin = await signInAndLoad('u-islam');
    const current = admin
      .tasks()
      .find((task) => task.assigneeId === 'u-marawan' && task.status === 'in-progress');
    if (!current) throw new Error('No task in progress for Marawan');
    await admin.hold(current.id, null);

    const store = await signInAndLoad('u-marawan');
    const task = firstTask(store, 'assigned');
    const { fixture, root } = await render(task.id);
    findButton(root, 'Confirm & start working').click();
    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('in-progress'));
    await fixture.whenStable();
    expect(root.textContent).toContain('confirmed and started working on it');
    expect(root.textContent).toContain('Mark as done');
  });

  it('lets an Admin approve a pending task and pick the engineer', async () => {
    const store = await signInAndLoad('u-islam');
    const task = firstTask(store, 'pending-approval');
    const { fixture, root } = await render(task.id);

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();
    const engineer = root.querySelector<HTMLSelectElement>('#approve-engineer');
    if (!engineer) throw new Error('No engineer field');
    engineer.value = 'u-karim';
    engineer.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    engineer.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('assigned'));
    expect(store.task(task.id)?.assigneeId).toBe('u-karim');
    expect(store.task(task.id)?.estimateMinutes).toBe(240); // the default 4 hours
  });

  it('offers only the project’s engineers, and the Admin the others as well', async () => {
    const pendingOn = (store: TaskStore, projectId: string) => {
      const task = store
        .tasks()
        .find(
          (item) =>
            item.projectId === projectId &&
            item.status === 'pending-approval' &&
            item.type !== 'trip',
        );
      if (!task) throw new Error(`No pending task on ${projectId} in the demo data`);
      return task;
    };
    const openApproval = async (taskId: string) => {
      const { fixture, root } = await render(taskId);
      findButton(root, 'Approve & assign').click();
      await fixture.whenStable();
      const select = root.querySelector<HTMLSelectElement>('#approve-engineer');
      if (!select) throw new Error('No engineer field');
      return { fixture, root, select };
    };
    const values = (select: HTMLSelectElement) =>
      [...select.querySelectorAll('option')].map((option) => option.value).filter(Boolean);

    // A Manager: TokyoMarine's engineers only, and a single engineer is picked already.
    const manager = await signInAndLoad('u-islam');
    const tokyo = await openApproval(pendingOn(manager, 'p-tokyo-marine').id);
    expect(values(tokyo.select)).toEqual(['u-elgabry', 'u-karim']);
    expect(tokyo.select.value).toBe('');
    expect(tokyo.select.querySelector('optgroup')).toBeNull();
    tokyo.fixture.destroy();
    const uniFreight = await openApproval(pendingOn(manager, 'p-forwarding-unifreight').id);
    expect(values(uniFreight.select)).toEqual(['u-marawan']);
    expect(uniFreight.select.value).toBe('u-marawan');
    uniFreight.fixture.destroy();

    // The Admin also gets the engineers from outside the team, kept apart.
    const admin = await signInAndLoad('u-admin');
    const forAdmin = await openApproval(pendingOn(admin, 'p-tokyo-marine').id);
    const groups = [...forAdmin.select.querySelectorAll('optgroup')].map((group) => ({
      label: group.getAttribute('label'),
      engineers: [...group.querySelectorAll('option')].map((option) => option.value),
    }));
    expect(groups).toEqual([
      { label: 'TokyoMarine team', engineers: ['u-elgabry', 'u-karim'] },
      { label: 'Not on the team (Admin only)', engineers: ['u-adham', 'u-marawan'] },
    ]);
    expect(forAdmin.root.textContent).toContain('As the Admin, you can also choose someone');
  });

  it('sends a trip to Tech Support, with whoever created it picked already', async () => {
    const store = await signInAndLoad('u-islam');
    const trip = store
      .tasks()
      .find((task) => task.type === 'trip' && task.status === 'pending-approval');
    if (!trip) throw new Error('No pending trip in the demo data');
    const { fixture, root } = await render(trip.id);
    // Its day, time and place are part of the details.
    expect(root.textContent).toContain(store.userName(trip.createdById));

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();
    const select = root.querySelector<HTMLSelectElement>('#approve-engineer');
    if (!select) throw new Error('No assignee field');
    const team = store.projectTeam(trip.projectId).techSupport.map((person) => person.id);
    const values = [...select.querySelectorAll('option')].map((option) => option.value);
    expect(values.filter(Boolean)).toEqual(team);
    expect(select.value).toBe(trip.createdById);
    expect(root.textContent).toContain('Choose who goes on this trip');

    select.form?.requestSubmit();
    await vi.waitFor(() => expect(store.task(trip.id)?.assigneeId).toBe(trip.createdById));
  });
  it('lets an Admin change the estimate when approving', async () => {
    const store = await signInAndLoad('u-islam');
    const task = firstTask(store, 'pending-approval');
    const { fixture, root } = await render(task.id);

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();
    const engineer = root.querySelector<HTMLSelectElement>('#approve-engineer');
    const estimate = root.querySelector<HTMLInputElement>('#approve-estimate');
    if (!engineer || !estimate) throw new Error('No engineer or estimate field');
    expect(estimate.value).toBe('4');
    engineer.value = 'u-elgabry';
    engineer.dispatchEvent(new Event('change'));
    estimate.value = '1.5';
    estimate.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    engineer.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(task.id)?.estimateMinutes).toBe(90));
  });

  it('shows the engineer their countdown, and lets them ask to put it on hold', async () => {
    const store = await signInAndLoad('u-marawan');
    const running = firstTask(store, 'in-progress');
    // During working hours the countdown runs; outside them it waits (see the next test).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nextWorkingMorning());
    const { fixture, root } = await render(running.id);
    vi.useRealTimers();
    expect(root.textContent).toMatch(/left|Over by/);
    expect(root.textContent).toContain('Running');
    expect(root.textContent).not.toContain('Put on hold'); // only an Admin does that

    findButton(root, 'Ask to put on hold').click();
    await fixture.whenStable();
    const reason = root.querySelector<HTMLTextAreaElement>('#request-hold-reason');
    if (!reason) throw new Error('No reason field');
    reason.value = 'Waiting for the client.';
    reason.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    reason.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(running.id)?.request?.type).toBe('hold'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Marawan Ali asked to put this task on hold');
    expect(root.textContent).toContain('Waiting for a Manager to decide.');
    findButton(root, 'Withdraw request').click();
    await vi.waitFor(() => expect(store.task(running.id)?.request).toBeNull());
  });

  it('says the countdown waits outside working hours', async () => {
    const store = await signInAndLoad('u-marawan');
    const running = firstTask(store, 'in-progress');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nextWorkingMorning() + 12 * 60 * 60_000); // 22:00
    const { root } = await render(running.id);
    vi.useRealTimers();
    expect(root.textContent).toContain('Waiting for working hours');
  });

  it('lets an Admin put a task on hold, with a note, and resume it', async () => {
    const store = await signInAndLoad('u-islam');
    const task = store.tasks().find((item) => item.status === 'in-progress' && !item.request);
    if (!task) throw new Error('No task in progress without a request in the demo data');
    const { fixture, root } = await render(task.id);

    findButton(root, 'Put on hold').click();
    await fixture.whenStable();
    const note = root.querySelector<HTMLTextAreaElement>('#hold-note');
    if (!note) throw new Error('No note field');
    note.value = 'The client asked us to wait.';
    note.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    note.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('on-hold'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Islam Tarek put it on hold');
    expect(root.textContent).toContain('The client asked us to wait.');
    expect(root.textContent).toContain('On hold'); // the progress step

    findButton(root, 'Resume').click();
    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('in-progress'));
  });

  it('shows the Admin an engineer’s request, to approve or decline', async () => {
    const store = await signInAndLoad('u-islam');
    const asked = store.tasks().find((task) => task.request?.type === 'resume');
    if (!asked) throw new Error('No open resume request in the demo data');
    const { fixture, root } = await render(asked.id);
    expect(root.textContent).toContain('asked to resume work on this task');
    expect(root.textContent).toContain('Approve or decline the request with the buttons above.');

    findButton(root, 'Decline request').click();
    await fixture.whenStable();
    root.querySelector<HTMLTextAreaElement>('#decline-reason')?.form?.requestSubmit();
    await vi.waitFor(() => expect(store.task(asked.id)?.request).toBeNull());
    expect(store.task(asked.id)?.status).toBe('on-hold');
  });

  it("doesn't offer workflow actions to someone who can't act", async () => {
    const store = await signInAndLoad('u-blal'); // Tech Support, on their own task in progress
    const task = firstTask(store, 'in-progress');
    const { root } = await render(task.id);

    for (const label of ['Approve & assign', 'Reject', 'Edit', 'Delete', 'Confirm & start']) {
      expect(root.textContent).not.toContain(label);
    }
    expect(root.textContent).toContain('is working on it');
  });

  it("treats someone else's task as not found", async () => {
    const admin = await signInAndLoad('u-islam');
    const othersTask = admin.tasks().find((task) => task.createdById === 'u-nasser');
    if (!othersTask) throw new Error('No task by Ahmed Nasser');

    await signInAndLoad('u-blal');
    const { root } = await render(othersTask.id);
    expect(root.textContent).toContain(`Task ${othersTask.id} was not found.`);
  });

  it('lets Tech Support delete their own pending task after confirming', async () => {
    const store = await signInAndLoad('u-blal');
    const task = firstTask(store, 'pending-approval');
    const { fixture, root } = await render(task.id);

    findButton(root, 'Delete').click();
    await fixture.whenStable();
    findButton(root, 'Delete task').click();

    await vi.waitFor(() => expect(store.task(task.id)).toBeUndefined());
  });

  it('suggests the original engineer when approving a follow-up', async () => {
    const store = await signInAndLoad('u-islam');
    const followUp = store
      .tasks()
      .find((task) => task.followUpOf && task.status === 'pending-approval');
    if (!followUp?.followUpOf) throw new Error('No pending follow-up in the demo data');
    const originalEngineer = store.task(followUp.followUpOf.id)?.assigneeId;
    const { fixture, root } = await render(followUp.id);

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();

    expect(originalEngineer).toBeTruthy();
    expect(root.querySelector<HTMLSelectElement>('#approve-engineer')?.value).toBe(
      originalEngineer,
    );
  });

  it('offers a follow-up on a Done task', async () => {
    const store = await signInAndLoad('u-nasser');
    const task = firstTask(store, 'done');
    const { root } = await render(task.id);

    const link = [...root.querySelectorAll('a')].find((item) =>
      item.textContent?.includes('Create follow-up task'),
    );
    expect(link?.getAttribute('href')).toContain(`followUp=${task.id}`);
  });
});
