import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { addDays, parseDateValue, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { Sprint, SprintStatus } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';

/** New sprints last two weeks by default. */
const DEFAULT_DAYS = 13;

/** The API's refusals that are about one field of the form, shown under it. */
const SPRINT_FIELDS = {
  'name-required': 'name',
  'sprint-exists': 'name',
  'sprint-dates': 'end',
  'invalid-due-date': 'start',
  'sprint-active': 'status',
} as const;

/** Adds a sprint, or edits `sprint`: its name, goal, dates and status. */
@Component({
  selector: 'app-sprint-form-dialog',
  imports: [Modal],
  template: `
    <app-modal
      [heading]="sprint() ? t('sprints.form.editTitle') : t('sprints.form.newTitle')"
      [(open)]="open"
    >
      <form class="space-y-4" novalidate (submit)="$event.preventDefault(); save()">
        @if (addedNext()) {
          <p class="notice-success" role="status">{{ addedNext() }}</p>
        }
        <div>
          <label for="sprint-name" class="field-label required">{{ t('sprints.form.name') }}</label>
          <input
            #nameBox
            id="sprint-name"
            dir="auto"
            autocomplete="off"
            aria-required="true"
            class="field-input"
            [attr.maxlength]="limits.sprintName"
            [attr.aria-invalid]="check.invalid('name')"
            [value]="name()"
            (input)="name.set(nameBox.value); check.edited('name')"
            (blur)="check.touch('name')"
          />
          @if (check.message('name'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          }
        </div>
        <!-- The goal is optional: it shows only when editing -->
        @if (sprint()) {
          <div>
            <label for="sprint-goal" class="field-label"
              >{{ t('sprints.form.goal') }}
              <span class="field-optional">{{ t('common.optional') }}</span></label
            >
            <textarea
              #goalBox
              id="sprint-goal"
              rows="2"
              dir="auto"
              class="field-input"
              [attr.maxlength]="limits.sprintGoal"
              [attr.aria-invalid]="check.invalid('goal')"
              [value]="goal()"
              (input)="goal.set(goalBox.value); check.edited('goal')"
              (blur)="check.touch('goal')"
            ></textarea>
            @if (check.message('goal'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
          </div>
        }
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label for="sprint-start" class="field-label required">{{
              t('sprints.form.start')
            }}</label>
            <input
              #startBox
              id="sprint-start"
              type="date"
              aria-required="true"
              class="field-input"
              [attr.aria-invalid]="check.invalid('start')"
              [value]="start()"
              (input)="start.set(startBox.value); check.edited('start'); check.edited('end')"
              (blur)="check.touch('start')"
            />
            @if (check.message('start'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
          </div>
          <div>
            <label for="sprint-end" class="field-label required">{{ t('sprints.form.end') }}</label>
            <input
              #endBox
              id="sprint-end"
              type="date"
              aria-required="true"
              class="field-input"
              [min]="start()"
              [attr.aria-invalid]="check.invalid('end')"
              [value]="end()"
              (input)="end.set(endBox.value); check.edited('end')"
              (blur)="check.touch('end')"
            />
            @if (check.message('end'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
          </div>
        </div>
        <div>
          <label for="sprint-status" class="field-label required">{{
            t('sprints.form.status')
          }}</label>
          <select
            #statusBox
            id="sprint-status"
            aria-required="true"
            class="field-input"
            [attr.aria-invalid]="check.invalid('status')"
            (change)="pickStatus(statusBox.value); check.edited('status')"
          >
            @for (option of statuses; track option) {
              <option [value]="option" [selected]="status() === option">
                {{ statusLabel(option) }}
              </option>
            }
          </select>
          @if (check.message('status'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          }
          <p class="field-hint">{{ t('sprints.form.statusHint') }}</p>
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button type="button" class="btn-secondary" (click)="open.set(false)">
            {{ t('common.cancel') }}
          </button>
          @if (!sprint()) {
            <button type="button" class="btn-secondary" [disabled]="saving()" (click)="save(true)">
              {{ t('common.saveAndAddAnother') }}
            </button>
          }
          <button type="submit" class="btn-primary" [disabled]="saving()">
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
  /** After "Save & add another": which sprint was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('nameBox');

  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      name: this.checks.text(this.name(), TEXT_LIMITS.sprintName),
      goal: this.checks.optionalText(this.goal(), TEXT_LIMITS.sprintGoal),
      start: this.checks.required(this.start()),
      end: this.checks.first(
        this.checks.required(this.end()),
        this.checks.dateOrder(this.start(), this.end()),
      ),
      status: null,
    })),
  );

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
        this.addedNext.set(null);
        this.check.reset();
      });
    });
  }

  protected statusLabel(status: SprintStatus): string {
    return this.t(`sprints.status.${status}`);
  }

  protected pickStatus(value: string): void {
    this.status.set(this.statuses.find((status) => status === value) ?? 'planned');
  }

  /**
   * Saves the sprint. `addAnother` (only while adding) keeps the form open for the next sprint,
   * which starts the day after this one ends and is planned.
   */
  protected async save(addAnother = false): Promise<void> {
    this.addedNext.set(null);
    if (!this.check.submit()) return;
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
      this.saved.emit(sprint);
      if (addAnother && !current) {
        this.startNext(sprint);
        return;
      }
      this.open.set(false);
    } catch (error) {
      const message = this.i18n.error(error);
      this.error.set(this.check.refuseFrom(error, SPRINT_FIELDS, message) ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /** Empties the form for the next sprint: two weeks from the day after `added` ends. */
  private startNext(added: Sprint): void {
    const start = addDays(parseDateValue(added.endDate), 1);
    this.name.set(this.t('sprints.form.defaultName', { n: this.store.sprints().length + 1 }));
    this.goal.set('');
    this.start.set(toDateKey(start));
    this.end.set(toDateKey(addDays(start, DEFAULT_DAYS)));
    this.status.set('planned');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: added.name }));
    setTimeout(() => this.nameBox()?.nativeElement.focus());
  }
}
