import { Component, Service, inject, signal } from '@angular/core';
import { I18n } from '../core/i18n/i18n';

/** A short message at the bottom of the screen, maybe with one action (such as Undo). */
export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'error';
  action?: { label: string; run: () => Promise<void> | void };
}

/** How long a toast stays: 8 seconds, enough to read it and press Undo. */
export const TOAST_MS = 8_000;

/** Shows toasts (see ToastOutlet, placed once in the shell). */
@Service()
export class Toaster {
  private readonly list = signal<Toast[]>([]);
  private nextId = 1;

  readonly toasts = this.list.asReadonly();

  show(message: string, options: Pick<Toast, 'action'> & { kind?: Toast['kind'] } = {}): void {
    const toast: Toast = { id: this.nextId++, message, kind: options.kind ?? 'info', ...options };
    this.list.update((toasts) => [...toasts.slice(-2), toast]);
    setTimeout(() => this.dismiss(toast.id), TOAST_MS);
  }

  dismiss(id: number): void {
    this.list.update((toasts) => toasts.filter((toast) => toast.id !== id));
  }
}

/** Where toasts appear: the bottom of the screen, announced to screen readers. */
@Component({
  selector: 'app-toast-outlet',
  host: {
    class:
      'pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4',
    'aria-live': 'polite',
  },
  template: `
    @for (toast of toaster.toasts(); track toast.id) {
      <div
        class="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-sm shadow-xl"
        [class]="
          toast.kind === 'error'
            ? 'bg-rose-700 text-white'
            : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
        "
        role="status"
      >
        <span class="min-w-0 flex-1">{{ toast.message }}</span>
        @if (toast.action; as action) {
          <button
            type="button"
            class="shrink-0 rounded-md px-2 py-1 font-semibold underline-offset-2 hover:underline"
            (click)="runAction(toast.id, action.run)"
          >
            {{ action.label }}
          </button>
        }
        <button
          type="button"
          class="shrink-0 rounded-md px-1.5 py-1 opacity-70 hover:opacity-100"
          [attr.aria-label]="t('common.dismiss')"
          (click)="toaster.dismiss(toast.id)"
        >
          ✕
        </button>
      </div>
    }
  `,
})
export class ToastOutlet {
  protected readonly toaster = inject(Toaster);
  protected readonly t = inject(I18n).t;

  protected async runAction(id: number, run: () => Promise<void> | void): Promise<void> {
    this.toaster.dismiss(id);
    await run();
  }
}
