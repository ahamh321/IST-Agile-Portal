import { TestBed } from '@angular/core/testing';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TaskPeek } from '../tasks/task-peek';
import { taskDaySpan } from './calendar-items';
import { CalendarPage } from './calendar-page';

describe('CalendarPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [CalendarPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('invites everyone at once with "Select all", and nobody when it’s cleared', async () => {
    const store = await signInAndLoad('u-islam');
    const fixture = TestBed.createComponent(CalendarPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    findButton(root, 'Add Meeting').click();
    await fixture.whenStable();

    const selectAll = () =>
      root.querySelector<HTMLInputElement>('input[aria-label="Select all: Assigned users"]')!;
    const invited = () =>
      [...(selectAll().closest('fieldset')?.querySelectorAll<HTMLInputElement>('input') ?? [])]
        .filter((box) => box !== selectAll())
        .map((box) => box.checked);
    // A new meeting starts with the organizer only.
    expect(invited().filter(Boolean)).toHaveLength(1);
    expect(selectAll().indeterminate).toBe(true);

    selectAll().click();
    await fixture.whenStable();
    expect(invited()).toHaveLength(store.activeUsers().length);
    expect(invited().every(Boolean)).toBe(true);

    selectAll().click();
    await fixture.whenStable();
    expect(invited().some(Boolean)).toBe(false);
  });

  /** Renders the calendar on `date` ('yyyy-mm-dd'), as a click on that day would. */
  async function showDay(date: string) {
    const fixture = TestBed.createComponent(CalendarPage);
    fixture.componentInstance['selectedDate'].set(date);
    const [year, month] = date.split('-').map(Number);
    fixture.componentInstance['cursorMonth'].set(new Date(year, month - 1, 1));
    await fixture.whenStable();
    return fixture;
  }

  it('shows the tasks of my projects on My Calendar, on each of their days', async () => {
    const store = await signInAndLoad('u-karim');
    const mine = store.myProjectIds();
    const other = store
      .tasks()
      .find(
        (task) =>
          mine.has(task.projectId) &&
          !task.assigneeIds.includes('u-karim') &&
          task.createdById !== 'u-karim',
      );
    expect(other).toBeDefined();
    const fixture = await showDay(taskDaySpan(other!).end);
    const agenda = (fixture.nativeElement as HTMLElement).querySelector('aside')!;
    expect(agenda.textContent).toContain(other!.id);
    expect(agenda.textContent).toContain(other!.title);
  });

  it('shows a task with no dates on the day it was created', async () => {
    const store = await signInAndLoad('u-blal');
    const type = store.activeTaskTypes().find((item) => item.doneBy === 'engineer')!;
    const created = await store.createTask({
      title: 'Undated calendar task',
      description: 'No start or due date.',
      type: type.id,
      priority: store.settings().defaultPriorityId,
      projectId: store.activeProjects()[0].id,
      dueDate: null,
      dueTime: null,
      location: null,
      assigneeIds: [],
      estimateMinutes: null,
      followUpOf: null,
    });
    const fixture = await showDay(taskDaySpan(created).end);
    const agenda = (fixture.nativeElement as HTMLElement).querySelector('aside')!;
    expect(agenda.textContent).toContain(created.id);
    expect(agenda.textContent).toContain('Undated calendar task');
  });

  it('shows my projects’ key dates, and opens the project from one', async () => {
    const store = await signInAndLoad('u-karim');
    const project = store
      .projects()
      .find((item) => item.active && store.myProjectIds().has(item.id) && item.targetGoLiveDate);
    expect(project).toBeDefined();
    const fixture = await showDay(project!.targetGoLiveDate!);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('section')!.textContent).toContain(`Go-live: ${project!.name}`);

    const item = [...root.querySelectorAll<HTMLButtonElement>('aside button')].find(
      (button) =>
        button.textContent?.includes('Go-live') && button.textContent.includes(project!.name),
    );
    expect(item).toBeDefined();
    item!.click();
    expect(TestBed.inject(TaskPeek).current()).toEqual({ kind: 'project', id: project!.id });
  });
});
