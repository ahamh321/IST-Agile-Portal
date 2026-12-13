import { Component, computed, inject, input } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { Project } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { PeekCard } from '../tasks/task-peek';

/**
 * A compact list of projects, each a link with its open-task count (of the tasks the viewer can
 * see), for the main client and product pages; each row opens its project. `also` adds each
 * project's main client or products.
 */
@Component({
  selector: 'app-project-list',
  imports: [PeekCard],
  template: `
    @if (rows().length === 0) {
      <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">{{ t('entity.noProjects') }}</p>
    } @else {
      <ul class="mt-1 divide-y divide-slate-100 dark:divide-slate-800/80">
        @for (row of rows(); track row.project.id) {
          <li
            appPeekCard="project"
            [peekId]="row.project.id"
            class="-mx-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg px-2 py-2.5 text-sm"
          >
            <span class="min-w-0">
              <span class="font-medium text-slate-900 dark:text-slate-100" dir="auto">{{
                row.project.name
              }}</span>
              @if (!row.project.active) {
                <span class="ms-2 text-xs text-slate-500 dark:text-slate-400">{{
                  t('entity.archived')
                }}</span>
              }
              @if (also() === 'client' && row.project.clientId) {
                <span class="ms-2 text-xs text-slate-500 dark:text-slate-400" dir="auto">{{
                  store.clientName(row.project.clientId)
                }}</span>
              }
              @if (also() === 'products' && row.products) {
                <span class="ms-2 text-xs text-slate-500 dark:text-slate-400" dir="auto">{{
                  row.products
                }}</span>
              }
            </span>
            <span class="text-xs text-slate-500 tabular-nums dark:text-slate-400">{{
              i18n.plural('entity.openTasks', row.open)
            }}</span>
          </li>
        }
      </ul>
    }
  `,
})
export class ProjectList {
  readonly projects = input.required<readonly Project[]>();
  /** What else each row shows: its main client, or its products. */
  readonly also = input<'client' | 'products' | null>(null);

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  /** The active projects first, then by name, each with its open tasks. */
  protected readonly rows = computed(() => {
    const open = new Map<string, number>();
    for (const task of this.store.tasks()) {
      if (!isFinal(task)) open.set(task.projectId, (open.get(task.projectId) ?? 0) + 1);
    }
    return [...this.projects()]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
      .map((project) => ({
        project,
        open: open.get(project.id) ?? 0,
        products: this.i18n.list(this.store.projectSystems(project).map((product) => product.name)),
      }));
  });
}
