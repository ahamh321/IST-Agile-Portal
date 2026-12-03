import { Service, inject } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { Toaster } from '../../shared/toaster';
import { TaskPeek } from './task-peek';

/**
 * Deleting tasks with a way back: each deletion shows a toast with Undo, which restores the task
 * (the API keeps it for a few minutes, see RESTORE_WINDOW_MS).
 */
@Service()
export class TaskDeletion {
  private readonly store = inject(TaskStore);
  private readonly toaster = inject(Toaster);
  private readonly peek = inject(TaskPeek);
  private readonly t = inject(I18n).t;
  private readonly i18n = inject(I18n);

  /** Deletes the tasks, then offers to undo it. Throws if the first one can't be deleted. */
  async delete(taskIds: readonly string[]): Promise<void> {
    const deleted: string[] = [];
    for (const id of taskIds) {
      await this.store.deleteTask(id);
      deleted.push(id);
    }
    const message =
      deleted.length === 1
        ? this.t('tasks.deleted', { id: deleted[0] })
        : this.i18n.plural('tasks.deletedMany', deleted.length);
    this.toaster.show(message, {
      action: { label: this.t('tasks.undo'), run: () => this.restore(deleted) },
    });
  }

  private async restore(taskIds: readonly string[]): Promise<void> {
    try {
      for (const id of taskIds) await this.store.restoreTask(id);
      this.toaster.show(this.t('tasks.restored'));
      if (taskIds.length === 1) this.peek.open(taskIds[0]);
    } catch (error) {
      this.toaster.show(this.i18n.error(error), { kind: 'error' });
    }
  }
}
