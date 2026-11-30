import { Component, inject, linkedSignal, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';

/** The settings tab: defaults for new tasks (their estimate and priority). */
@Component({
  selector: 'app-settings-section',
  templateUrl: './settings-section.html',
})
export class SettingsSection {
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  /** In hours, as typed; starts from the saved settings. */
  protected readonly estimateHours = linkedSignal(() =>
    String(this.store.settings().defaultEstimateMinutes / 60),
  );
  protected readonly priorityId = linkedSignal(() => this.store.settings().defaultPriorityId);

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await this.store.updateSettings({
        defaultEstimateMinutes: Number(this.estimateHours()) * 60,
        defaultPriorityId: this.priorityId(),
      });
      this.message.set(this.t('masterData.settings.saved'));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
