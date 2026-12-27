import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TaskListState } from '../tasks/task-list-state';
import { ProjectsPage } from './projects-page';

describe('ProjectsPage', () => {
  let store: TaskStore;

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ProjectsPage], providers: provideDemoData() });
    await loadFreshDemoData();
    store = await signInAndLoad('u-islam');
  });

  async function render() {
    const fixture = TestBed.createComponent(ProjectsPage);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const cards = (root: HTMLElement) => [...root.querySelectorAll('article')];
  const card = (root: HTMLElement, name: string) => {
    const found = cards(root).find((item) => item.getAttribute('aria-label') === name);
    if (!found) throw new Error(`No card for ${name}`);
    return found;
  };

  it('shows each project’s team, what is being worked on now, and its other open tasks', async () => {
    const busy = store.tasks().find((task) => task.status === 'in-progress');
    if (!busy) throw new Error('No task in progress in the demo data');
    const project = store.project(busy.projectId);
    if (!project) throw new Error('No project for the busy task');
    const { root } = await render();

    const text = card(root, project.name).textContent ?? '';
    const team = store.projectTeam(project.id);
    for (const person of [...team.techSupport, ...team.engineers]) {
      expect(text).toContain(person.name);
    }
    expect(text).toContain('Working on now');
    expect(text).toContain(busy.id);
    expect(text).toContain(store.userName(busy.assigneeIds[0]));
    // A card lists up to five other open tasks; the rest are a link away.
    const waiting = store
      .tasks()
      .filter(
        (task) => task.projectId === project.id && !isFinal(task) && task.status !== 'in-progress',
      );
    if (waiting.length <= 5) for (const task of waiting) expect(text).toContain(task.id);

    // Projects someone is working on come first.
    expect(cards(root)[0].textContent).not.toContain('Nobody is working on it right now.');
  });

  it('narrows the projects to one person’s teams', async () => {
    const { fixture, root } = await render();
    const all = cards(root).length;
    const member = root.querySelector<HTMLSelectElement>('#projects-member');
    if (!member) throw new Error('No team member filter');

    member.value = 'u-nasser';
    member.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    const shown = cards(root).map((item) => item.getAttribute('aria-label'));
    // A subproject shows as its main project's card.
    const nassers = new Set(
      store
        .projectsOf('u-nasser')
        .filter((project) => project.active)
        .map((project) => (project.parentId ? store.project(project.parentId)! : project).name),
    );
    expect(shown.sort()).toEqual([...nassers].sort());
    expect(shown.length).toBeLessThan(all);
    expect(root.textContent).toContain(`Showing ${shown.length} of ${all} projects`);
  });

  it('opens the task list on all of a project’s tasks', async () => {
    const { root } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const count = store.tasks().filter((task) => task.projectId === 'p-tokyo-marine').length;

    findButton(card(root, 'TokyoMarine'), `View all ${count} tasks`).click();

    expect(navigate).toHaveBeenCalledWith('/tasks');
    const state = TestBed.inject(TaskListState);
    expect(state.queue()).toBe('all');
    expect(state.filters()).toMatchObject({ projectId: 'p-tokyo-marine', showDone: 'yes' });
  });

  it('shows subprojects and the related projects created from a project under its card', async () => {
    const details = { description: 'Nested', startDate: '2026-01-01' };
    await store.createProject({ name: 'TokyoMarine-Sub', parentId: 'p-tokyo-marine', ...details });
    const created = await store.createProject({
      name: 'TokyoMarine-Portal',
      relatedIds: ['p-tokyo-marine'],
      createdFromId: 'p-tokyo-marine',
      ...details,
    });
    // An existing project ticked as related keeps its own card.
    const tokyo = store.project('p-tokyo-marine')!;
    await store.updateProject('p-tokyo-marine', {
      name: tokyo.name,
      active: true,
      relatedIds: [...tokyo.relatedIds, 'p-forwarding-nautic'],
    });
    const { fixture, root } = await render();

    const names = cards(root).map((item) => item.getAttribute('aria-label'));
    expect(names).not.toContain('TokyoMarine-Sub');
    expect(names).not.toContain('TokyoMarine-Portal');
    expect(names).toContain('ForwardingNautic');
    const text = card(root, 'TokyoMarine').textContent ?? '';
    expect(text).toContain('1 subproject');
    expect(text).toContain('1 related project');

    // Searching for a nested project finds the card it's under.
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'Portal';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() =>
      expect(cards(root).map((item) => item.getAttribute('aria-label'))).toEqual(['TokyoMarine']),
    );

    // Unlinked, it's a project of its own again.
    await store.updateProject(created.id, { name: created.name, active: true, relatedIds: [] });
    expect(store.project(created.id)?.createdFromId).toBeNull();
    search.value = '';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(cards(root).map((item) => item.getAttribute('aria-label'))).toContain(
        'TokyoMarine-Portal',
      ),
    );
  });
});
