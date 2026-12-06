import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { Toaster } from '../../shared/toaster';
import { TaskDeletion } from './task-deletion';
import { TaskPeek } from './task-peek';

describe('TaskDeletion', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('deletes a task and offers Undo, which restores it and opens it again', async () => {
    const store = await signInAndLoad('u-islam');
    const id = store.tasks()[0].id;
    const toaster = TestBed.inject(Toaster);

    await TestBed.inject(TaskDeletion).delete([id]);
    expect(store.task(id)).toBeUndefined();
    const toast = toaster.toasts().at(-1)!;
    expect(toast.message).toContain(id);
    expect(toast.action?.label).toBe('Undo');

    await toast.action!.run();
    expect(store.task(id)?.id).toBe(id);
    expect(TestBed.inject(TaskPeek).openId()).toBe(id);
    expect(toaster.toasts().at(-1)?.message).toMatch(/restored/i);
  });

  it('deletes several tasks with one toast, and Undo brings them all back', async () => {
    const store = await signInAndLoad('u-islam');
    const ids = store
      .tasks()
      .filter(
        (task) => !task.parentId && !store.tasks().some((other) => other.parentId === task.id),
      )
      .slice(0, 3)
      .map((task) => task.id);
    const toaster = TestBed.inject(Toaster);

    await TestBed.inject(TaskDeletion).delete(ids);
    expect(ids.every((id) => store.task(id) === undefined)).toBe(true);
    const toast = toaster.toasts().at(-1)!;
    expect(toast.message).toContain('3');

    await toast.action!.run();
    expect(ids.every((id) => store.task(id)?.id === id)).toBe(true);
    // Several tasks: nothing opens in the popup.
    expect(TestBed.inject(TaskPeek).openId()).toBeNull();
  });

  it("throws when the task can't be deleted, without a toast", async () => {
    const store = await signInAndLoad('u-karim'); // engineers can't delete tasks
    const id = store.tasks()[0].id;
    const toaster = TestBed.inject(Toaster);

    await expect(TestBed.inject(TaskDeletion).delete([id])).rejects.toThrow();
    expect(store.task(id)?.id).toBe(id);
    expect(toaster.toasts()).toHaveLength(0);
  });
});
