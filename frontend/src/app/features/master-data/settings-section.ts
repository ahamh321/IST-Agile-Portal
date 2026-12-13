import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { MAX_ESTIMATE_MINUTES } from '../../core/time-tracking';
import { Checks, FormCheck } from '../../shared/form-check';

/** Sunday first, like the work week here. */
const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

/** 'HH:mm', as the API takes it. */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The API's refusals that are about one field, shown under it. */
const SETTINGS_FIELDS = {
  'invalid-estimate': 'estimate',
  'priority-not-found': 'priority',
  'priority-archived': 'priority',
} as const;

/**
 * The settings tab: defaults for new tasks (their estimate and priority), and the working days and
 * hours, the only time a task's countdown runs.
 */
@Component({
  selector: 'app-settings-section',
  templateUrl: './settings-section.html',
})
export class SettingsSection {
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly week = WEEK;

  /** In hours, as typed; starts from the saved settings. */
  protected readonly estimateHours = linkedSignal(() =>
    String(this.store.settings().defaultEstimateMinutes / 60),
  );
  protected readonly priorityId = linkedSignal(() => this.store.settings().defaultPriorityId);
  protected readonly workDays = linkedSignal(() => [...this.store.settings().workSchedule.days]);
  protected readonly workStart = linkedSignal(() => this.store.settings().workSchedule.start);
  protected readonly workEnd = linkedSignal(() => this.store.settings().workSchedule.end);

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  /** The estimate's range, in hours (the API takes up to MAX_ESTIMATE_MINUTES). */
  protected readonly maxEstimateHours = MAX_ESTIMATE_MINUTES / 60;
  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => {
      const start = this.workStart();
      const end = this.workEnd();
      return {
        estimate: this.checks.number(this.estimateHours(), 0.5, this.maxEstimateHours, true),
        priority: this.priorityId() ? null : this.t('validation.choose'),
        workDays: this.workDays().length > 0 ? null : this.t('errors.schedule-invalid'),
        workStart: this.timeProblem(start),
        workEnd:
          this.timeProblem(end) ??
          (TIME.test(start) && end <= start ? this.t('errors.schedule-invalid') : null),
      };
    }),
  );

  protected toggleDay(day: number, on: boolean): void {
    this.workDays.update((days) =>
      on ? [...days.filter((item) => item !== day), day] : days.filter((item) => item !== day),
    );
  }

  protected async save(): Promise<void> {
    this.message.set(null);
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await this.store.updateSettings({
        defaultEstimateMinutes: Number(this.estimateHours()) * 60,
        defaultPriorityId: this.priorityId(),
        workSchedule: { days: this.workDays(), start: this.workStart(), end: this.workEnd() },
      });
      this.check.reset();
      this.message.set(this.t('masterData.settings.saved'));
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = this.check.refuseFrom(error, SETTINGS_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /** A required 'HH:mm' time. */
  private timeProblem(value: string): string | null {
    return this.checks.required(value) ?? (TIME.test(value) ? null : this.t('validation.time'));
  }
}
