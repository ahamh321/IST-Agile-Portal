import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TasksPage } from './tasks-page';

describe('TasksPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [TasksPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render() {
    const fixture = TestBed.createComponent(TasksPage);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  /** The queue tabs (the page's only <nav>), as "Label count". */
  function tabs(root: HTMLElement): string[] {
    return [...root.querySelectorAll('nav button')].map(
      (tab) => tab.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    );
  }

  function clickTab(root: HTMLElement, label: string): void {
    [...root.querySelectorAll<HTMLButtonElement>('nav button')]
      .find((tab) => tab.textContent?.includes(label))
      ?.click();
  }

  it('opens the Admin on the tasks waiting for approval; Done tasks are hidden', async () => {
    await signInAndLoad('u-islam');
    const { root } = await render();

    expect(tabs(root)).toEqual([
      'Awaiting approval 9',
      'Hold & resume requests 2',
      'Open questions 3',
      'All tasks 30',
    ]);
    expect(root.querySelectorAll('tbody tr')).toHaveLength(9);
  });

  it('shows Tech Support and engineers their own tasks, and their projects’ tasks', async () => {
    const blal = await signInAndLoad('u-blal');
    const blalPage = await render();
    const blalTabs = tabs(blalPage.root);
    // Blal also goes on trips: the tasks assigned to them.
    expect(blalTabs).toEqual([
      'My requests 12',
      'Assigned to me 1',
      'Needs my answer 2',
      expect.stringMatching(/^My projects \d+$/),
    ]);

    // "My projects" lists colleagues' tasks too, but not the ones of other teams' projects.
    clickTab(blalPage.root, 'My projects');
    await blalPage.fixture.whenStable();
    const listed = [...blalPage.root.querySelectorAll('tbody tr')].map(
      (row) => row.textContent?.match(/IST-\d+/)?.[0],
    );
    const tasks = listed.map((id) => blal.task(id ?? ''));
    expect(tasks.every((task) => task && blal.myProjectIds().has(task.projectId))).toBe(true);
    expect(tasks.some((task) => task?.createdById === 'u-nasser')).toBe(true);
    expect(listed.length).toBeGreaterThan(0);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [TasksPage], providers: provideDemoData() });
    await signInAndLoad('u-marawan');
    const marawanTabs = tabs((await render()).root);
    expect(marawanTabs.slice(0, 4)).toEqual([
      'To confirm 2',
      'In progress 1',
      'On hold 2',
      'All my tasks 5',
    ]);
    expect(marawanTabs[4]).toMatch(/^My projects \d+$/);
  });

  it('filters the list, and shows Done tasks when asked', async () => {
    await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    clickTab(root, 'All tasks');

    const status = root.querySelector<HTMLSelectElement>('#filter-status');
    if (!status) throw new Error('No status filter');
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(root.textContent?.replace(/\s+/g, ' ')).toContain('Showing 7 of 37 tasks');

    status.value = '';
    status.dispatchEvent(new Event('change'));
    const showDone = root.querySelector<HTMLInputElement>('#filter-show-done');
    if (!showDone) throw new Error('No "Show done tasks" checkbox');
    showDone.checked = true;
    showDone.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(37);
  });

  it('sorts with "Sort by", on the phone cards too, and follows the column headers', async () => {
    const store = await signInAndLoad('u-islam');
    const { fixture, root } = await render();
    clickTab(root, 'All tasks');
    await fixture.whenStable();
    const idsIn = (selector: string) =>
      [...root.querySelectorAll(selector)].map((item) => item.textContent?.match(/IST-\d+/)?.[0]);
    const levels = () =>
      idsIn('tbody tr').map(
        (id) => store.priorityLevels().get(store.task(id ?? '')?.priority ?? '') ?? 0,
      );
    const column = root.querySelector<HTMLSelectElement>('#sort-column');
    const order = root.querySelector<HTMLButtonElement>('#sort-order');
    if (!column || !order) throw new Error('No sort controls');
    expect(column.value).toBe('createdAt');
    expect(order.textContent?.trim()).toBe('Newest first');

    column.value = 'priority';
    column.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(order.textContent?.trim()).toBe('Most urgent first');
    expect(levels()).toEqual([...levels()].sort((a, b) => b - a));
    expect(idsIn('app-task-table li')).toEqual(idsIn('tbody tr')); // the phone cards

    order.click();
    await fixture.whenStable();
    expect(order.textContent?.trim()).toBe('Least urgent first');
    expect(levels()).toEqual([...levels()].sort((a, b) => a - b));

    const head = root.querySelector('thead');
    if (!head) throw new Error('No table head');
    findButton(head, 'Assigned to').click();
    await fixture.whenStable();
    expect(column.value).toBe('assignee');
    expect(order.textContent?.trim()).toBe('A to Z');
  });

  it('opens a task on double-click, not on a single click', async () => {
    await signInAndLoad('u-islam');
    const { root } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const row = root.querySelector<HTMLTableRowElement>('tbody tr');
    if (!row) throw new Error('No rows');

    row.click();
    expect(navigate).not.toHaveBeenCalled();

    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(navigate).toHaveBeenCalledWith(['/tasks', expect.stringMatching(/^IST-\d+$/)]);
  });

  it('shows everything in Arabic, right to left', async () => {
    TestBed.inject(I18n).setLang('ar');
    await signInAndLoad('u-islam');
    const { root } = await render();

    expect(tabs(root)).toEqual([
      'بانتظار الموافقة 9',
      'طلبات الإيقاف والاستئناف 2',
      'أسئلة مفتوحة 3',
      'كل المهام 30',
    ]);
    expect(root.textContent).toContain('المهام');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });
});
