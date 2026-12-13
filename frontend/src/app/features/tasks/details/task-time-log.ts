import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../../core/limits';
import { Task } from '../../../core/models';
import { TaskStore } from '../../../core/task-store';
import { MAX_LOG_MINUTES } from '../../../core/time-tracking';
import { Checks, FormCheck } from '../../../shared/form-check';

/** The API's refusals about one field, shown under it. */
const LOG_FIELDS = {
  'log-time-invalid': 'hours',
  'text-too-long': 'note',
} as const;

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
      <form class="space-y-3" novalidate (submit)="$event.preventDefault(); save()">
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label for="log-hours" class="field-label required">{{ t('timeLog.hours') }}</label>
            <input
              #hoursBox
              id="log-hours"
              type="number"
              min="0"
              max="24"
              step="1"
              inputmode="numeric"
              class="field-input"
              aria-required="true"
              [attr.aria-invalid]="check.invalid('hours')"
              [value]="hours()"
              (input)="hours.set(hoursBox.value); check.edited('hours')"
              (blur)="check.touch('hours')"
            />
            @if (check.message('hours'); as problem) {
              <p class="field-error">{{ problem }}</p>
            }
          </div>
          <div>
            <label for="log-minutes" class="field-label required">{{ t('timeLog.minutes') }}</label>
            <input
              #minutesBox
              id="log-minutes"
              type="number"
              min="0"
              max="59"
              step="5"
              inputmode="numeric"
              class="field-input"
              aria-required="true"
              [attr.aria-invalid]="check.invalid('minutes')"
              [value]="minutes()"
              (input)="minutes.set(minutesBox.value); check.edited('hours')"
              (blur)="check.touch('minutes')"
            />
            @if (check.message('minutes'); as problem) {
              <p class="field-error">{{ problem }}</p>
            }
          </div>
        </div>
        <div>
          <label for="log-note" class="field-label"
            >{{ t('timeLog.note') }}
            <span class="field-optional">{{ t('common.optional') }}</span></label
          >
          <input
            #noteBox
            id="log-note"
            dir="auto"
            class="field-input"
            [attr.maxlength]="noteLimit"
            [attr.aria-invalid]="check.invalid('note')"
            [value]="note()"
            (input)="note.set(noteBox.value); check.edited('note')"
            (blur)="check.touch('note')"
          />
          @if (check.message('note'); as problem) {
            <p class="field-error">{{ problem }}</p>
          }
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="flex justify-end gap-2">
          <button type="button" class="btn-ghost" (click)="close()">
            {{ t('common.cancel') }}
          </button>
          <button type="submit" class="btn-primary" [disabled]="saving()">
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

  private readonly checks = new Checks(this.i18n);
  /**
   * Hours (0–24) and minutes (0–59) are both needed, together at least a minute and at most a day
   * (that problem shows under the hours); the note is optional.
   */
  protected readonly check = new FormCheck(
    computed(() => {
      const hours = this.checks.number(this.hours(), 0, 24, true);
      const minutes = this.checks.number(this.minutes(), 0, 59, true);
      const raw = Number(this.hours() || 0) * 60 + Number(this.minutes() || 0);
      const total = !hours && !minutes && (raw < 1 || raw > MAX_LOG_MINUTES);
      return {
        hours: hours ?? (total ? this.t('errors.log-time-invalid') : null),
        minutes,
        note: this.checks.optionalText(this.note(), TEXT_LIMITS.note),
      };
    }),
  );

  /** Minutes to log, whole; at most a day. */
  protected readonly total = computed(() => {
    const total = Number(this.hours() || 0) * 60 + Number(this.minutes() || 0);
    return Number.isFinite(total) ? Math.min(Math.round(total), MAX_LOG_MINUTES) : 0;
  });

  protected close(): void {
    this.open.set(false);
    this.error.set(null);
    this.check.reset();
  }

  protected async save(): Promise<void> {
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.logTime(this.task().id, this.total(), this.note().trim() || null);
      this.note.set('');
      this.close();
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = this.check.refuseFrom(error, LOG_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}
