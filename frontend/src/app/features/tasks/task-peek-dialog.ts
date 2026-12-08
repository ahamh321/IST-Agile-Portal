import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TaskDetailsPage } from './task-details-page';
import { TaskPeek } from './task-peek';

/**
 * The task popup: everything about a task (its details, actions, subtasks, checklist, files,
 * links and timeline) in a large dialog over the current page. Opened through TaskPeek; Esc, the
 * dimmed area or ✕ closes it, and "Open full page" goes to `/tasks/:id`.
 */
@Component({
  selector: 'app-task-peek-dialog',
  imports: [RouterLink, TaskDetailsPage],
  template: `
    <dialog
      #dialog
      class="m-auto h-[calc(100dvh-2rem)] w-[calc(100%-1rem)] max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/55 sm:w-[calc(100%-2rem)] dark:border-slate-800 dark:bg-night-canvas dark:text-slate-100 dark:backdrop:bg-black/70"
      [attr.aria-label]="t('peek.label', { id: peek.openId() ?? '' })"
      (close)="peek.close()"
      (click)="closeOnBackdrop($event)"
    >
      @if (peek.openId(); as id) {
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
            <span class="font-mono text-sm text-slate-500 dark:text-slate-400">{{ id }}</span>
            <a class="btn-ghost ms-auto px-2 py-1 text-xs" [routerLink]="['/tasks', id]">{{
              t('peek.fullPage')
            }}</a>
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
            <app-task-details-page [id]="id" [embedded]="true" />
          </div>
        </div>
      }
    </dialog>
  `,
})
export class TaskPeekDialog {
  protected readonly peek = inject(TaskPeek);
  protected readonly t = inject(I18n).t;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');

  constructor() {
    // Another task (or Back) starts at its top.
    effect(() => {
      this.peek.openId();
      this.body()?.nativeElement.scrollTo?.({ top: 0 });
    });

    effect(() => {
      const dialog = this.dialog().nativeElement;
      const shown = dialog.hasAttribute('open');
      // jsdom (unit tests) has no showModal()/close(), so fall back to the attribute.
      if (this.peek.openId() && !shown) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      } else if (!this.peek.openId() && shown) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
    });
  }

  /** Clicks on the dimmed area outside the content land on the <dialog> itself. */
  protected closeOnBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.peek.close();
  }
}
