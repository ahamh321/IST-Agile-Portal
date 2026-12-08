import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../../core/limits';
import { Task } from '../../../core/models';
import { TaskStore } from '../../../core/task-store';
import { MAX_LOG_MINUTES } from '../../../core/time-tracking';

/**
 * "Log time": adds work done away from the countdown (a call in the evening, a site visit) to the
 * time worked, with an optional note. For the assignee and the Managers (the 'log-time' action).
 */
@Component({
  selector: 'app-task-time-log',
  template: `
    @if (!open()) {
      <button
        type="button"
        class="btn-secondary w-full px-3 py-1.5 text-xs"
        (click)="open.set(true)"
      >
        {{ t('timeLog.open') }}
      </button>
    } @else {
      <form class="space-y-3" (submit)="$event.preventDefault(); save()">
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label for="log-hours" class="field-label">{{ t('timeLog.hours') }}</label>
            <input
              #hoursBox
              id="log-hours"
              type="number"
              min="0"
              max="24"
              step="1"
              inputmode="numeric"
              class="field-input"
              [value]="hours()"
              (input)="hours.set(hoursBox.value)"
            />
          </div>
          <div>
            <label for="log-minutes" class="field-label">{{ t('timeLog.minutes') }}</label>
            <input
              #minutesBox
              id="log-minutes"
              type="number"
              min="0"
              max="59"
              step="5"
              inputmode="numeric"
              class="field-input"
              [value]="minutes()"
              (input)="minutes.set(minutesBox.value)"
            />
          </div>
        </div>
        <div>
          <label for="log-note" class="field-label"
            >{{ t('timeLog.note') }}
            <span class="font-normal text-slate-400 dark:text-slate-500">{{
              t('common.optional')
            }}</span></label
          >
          <input
            #noteBox
            id="log-note"
            dir="auto"
            class="field-input"
            [attr.maxlength]="noteLimit"
            [value]="note()"
            (input)="note.set(noteBox.value)"
          />
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="flex justify-end gap-2">
          <button type="button" class="btn-ghost" (click)="close()">
            {{ t('common.cancel') }}
          </button>
          <button type="submit" class="btn-primary" [disabled]="saving() || total() <= 0">
            {{ saving() ? t('timeLog.saving') : t('timeLog.save') }}
          </button>
        </div>
      </form>
    }
  `,
})
export class TaskTimeLog {
  readonly task = input.required<Task>();

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly noteLimit = TEXT_LIMITS.note;

  protected readonly open = signal(false);
  protected readonly hours = signal('0');
  protected readonly minutes = signal('30');
  protected readonly note = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Minutes to log, whole; at most a day. */
  protected readonly total = computed(() => {
    const total = Number(this.hours() || 0) * 60 + Number(this.minutes() || 0);
    return Number.isFinite(total) ? Math.min(Math.round(total), MAX_LOG_MINUTES) : 0;
  });

  protected close(): void {
    this.open.set(false);
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.logTime(this.task().id, this.total(), this.note().trim() || null);
      this.note.set('');
      this.close();
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
