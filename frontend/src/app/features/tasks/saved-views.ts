import { Component, Service, computed, inject, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { EMPTY_FILTERS, QueueId, TaskFilters, TaskSort } from '../../core/task-filters';
import { TaskListState } from './task-list-state';

const STORAGE_KEY = 'ist-agile-portal.views.v1';
/** At most this many views per person, and names this long. */
const MAX_VIEWS = 12;
const MAX_NAME = 40;

/** A named tab, filters and sort, to open the task list on again later. */
export interface SavedView {
  id: string;
  name: string;
  queue: QueueId;
  filters: TaskFilters;
  sort: TaskSort;
}

/**
 * Each person's saved views of the task list, kept in this browser (they're a preference, like the
 * language, not shared data).
 */
@Service()
export class SavedViews {
  private readonly session = inject(Session);
  private readonly state = inject(TaskListState);
  private readonly all = signal<Record<string, SavedView[]>>(read());

  /** The signed-in user's views, A to Z. */
  readonly views = computed(() => {
    const userId = this.session.currentUser()?.id;
    const views = userId ? (this.all()[userId] ?? []) : [];
    return [...views].sort((a, b) => a.name.localeCompare(b.name));
  });

  /** Saves the list as it is now under `name` (replacing a view of that name). */
  save(name: string): void {
    const userId = this.session.currentUser()?.id;
    const trimmed = name.trim().slice(0, MAX_NAME);
    if (!userId || !trimmed) return;
    const view: SavedView = {
      id: `v-${Date.now().toString(36)}`,
      name: trimmed,
      queue: this.state.queue(),
      filters: { ...this.state.filters() },
      sort: this.state.sort(),
    };
    const others = (this.all()[userId] ?? []).filter(
      (item) => item.name.toLowerCase() !== trimmed.toLowerCase(),
    );
    this.write({ ...this.all(), [userId]: [...others, view].slice(-MAX_VIEWS) });
  }

  open(view: SavedView): void {
    // Views saved before a filter existed lack it: it starts empty.
    this.state.show(view.queue, { ...EMPTY_FILTERS, ...view.filters }, view.sort);
  }

  remove(id: string): void {
    const userId = this.session.currentUser()?.id;
    if (!userId) return;
    const views = (this.all()[userId] ?? []).filter((view) => view.id !== id);
    this.write({ ...this.all(), [userId]: views });
  }

  private write(all: Record<string, SavedView[]>): void {
    this.all.set(all);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Storage unavailable: the views last until the page is reloaded.
    }
  }
}

function read(): Record<string, SavedView[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof value === 'object' && value !== null
      ? (value as Record<string, SavedView[]>)
      : {};
  } catch {
    return {};
  }
}

/** "Views": open a saved view, save the current one, or delete one. */
@Component({
  selector: 'app-saved-views-menu',
  host: { class: 'relative block' },
  template: `
    <button
      type="button"
      class="btn-secondary px-3 py-1.5 text-xs"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      (click)="open.set(!open())"
    >
      {{ t('views.saved.button') }}
      @if (views.views().length > 0) {
        <span class="text-slate-400 dark:text-slate-500">({{ views.views().length }})</span>
      }
    </button>
    @if (open()) {
      <div
        class="absolute end-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-800 dark:bg-night-surface"
        role="menu"
      >
        @if (views.views().length > 0) {
          <ul class="mb-3 max-h-60 space-y-1 overflow-y-auto">
            @for (view of views.views(); track view.id) {
              <li class="flex items-center gap-1">
                <button
                  type="button"
                  role="menuitem"
                  class="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-start text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-night-elevated"
                  (click)="pick(view)"
                >
                  <span dir="auto">{{ view.name }}</span>
                </button>
                <button
                  type="button"
                  class="btn-ghost px-2 py-1 text-xs"
                  [attr.aria-label]="t('views.saved.delete', { name: view.name })"
                  (click)="views.remove(view.id)"
                >
                  ✕
                </button>
              </li>
            }
          </ul>
        } @else {
          <p class="mb-3 text-xs text-slate-500 dark:text-slate-400">
            {{ t('views.saved.empty') }}
          </p>
        }
        <form class="flex gap-2" (submit)="$event.preventDefault(); save()">
          <label for="saved-view-name" class="sr-only">{{ t('views.saved.name') }}</label>
          <input
            #nameBox
            id="saved-view-name"
            dir="auto"
            autocomplete="off"
            maxlength="40"
            class="field-input mt-0"
            [placeholder]="t('views.saved.name')"
            [value]="name()"
            (input)="name.set(nameBox.value)"
          />
          <button type="submit" class="btn-primary shrink-0 px-3" [disabled]="!name().trim()">
            {{ t('views.saved.save') }}
          </button>
        </form>
      </div>
    }
  `,
})
export class SavedViewsMenu {
  protected readonly views = inject(SavedViews);
  protected readonly t = inject(I18n).t;
  protected readonly open = signal(false);
  protected readonly name = signal('');

  protected pick(view: SavedView): void {
    this.views.open(view);
    this.open.set(false);
  }

  protected save(): void {
    this.views.save(this.name());
    this.name.set('');
  }
}
