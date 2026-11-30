import { Service, computed, inject, linkedSignal, signal, untracked } from '@angular/core';
import { Session } from '../../core/session';
import {
  DEFAULT_SORT,
  EMPTY_FILTERS,
  FIRST_SORT_DIRECTION,
  QueueId,
  ROLE_QUEUES,
  SortColumn,
  TaskFilters,
  TaskSort,
  countActiveFilters,
} from '../../core/task-filters';

export type TaskViewMode = 'list' | 'board' | 'calendar';

/**
 * The tasks list's tab, filters, sort, and view mode. Kept outside the page so they survive
 * opening a task and coming back. Switching user resets queue/filters/sort.
 */
@Service()
export class TaskListState {
  private readonly session = inject(Session);
  /** Who is signed in. Only a different user resets the list, not an edit to their name. */
  private readonly viewer = computed(() => {
    const user = this.session.currentUser();
    return user ? `${user.id}:${user.role}` : '';
  });

  readonly viewMode = signal<TaskViewMode>('list');

  readonly queue = linkedSignal<QueueId>(() => {
    this.viewer();
    const role = untracked(() => this.session.currentUser()?.role);
    return role ? ROLE_QUEUES[role][0] : 'all';
  });

  readonly filters = linkedSignal<TaskFilters>(() => {
    this.viewer(); // reset whenever the user changes
    return { ...EMPTY_FILTERS };
  });

  readonly sort = linkedSignal<TaskSort>(() => {
    this.viewer();
    return DEFAULT_SORT;
  });
  readonly activeFilterCount = computed(() => countActiveFilters(this.filters()));

  /** Values come from form controls, so they arrive as plain strings. */
  setFilter(key: keyof TaskFilters, value: string): void {
    this.filters.update((filters) => ({ ...filters, [key]: value }) as TaskFilters);
  }

  clearFilters(): void {
    this.filters.set({ ...EMPTY_FILTERS });
  }

  /** Opens the list on a tab with the given filters, e.g. from a dashboard number. */
  show(queue: QueueId, filters: Partial<TaskFilters> = {}, sort: TaskSort = DEFAULT_SORT): void {
    this.queue.set(queue);
    this.filters.set({ ...EMPTY_FILTERS, ...filters });
    this.sort.set(sort);
  }

  /** "Sort by": the column starts in its usual direction, e.g. newest first. */
  sortBy(column: SortColumn): void {
    this.sort.set({ column, direction: FIRST_SORT_DIRECTION[column] });
  }

  reverseSort(): void {
    this.sort.update(({ column, direction }) => ({
      column,
      direction: direction === 'asc' ? 'desc' : 'asc',
    }));
  }

  /** A column header: the first click sorts by it, the next ones reverse the order. */
  toggleSort(column: SortColumn): void {
    if (this.sort().column === column) this.reverseSort();
    else this.sortBy(column);
  }
}
