import { Component, inject, linkedSignal, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';

/** Sunday first, like the work week here. */
const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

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

  protected toggleDay(day: number, on: boolean): void {
    this.workDays.update((days) =>
      on ? [...days.filter((item) => item !== day), day] : days.filter((item) => item !== day),
    );
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await this.store.updateSettings({
        defaultEstimateMinutes: Number(this.estimateHours()) * 60,
        defaultPriorityId: this.priorityId(),
        workSchedule: { days: this.workDays(), start: this.workStart(), end: this.workEnd() },
      });
      this.message.set(this.t('masterData.settings.saved'));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
