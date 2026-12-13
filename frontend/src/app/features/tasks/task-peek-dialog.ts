import { Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { ClientPage } from '../clients/client-page';
import { PersonPage } from '../people/person-page';
import { ProductPage } from '../products/product-page';
import { ProjectDetailsPage } from '../projects/project-details-page';
import { TaskDetailsPage } from './task-details-page';
import { PEEK_ROUTES, TaskPeek } from './task-peek';

/**
 * The popup: everything about a task (its details, actions, subtasks, checklist, files, links and
 * timeline), a person, a project, a main client or a product, in a large dialog over the current
 * page. Opened through TaskPeek; ✕ or Esc closes it (a click outside doesn't), and "Open full page" goes
 * to its own page (`/tasks/:id`, `/people/:id`…).
 */
@Component({
  selector: 'app-task-peek-dialog',
  imports: [RouterLink, TaskDetailsPage, PersonPage, ProjectDetailsPage, ClientPage, ProductPage],
  template: `
    <dialog
      #dialog
      class="m-auto h-[calc(100dvh-2rem)] w-[calc(100%-1rem)] max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/55 sm:w-[calc(100%-2rem)] dark:border-slate-800 dark:bg-night-canvas dark:text-slate-100 dark:backdrop:bg-black/70"
      [attr.aria-label]="label()"
      (close)="peek.close()"
    >
      @if (peek.current(); as item) {
        <div class="flex h-full flex-col">
          <div
            class="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-night-surface"
          >
            @if (peek.canGoBack()) {
              <button type="button" class="btn-ghost px-2 py-1 text-xs" (click)="peek.back()">
                <span class="inline-block rtl:rotate-180" aria-hidden="true">←</span>
                {{ t('peek.back') }}
              </button>
            }
            <span
              class="min-w-0 truncate text-sm text-slate-500 dark:text-slate-400"
              [class.font-mono]="item.kind === 'task'"
              dir="auto"
              >{{ heading() }}</span
            >
            <a
              class="btn-ghost ms-auto shrink-0 px-2 py-1 text-xs"
              [routerLink]="[routes[item.kind], item.id]"
              >{{ t('peek.fullPage') }}</a
            >
            <button
              type="button"
              class="btn-ghost px-2 py-1"
              [attr.aria-label]="t('common.close')"
              (click)="peek.close()"
            >
              ✕
            </button>
          </div>
          <div #body class="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            @switch (item.kind) {
              @case ('task') {
                <app-task-details-page [id]="item.id" [embedded]="true" />
              }
              @case ('person') {
                <app-person-page [id]="item.id" />
              }
              @case ('project') {
                <app-project-details-page [id]="item.id" [embedded]="true" />
              }
              @case ('client') {
                <app-client-page [id]="item.id" />
              }
              @case ('product') {
                <app-product-page [id]="item.id" />
              }
            }
          </div>
        </div>
      }
    </dialog>
  `,
})
export class TaskPeekDialog {
  protected readonly peek = inject(TaskPeek);
  protected readonly t = inject(I18n).t;
  private readonly store = inject(TaskStore);
  protected readonly routes = PEEK_ROUTES;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');

  /** The bar's text: the task's id, or the person's, project's, client's or product's name. */
  protected readonly heading = computed(() => {
    const item = this.peek.current();
    if (!item) return '';
    switch (item.kind) {
      case 'task':
        return item.id;
      case 'person':
        return this.store.userName(item.id);
      case 'project':
        return this.store.projectName(item.id);
      case 'client':
        return this.store.clientName(item.id);
      case 'product':
        return this.store.productName(item.id);
    }
  });

  protected readonly label = computed(() => {
    const item = this.peek.current();
    if (!item) return null;
    return item.kind === 'task'
      ? this.t('peek.label', { id: item.id })
      : this.t(`peek.labels.${item.kind}`, { name: this.heading() });
  });

  constructor() {
    // Another page (or Back) starts at its top.
    effect(() => {
      this.peek.current();
      this.body()?.nativeElement.scrollTo?.({ top: 0 });
    });

    effect(() => {
      const dialog = this.dialog().nativeElement;
      const shown = dialog.hasAttribute('open');
      // jsdom (unit tests) has no showModal()/close(), so fall back to the attribute.
      const open = this.peek.current() !== null;
      if (open && !shown) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      } else if (!open && shown) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
    });
  }
}
