import { TestBed } from '@angular/core/testing';
import { I18n } from '../../core/i18n/i18n';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { MasterDataPage } from './master-data-page';
import { DEFAULT_WORK_SCHEDULE } from '../../core/time-tracking';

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
      `Task types ${store.taskTypes().length}`,
      `Priorities ${store.priorities().length}`,
      'Roles & permissions',
      'Settings',
    ]);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toContain('Main clients');
    expect(rows(root)).toHaveLength(store.clients().length);
  });

  it('adds a task type with names in both languages and a color', async () => {
    const { store, root, settle, click } = await render('types');
    expect(rows(root)).toHaveLength(store.taskTypes().length);

    await click(findButton(root, 'Add task type'));
    type(root, '#label-name', 'Training');
    type(root, '#label-name-ar', 'تدريب');
    tick(root, 'input[name="label-color"][value="pink"]', true);
    submit(root);

    await settle(() =>
      expect(store.taskTypes().find((item) => item.name === 'Training')).toMatchObject({
        nameAr: 'تدريب',
        color: 'pink',
        active: true,
      }),
    );
    expect(root.textContent).toContain('Task type Training was added.');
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
    expect(root.querySelector<HTMLSelectElement>('#person-role')?.disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.textContent).toContain('Reassign them before deactivating.');
    await click(findButton(root, 'Cancel'));

    // Blal (Tech Support) goes on a trip, so stays active until it's reassigned too.
    await click(editButton(root, 'Blal Eid'));
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.textContent).toContain('Reassign it before deactivating.');
    await click(findButton(root, 'Cancel'));

    // Someone with nothing assigned can be deactivated.
    const leaving = await store.createUser({
      name: 'Sara Leaving',
      email: 'sara@ist.example',
      role: 'tech-support',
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

  it('keeps your own account active, in its role', async () => {
    const { root, click } = await render('people');
    await click(editButton(root, 'Islam Tarek'));
    expect(root.querySelector<HTMLInputElement>('#person-active')?.disabled).toBe(true);
    expect(root.querySelector('#person-role')).toBeNull(); // shown as text: Manager
    expect(root.textContent).toContain('Manager');
    expect(findButton(root, 'Delete').disabled).toBe(true);
    expect(root.textContent).toContain('You can’t delete your own account.');
  });

  it('leaves the Managers and the Admin account to the Admin', async () => {
    const manager = await render('people');
    const adminRow = rows(manager.root).find((row) => row.textContent?.includes('admin@'));
    expect(adminRow?.textContent).toContain('Only the Admin changes this account.');
    expect(editButton(manager.root, 'Admin')).toBeNull();
    await manager.click(findButton(manager.root, 'Add person'));
    expect(options(manager.root, '#person-role')).toEqual(['tech-support', 'engineer']);
    manager.fixture.destroy();

    const admin = await render('people', 'u-admin');
    expect(editButton(admin.root, 'Islam Tarek')).not.toBeNull();
    await admin.click(findButton(admin.root, 'Add person'));
    expect(options(admin.root, '#person-role')).toEqual(['tech-support', 'manager', 'engineer']);
    await admin.click(findButton(admin.root, 'Cancel'));
    // The Admin account itself can't be deleted.
    await admin.click(editButton(admin.root, 'Admin'));
    expect(findButton(admin.root, 'Delete').disabled).toBe(true);
  });

  it('adds a project as a product for a company, its name following the choices', async () => {
    const { store, root, settle, click, choose } = await render('projects');
    const named = (name: string) => store.projects().find((project) => project.name === name);
    const name = () => root.querySelector<HTMLInputElement>('#project-name')?.value;

    // A company with one project needs no main client.
    await click(findButton(root, 'Add project'));
    await choose('#project-product', 'pr-yard');
    expect(name()).toBe('Yard');
    type(root, '#project-name', 'YardNile');
    submit(root);
    await settle(() => expect(named('YardNile')).toMatchObject({ productId: 'pr-yard' }));
    expect(named('YardNile')?.clientId).toBeNull();
    expect(root.textContent).toContain('Project YardNile was added.');
    expect(editButton(root, 'YardNile')?.closest('li')?.textContent).toContain('No team yet');

    // For a main client, the suggested name is the product followed by the company.
    await click(findButton(root, 'Add project'));
    await choose('#project-product', 'pr-shipping');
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
    expect(row.replace(/\s+/g, ' ')).toContain('Engineers: Ahmed El-Gabry');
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

    await store.createUser({ name: 'New Engineer', email: 'new@ist.example', role: 'engineer' });
    await fixture.whenStable();
    expect(row('New Engineer')).toContain('Not on any project’s team yet.');
  });

  it('filters the projects by main client and product', async () => {
    const { store, root, choose } = await render('projects', 'u-islam', {
      client: 'c-eagle-trans',
    });
    const names = () => rows(root).map((row) => row.querySelector('span')?.textContent?.trim());
    expect(names()).toEqual(['FleetEagleTrans', 'ForwardingEagleTrans', 'ShippingEagleTrans']);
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
    submit(root);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.textContent).toContain('There is already a main client called Egyco.');
    });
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
