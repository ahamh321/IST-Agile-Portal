import { TestBed } from '@angular/core/testing';
import { TaskStore } from '../../core/task-store';
import {
  findButton,
  loadFreshDemoData,
  nextWorkingMorning,
  offeredPeople,
  pickedPeople,
  pickerGroups,
  provideDemoData,
  tickPerson,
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
          (me?.role !== 'engineer' || item.assigneeIds.includes(me.id)),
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
      .find((task) => task.assigneeIds.includes('u-marawan') && task.status === 'in-progress');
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
    tickPerson(root, 'approve-people', 'u-karim');
    await fixture.whenStable();
    root.querySelector<HTMLInputElement>('#approve-estimate')?.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(task.id)?.status).toBe('assigned'));
    expect(store.task(task.id)?.assigneeIds).toEqual(['u-karim']);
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
      return { fixture, root };
    };

    // A Manager: TokyoMarine's engineers only, and a single engineer is picked already.
    const manager = await signInAndLoad('u-islam');
    const tokyo = await openApproval(pendingOn(manager, 'p-tokyo-marine').id);
    expect(offeredPeople(tokyo.root, 'approve-people')).toEqual(['u-elgabry', 'u-karim']);
    expect(pickedPeople(tokyo.root, 'approve-people')).toEqual([]);
    expect(pickerGroups(tokyo.root, 'approve-people').map((group) => group.label)).toEqual(['']);
    tokyo.fixture.destroy();
    const uniFreight = await openApproval(pendingOn(manager, 'p-forwarding-unifreight').id);
    expect(offeredPeople(uniFreight.root, 'approve-people')).toEqual(['u-marawan']);
    expect(pickedPeople(uniFreight.root, 'approve-people')).toEqual(['u-marawan']);
    uniFreight.fixture.destroy();

    // The Admin also gets the engineers from outside the team, kept apart.
    const admin = await signInAndLoad('u-admin');
    const forAdmin = await openApproval(pendingOn(admin, 'p-tokyo-marine').id);
    expect(pickerGroups(forAdmin.root, 'approve-people')).toEqual([
      { label: 'TokyoMarine team', people: ['u-elgabry', 'u-karim'] },
      { label: 'Not on the team (Admin only)', people: ['u-adham', 'u-marawan'] },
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
    const team = store.projectTeam(trip.projectId).techSupport.map((person) => person.id);
    expect(offeredPeople(root, 'approve-people')).toEqual(team);
    expect(pickedPeople(root, 'approve-people')).toEqual([trip.createdById]);
    expect(root.textContent).toContain('Choose who goes on this trip');

    root.querySelector<HTMLInputElement>('#approve-estimate')?.form?.requestSubmit();
    await vi.waitFor(() => expect(store.task(trip.id)?.assigneeIds).toEqual([trip.createdById]));
  });
  it('lets an Admin change the estimate when approving', async () => {
    const store = await signInAndLoad('u-islam');
    const task = firstTask(store, 'pending-approval');
    const { fixture, root } = await render(task.id);

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();
    const estimate = root.querySelector<HTMLInputElement>('#approve-estimate');
    if (!estimate) throw new Error('No estimate field');
    expect(estimate.value).toBe('4');
    tickPerson(root, 'approve-people', 'u-elgabry');
    estimate.value = '1.5';
    estimate.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    estimate.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(task.id)?.estimateMinutes).toBe(90));
  });

  it('says under the reason that rejecting needs one, and rejects once it is given', async () => {
    const store = await signInAndLoad('u-islam');
    const pending = firstTask(store, 'pending-approval');
    const { fixture, root } = await render(pending.id);

    findButton(root, 'Reject').click();
    await fixture.whenStable();
    const reason = root.querySelector<HTMLTextAreaElement>('#reject-reason');
    if (!reason) throw new Error('No reason field');
    expect(root.querySelector('label[for="reject-reason"]')?.classList.contains('required')).toBe(
      true,
    );
    reason.form?.requestSubmit();
    await fixture.whenStable();
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(reason.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'This field is required.',
    );
    expect(store.task(pending.id)?.status).toBe('pending-approval');

    reason.value = 'This is already in the backlog.';
    reason.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    reason.form?.requestSubmit();
    await vi.waitFor(() => expect(store.task(pending.id)?.status).toBe('rejected'));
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
    const store = await signInAndLoad('u-blal'); // Tech Support, on a task they don't work on
    const task = store
      .tasks()
      .find((item) => item.status === 'in-progress' && !item.assigneeIds.includes('u-blal'));
    if (!task) throw new Error('No task in progress that Blal isn’t on');
    const { root } = await render(task.id);

    for (const label of ['Approve & assign', 'Reject', 'Edit', 'Delete', 'Confirm & start']) {
      expect(root.textContent).not.toContain(label);
    }
    expect(root.textContent).toContain('In progress with');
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
    const originalEngineer = store.task(followUp.followUpOf.id)?.assigneeIds[0];
    const { fixture, root } = await render(followUp.id);

    findButton(root, 'Approve & assign').click();
    await fixture.whenStable();

    expect(originalEngineer).toBeTruthy();
    expect(pickedPeople(root, 'approve-people')).toEqual([originalEngineer]);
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

  it('shows everyone on a shared task, with who has confirmed it yet', async () => {
    const store = await signInAndLoad('u-islam');
    const shared = store
      .tasks()
      .find((task) => task.assigneeIds.length > 1 && task.confirmedIds.length === 1);
    if (!shared) throw new Error('No shared task half confirmed in the demo data');
    const { root } = await render(shared.id);
    const people = [...root.querySelectorAll('dd ul li')].map((item) =>
      item.textContent?.replace(/\s+/g, ' ').trim(),
    );
    const [first, second] = shared.assigneeIds.map((id) => store.userName(id));
    const confirmed = (id: string) => shared.confirmedIds.includes(id);
    expect(people).toHaveLength(2);
    expect(people[0]).toContain(first);
    expect(people[0]).toContain(confirmed(shared.assigneeIds[0]) ? 'Confirmed' : 'Waiting');
    expect(people[1]).toContain(second);
    expect(people[1]).toContain(confirmed(shared.assigneeIds[1]) ? 'Confirmed' : 'Waiting');
  });

  it('lets someone on a task add a colleague from the team in the People dialog', async () => {
    const store = await signInAndLoad('u-karim');
    const task = store
      .tasks()
      .find(
        (item) =>
          item.assigneeIds.length === 1 &&
          item.assigneeIds[0] === 'u-karim' &&
          ['assigned', 'on-hold'].includes(item.status) &&
          store.project(item.projectId)?.memberIds.includes('u-elgabry'),
      );
    if (!task) throw new Error('No waiting task of Karim’s alone on a project El-Gabry is on');
    const { fixture, root } = await render(task.id);

    findButton(root, 'People').click();
    await fixture.whenStable();
    expect(pickedPeople(root, 'assignees-picker')).toEqual(['u-karim']);
    tickPerson(root, 'assignees-picker', 'u-elgabry');
    await fixture.whenStable();
    findButton(root, 'Save').click();

    await vi.waitFor(() =>
      expect(store.task(task.id)?.assigneeIds).toEqual(['u-karim', 'u-elgabry']),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Karim Ehab added Ahmed El-Gabry');
  });
});
