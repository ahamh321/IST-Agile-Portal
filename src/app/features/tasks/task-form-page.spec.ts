import { TestBed } from '@angular/core/testing';
import { I18n } from '../../core/i18n/i18n';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { TaskFormPage } from './task-form-page';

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

    expect(root.querySelector<HTMLSelectElement>('#task-engineer')?.value).toBe(done.assigneeId);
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
    set('#task-engineer', 'u-elgabry', 'change');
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
        assigneeId: 'u-elgabry',
        estimateMinutes: 360,
      }),
    );
  });

  it('offers a Manager only the chosen project’s engineers, and picks the only one', async () => {
    await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    const project = root.querySelector<HTMLSelectElement>('#task-project');
    const engineer = () => root.querySelector<HTMLSelectElement>('#task-engineer');
    const engineers = () =>
      [...root.querySelectorAll<HTMLOptionElement>('#task-engineer option')]
        .map((item) => item.value)
        .filter(Boolean);
    if (!project) throw new Error('No project field');

    // Nobody until a project is chosen.
    expect(engineers()).toEqual([]);
    expect(engineer()?.textContent).toContain('Choose the project first');

    project.value = 'p-tokyo-marine'; // Karim and Ahmed El-Gabry
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(engineers()).toEqual(['u-elgabry', 'u-karim']);
    expect(engineer()?.value).toBe('');
    expect(root.querySelector('#task-engineer optgroup')).toBeNull();

    project.value = 'p-forwarding-unifreight'; // only Marawan
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(engineers()).toEqual(['u-marawan']);
    expect(engineer()?.value).toBe('u-marawan');
  });

  it('lets the Admin also choose engineers from outside the project’s team', async () => {
    await signInAndLoad('u-admin');
    const { fixture, root } = await render();
    const project = root.querySelector<HTMLSelectElement>('#task-project');
    if (!project) throw new Error('No project field');
    project.value = 'p-forwarding-unifreight';
    project.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    const groups = [...root.querySelectorAll('#task-engineer optgroup')].map((group) => ({
      label: group.getAttribute('label'),
      engineers: [...group.querySelectorAll('option')].map((option) => option.value),
    }));
    expect(groups).toEqual([
      { label: 'ForwardingUniFreight team', engineers: ['u-marawan'] },
      { label: 'Not on the team (Admin only)', engineers: ['u-elgabry', 'u-karim'] },
    ]);
  });

  it('narrows the projects to the chosen main client, and shows what a project is', async () => {
    await signInAndLoad('u-blal');
    const { fixture, root } = await render();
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
    await signInAndLoad('u-blal');
    const { root } = await render();
    const order = [
      '#task-main-client',
      '#task-project',
      '#task-type',
      '#task-priority',
      '#task-due',
      '#task-title',
      '#task-description',
    ];
    const fields = [...root.querySelectorAll('input, select, textarea')].map(
      (field) => `#${field.id}`,
    );
    expect(fields.filter((id) => order.includes(id))).toEqual(order);
  });

  it('gives a trip a day, a time and a place, and needs the day', async () => {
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
    expect(root.querySelector('#task-time')).not.toBeNull();
    expect(root.querySelector('#task-location')).not.toBeNull();
    set('#task-project', 'p-fleet-egyco', 'change');
    set('#task-title', 'Review the fleet reports');
    set('#task-description', 'Walk through the reports with their operations team.');
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(root.textContent).toContain('Please choose the date.');

    set('#task-due', '2026-12-01');
    set('#task-time', '10:30');
    set('#task-location', 'Egyco head office');
    await fixture.whenStable();
    root.querySelector('form')?.requestSubmit();
    await vi.waitFor(() =>
      expect(store.tasks().find((task) => task.title === 'Review the fleet reports')).toMatchObject(
        {
          type: 'trip',
          status: 'pending-approval',
          dueDate: '2026-12-01',
          dueTime: '10:30',
          location: 'Egyco head office',
        },
      ),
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
    const people = [...root.querySelectorAll<HTMLOptionElement>('#task-engineer option')]
      .map((option) => option.value)
      .filter(Boolean);
    expect(people).toEqual(['u-nasser', 'u-blal']);
  });

  it('leaves the estimate to the Admin when Tech Support creates a task', async () => {
    await signInAndLoad('u-blal');
    const { root } = await render();
    expect(root.querySelector('#task-estimate')).toBeNull();
  });
});
