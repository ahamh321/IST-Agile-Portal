import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { ProjectList } from './project-list';

/** One product (`/products/:id`, or in the popup): the projects that use it. */
@Component({
  selector: 'app-product-page',
  imports: [RouterLink, ProjectList],
  template: `
    @if (product(); as item) {
      <header class="flex flex-wrap items-center gap-3">
        <h1 class="page-title" dir="auto">{{ item.name }}</h1>
        @if (!item.active) {
          <span
            class="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >{{ t('entity.archived') }}</span
          >
        }
        @if (canEdit()) {
          <a
            routerLink="/master-data/products"
            [queryParams]="{ edit: id() }"
            class="btn-secondary ms-auto"
            >{{ t('entity.edit') }}</a
          >
        }
      </header>

      <section class="card mt-6 p-5">
        <h2 class="section-label">
          {{ t('entity.projects') }}
          <span class="tabular-nums">· {{ projects().length }}</span>
        </h2>
        <app-project-list [projects]="projects()" also="client" />
      </section>
    } @else {
      <div class="card px-6 py-12 text-center">
        <p class="text-sm text-slate-600 dark:text-slate-400">{{ t('entity.product.notFound') }}</p>
      </div>
    }
  `,
})
export class ProductPage {
  /** Bound from route `:id`. */
  readonly id = input.required<string>();

  private readonly store = inject(TaskStore);
  protected readonly t = inject(I18n).t;

  protected readonly product = computed(() =>
    this.store.products().find((product) => product.id === this.id()),
  );
  protected readonly canEdit = computed(() => this.store.can('masterData.manage'));
  /** Its projects: the ones it's the main product or one of the systems of. */
  protected readonly projects = computed(() =>
    this.store
      .projects()
      .filter(
        (project) =>
          project.productId === this.id() ||
          this.store.projectSystems(project).some((product) => product.id === this.id()),
      ),
  );
}
