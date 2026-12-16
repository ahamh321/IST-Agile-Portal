import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import {
  CLIENT_DETAILS,
  PROJECT_DETAILS,
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TaskPeek } from '../tasks/task-peek';
import { MasterDataPage } from './master-data-page';
import { DEFAULT_WORK_SCHEDULE } from '../../core/time-tracking';
import { PERMISSIONS, isLocked } from '../../core/permissions';

describe('MasterDataPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [MasterDataPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  /** Opens a tab as Islam Tarek (a Manager) unless told otherwise; `query` is the URL's query. */
  async function render(section: string, userId = 'u-islam', query: Record<string, string> = {}) {
    const store = await signInAndLoad(userId);
    const fixture = TestBed.createComponent(MasterDataPage);
    fixture.componentRef.setInput('section', section);
    for (const [name, value] of Object.entries(query)) fixture.componentRef.setInput(name, value);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    /**
     * Waits for the change to reach the store, then for the page to show it. Adding someone or
     * resetting a password hashes it (600,000 PBKDF2 rounds), which takes over a second when the
     * whole suite runs at once, so this waits longer than vi.waitFor's 1 s default.
     */
    const settle = async (check: () => void) => {
      await vi.waitFor(check, { timeout: 10_000 });
      await fixture.whenStable();
    };
    const click = async (button: HTMLElement | null) => {
      if (!button) throw new Error('No such button');
      button.click();
      await fixture.whenStable();
    };
    const choose = async (selector: string, value: string) => {
      const select = root.querySelector<HTMLSelectElement>(selector);
      if (!select) throw new Error(`No ${selector}`);
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    };
    return { store, fixture, root, settle, click, choose };
  }

  it("opens an item's edit form from the Edit button on its page (?edit=), then drops it", async () => {
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: '**', children: [] }]);
    await router.navigateByUrl('/master-data/people?edit=u-karim');
    const { root, fixture } = await render('people');
    await vi.waitFor(() => {
      const name = root.querySelector<HTMLInputElement>('#person-name');
      expect(name?.value).toBe('Karim Ehab');
    });
    await fixture.whenStable();
    await vi.waitFor(() => expect(router.url).toBe('/master-data/people'));
  });

  function type(root: HTMLElement, selector: string, value: string): void {
    const input = root.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`No ${selector}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function tick(root: HTMLElement, selector: string, checked: boolean): void {
    const box = root.querySelector<HTMLInputElement>(selector);
    if (!box) throw new Error(`No ${selector}`);
    box.checked = checked;
    box.dispatchEvent(new Event('change'));
  }

  /** Fills in a main client's required contact details. */
  function fillClient(root: HTMLElement): void {
    type(root, '#client-email', CLIENT_DETAILS.email);
    type(root, '#client-phone', CLIENT_DETAILS.phone);
    type(root, '#client-address', CLIENT_DETAILS.address);
    type(root, '#client-contact-name', CLIENT_DETAILS.contactName);
    type(root, '#client-contact-phone', CLIENT_DETAILS.contactPhone);
    type(root, '#client-contact-email', CLIENT_DETAILS.contactEmail);
  }

  /** Fills in a new project's required description and start date. */
  function fillProject(root: HTMLElement): void {
    type(root, '#project-description', PROJECT_DETAILS.description);
    type(root, '#project-start', PROJECT_DETAILS.startDate);
  }

  const PHONE = '+20 100 123 4567';

  const editButton = (root: HTMLElement, name: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${name}"]`);
  const submit = (root: HTMLElement) => root.querySelector('form')?.requestSubmit();
  /** The list's rows (main clients and products list their projects inside their rows). */
  const rows = (root: HTMLElement) => [...root.querySelectorAll('ul.card > li')];
  const options = (root: HTMLElement, selector: string) =>
    [...root.querySelectorAll<HTMLOptionElement>(`${selector} option`)].map((item) => item.value);

  it('has a tab for each kind of master data, with their counts', async () => {
    const { store, root } = await render('clients');
    const tabs = [...root.querySelectorAll('nav a')].map((tab) =>
      tab.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(tabs).toEqual([
      `People ${store.users().length}`,
      `Projects ${store.projects().length}`,
      `Products ${store.products().length}`,
      `Main clients ${store.clients().length}`,
      `Project lists ${store.projectLookups().length}`,
      `Task types ${store.taskTypes().length}`,
      `Priorities ${store.priorities().length}`,
      'Roles & permissions',
      'Settings',
    ]);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toContain('Main clients');
    expect(rows(root)).toHaveLength(store.clients().length);
  });

  it('adds a task type with a color, and gives it its Arabic name when editing', async () => {
    const { store, root, settle, click } = await render('types');
    expect(rows(root)).toHaveLength(store.taskTypes().length);
    const training = () => store.taskTypes().find((item) => item.name === 'Training');

    await click(findButton(root, 'Add task type'));
    expect(root.querySelector('#label-name-ar')).toBeNull(); // optional: asked when editing
    type(root, '#label-name', 'Training');
    tick(root, 'input[name="label-color"][value="pink"]', true);
    submit(root);

    await settle(() => expect(training()).toMatchObject({ color: 'pink', active: true }));
    expect(root.textContent).toContain('Task type Training was added.');

    await click(editButton(root, 'Training'));
    type(root, '#label-name-ar', 'تدريب');
    submit(root);
    await settle(() =>
      expect(training()).toMatchObject({ nameAr: 'تدريب', color: 'pink', active: true }),
    );
    // Bug is used by tasks: no delete, but it can be archived.
    await click(editButton(root, 'Bug'));
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('Tasks use this type, so it can’t be deleted.');
  });

  it('orders priorities most urgent first, and keeps the default one active', async () => {
    const { store, root, settle, click } = await render('priorities');
    const names = () => rows(root).map((row) => row.textContent ?? '');
    expect(names()[0]).toContain('Critical');
    expect(names()[2]).toContain('Default'); // Medium

    await click(root.querySelector<HTMLButtonElement>('button[aria-label^="Move Low up"]'));
    await settle(() => expect(store.priority('low')?.level).toBe(2));
    expect(store.priority('medium')?.level).toBe(1);

    await click(editButton(root, 'Medium'));
    expect(root.querySelector<HTMLInputElement>('#label-archived')?.disabled).toBe(true);
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('This is the default for new tasks.');
  });

  it('saves the defaults for new tasks', async () => {
    const { store, fixture, root } = await render('settings');
    type(root, '#settings-estimate', '6');
    const priority = root.querySelector<HTMLSelectElement>('#settings-priority');
    if (!priority) throw new Error('No default priority field');
    priority.value = 'high';
    priority.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    submit(root);

    await vi.waitFor(() =>
      expect(store.settings()).toEqual({
        defaultEstimateMinutes: 360,
        defaultPriorityId: 'high',
        // The working hours were left as they were.
        workSchedule: DEFAULT_WORK_SCHEDULE,
      }),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Settings saved.');
  });

  it('lets a Manager add an engineer', async () => {
    const { store, root, settle, click } = await render('people');
    expect(rows(root)).toHaveLength(store.users().length);

    await click(findButton(root, 'Add person'));
    type(root, '#person-name', 'New Engineer');
    type(root, '#person-email', 'new.engineer@ist.example');
    type(root, '#person-phone', PHONE);
    submit(root);

    await settle(() =>
      expect(store.engineers().map((user) => user.email)).toContain('new.engineer@ist.example'),
    );
    expect(root.textContent).toContain('New Engineer was added. Their password is 123456.');
  });

  it('gives a person a job title, chosen from the suggestions or typed', async () => {
    const { store, root, settle, click } = await render('people');

    await click(editButton(root, 'Karim Ehab'));
    const box = root.querySelector<HTMLInputElement>('#person-job-title');
    const suggestions = options(root, `#${box?.getAttribute('list')}`);
    expect(suggestions).toContain('CTO');
    expect(suggestions).toContain('Software Engineer');
    expect(suggestions).toContain('AI Engineer');
    expect(suggestions).toContain('Finance Manager');

    type(root, '#person-job-title', '  Senior Integration Engineer ');
    submit(root);
    await settle(() => expect(store.user('u-karim')?.jobTitle).toBe('Senior Integration Engineer'));
    expect(editButton(root, 'Karim Ehab')?.closest('li')?.textContent).toContain(
      'Senior Integration Engineer',
    );

    // Emptied: no job title.
    await click(editButton(root, 'Karim Ehab'));
    expect(root.querySelector<HTMLInputElement>('#person-job-title')?.value).toBe(
      'Senior Integration Engineer',
    );
    type(root, '#person-job-title', '');
    submit(root);
    await settle(() => expect(store.user('u-karim')?.jobTitle).toBeNull());
  });

  it('deactivates people with tasks instead of deleting them', async () => {
    const { store, root, settle, click } = await render('people');

    // Karim has active tasks: no delete, no role change, and he stays active for now.
    await click(editButton(root, 'Karim Ehab'));
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('People with tasks can’t be deleted.');
    // With history, the role stays.
    expect(options(root, '#person-role')).toEqual(['engineer']);
    expect(root.querySelector<HTMLSelectElement>('#person-role')?.disabled).toBe(true);
    expect(root.textContent).toContain('The role can’t change once the person has tasks.');
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.textContent).toContain('Reassign them before deactivating.');
    await click(findButton(root, 'Cancel'));

    // Blal (Tech Support) goes on trips (one shared with Nasser), so stays active until they're reassigned too.
    await click(editButton(root, 'Blal Eid'));
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.textContent).toContain('Reassign them before deactivating.');
    await click(findButton(root, 'Cancel'));

    // Someone with nothing assigned can be deactivated.
    const leaving = await store.createUser({
      name: 'Sara Leaving',
      email: 'sara@ist.example',
      role: 'tech-support',
      phone: PHONE,
    });
    await settle(() => expect(editButton(root, 'Sara Leaving')).not.toBeNull());
    await click(editButton(root, 'Sara Leaving'));
    tick(root, '#person-active', false);
    submit(root);
    await settle(() => expect(store.user(leaving.id)?.active).toBe(false));
    const row = editButton(root, 'Sara Leaving')?.closest('li');
    expect(row?.textContent).toContain('Inactive');
    expect(store.activeUsers().some((user) => user.id === leaving.id)).toBe(false);
  });

  it('shows a reset password once, in its own popup, with a Copy button', async () => {
    const { root, settle, click } = await render('people');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      await click(editButton(root, 'Karim Ehab'));
      await click(findButton(root, 'Reset password'));
      await settle(() => expect(root.textContent).toContain('Password reset for Karim Ehab'));

      const shown = root.querySelector('[data-temporary-password]')?.textContent?.trim() ?? '';
      expect(shown).toMatch(/^[A-Za-z][A-Za-z0-9]{10}[2-9]$/);
      expect(root.textContent).toContain('It’s shown only this once');

      await click(findButton(root, 'Copy'));
      await settle(() => expect(findButton(root, 'Copied')).toBeTruthy());
      expect(writeText).toHaveBeenCalledWith(shown);

      await click(findButton(root, 'Done'));
      expect(root.querySelector('[data-temporary-password]')).toBeNull();
    } finally {
      vi.restoreAllMocks();
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('keeps your own account active, in its role', async () => {
    const { root, click } = await render('people');
    await click(editButton(root, 'Islam Tarek'));
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.querySelector('#person-role')).toBeNull(); // shown as text: Manager
    expect(root.textContent).toContain('Manager');
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('You can’t delete your own account.');
  });

  it('leaves the Managers and Admin accounts to Admins, who may make another Admin', async () => {
    const manager = await render('people');
    const adminRow = rows(manager.root).find((row) => row.textContent?.includes('admin@'));
    expect(adminRow?.textContent).toContain('Only Admins change Admin accounts.');
    expect(editButton(manager.root, 'Admin')).toBeNull();
    await manager.click(findButton(manager.root, 'Add person'));
    // A Manager gives only roles that don't manage tasks or master data.
    expect(options(manager.root, '#person-role')).toEqual([
      'tech-support',
      'engineer',
      'qa-engineer',
    ]);
    manager.fixture.destroy();

    const admin = await render('people', 'u-admin');
    expect(editButton(admin.root, 'Islam Tarek')).not.toBeNull();
    await admin.click(findButton(admin.root, 'Add person'));
    expect(options(admin.root, '#person-role')).toEqual([
      'tech-support',
      'engineer',
      'manager',
      'admin',
      'qa-engineer',
    ]);
    await admin.click(findButton(admin.root, 'Cancel'));
    // The Admin's own account can't be deleted.
    await admin.click(editButton(admin.root, 'Admin'));
    expect(findButton(admin.root, 'Delete').disabled).toBe(true);
  });

  it('keeps the original Admin account an active Admin, even for another Admin', async () => {
    const first = await render('people', 'u-admin');
    const second = await first.store.createUser({
      name: 'Second Admin',
      email: 'second.admin@ist.example',
      role: 'admin',
      phone: PHONE,
    });
    first.fixture.destroy();

    const { root, click } = await render('people', second.id);
    await click(editButton(root, 'Admin'));
    expect(root.querySelector('#person-role')).toBeNull(); // shown as text: Admin
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('The original Admin account is the one to fall back on');
  });

  it('adds a project, then makes it a product for a company, its name following the choices', async () => {
    const { store, fixture, root, settle, click, choose } = await render('projects');
    const named = (name: string) => store.projects().find((project) => project.name === name);
    const name = () => root.querySelector<HTMLInputElement>('#project-name')?.value;

    // Adding asks only for the name, description and start date.
    await click(findButton(root, 'Add project'));
    for (const id of ['#project-product', '#project-client', '#project-parent', '#project-end']) {
      expect(root.querySelector(id)).toBeNull();
    }
    type(root, '#project-name', 'YardNile');
    fillProject(root);
    submit(root);
    await settle(() => expect(named('YardNile')).toBeTruthy());
    expect(root.textContent).toContain('Project YardNile was added.');
    expect(editButton(root, 'YardNile')?.closest('li')?.textContent).toContain('No team yet');

    // A company with one project needs no main client; a typed name stays as it is.
    await click(editButton(root, 'YardNile'));
    await choose('#project-product', 'pr-yard');
    expect(name()).toBe('YardNile');
    submit(root);
    await settle(() => expect(named('YardNile')).toMatchObject({ productId: 'pr-yard' }));
    expect(named('YardNile')?.clientId).toBeNull();

    // Emptied, the name follows the product and then the company.
    await click(findButton(root, 'Add project'));
    type(root, '#project-name', 'Draft');
    fillProject(root);
    submit(root);
    await settle(() => expect(named('Draft')).toBeTruthy());
    await click(editButton(root, 'Draft'));
    type(root, '#project-name', '');
    await fixture.whenStable();
    await choose('#project-product', 'pr-shipping');
    expect(name()).toBe('Shipping');
    await choose('#project-client', 'c-egyco');
    expect(name()).toBe('ShippingEgyco');
    submit(root);
    await settle(() =>
      expect(named('ShippingEgyco')).toMatchObject({
        productId: 'pr-shipping',
        clientId: 'c-egyco',
      }),
    );

    // Unused, so it can be deleted.
    await click(editButton(root, 'YardNile'));
    await click(findButton(root, 'Delete'));
    expect(root.textContent).toContain('Delete YardNile?');
    await click(findButton(root, 'Delete'));
    await settle(() => expect(named('YardNile')).toBeUndefined());
    expect(root.textContent).toContain('YardNile was deleted.');

    // FleetEagleTrans has tasks: it can't be deleted, only archived.
    await click(editButton(root, 'FleetEagleTrans'));
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('Tasks use this project, so it can’t be deleted.');
    tick(root, '#project-archived', true);
    submit(root);
    await settle(() => expect(named('FleetEagleTrans')?.active).toBe(false));
    expect(editButton(root, 'FleetEagleTrans')?.closest('li')?.textContent).toContain('Archived');
  });

  it('sets a project’s team, and shows it on the project’s row', async () => {
    const { store, root, settle, click } = await render('projects');
    const member = (name: string) => {
      const label = [...root.querySelectorAll('fieldset label')].find((item) =>
        item.textContent?.includes(name),
      );
      const box = label?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (!box) throw new Error(`No team checkbox for ${name}`);
      return box;
    };
    const set = (name: string, on: boolean) => {
      const box = member(name);
      box.checked = on;
      box.dispatchEvent(new Event('change'));
    };

    // ForwardingClearance: Ahmed Nasser and Karim Ehab.
    await click(editButton(root, 'ForwardingClearance'));
    expect(member('Ahmed Nasser').checked).toBe(true);
    expect(member('Karim Ehab').checked).toBe(true);
    expect(member('Blal Eid').checked).toBe(false);
    set('Blal Eid', true);
    set('Karim Ehab', false);
    set('Ahmed El-Gabry', true);
    submit(root);

    await settle(() =>
      expect([...(store.project('p-forwarding-clearance')?.memberIds ?? [])].sort()).toEqual([
        'u-blal',
        'u-elgabry',
        'u-nasser',
      ]),
    );
    const row = editButton(root, 'ForwardingClearance')?.closest('li')?.textContent ?? '';
    expect(row.replace(/\s+/g, ' ')).toContain('Tech Support: Ahmed Nasser and Blal Eid');
    expect(row.replace(/\s+/g, ' ')).toContain('Software Engineer: Ahmed El-Gabry');
  });

  it('lists everyone active in the team picker, grouped under their role', async () => {
    const { store, root, settle, click } = await render('projects');
    await click(editButton(root, 'ForwardingClearance'));
    const fieldset = [...root.querySelectorAll('fieldset')].find((item) =>
      item.querySelector('input[aria-label="Select all: Team"]'),
    )!;
    // The groups' headings, in order: the built-in roles first, then the others by name.
    const groups = [...fieldset.querySelectorAll('p.font-semibold')].map((heading) =>
      heading.textContent!.trim(),
    );
    const roleNames = store.groupByRole(store.activeUsers()).map((group) => group.name);
    expect(groups).toEqual(roleNames);
    expect(groups.slice(0, 4)).toEqual(['Tech Support', 'Software Engineer', 'Manager', 'Admin']);

    // A Manager can be ticked, and is saved on the team.
    const managerBox = [...fieldset.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('Islam Tarek'))
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(managerBox).toBeDefined();
    managerBox!.checked = true;
    managerBox!.dispatchEvent(new Event('change'));
    submit(root);
    await settle(() =>
      expect(store.project('p-forwarding-clearance')?.memberIds).toContain('u-islam'),
    );
    const row = editButton(root, 'ForwardingClearance')?.closest('li')?.textContent ?? '';
    expect(row.replace(/\s+/g, ' ')).toContain('Manager: Islam Tarek');
  });

  /** The "Select all" box with this accessible name. */
  const selectAllBox = (root: HTMLElement, name: string) => {
    const box = root.querySelector<HTMLInputElement>(`input[aria-label="Select all: ${name}"]`);
    if (!box) throw new Error(`No "Select all: ${name}"`);
    return box;
  };

  it('selects a whole group of the team at once, and clears it again', async () => {
    const { store, fixture, root, settle, click } = await render('projects');
    const engineers = store
      .users()
      .filter((user) => user.active && user.role === 'engineer')
      .map((user) => user.id);

    // ForwardingClearance: Ahmed Nasser (Tech Support) and Karim Ehab (engineer).
    await click(editButton(root, 'ForwardingClearance'));
    expect(selectAllBox(root, 'Software Engineer').indeterminate).toBe(true);
    selectAllBox(root, 'Software Engineer').click();
    await fixture.whenStable();
    expect(selectAllBox(root, 'Software Engineer').checked).toBe(true);
    submit(root);
    await settle(() =>
      expect([...(store.project('p-forwarding-clearance')?.memberIds ?? [])].sort()).toEqual(
        ['u-nasser', ...engineers].sort(),
      ),
    );

    // The whole team's box clears both groups.
    await click(editButton(root, 'ForwardingClearance'));
    const team = selectAllBox(root, 'Team');
    expect(team.indeterminate).toBe(true); // Blal Eid isn't on it
    team.click(); // selects everyone
    await fixture.whenStable();
    expect(selectAllBox(root, 'Team').checked).toBe(true);
    selectAllBox(root, 'Team').click(); // then nobody
    await fixture.whenStable();
    submit(root);
    await settle(() => expect(store.project('p-forwarding-clearance')?.memberIds).toEqual([]));
  });

  it('puts a person on several project teams from their form, and takes them off', async () => {
    const { store, fixture, root, settle, click, choose } = await render('people');
    const active = store
      .projects()
      .filter((project) => project.active)
      .map((project) => project.id);
    const adhamOn = () =>
      store
        .projects()
        .filter((project) => project.memberIds.includes('u-adham'))
        .map((project) => project.id);
    expect(adhamOn()).toEqual([]);

    // Adding someone doesn't ask: the projects are an optional detail, set when editing.
    await click(findButton(root, 'Add person'));
    expect(root.querySelector('input[aria-label="Select all: Projects"]')).toBeNull();
    await click(findButton(root, 'Cancel'));

    await click(editButton(root, 'Adham Hegazy'));
    selectAllBox(root, 'Projects').click();
    await fixture.whenStable();
    submit(root);
    await settle(() => expect(adhamOn().sort()).toEqual([...active].sort()));
    const joined = store.project(active[0])?.memberJoinedOn['u-adham'];
    expect(joined).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Unticking one project takes them off its team only.
    await click(editButton(root, 'Adham Hegazy'));
    const first = store.project(active[0])!;
    const label = [...root.querySelectorAll('fieldset label')].find(
      (item) => item.textContent?.trim().startsWith(first.name) ?? false,
    );
    tick(label as HTMLElement, 'input[type="checkbox"]', false);
    await fixture.whenStable();
    expect(selectAllBox(root, 'Projects').indeterminate).toBe(true);
    submit(root);
    await settle(() => expect(adhamOn()).not.toContain(first.id));
    expect(adhamOn()).toHaveLength(active.length - 1);

    // A new role takes them off every team, so the list waits until it's saved.
    await click(editButton(root, 'Adham Hegazy'));
    await choose('#person-role', 'tech-support');
    expect(root.querySelector('input[aria-label="Select all: Projects"]')).toBeNull();
    expect(root.textContent).toContain('Save the role first');
  });

  it('shows each person’s projects, and who isn’t on any team yet', async () => {
    const { store, fixture, root } = await render('people');
    const row = (name: string) =>
      editButton(root, name)?.closest('li')?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(row('Karim Ehab')).toContain('Projects:');
    for (const project of store.projectsOf('u-karim')) {
      expect(row('Karim Ehab')).toContain(project.name);
    }
    expect(row('Islam Tarek')).not.toContain('Projects:'); // Managers aren't on teams

    await store.createUser({
      name: 'New Engineer',
      email: 'new@ist.example',
      role: 'engineer',
      phone: PHONE,
    });
    await fixture.whenStable();
    expect(row('New Engineer')).toContain('Not on any project’s team yet.');
  });

  it('lists projects newest first, and people in one section per role, A to Z', async () => {
    const projects = await render('projects');
    const projectNames = rows(projects.root).map((row) =>
      row.querySelector('span')?.textContent?.trim(),
    );
    const starts = projectNames.map(
      (name) => projects.store.projects().find((project) => project.name === name)?.startDate ?? '',
    );
    expect(starts).toEqual([...starts].sort().reverse());
    projects.fixture.destroy();

    const people = await render('people');
    const roleOf = (id: string) => people.store.roleName(people.store.user(id)!);
    const expected = [...people.store.users()].sort(
      (a, b) =>
        roleOf(a.id).localeCompare(roleOf(b.id), 'en') || a.name.localeCompare(b.name, 'en'),
    );
    const sections = [...people.root.querySelectorAll('section')].filter((section) =>
      section.querySelector(':scope > h3.section-label'),
    );
    const headings = sections.map((section) =>
      section.querySelector('h3')!.textContent!.split('·')[0].trim(),
    );
    expect(headings).toEqual([...new Set(expected.map((user) => roleOf(user.id)))]);
    const listed = sections.flatMap((section) =>
      [...section.querySelectorAll(':scope > ul > li')].map((item) => item.textContent ?? ''),
    );
    expect(listed).toHaveLength(expected.length);
    expected.forEach((user, index) => expect(listed[index]).toContain(user.name));
  });

  it('filters the projects by main client and product', async () => {
    const { store, root, choose } = await render('projects', 'u-islam', {
      client: 'c-eagle-trans',
    });
    const names = () => rows(root).map((row) => row.querySelector('span')?.textContent?.trim());
    expect([...names()].sort()).toEqual([
      'FleetEagleTrans',
      'ForwardingEagleTrans',
      'ShippingEagleTrans',
    ]);
    expect(root.textContent).toContain(`Showing 3 of ${store.projects().length} projects`);

    await choose('#projects-client', 'none');
    expect(names()).toContain('TokyoMarine');
    expect(names()).not.toContain('FleetEgyco');
    await choose('#projects-product', 'pr-shipping');
    expect(names()).toEqual(['TokyoMarine']);

    await choose('#projects-client', '');
    await choose('#projects-product', '');
    expect(rows(root)).toHaveLength(store.projects().length);
  });

  it('opens a person’s page from their row, but not from the row’s own buttons', async () => {
    const { root, click } = await render('people');
    const peek = TestBed.inject(TaskPeek);
    const row = [...root.querySelectorAll<HTMLElement>('li.peek-card')].find((item) =>
      item.textContent?.includes('Marawan Ali'),
    );
    if (!row) throw new Error('No row for Marawan Ali');

    await click(row.querySelector<HTMLElement>('button'));
    expect(peek.current()).toBeNull();

    row.querySelector('app-avatar')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(peek.current()).toEqual({ kind: 'person', id: 'u-marawan' });
  });

  it('lists each main client’s projects, and keeps used ones from being deleted', async () => {
    const { root, click } = await render('clients');
    const eagle = rows(root).find((row) => row.textContent?.includes('Eagle Trans'));
    expect(eagle?.textContent).toContain('FleetEagleTrans');
    const link = eagle?.querySelector('a');
    expect(link?.textContent).toContain('3 projects');
    expect(link?.getAttribute('href')).toBe('/master-data/projects?client=c-eagle-trans');

    await click(editButton(root, 'Egyco'));
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('Projects use this main client');
  });

  it('adds and deletes a product, and keeps one that projects use', async () => {
    const { store, root, settle, click } = await render('products');
    expect(rows(root)).toHaveLength(store.products().length);

    await click(findButton(root, 'Add product'));
    type(root, '#item-name', 'Warehouse');
    submit(root);
    await settle(() =>
      expect(store.products().some((item) => item.name === 'Warehouse')).toBe(true),
    );
    expect(root.textContent).toContain('Product Warehouse was added.');

    await click(editButton(root, 'Warehouse'));
    await click(findButton(root, 'Delete'));
    await click(findButton(root, 'Delete'));
    await settle(() =>
      expect(store.products().some((item) => item.name === 'Warehouse')).toBe(false),
    );

    await click(editButton(root, 'Fleet'));
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('Projects use this product, so it can’t be deleted.');
  });

  it('shows the error when a name is already taken', async () => {
    const { fixture, root, click } = await render('clients');
    await click(findButton(root, 'Add main client'));
    type(root, '#item-name', 'egyco');
    fillClient(root);
    submit(root);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.textContent).toContain('There is already a main client called Egyco.');
    });
  });

  it('marks required and optional fields, and shows a missing name under its box', async () => {
    const { store, fixture, root, click } = await render('types');
    await click(findButton(root, 'Add task type'));

    const label = (id: string) => root.querySelector(`label[for="${id}"]`);
    expect(label('label-name')?.classList).toContain('required');
    expect(root.querySelector('#label-name')?.getAttribute('aria-required')).toBe('true');
    expect(root.querySelector('#label-name-ar')).toBeNull(); // optional: shown when editing
    expect(root.querySelector('.field-optional')).toBeNull();

    const before = store.taskTypes().length;
    submit(root);
    await fixture.whenStable();
    const name = root.querySelector('#label-name');
    expect(name?.getAttribute('aria-invalid')).toBe('true');
    expect(name?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'This field is required.',
    );
    expect(store.taskTypes()).toHaveLength(before); // nothing was sent

    // Typing clears it once the box is valid.
    type(root, '#label-name', 'Training');
    await fixture.whenStable();
    expect(root.querySelector('#label-name')?.getAttribute('aria-invalid')).toBeNull();
    await click(findButton(root, 'Cancel'));

    // Editing shows the optional Arabic name, marked as such.
    await click(editButton(root, 'Bug'));
    expect(label('label-name-ar')?.textContent).toContain('(optional)');
    expect(label('label-name-ar')?.classList).not.toContain('required');
  });

  it('adds several products in a row with Save & add another', async () => {
    const { store, fixture, root, settle, click } = await render('products');
    await click(findButton(root, 'Add product'));

    type(root, '#item-name', 'Warehouse');
    await fixture.whenStable(); // as after a real keystroke
    await click(findButton(root, 'Save & add another'));
    // Still open, emptied, saying what was added.
    await settle(() => {
      expect(store.products().some((item) => item.name === 'Warehouse')).toBe(true);
      expect(root.querySelector<HTMLInputElement>('#item-name')?.value).toBe('');
    });
    expect(root.textContent).toContain('Warehouse was added. You can add the next one now.');

    type(root, '#item-name', 'Customs');
    submit(root);
    await settle(() => expect(store.products().some((item) => item.name === 'Customs')).toBe(true));
    await fixture.whenStable();
    expect(root.querySelector('#item-name')).toBeNull(); // the plain Add closes the dialog
  });

  it('shows a taken project name under the name box', async () => {
    const { fixture, root, click } = await render('projects');
    await click(findButton(root, 'Add project'));
    type(root, '#project-name', 'fleeteagletrans');
    fillProject(root);
    submit(root);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      const name = root.querySelector('#project-name');
      expect(name?.getAttribute('aria-invalid')).toBe('true');
      expect(name?.parentElement?.querySelector('.field-error')?.textContent).toMatch(/already/i);
    });
  });

  it('refuses working hours that end before they start, without saving', async () => {
    const { store, fixture, root } = await render('settings');
    type(root, '#settings-work-start', '17:00');
    type(root, '#settings-work-end', '09:00');
    submit(root);
    await fixture.whenStable();

    const end = root.querySelector('#settings-work-end');
    expect(end?.getAttribute('aria-invalid')).toBe('true');
    expect(end?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'start time before the end time',
    );
    expect(store.settings().workSchedule).toEqual(DEFAULT_WORK_SCHEDULE);
    expect(root.textContent).not.toContain('Settings saved.');
  });

  it('asks for a main client’s contact details, and shows a bad email under its box', async () => {
    const { store, fixture, root, settle, click } = await render('clients');
    await click(findButton(root, 'Add main client'));
    const label = (id: string) => root.querySelector(`label[for="${id}"]`);
    for (const id of [
      'client-email',
      'client-phone',
      'client-address',
      'client-contact-name',
      'client-contact-phone',
      'client-contact-email',
    ]) {
      expect(label(id)?.classList).toContain('required');
    }
    expect(root.querySelector('#client-joined-on')).toBeNull(); // optional: shown when editing

    type(root, '#item-name', 'Nile Freight');
    fillClient(root);
    type(root, '#client-email', 'not-an-email');
    const before = store.clients().length;
    submit(root);
    await fixture.whenStable();
    const email = root.querySelector('#client-email');
    expect(email?.getAttribute('aria-invalid')).toBe('true');
    expect(email?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'Not a valid email address.',
    );
    expect(store.clients()).toHaveLength(before); // nothing was sent

    type(root, '#client-email', 'it@nilefreight.example');
    submit(root);
    await settle(() =>
      expect(store.clients().find((client) => client.name === 'Nile Freight')).toMatchObject({
        email: 'it@nilefreight.example',
        contactName: CLIENT_DETAILS.contactName,
      }),
    );
    expect(editButton(root, 'Nile Freight')?.closest('li')?.textContent).toContain(
      `Contact: ${CLIENT_DETAILS.contactName}`,
    );

    await click(editButton(root, 'Nile Freight'));
    expect(label('client-joined-on')?.textContent).toContain('(optional)');
  });

  it('keeps the project lists, refusing a name already in the same list', async () => {
    const { store, fixture, root, settle, click } = await render('project-lists');
    expect(root.textContent).toContain('Management levels');
    expect(root.textContent).toContain('Support levels');
    expect(root.textContent).toContain('Programmes');

    await click(findButton(root, 'Add support level'));
    type(root, '#lookup-name', 'Platinum');
    submit(root);
    await settle(() =>
      expect(store.lookups('support-level').map((item) => item.name)).toContain('Platinum'),
    );

    await click(findButton(root, 'Add support level'));
    type(root, '#lookup-name', 'platinum');
    submit(root);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      const name = root.querySelector('#lookup-name');
      expect(name?.getAttribute('aria-invalid')).toBe('true');
      expect(name?.parentElement?.querySelector('.field-error')?.textContent).toContain(
        'is already in this list',
      );
    });
  });

  it('makes a project a subproject, checking that it doesn’t end before it starts', async () => {
    const { store, fixture, root, settle, click, choose } = await render('projects');
    const added = () => store.projects().find((project) => project.name === 'FleetEagleTrans-Web');
    await click(findButton(root, 'Add project'));
    type(root, '#project-name', 'FleetEagleTrans-Web');
    type(root, '#project-description', 'The customer portal.');
    type(root, '#project-start', '2026-03-01');
    submit(root);
    await settle(() => expect(added()).toBeTruthy());

    // The parent and end date come when editing.
    await click(editButton(root, 'FleetEagleTrans-Web'));
    // Only main projects can be parents: the existing subproject isn't offered.
    const parents = options(root, '#project-parent');
    expect(parents).toContain('p-fleet-eagle-trans');
    expect(parents).not.toContain('p-fleet-eagle-trans-mobile');

    type(root, '#project-end', '2026-02-01');
    submit(root);
    await fixture.whenStable();
    const end = root.querySelector('#project-end');
    expect(end?.getAttribute('aria-invalid')).toBe('true');
    expect(end?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'The end date can’t be before the start date.',
    );

    type(root, '#project-end', '2026-09-30');
    await choose('#project-parent', 'p-fleet-eagle-trans');
    submit(root);
    await settle(() =>
      expect(added()).toMatchObject({
        parentId: 'p-fleet-eagle-trans',
        startDate: '2026-03-01',
        endDate: '2026-09-30',
        description: 'The customer portal.',
      }),
    );
    expect(editButton(root, 'FleetEagleTrans-Web')?.closest('li')?.textContent).toContain(
      'Subproject of FleetEagleTrans',
    );

    // A project with subprojects can't become one itself.
    await click(editButton(root, 'FleetEagleTrans'));
    expect(root.querySelector<HTMLSelectElement>('#project-parent')?.disabled).toBe(true);
    expect(root.textContent).toContain('This project has subprojects');
  });

  it('needs a person’s phone, and can give them a custom role', async () => {
    const { store, fixture, root, settle, click, choose } = await render('people');
    await click(findButton(root, 'Add person'));
    expect(root.querySelector('label[for="person-phone"]')?.classList).toContain('required');
    // The optional details wait for the edit form.
    expect(root.querySelector('#person-joined-on')).toBeNull();
    expect(root.querySelector('#person-job-title')).toBeNull();

    type(root, '#person-name', 'Nour Tester');
    type(root, '#person-email', 'nour.tester@ist.example');
    submit(root);
    await fixture.whenStable();
    const phone = root.querySelector('#person-phone');
    expect(phone?.getAttribute('aria-invalid')).toBe('true');
    expect(phone?.parentElement?.querySelector('.field-error')?.textContent).toContain(
      'This field is required.',
    );

    expect(options(root, '#person-role')).toContain('qa-engineer');
    type(root, '#person-phone', PHONE);
    await choose('#person-role', 'qa-engineer');
    submit(root);
    await settle(() =>
      expect(store.users().find((user) => user.email === 'nour.tester@ist.example')).toMatchObject({
        role: 'qa-engineer',
        phone: PHONE,
      }),
    );
    expect(editButton(root, 'Nour Tester')?.closest('li')?.textContent).toContain('QA Engineer');

    await click(editButton(root, 'Nour Tester'));
    expect(root.querySelector('label[for="person-joined-on"]')?.textContent).toContain(
      '(optional)',
    );
    expect(root.querySelector('#person-job-title')).not.toBeNull();
  });

  it('lets the Admin add a role, refusing a built-in role’s name', async () => {
    const { store, fixture, root, settle, click } = await render('roles', 'u-admin');
    await click(findButton(root, 'Add role'));
    // Only the names: no "acts as".
    expect(root.querySelector('#role-base')).toBeNull();
    type(root, '#role-name', 'engineer');
    submit(root);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      const name = root.querySelector('#role-name');
      expect(name?.getAttribute('aria-invalid')).toBe('true');
      expect(name?.parentElement?.querySelector('.field-error')?.textContent).toContain(
        'already exists',
      );
    });

    expect(root.querySelector('#role-name-ar')).toBeNull(); // optional: asked when editing
    type(root, '#role-name', 'Support Lead');
    await click(findButton(root, 'Save & add another'));
    const lead = () => store.roles().find((role) => role.name === 'Support Lead');
    await settle(() => expect(lead()).toMatchObject({ id: 'support-lead', active: true }));
    // The form stays open, emptied for the next role.
    expect(root.querySelector<HTMLInputElement>('#role-name')?.value).toBe('');
    await click(findButton(root, 'Cancel'));

    // The Arabic name is given when editing.
    await click(editButton(root, 'Support Lead'));
    type(root, '#role-name-ar', 'قائد الدعم');
    submit(root);
    await settle(() => expect(lead()).toMatchObject({ id: 'support-lead', nameAr: 'قائد الدعم' }));

    // Its column starts with nothing ticked.
    // (Each header is the role's name, then how many people have it.)
    const headers = [...root.querySelectorAll('thead th')].map((th) =>
      th.childNodes[0]?.textContent?.trim(),
    );
    expect(root.querySelector('thead')?.textContent).toContain('0 people');
    expect(headers).toContain('Support Lead');
    const column = headers.indexOf('Support Lead');
    const ticked = [...root.querySelectorAll('tbody tr')]
      .map((tr) => tr.children[column] as HTMLElement | undefined)
      .map((cell) => cell?.querySelector<HTMLInputElement>('input[type="checkbox"]'))
      .filter((box) => box?.checked);
    expect(ticked).toEqual([]);

    // Nobody has it, so it can be deleted; Software Engineer is in use, so it can't.
    const inUse = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Delete Software Engineer"]',
    );
    expect(inUse?.disabled).toBe(true);
    expect(inUse?.title).toContain('give them another role first, or archive it');
    // The Admin role is locked: no edit or delete.
    expect(root.querySelector('button[aria-label="Edit Admin"]')).toBeNull();
    expect(root.textContent).toContain('The Admin role is fixed');

    await click(root.querySelector<HTMLButtonElement>('button[aria-label="Delete Support Lead"]')!);
    await click(root.querySelector<HTMLButtonElement>('button.btn-danger')!);
    await settle(() =>
      expect(store.roles().some((role) => role.name === 'Support Lead')).toBe(false),
    );
  });

  it('ticks every permission of a role at once, leaving the locked ones alone', async () => {
    const { store, fixture, root, settle, click } = await render('roles', 'u-admin');
    const box = selectAllBox(root, 'QA Engineer');
    // The Admin's column is locked: no "Select all" there.
    expect(root.querySelector('input[aria-label="Select all: Admin"]')).toBeNull();
    expect(box.indeterminate).toBe(true);
    box.click();
    await fixture.whenStable();
    expect(selectAllBox(root, 'QA Engineer').checked).toBe(true);
    // Nothing is saved until Save, which sends the matrix once.
    expect(store.rolePermissions()['qa-engineer']).not.toContain('masterData.manage');
    const rbac = root.querySelector<HTMLInputElement>(
      'input[aria-label="Roles & permissions · QA Engineer"]',
    );
    expect(rbac?.checked).toBe(false);
    await click(findButton(root, 'Save permissions'));
    await settle(() =>
      expect(store.rolePermissions()['qa-engineer']).toContain('masterData.manage'),
    );
    const saved = store.rolePermissions()['qa-engineer'];
    expect(saved).not.toContain('rbac.manage'); // the Admin's alone
    expect(saved).toHaveLength(PERMISSIONS.filter((item) => !isLocked('qa-engineer', item)).length);

    selectAllBox(root, 'QA Engineer').click(); // clears it
    await fixture.whenStable();
    await click(findButton(root, 'Save permissions'));
    await settle(() => expect(store.rolePermissions()['qa-engineer']).toEqual([]));
  });

  it('shows others the roles without letting them change them', async () => {
    const { root } = await render('roles');
    expect(root.textContent).toContain('QA Engineer');
    expect(root.textContent).toContain('Only Admins add, change or delete roles.');
    expect(root.querySelector('button[aria-label="Edit QA Engineer"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Delete QA Engineer"]')).toBeNull();
  });

  it('works in Arabic, with the Arabic names of task types', async () => {
    TestBed.inject(I18n).setLang('ar');
    const { root } = await render('types');
    expect(root.querySelector('h1')?.textContent).toContain('البيانات الرئيسية');
    expect(root.textContent).toContain('أنواع المهام');
    expect(root.textContent).toContain('العملاء الرئيسيون');
    expect(root.textContent).toContain('خلل'); // Bug, in Arabic
  });
});
