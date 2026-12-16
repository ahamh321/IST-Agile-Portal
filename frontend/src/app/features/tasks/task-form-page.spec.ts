import { TestBed } from '@angular/core/testing';
import { I18n } from '../../core/i18n/i18n';
import {
  findButton,
  loadFreshDemoData,
  offeredPeople,
  pickedPeople,
  pickerGroups,
  provideDemoData,
  tickPerson,
  signInAndLoad,
} from '../../testing/demo-data';
import { TaskFormPage } from './task-form-page';
import { addDays, toDateKey } from '../../core/dates';

/** A due date that is always in the future, whenever the spec runs. */
const FUTURE_DAY = toDateKey(addDays(new Date(), 30));

describe('TaskFormPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [TaskFormPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(followUp?: string) {
    const fixture = TestBed.createComponent(TaskFormPage);
    if (followUp) fixture.componentRef.setInput('followUp', followUp);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  /** Opens the edit form of an existing task. */
  async function renderEdit(id: string) {
    const fixture = TestBed.createComponent(TaskFormPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  /** An open task (not done or rejected, not a trip) the signed-in user can see. */
  function openTask(store: Awaited<ReturnType<typeof signInAndLoad>>) {
    const task = store
      .tasks()
      .find(
        (item) =>
          item.status !== 'done' &&
          item.status !== 'rejected' &&
          item.parentId === null &&
          store.doneBy(item.type) === 'engineer',
      );
    if (!task) throw new Error('No open task in the demo data');
    return task;
  }

  /** The optional fields that show only once a task exists. */
  const OPTIONAL_ON_EDIT = [
    '#task-main-client',
    '#task-start',
    '#task-time',
    '#task-location',
    '#task-phase',
    '#task-recurrence',
    '#task-requirement',
    '#task-tags',
  ];

  async function firstDoneTask(userId: string) {
    const store = await signInAndLoad(userId);
    const done = store.tasks().find((task) => task.status === 'done');
    if (!done) throw new Error(`No done task for ${userId}`);
    return done;
  }

  it('makes Tech Support choose the done task when ticking "follow-up"', async () => {
    const done = await firstDoneTask('u-nasser');
    const { fixture, root } = await render();

    const box = root.querySelector<HTMLInputElement>('#task-is-follow-up');
    if (!box) throw new Error('No follow-up checkbox');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(root.textContent).toContain('Please choose the task this follows up.');

    const select = root.querySelector<HTMLSelectElement>('#task-follows-up');
    if (!select) throw new Error('No "Follows up" field');
    select.value = done.id;
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(root.querySelector<HTMLInputElement>('#task-title')?.value).toBe(
      `Follow-up: ${done.title}`.slice(0, 120),
    );
    expect(root.querySelector<HTMLSelectElement>('#task-project')?.value).toBe(done.projectId);
    expect(root.textContent).not.toContain('Please choose the task this follows up.');
  });

  it('starts as a follow-up when opened from a Done task', async () => {
    const done = await firstDoneTask('u-nasser');
    const { root } = await render(done.id);

    expect(root.querySelector<HTMLInputElement>('#task-is-follow-up')?.checked).toBe(true);
    expect(root.querySelector<HTMLSelectElement>('#task-follows-up')?.value).toBe(done.id);
    expect(root.textContent).toContain(`Follow-up of ${done.id}:`);
  });

  it('gives an Admin’s follow-up to the engineer who did the original', async () => {
    const done = await firstDoneTask('u-islam');
    const { root } = await render(done.id);

    const box = root.querySelector<HTMLInputElement>(`input[data-person="${done.assigneeIds[0]}"]`);
    expect(box?.checked).toBe(true);
  });

  it('lets an Admin set the estimate of a task they assign straight away', async () => {
    const store = await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    const set = (selector: string, value: string, event = 'input') => {
      const field = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
      if (!field) throw new Error(`No ${selector}`);
      field.value = value;
      field.dispatchEvent(new Event(event));
    };

    expect(root.querySelector<HTMLInputElement>('#task-estimate')?.value).toBe('4');
    set('#task-title', 'Export trips to Excel');
    set('#task-description', 'The fleet manager wants the monthly trips as a spreadsheet.');
    set('#task-project', 'p-fleet-egyco', 'change');
    await fixture.whenStable(); // the engineers follow the project
    tickPerson(root, 'task-people', 'u-elgabry');
    set('#task-estimate', '0');
    await fixture.whenStable();
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(root.textContent).toContain(TestBed.inject(I18n).t('form.estimateError'));

    set('#task-estimate', '6');
    await fixture.whenStable();
    root.querySelector('form')?.requestSubmit();
    await vi.waitFor(() =>
      expect(store.tasks().find((task) => task.title === 'Export trips to Excel')).toMatchObject({
        status: 'assigned',
        assigneeIds: ['u-elgabry'],
        estimateMinutes: 360,
      }),
    );
  });

  it('offers a Manager only the chosen project’s engineers, and picks the only one', async () => {
    await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    const project = root.querySelector<HTMLSelectElement>('#task-project');
    const engineers = () => offeredPeople(root, 'task-people');
    if (!project) throw new Error('No project field');

    // Nobody until a project is chosen.
    expect(engineers()).toEqual([]);
    expect(root.textContent).toContain('Choose the project first');

    project.value = 'p-tokyo-marine'; // Karim and Ahmed El-Gabry
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(engineers()).toEqual(['u-elgabry', 'u-karim']);
    expect(pickedPeople(root, 'task-people')).toEqual([]);
    expect(pickerGroups(root, 'task-people').map((group) => group.label)).toEqual(['']);

    project.value = 'p-forwarding-unifreight'; // only Marawan
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(engineers()).toEqual(['u-marawan']);
    expect(pickedPeople(root, 'task-people')).toEqual(['u-marawan']);
  });

  it('lets the Admin also choose engineers from outside the project’s team', async () => {
    await signInAndLoad('u-admin');
    const { fixture, root } = await render();
    const project = root.querySelector<HTMLSelectElement>('#task-project');
    if (!project) throw new Error('No project field');
    project.value = 'p-forwarding-unifreight';
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(pickerGroups(root, 'task-people')).toEqual([
      { label: 'ForwardingUniFreight team', people: ['u-marawan'] },
      { label: 'Not on the team (Admins only)', people: ['u-adham', 'u-elgabry', 'u-karim'] },
    ]);
  });

  it('narrows the projects to the chosen main client when editing, and shows what a project is', async () => {
    const store = await signInAndLoad('u-islam');
    const adding = await render();
    // Only a filter, so it waits for the edit form.
    expect(adding.root.querySelector('#task-main-client')).toBeNull();
    adding.fixture.destroy();

    const { fixture, root } = await renderEdit(openTask(store).id);
    const choose = async (selector: string, value: string) => {
      const select = root.querySelector<HTMLSelectElement>(selector);
      if (!select) throw new Error(`No ${selector}`);
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    };
    const projects = () =>
      [...root.querySelectorAll<HTMLOptionElement>('#task-project option')]
        .map((item) => item.value)
        .filter(Boolean);

    expect(projects()).toEqual(expect.arrayContaining(['p-tokyo-marine', 'p-fleet-egyco']));
    await choose('#task-main-client', 'c-egyco');
    expect(projects()).toEqual(['p-fleet-egyco', 'p-yard-egyco']);

    await choose('#task-project', 'p-fleet-egyco');
    expect(root.textContent).toContain('Product: Fleet · Main client: Egyco');
    // Another main client drops the project, which isn't theirs.
    await choose('#task-main-client', 'c-eagle-trans');
    expect(root.querySelector<HTMLSelectElement>('#task-project')?.value).toBe('');
    expect(projects()).toEqual([
      'p-fleet-eagle-trans',
      'p-forwarding-eagle-trans',
      'p-shipping-eagle-trans',
    ]);
  });

  it('offers only active projects, but keeps an archived one on an edited task', async () => {
    const store = await signInAndLoad('u-islam');
    const open = store
      .tasks()
      .find(
        (task) =>
          task.projectId === 'p-fleet-eagle-trans' &&
          task.status !== 'done' &&
          task.status !== 'rejected',
      );
    if (!open) throw new Error('No open FleetEagleTrans task in the demo data');
    const fleet = store.project('p-fleet-eagle-trans');
    if (!fleet) throw new Error('No FleetEagleTrans in the demo data');
    await store.updateProject(fleet.id, { ...fleet, active: false });
    const options = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLOptionElement>('#task-project option')].map(
        (item) => item.value,
      );

    const created = await render();
    expect(options(created.root)).not.toContain('p-fleet-eagle-trans');
    expect(options(created.root)).toContain('p-forwarding-eagle-trans');

    const fixture = TestBed.createComponent(TaskFormPage);
    fixture.componentRef.setInput('id', open.id);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(options(root)).toContain('p-fleet-eagle-trans');
    expect(root.querySelector<HTMLSelectElement>('#task-project')?.value).toBe(
      'p-fleet-eagle-trans',
    );
  });

  it('asks for the company and project first, then the type and priority, and the text last', async () => {
    const store = await signInAndLoad('u-islam');
    const ids = (root: HTMLElement) =>
      [...root.querySelectorAll('input, select, textarea')].map((field) => `#${field.id}`);

    // Adding: the project, type and priority, then the text.
    const adding = await render();
    const addOrder = [
      '#task-project',
      '#task-type',
      '#task-priority',
      '#task-title',
      '#task-description',
    ];
    expect(ids(adding.root).filter((id) => addOrder.includes(id))).toEqual(addOrder);
    adding.fixture.destroy();

    // Editing: the main client and the due date join them, in the same order.
    const { root } = await renderEdit(openTask(store).id);
    const editOrder = [
      '#task-main-client',
      '#task-project',
      '#task-type',
      '#task-priority',
      '#task-due',
      '#task-title',
      '#task-description',
    ];
    expect(ids(root).filter((id) => editOrder.includes(id))).toEqual(editOrder);
  });

  it('needs a trip’s day when adding it, and gives it a time and a place when editing', async () => {
    const store = await signInAndLoad('u-blal');
    const { fixture, root } = await render();
    const set = (selector: string, value: string, event = 'input') => {
      const field = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
      if (!field) throw new Error(`No ${selector}`);
      field.value = value;
      field.dispatchEvent(new Event(event));
    };
    expect(root.querySelector('#task-time')).toBeNull(); // a bug has no time or place

    set('#task-type', 'trip', 'change');
    await fixture.whenStable();
    // Adding asks only for the day; the time and place come when editing.
    expect(root.querySelector('#task-due')).not.toBeNull();
    expect(root.querySelector('#task-time')).toBeNull();
    expect(root.querySelector('#task-location')).toBeNull();
    set('#task-project', 'p-fleet-egyco', 'change');
    set('#task-title', 'Review the fleet reports');
    set('#task-description', 'Walk through the reports with their operations team.');
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(root.textContent).toContain('Please choose the date.');

    set('#task-due', FUTURE_DAY);
    await fixture.whenStable();
    root.querySelector('form')?.requestSubmit();
    const trip = () => store.tasks().find((task) => task.title === 'Review the fleet reports');
    await vi.waitFor(() =>
      expect(trip()).toMatchObject({
        type: 'trip',
        status: 'pending-approval',
        dueDate: FUTURE_DAY,
        dueTime: null,
        location: null,
      }),
    );
    fixture.destroy();

    const edit = await renderEdit(trip()!.id);
    const field = (selector: string) => {
      const found = edit.root.querySelector<HTMLInputElement>(selector);
      if (!found) throw new Error(`No ${selector}`);
      return found;
    };
    for (const [selector, value] of [
      ['#task-time', '10:30'],
      ['#task-location', 'Egyco head office'],
    ]) {
      field(selector).value = value;
      field(selector).dispatchEvent(new Event('input'));
    }
    await edit.fixture.whenStable();
    edit.root.querySelector('form')?.requestSubmit();
    await vi.waitFor(() =>
      expect(trip()).toMatchObject({
        dueDate: FUTURE_DAY,
        dueTime: '10:30',
        location: 'Egyco head office',
      }),
    );
  });

  it('offers a Manager’s trip to the project’s Tech Support', async () => {
    await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    const choose = async (selector: string, value: string) => {
      const select = root.querySelector<HTMLSelectElement>(selector);
      if (!select) throw new Error(`No ${selector}`);
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    };
    await choose('#task-project', 'p-tokyo-marine'); // Blal and Ahmed Nasser
    await choose('#task-type', 'trip');
    expect(offeredPeople(root, 'task-people')).toEqual(['u-nasser', 'u-blal']);
  });

  it('leaves the estimate to the Admin when Tech Support creates a task', async () => {
    await signInAndLoad('u-blal');
    const { root } = await render();
    expect(root.querySelector('#task-estimate')).toBeNull();
  });
  it('stars the required fields, leaves the optional ones to editing, and says what is missing', async () => {
    const store = await signInAndLoad('u-islam');
    const edit = await renderEdit(openTask(store).id);
    const tags = edit.root.querySelector(`label[for="task-tags"]`);
    expect(tags?.textContent).toContain('(optional)');
    expect(tags?.classList.contains('required')).toBe(false);
    edit.fixture.destroy();

    const { fixture, root } = await render();
    const label = (id: string) => root.querySelector<HTMLLabelElement>(`label[for="${id}"]`);

    for (const id of [
      'task-project',
      'task-type',
      'task-priority',
      'task-title',
      'task-description',
    ]) {
      expect(label(id)?.classList.contains('required')).toBe(true);
    }
    // Nothing optional while adding.
    for (const selector of OPTIONAL_ON_EDIT) expect(root.querySelector(selector)).toBeNull();
    expect(root.querySelector('#task-due')).toBeNull(); // not a trip
    expect(root.querySelector('.field-optional')).toBeNull();

    const title = root.querySelector<HTMLInputElement>('#task-title');
    expect(title?.getAttribute('aria-invalid')).toBeNull();
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(title?.getAttribute('aria-invalid')).toBe('true');
    expect(title?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'This field is required.',
    );
  });

  it('saves and empties the form for the next task, keeping the project', async () => {
    const store = await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    const set = (selector: string, value: string, event = 'input') => {
      const field = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
      if (!field) throw new Error(`No ${selector}`);
      field.value = value;
      field.dispatchEvent(new Event(event));
    };

    set('#task-project', 'p-forwarding-unifreight', 'change'); // only Marawan, picked already
    await fixture.whenStable();
    set('#task-title', 'Add the port codes list');
    set('#task-description', 'The client sent the new port codes.');
    await fixture.whenStable();
    findButton(root, 'Save & add another').click();

    await vi.waitFor(() =>
      expect(store.tasks().find((task) => task.title === 'Add the port codes list')).toBeTruthy(),
    );
    await fixture.whenStable();
    expect(root.querySelector<HTMLInputElement>('#task-title')?.value).toBe('');
    expect(root.querySelector<HTMLTextAreaElement>('#task-description')?.value).toBe('');
    expect(root.querySelector<HTMLSelectElement>('#task-project')?.value).toBe(
      'p-forwarding-unifreight',
    );
    expect(root.querySelector('[role="status"]')?.textContent).toContain('was added');
    // A fresh form: nothing is shown as missing yet.
    expect(root.querySelector('#task-title')?.getAttribute('aria-invalid')).toBeNull();
  });

  it('offers Save & add another only on a new task', async () => {
    const store = await signInAndLoad('u-islam');
    const { root } = await render();
    expect(() => findButton(root, 'Save & add another')).not.toThrow();

    const fixture = TestBed.createComponent(TaskFormPage);
    fixture.componentRef.setInput('id', store.tasks()[0].id);
    await fixture.whenStable();
    const edit = fixture.nativeElement as HTMLElement;
    expect(() => findButton(edit, 'Save & add another')).toThrow();
  });

  it('doesn’t offer a repeat when editing a subtask', async () => {
    const store = await signInAndLoad('u-islam');
    const parent = store
      .tasks()
      .find(
        (task) =>
          task.status === 'in-progress' &&
          task.parentId === null &&
          store.doneBy(task.type) === 'engineer' &&
          store.assigneeChoices(task).team.length > 0,
      );
    if (!parent) throw new Error('No task to split');
    await store.addSubtasks(parent.id, [
      {
        title: 'Check the import',
        description: '',
        assigneeIds: [store.assigneeChoices(parent).team[0].id],
        estimateMinutes: null,
        dueDate: null,
      },
    ]);
    const subtask = store.tasks().find((task) => task.parentId === parent.id);
    if (!subtask) throw new Error('No subtask');

    const fixture = TestBed.createComponent(TaskFormPage);
    fixture.componentRef.setInput('id', subtask.id);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#task-recurrence')).toBeNull();
    expect(root.querySelector('#task-title')).not.toBeNull();

    const other = TestBed.createComponent(TaskFormPage);
    other.componentRef.setInput('id', parent.id);
    await other.whenStable();
    expect((other.nativeElement as HTMLElement).querySelector('#task-recurrence')).not.toBeNull();
  });
  it('refuses a start date after the due date when editing, under the start date', async () => {
    const store = await signInAndLoad('u-islam');
    expect((await render()).root.querySelector('#task-start')).toBeNull(); // not while adding
    const { fixture, root } = await renderEdit(openTask(store).id);
    const set = (selector: string, value: string) => {
      const field = root.querySelector<HTMLInputElement>(selector);
      if (!field) throw new Error(`No ${selector}`);
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };
    set('#task-start', toDateKey(addDays(new Date(), 40)));
    set('#task-due', FUTURE_DAY);
    await fixture.whenStable();
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();

    const start = root.querySelector('#task-start');
    expect(start?.getAttribute('aria-invalid')).toBe('true');
    expect(start?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'start date',
    );
  });

  it('offers the chosen project’s phases when editing', async () => {
    const store = await signInAndLoad('u-islam');
    const project = store.activeProjects().find((item) => item.phases.length > 0);
    if (!project) throw new Error('No project with phases in the demo data');
    const adding = await render();
    adding.root.querySelector<HTMLSelectElement>('#task-project')!.value = project.id;
    adding.root.querySelector('#task-project')!.dispatchEvent(new Event('change'));
    await adding.fixture.whenStable();
    expect(adding.root.querySelector('#task-phase')).toBeNull(); // not while adding
    adding.fixture.destroy();

    const { fixture, root } = await renderEdit(openTask(store).id);

    const select = root.querySelector<HTMLSelectElement>('#task-project');
    if (!select) throw new Error('No project select');
    select.value = project.id;
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    const options = [...(root.querySelector('#task-phase')?.querySelectorAll('option') ?? [])]
      .map((option) => option.value)
      .filter(Boolean);
    expect(options).toEqual(project.phases);
  });
});
