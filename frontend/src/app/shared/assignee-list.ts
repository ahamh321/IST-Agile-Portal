import { Component, computed, inject, input } from '@angular/core';
import { I18n } from '../core/i18n/i18n';
import { TaskStore } from '../core/task-store';
import { Avatar } from './avatar';

/**
 * The people on a task, compactly: up to `max` overlapping avatars, the first person's name and
 * "+n" for the others (a shared task, see Task.assigneeIds). The full list is in the tooltip and
 * for screen readers. Callers show "Not assigned" themselves when `ids` is empty.
 */
@Component({
  selector: 'app-assignee-list',
  imports: [Avatar],
  host: { class: 'flex min-w-0 items-center gap-1.5' },
  template: `
    <span class="flex shrink-0 -space-x-1.5" aria-hidden="true" [attr.title]="names()">
      @for (id of shown(); track id) {
        <span class="inline-flex rounded-full ring-2 ring-white dark:ring-night-surface">
          <app-avatar [name]="store.userName(id)" [userId]="id" size="sm" />
        </span>
      }
    </span>
    <span class="truncate" aria-hidden="true" [attr.title]="names()">{{ firstName() }}</span>
    @if (more() > 0) {
      <span class="shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true"
        >+{{ more() }}</span
      >
    }
    <span class="sr-only">{{ names() }}</span>
  `,
})
export class AssigneeList {
  /** The people, in Task.assigneeIds order (the first one's name is shown). */
  readonly ids = input.required<readonly string[]>();
  /** How many avatars show at most. */
  readonly max = input(3);

  protected readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);

  protected readonly shown = computed(() => this.ids().slice(0, this.max()));
  protected readonly firstName = computed(() => {
    const first = this.ids()[0];
    return first ? this.store.userName(first) : '';
  });
  protected readonly more = computed(() => Math.max(0, this.ids().length - 1));
  /** "Karim Ehab and Ahmed El-Gabry", in the current language. */
  protected readonly names = computed(() =>
    this.i18n.list(this.ids().map((id) => this.store.userName(id))),
  );
}
