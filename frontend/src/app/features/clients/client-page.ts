import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { ProjectList } from '../products/project-list';

/** One main client (`/clients/:id`, or in the popup): its contact details and its projects. */
@Component({
  selector: 'app-client-page',
  imports: [RouterLink, ProjectList],
  template: `
    @if (client(); as item) {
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
            routerLink="/master-data/clients"
            [queryParams]="{ edit: id() }"
            class="btn-secondary ms-auto"
            >{{ t('entity.edit') }}</a
          >
        }
      </header>

      <div class="mt-6 grid gap-4 lg:grid-cols-2">
        <section class="card p-5">
          <h2 class="section-label">{{ t('entity.client.contact') }}</h2>
          <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt class="text-xs text-slate-500 dark:text-slate-400">
                {{ t('entity.client.email') }}
              </dt>
              <dd class="mt-0.5 break-all">
                @if (item.email) {
                  <a class="hover:underline" [href]="'mailto:' + item.email">{{ item.email }}</a>
                } @else {
                  —
                }
              </dd>
            </div>
            <div>
              <dt class="text-xs text-slate-500 dark:text-slate-400">
                {{ t('entity.client.phone') }}
              </dt>
              <dd class="mt-0.5">
                @if (item.phone) {
                  <a class="hover:underline" dir="ltr" [href]="'tel:' + item.phone">{{
                    item.phone
                  }}</a>
                } @else {
                  —
                }
              </dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-xs text-slate-500 dark:text-slate-400">
                {{ t('entity.client.address') }}
              </dt>
              <dd class="mt-0.5 whitespace-pre-line" dir="auto">{{ item.address || '—' }}</dd>
            </div>
            <div>
              <dt class="text-xs text-slate-500 dark:text-slate-400">
                {{ t('entity.client.since') }}
              </dt>
              <dd class="mt-0.5 tabular-nums">
                {{ item.joinedOn ? i18n.date(item.joinedOn) : '—' }}
              </dd>
            </div>
          </dl>
        </section>

        <section class="card p-5">
          <h2 class="section-label">{{ t('entity.client.inCharge') }}</h2>
          @if (item.contactName || item.contactPhone || item.contactEmail) {
            <p class="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100" dir="auto">
              {{ item.contactName || '—' }}
            </p>
            @if (item.contactPhone) {
              <p class="mt-1 text-sm">
                <a class="hover:underline" dir="ltr" [href]="'tel:' + item.contactPhone">{{
                  item.contactPhone
                }}</a>
              </p>
            }
            @if (item.contactEmail) {
              <p class="mt-1 text-sm break-all">
                <a class="hover:underline" [href]="'mailto:' + item.contactEmail">{{
                  item.contactEmail
                }}</a>
              </p>
            }
          } @else {
            <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">—</p>
          }
        </section>
      </div>

      <section class="card mt-4 p-5">
        <h2 class="section-label">
          {{ t('entity.projects') }}
          <span class="tabular-nums">· {{ projects().length }}</span>
        </h2>
        <app-project-list [projects]="projects()" also="products" />
      </section>
    } @else {
      <div class="card px-6 py-12 text-center">
        <p class="text-sm text-slate-600 dark:text-slate-400">{{ t('entity.client.notFound') }}</p>
      </div>
    }
  `,
})
export class ClientPage {
  /** Bound from route `:id`. */
  readonly id = input.required<string>();

  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly client = computed(() =>
    this.store.clients().find((client) => client.id === this.id()),
  );
  protected readonly canEdit = computed(() => this.store.can('masterData.manage'));
  protected readonly projects = computed(() =>
    this.store.projects().filter((project) => project.clientId === this.id()),
  );
}
