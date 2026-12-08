import { Component, inject, model, signal } from '@angular/core';
import { Router } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { Modal } from '../../shared/modal';
import { homeFor } from '../sidebar/nav-links';

/** Testing shortcut (local copy only): asks before putting the demo data back as it started. */
@Component({
  selector: 'app-reset-demo-dialog',
  imports: [Modal],
  template: `
    <app-modal [heading]="t('reset.title')" [description]="t('reset.description')" [(open)]="open">
      <p class="text-sm text-slate-600 dark:text-slate-300">{{ t('reset.warning') }}</p>
      <div class="mt-6 flex justify-end gap-3">
        <button type="button" class="btn-secondary" (click)="open.set(false)">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="btn-danger" [disabled]="resetting()" (click)="reset()">
          {{ resetting() ? t('reset.working') : t('reset.confirm') }}
        </button>
      </div>
    </app-modal>
  `,
})
export class ResetDemoDialog {
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly store = inject(TaskStore);
  protected readonly t = inject(I18n).t;

  readonly open = model(false);
  protected readonly resetting = signal(false);

  protected async reset(): Promise<void> {
    this.resetting.set(true);
    try {
      await this.store.resetDemoData();
      this.open.set(false);
      await this.router.navigateByUrl(homeFor(this.session.currentUser()));
    } finally {
      this.resetting.set(false);
    }
  }
}
