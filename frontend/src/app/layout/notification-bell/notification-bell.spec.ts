import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { NotificationBell } from './notification-bell';
import { TaskPeek } from '../../features/tasks/task-peek';

describe('NotificationBell', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [NotificationBell], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(userId: string) {
    const store = await signInAndLoad(userId);
    const fixture = TestBed.createComponent(NotificationBell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const bell = root.querySelector<HTMLButtonElement>('button[aria-haspopup]');
    if (!bell) throw new Error('No bell button');
    return { store, fixture, root, bell };
  }

  it('shows how many are unread, and lists them when opened', async () => {
    const { store, fixture, root, bell } = await render('u-islam');
    const unread = store.unreadCount();
    expect(unread).toBeGreaterThan(0);
    expect(bell.getAttribute('aria-label')).toBe(`Notifications · ${unread} unread`);
    expect(bell.textContent?.trim()).toBe(unread > 9 ? '9+' : String(unread));

    bell.click();
    await fixture.whenStable();
    const items = root.querySelectorAll('[role="dialog"] li');
    expect(items).toHaveLength(Math.min(30, store.notifications().length));
    // Newest first, with the person who acted and the task.
    const newest = store.notifications()[0];
    expect(items[0].textContent).toContain(store.userName(newest.actorId));
    expect(items[0].textContent).toContain(newest.subjectId);
  });

  it('opens the task and marks that notification read', async () => {
    const { store, fixture, root, bell } = await render('u-islam');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const unread = store.unreadCount();
    const shown = store.notifications().slice(0, 30);
    const index = shown.findIndex((item) => !item.readAt && store.task(item.subjectId));
    expect(index).toBeGreaterThanOrEqual(0);
    const target = shown[index];

    bell.click();
    await fixture.whenStable();
    root.querySelectorAll<HTMLButtonElement>('[role="dialog"] li button')[index].click();

    // A task opens in the popup, over the current page.
    await vi.waitFor(() => expect(TestBed.inject(TaskPeek).openId()).toBe(target.subjectId));
    expect(navigate).not.toHaveBeenCalled();
    expect(store.notifications().find((item) => item.id === target.id)?.readAt).toBeTruthy();
    expect(store.unreadCount()).toBe(unread - 1);
    await fixture.whenStable();
    expect(root.querySelector('[role="dialog"]')).toBeNull(); // the panel closed
  });

  it('opens a trip like any other task: it is one', async () => {
    const { store, fixture, root, bell } = await render('u-islam');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const shown = store.notifications().slice(0, 30);
    const index = shown.findIndex((item) => store.task(item.subjectId)?.type === 'trip');
    expect(index).toBeGreaterThanOrEqual(0);

    bell.click();
    await fixture.whenStable();
    root.querySelectorAll<HTMLButtonElement>('[role="dialog"] li button')[index].click();
    await vi.waitFor(() => expect(TestBed.inject(TaskPeek).openId()).toBe(shown[index].subjectId));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('marks everything read at once, and remembers it', async () => {
    const { store, fixture, root, bell } = await render('u-blal');
    expect(store.unreadCount()).toBeGreaterThan(0);
    bell.click();
    await fixture.whenStable();

    findButton(root, 'Mark all as read').click();
    expect(store.unreadCount()).toBe(0);
    await vi.waitFor(async () => {
      await store.load();
      expect(store.unreadCount()).toBe(0);
    });
    await fixture.whenStable();
    expect(bell.textContent?.trim()).toBe('');
  });
});
