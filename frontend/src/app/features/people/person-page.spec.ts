import { TestBed } from '@angular/core/testing';
import { isFinal } from '../../core/task-workflow';
import { TaskPeek } from '../tasks/task-peek';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { PersonPage } from './person-page';

describe('PersonPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [PersonPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(id: string) {
    const fixture = TestBed.createComponent(PersonPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const sectionText = (root: HTMLElement, heading: string) =>
    [...root.querySelectorAll('section')].find(
      (section) => section.querySelector('h2')?.textContent?.trim() === heading,
    )?.textContent ?? '';

  it('shows their details, their projects, and their work with its countdown', async () => {
    const store = await signInAndLoad('u-islam');
    const marawan = store.user('u-marawan')!;
    const root = await render(marawan.id);

    expect(root.querySelector('h1')?.textContent).toContain(marawan.name);
    expect(root.textContent).toContain(marawan.email);
    expect(root.textContent).toContain(store.roleName(marawan));

    const projects = store.projectsOf(marawan.id);
    expect(projects.length).toBeGreaterThan(0);
    const rows = [...root.querySelectorAll<HTMLElement>('li.peek-card')];
    for (const project of projects) {
      expect(rows.some((row) => row.textContent?.includes(project.name))).toBe(true);
    }
    // A project's row opens it.
    rows.find((row) => row.textContent?.includes(projects[0].name))?.click();
    expect(TestBed.inject(TaskPeek).current()).toEqual({ kind: 'project', id: projects[0].id });

    const working = store
      .tasks()
      .find((task) => task.assigneeIds.includes(marawan.id) && task.status === 'in-progress')!;
    const work = sectionText(root, 'Work');
    expect(work).toContain('In progress');
    expect(work).toContain(working.title);
    expect(root.querySelector('app-task-timer')).not.toBeNull();
    // Managers get a way to edit the person.
    expect(root.querySelector(`a[href="/master-data/people?edit=${marawan.id}"]`)).not.toBeNull();
  });

  it('lists only the tasks the viewer can see', async () => {
    const store = await signInAndLoad('u-karim');
    const visible = new Set(store.tasks().map((task) => task.id));
    const root = await render('u-marawan');

    const shown = [...root.querySelectorAll('a[href^="/tasks/"]')].map((link) =>
      link.getAttribute('href')!.split('/').pop(),
    );
    expect(shown.every((id) => visible.has(id!))).toBe(true);
    // Not a Manager: no Edit link.
    expect(root.querySelector('a[href^="/master-data/people"]')).toBeNull();
  });

  it('shows a Tech Support member’s trips and the tasks they created', async () => {
    const store = await signInAndLoad('u-islam');
    const root = await render('u-blal');
    const trip = store
      .tasks()
      .find(
        (task) =>
          task.assigneeIds.includes('u-blal') &&
          store.doneBy(task.type) === 'tech-support' &&
          !isFinal(task),
      );
    if (!trip) throw new Error('No open trip for Blal in the demo data');
    expect(sectionText(root, 'Trips')).toContain(trip.title);
    expect(sectionText(root, 'Tasks created')).not.toBe('');
  });

  it('says so for an unknown person', async () => {
    await signInAndLoad('u-islam');
    const root = await render('u-nobody');
    expect(root.textContent).toContain('This person was not found.');
  });
});
