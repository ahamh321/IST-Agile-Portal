import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PortalApi } from '../../core/data/portal-api';
import { DataExport } from '../../core/export/data-export';
import { TaskStore } from '../../core/task-store';
import {
  PROJECT_DETAILS,
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
  signInAs,
} from '../../testing/demo-data';
import { TaskListState } from '../tasks/task-list-state';
import { DashboardPage } from './dashboard-page';

describe('DashboardPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [DashboardPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render() {
    await signInAndLoad('u-islam');
    const fixture = TestBed.createComponent(DashboardPage);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('sums up every task, and everyone’s workload', async () => {
    const { root } = await render();
    // Each number and its label are separate lines (block elements) inside the button.
    const stats = [...root.querySelectorAll('button.card')].map((stat) =>
      [...stat.querySelectorAll('span')].map((part) => part.textContent?.trim()).join(' '),
    );
    expect(stats).toEqual([
      '9 Awaiting approval',
      '2 Hold & resume requests',
      '9 Waiting for confirmation',
      '4 In progress',
      '4 On hold',
      '4 Overdue',
      '3 Open questions',
      '7 Done in the last 30 days',
    ]);
    // One row per engineer, then per Tech Support member (their trips).
    const rows = [...root.querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
    expect(rows).toHaveLength(6);
    expect(rows[4]).toContain('Tech Support');
  });

  it('shows someone who doesn’t manage tasks only their own projects and teams', async () => {
    // Blal (Tech Support) is given the dashboard. Creating tasks, he also gets the other active
    // projects to file tasks on: they stay off his dashboard.
    signInAs('u-admin');
    await TestBed.inject(PortalApi).setPermissionOverride('u-blal', {
      permission: 'dashboard.view',
      state: 'allow',
      reason: null,
    });
    await signInAndLoad('u-blal');
    const store = TestBed.inject(TaskStore);
    const fixture = TestBed.createComponent(DashboardPage);
    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    const own = new Set(store.ownProjects().map((project) => project.id));
    const offeredOnly = store.projects().filter((project) => !own.has(project.id));
    expect(offeredOnly.length).toBeGreaterThan(0);
    for (const project of offeredOnly) expect(text).not.toContain(project.name);
    expect(store.ownProjects().length).toBeLessThan(store.projects().length);

    // Only his teammates, not everyone named on a task.
    const teammates = new Set(
      store
        .projects()
        .filter((project) => store.myProjectIds().has(project.id))
        .flatMap((project) => project.memberIds),
    );
    expect(store.ownPeople().every((user) => user.id === 'u-blal' || teammates.has(user.id))).toBe(
      true,
    );
  });

  it('opens the matching task list from a number', async () => {
    const { root } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    findButton(root, 'In progress').click();

    expect(navigate).toHaveBeenCalledWith('/tasks');
    const state = TestBed.inject(TaskListState);
    expect(state.queue()).toBe('all');
    expect(state.filters().status).toBe('in-progress');
  });

  it('sends people changes to Master data, and projects to the Projects page', async () => {
    const { root } = await render();
    const links = [...root.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['/master-data/people', '/projects']));
  });

  it('opens a project’s open tasks from its row', async () => {
    const { root } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    findButton(root, 'TokyoMarine').click();

    expect(navigate).toHaveBeenCalledWith('/tasks');
    const state = TestBed.inject(TaskListState);
    expect(state.queue()).toBe('all');
    expect(state.filters()).toMatchObject({ projectId: 'p-tokyo-marine', showDone: '' });
  });

  it('lists only people who can sign in, and drops archived projects with nothing open', async () => {
    const store = TestBed.inject(TaskStore);
    const { fixture, root } = await render();
    // Someone who leaves (with nothing assigned to them) is deactivated.
    const leaving = await store.createUser({
      phone: '+20 100 000 0000',
      name: 'Sara Leaving',
      email: 'sara@ist.example',
      role: 'tech-support',
    });
    await store.updateUser(leaving.id, { ...leaving, active: false });
    const fields = {
      ...PROJECT_DETAILS,
      name: 'YardNile',
      productId: 'pr-yard',
      clientId: null,
      memberIds: [],
    };
    const project = await store.createProject(fields);
    await fixture.whenStable();
    // The people section is the last one.
    const people = [...root.querySelectorAll('section')].at(-1);
    expect(people?.textContent).toContain('Blal Eid');
    expect(people?.textContent).not.toContain('Sara Leaving');
    expect(people?.textContent).toContain('Manager');
    expect(root.textContent).toContain('YardNile'); // active, even with no open tasks

    await store.updateProject(project.id, { ...fields, active: false });
    await fixture.whenStable();
    expect(root.textContent).not.toContain('YardNile');
  });

  it('exports all the data to Excel', async () => {
    const { root } = await render();
    const download = vi.spyOn(TestBed.inject(DataExport), 'download').mockImplementation(() => {});

    findButton(root, 'Export to Excel').click();

    expect(download).toHaveBeenCalledOnce();
  });
});
