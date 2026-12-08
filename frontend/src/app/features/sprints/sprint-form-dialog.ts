import { Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { addDays, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { Sprint, SprintStatus } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Modal } from '../../shared/modal';

/** New sprints last two weeks by default. */
const DEFAULT_DAYS = 13;

/** Adds a sprint, or edits `sprint`: its name, goal, dates and status. */
@Component({
  selector: 'app-sprint-form-dialog',
  imports: [Modal],
  template: `
    <app-modal
      [heading]="sprint() ? t('sprints.form.editTitle') : t('sprints.form.newTitle')"
      [(open)]="open"
    >
      <form class="space-y-4" (submit)="$event.preventDefault(); save()">
        <div>
          <label for="sprint-name" class="field-label">{{ t('sprints.form.name') }}</label>
          <input
            #nameBox
            id="sprint-name"
            dir="auto"
            autocomplete="off"
            class="field-input"
            [attr.maxlength]="limits.sprintName"
            [value]="name()"
            (input)="name.set(nameBox.value)"
          />
        </div>
        <div>
          <label for="sprint-goal" class="field-label"
            >{{ t('sprints.form.goal') }}
            <span class="font-normal text-slate-400 dark:text-slate-500">{{
              t('common.optional')
            }}</span></label
          >
          <textarea
            #goalBox
            id="sprint-goal"
            rows="2"
            dir="auto"
            class="field-input"
            [attr.maxlength]="limits.sprintGoal"
            [value]="goal()"
            (input)="goal.set(goalBox.value)"
          ></textarea>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="sprint-start" class="field-label">{{ t('sprints.form.start') }}</label>
            <input
              #startBox
              id="sprint-start"
              type="date"
              class="field-input"
              [value]="start()"
              (input)="start.set(startBox.value)"
            />
          </div>
          <div>
            <label for="sprint-end" class="field-label">{{ t('sprints.form.end') }}</label>
            <input
              #endBox
              id="sprint-end"
              type="date"
              class="field-input"
              [min]="start()"
              [value]="end()"
              (input)="end.set(endBox.value)"
            />
          </div>
        </div>
        <div>
          <label for="sprint-status" class="field-label">{{ t('sprints.form.status') }}</label>
          <select
            #statusBox
            id="sprint-status"
            class="field-input"
            (change)="pickStatus(statusBox.value)"
          >
            @for (option of statuses; track option) {
              <option [value]="option" [selected]="status() === option">
                {{ statusLabel(option) }}
              </option>
            }
          </select>
          <p class="field-hint">{{ t('sprints.form.statusHint') }}</p>
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button type="button" class="btn-secondary" (click)="open.set(false)">
            {{ t('common.cancel') }}
          </button>
          <button type="submit" class="btn-primary" [disabled]="saving() || !name().trim()">
            {{ saving() ? t('sprints.form.saving') : t('sprints.form.save') }}
          </button>
        </div>
      </form>
    </app-modal>
  `,
})
export class SprintFormDialog {
  readonly open = model(false);
  /** The sprint to edit; null adds a new one. */
  readonly sprint = input<Sprint | null>(null);
  readonly saved = output<Sprint>();

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly limits = TEXT_LIMITS;
  protected readonly statuses: readonly SprintStatus[] = ['planned', 'active', 'completed'];

  protected readonly name = signal('');
  protected readonly goal = signal('');
  protected readonly start = signal('');
  protected readonly end = signal('');
  protected readonly status = signal<SprintStatus>('planned');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    // Each time it opens, start from the sprint being edited, or a fresh two weeks from today.
    effect(() => {
      if (!this.open()) return;
      const sprint = this.sprint();
      untracked(() => {
        const today = todayKey();
        this.name.set(
          sprint?.name ??
            this.t('sprints.form.defaultName', { n: this.store.sprints().length + 1 }),
        );
        this.goal.set(sprint?.goal ?? '');
        this.start.set(sprint?.startDate ?? today);
        this.end.set(sprint?.endDate ?? toDateKey(addDays(new Date(), DEFAULT_DAYS)));
        this.status.set(sprint?.status ?? 'planned');
        this.error.set(null);
      });
    });
  }

  protected statusLabel(status: SprintStatus): string {
    return this.t(`sprints.status.${status}`);
  }

  protected pickStatus(value: string): void {
    this.status.set(this.statuses.find((status) => status === value) ?? 'planned');
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    const input = {
      name: this.name(),
      goal: this.goal(),
      startDate: this.start(),
      endDate: this.end(),
      status: this.status(),
    };
    try {
      const current = this.sprint();
      const sprint = current
        ? await this.store.updateSprint(current.id, input)
        : await this.store.createSprint(input);
      this.open.set(false);
      this.saved.emit(sprint);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
