import { Component, computed, inject, signal } from '@angular/core';
import { byName } from '../../core/collections';
import { I18n } from '../../core/i18n/i18n';
import { SORT_COLUMNS, SortColumn, TaskFilters, countActiveFilters } from '../../core/task-filters';
import { STATUSES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { TaskListState } from './task-list-state';
import { TEXT_LIMITS } from '../../core/limits';
import { debounced } from '../../shared/debounce';

/** How a column's order reads, e.g. "Newest first" or "A to Z": `sort.orders.<wording>`. */
type OrderWording = 'date' | 'activity' | 'due' | 'priority' | 'status' | 'number' | 'text';

const ORDER_WORDING: Record<SortColumn, OrderWording> = {
  createdAt: 'date',
  lastActivity: 'activity',
  dueDate: 'due',
  priority: 'priority',
  status: 'status',
  project: 'text',
  assignee: 'text',
  createdBy: 'text',
  type: 'text',
  title: 'text',
  id: 'number',
};

/**
 * Search, sorting and the filters. On phones and tablets the filters fold behind a
 * "Filters (n)" button so they don't push the list off the screen. Search and sorting always
 * show: the phone cards have no column headers to sort by.
 */
@Component({
  selector: 'app-task-filter-bar',
  templateUrl: './task-filter-bar.html',
})
export class TaskFilterBar {
  protected readonly store = inject(TaskStore);
  protected readonly state = inject(TaskListState);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly filters = this.state.filters;
  protected readonly statuses = STATUSES;

  protected readonly sortOptions = computed(() =>
    SORT_COLUMNS.map((column) => ({
      column,
      label: this.t(`sort.columns.${column}`),
    })),
  );
  /** The current order in words: the button that reverses it shows it. */
  protected readonly orderLabel = computed(() => {
    const { column, direction } = this.state.sort();
    return this.t(`sort.orders.${ORDER_WORDING[column]}.${direction}`);
  });

  // Filters look at old tasks too, so they list deactivated people and archived projects as well.

  protected readonly products = computed(() => byName(this.store.products()));
  protected readonly clients = computed(() => byName(this.store.clients()));
  /** The projects of the chosen product and main client. */
  protected readonly projects = computed(() => {
    const { productId, clientId } = this.filters();
    return byName(
      this.store
        .projects()
        .filter(
          (project) =>
            (productId === '' ||
              project.productId === productId ||
              project.systemIds.includes(productId)) &&
            (clientId === '' || project.clientId === clientId),
        ),
    );
  });

  /** Everyone who can create tasks. */
  protected readonly creators = computed(() =>
    this.store.users().filter((user) => user.role !== 'engineer'),
  );
  /** Everyone who can be given tasks: engineers, and Tech Support for trips. */
  protected readonly engineers = computed(() =>
    this.store.users().filter((user) => user.role === 'engineer' || user.role === 'tech-support'),
  );

  /** Whether the folded filters are open (phones and tablets only). */
  protected readonly expanded = signal(false);

  /** Active filters behind the button (the search box is always visible). */
  protected readonly foldedCount = computed(() =>
    countActiveFilters({ ...this.filters(), search: '' }),
  );

  protected readonly toggleLabel = computed(() => {
    const count = this.foldedCount();
    return count > 0 ? this.t('filters.toggleCount', { count }) : this.t('filters.toggle');
  });

  protected sortBy(value: string): void {
    const column = SORT_COLUMNS.find((item) => item === value);
    if (column) this.state.sortBy(column);
  }

  protected readonly searchMaxLength = TEXT_LIMITS.search;
  /** Searches once typing stops (or at once on Enter), not on every key. */
  protected readonly searchSoon = debounced((value: string) => this.set('search', value));

  protected set(key: keyof TaskFilters, value: string): void {
    this.state.setFilter(key, value);
    // A project of another product or main client would leave the list empty: drop it.
    const { projectId } = this.filters();
    if (projectId && !this.projects().some((project) => project.id === projectId)) {
      this.state.setFilter('projectId', '');
    }
  }
}
