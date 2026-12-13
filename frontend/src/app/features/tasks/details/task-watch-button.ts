import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../../../core/i18n/i18n';
import { Task } from '../../../core/models';
import { Session } from '../../../core/session';
import { TaskStore } from '../../../core/task-store';
import { Toaster } from '../../../shared/toaster';

/**
 * Watch / Stop watching: watchers hear about a task's comments, changes, holds and completion even
 * when it isn't theirs. Its creator and assignee hear anyway, so it isn't offered to them.
 */
@Component({
  selector: 'app-task-watch-button',
  template: `
    @if (offered()) {
      <button
        type="button"
        class="btn-ghost px-2.5 py-1.5 text-xs"
        [attr.aria-pressed]="watching()"
        [disabled]="saving()"
        (click)="toggle()"
      >
        <svg class="size-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
          <path
            fill-rule="evenodd"
            d="M.66 10.59a1.65 1.65 0 0 1 0-1.19A10 10 0 0 1 10 3c4.26 0 7.9 2.66 9.34 6.41.15.38.15.81 0 1.19A10 10 0 0 1 10 17c-4.26 0-7.9-2.66-9.34-6.41ZM14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"
            clip-rule="evenodd"
          />
        </svg>
        {{ watching() ? t('watch.stop') : t('watch.start') }}
        @if (task().watcherIds.length > 0) {
          <span class="text-slate-400 dark:text-slate-500">· {{ task().watcherIds.length }}</span>
        }
      </button>
    }
  `,
})
export class TaskWatchButton {
  readonly task = input.required<Task>();

  private readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  private readonly toaster = inject(Toaster);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly saving = signal(false);
  protected readonly watching = computed(() => {
    const user = this.user();
    return user !== null && this.task().watcherIds.includes(user.id);
  });
  protected readonly offered = computed(() => {
    const user = this.user();
    const task = this.task();
    return user !== null && task.createdById !== user.id && !task.assigneeIds.includes(user.id);
  });

  protected async toggle(): Promise<void> {
    this.saving.set(true);
    try {
      await this.store.setWatching(this.task().id, !this.watching());
    } catch (error) {
      this.toaster.show(this.i18n.error(error), { kind: 'error' });
    } finally {
      this.saving.set(false);
    }
  }
}
