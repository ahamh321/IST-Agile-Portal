import { Component, ElementRef, effect, inject, input, model, viewChild } from '@angular/core';
import { I18n } from '../core/i18n/i18n';

let nextId = 0;

/**
 * A dialog built on the browser's native <dialog>: focus stays inside, and the backdrop dims the
 * page. The ✕ button or Esc closes it; a click outside doesn't, so nothing typed is lost by a
 * stray click. Bind `[(open)]` to show or hide it; the content is projected.
 */
@Component({
  selector: 'app-modal',
  template: `
    <dialog
      #dialog
      class="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/55 dark:border-slate-800 dark:bg-night-surface dark:text-slate-100 dark:backdrop:bg-black/70"
      [attr.aria-labelledby]="titleId"
      (close)="open.set(false)"
    >
      <div class="p-5 sm:p-6">
        <div class="flex items-start gap-3">
          <h2
            [id]="titleId"
            class="min-w-0 flex-1 font-display text-lg font-semibold text-slate-900 dark:text-slate-100"
          >
            {{ heading() }}
          </h2>
          <button
            type="button"
            class="btn-ghost -me-2 -mt-1 shrink-0 px-2 py-1"
            [attr.aria-label]="t('common.close')"
            (click)="open.set(false)"
          >
            ✕
          </button>
        </div>
        @if (description()) {
          <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">{{ description() }}</p>
        }
        <div class="mt-5">
          <ng-content />
        </div>
      </div>
    </dialog>
  `,
})
export class Modal {
  readonly heading = input.required<string>();
  readonly description = input<string>();
  readonly open = model(false);

  protected readonly t = inject(I18n).t;
  protected readonly titleId = `modal-title-${nextId++}`;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      const shown = dialog.hasAttribute('open');
      // jsdom (unit tests) has no showModal()/close(), so fall back to the attribute.
      if (this.open() && !shown) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      } else if (!this.open() && shown) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
    });
  }
}
