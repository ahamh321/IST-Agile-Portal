import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { TaskListState } from '../../features/tasks/task-list-state';
import { debounced } from '../../shared/debounce';

/**
 * The header's search box: it searches the task list, opening it when another page shows. It waits
 * until typing stops (SEARCH_DEBOUNCE_MS), or searches at once on Enter.
 */
@Component({
  selector: 'app-global-search',
  host: { class: 'relative hidden max-w-md flex-1 sm:block' },
  template: `
    <svg
      class="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fill-rule="evenodd"
        d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
        clip-rule="evenodd"
      />
    </svg>
    <input
      #globalSearch
      id="global-search"
      type="search"
      dir="auto"
      class="w-full rounded-lg border border-slate-200/90 bg-slate-50/80 py-1.5 ps-9 pe-3 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-500/20 focus:outline-none dark:border-slate-800 dark:bg-night-surface dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-sky-400 dark:focus:bg-night-elevated dark:focus:ring-sky-400/20"
      [placeholder]="t('nav.searchPlaceholder')"
      [attr.maxlength]="maxLength"
      [value]="listState.filters().search"
      (input)="searchSoon(globalSearch.value)"
      (keydown.enter)="searchSoon(globalSearch.value); searchSoon.flush()"
    />
  `,
})
export class GlobalSearch {
  private readonly router = inject(Router);
  protected readonly listState = inject(TaskListState);
  protected readonly t = inject(I18n).t;
  protected readonly maxLength = TEXT_LIMITS.search;
  protected readonly searchSoon = debounced((value: string) => this.search(value));

  private search(value: string): void {
    this.listState.setFilter('search', value);
    if (!this.router.url.startsWith('/tasks')) {
      void this.router.navigateByUrl('/tasks');
    }
  }
}
