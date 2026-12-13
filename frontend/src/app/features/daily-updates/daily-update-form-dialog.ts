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
import { byName } from '../../core/collections';
import { canBeUpdateSubject, managesDailyUpdates, sameSubject } from '../../core/daily-updates';
import { DailyUpdateInput } from '../../core/data/portal-api';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { DailyUpdate } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';

/**
 * Whose update it is, as the "For" select holds it: 'self', 'u:<userId>' for a team member or
 * 'p:<projectId>' for a project's team.
 */
export type UpdateSubjectKey = 'self' | `u:${string}` | `p:${string}`;

/** The API's refusals that are about one field of the form, shown under it. */
const UPDATE_FIELDS = {
  'daily-update-person-invalid': 'subject',
  'date-required': 'date',
  'invalid-due-date': 'date',
  'daily-update-future': 'date',
  'daily-update-exists': 'date',
  'daily-update-done-required': 'done',
} as const;

/**
 * Adds a daily update, or edits `update`. Everyone writes their own; Managers also pick a team
 * member or a project's team under "For". Editing keeps whose update it is.
 */
@Component({
  selector: 'app-daily-update-form-dialog',
  imports: [Modal],
  template: `
    <app-modal
      [heading]="editing() ? t('dailyUpdates.form.editTitle') : t('dailyUpdates.form.newTitle')"
      [(open)]="open"
    >
      <form class="space-y-4" novalidate (submit)="$event.preventDefault(); save()">
        @if (addedNext()) {
          <p class="notice-success" role="status">{{ addedNext() }}</p>
        }
        <div class="grid gap-4 sm:grid-cols-2">
          @if (manager()) {
            <div>
              <label for="du-for" class="field-label required">{{
                t('dailyUpdates.form.for')
              }}</label>
              <select
                #forBox
                id="du-for"
                aria-required="true"
                class="field-input"
                [disabled]="editing() !== null"
                [attr.aria-invalid]="check.invalid('subject')"
                (change)="pickSubject(forBox.value); check.edited('subject'); check.edited('date')"
              >
                <option value="self" [selected]="subject() === 'self'">
                  {{ t('dailyUpdates.form.myself') }}
                </option>
                @if (people().length > 0) {
                  <optgroup [label]="t('dailyUpdates.people')">
                    @for (person of people(); track person.id) {
                      <option
                        [value]="'u:' + person.id"
                        [selected]="subject() === 'u:' + person.id"
                      >
                        {{ person.name }}
                      </option>
                    }
                  </optgroup>
                }
                @if (teams().length > 0) {
                  <optgroup [label]="t('dailyUpdates.teams')">
                    @for (project of teams(); track project.id) {
                      <option
                        [value]="'p:' + project.id"
                        [selected]="subject() === 'p:' + project.id"
                      >
                        {{ t('dailyUpdates.teamOf', { project: project.name }) }}
                      </option>
                    }
                  </optgroup>
                }
              </select>
              @if (check.message('subject'); as problem) {
                <p class="field-error" role="alert">{{ problem }}</p>
              }
            </div>
          }
          <div>
            <label for="du-date" class="field-label required">{{
              t('dailyUpdates.form.date')
            }}</label>
            <input
              #dateBox
              id="du-date"
              type="date"
              aria-required="true"
              class="field-input"
              [max]="today"
              [attr.aria-invalid]="check.invalid('date')"
              [value]="date()"
              (input)="date.set(dateBox.value); check.edited('date')"
              (blur)="check.touch('date')"
            />
            @if (check.message('date'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
          </div>
        </div>

        @if (existing(); as other) {
          <div
            class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
            role="status"
          >
            <span>{{ t('dailyUpdates.form.exists') }}</span>
            <button
              type="button"
              class="font-medium underline underline-offset-2 pointer-coarse:min-h-11"
              (click)="startEditing(other)"
            >
              {{ t('dailyUpdates.form.openExisting') }}
            </button>
          </div>
        }

        <div>
          <label for="du-done" class="field-label required">{{
            t('dailyUpdates.form.done')
          }}</label>
          <textarea
            #doneBox
            id="du-done"
            rows="3"
            dir="auto"
            aria-required="true"
            class="field-input"
            [attr.maxlength]="limits.note"
            [attr.aria-invalid]="check.invalid('done')"
            [placeholder]="t('dailyUpdates.form.donePlaceholder')"
            [value]="done()"
            (input)="done.set(doneBox.value); check.edited('done')"
            (blur)="check.touch('done')"
          ></textarea>
          @if (check.message('done'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          }
        </div>
        <!-- Optional details show only when editing: adding asks for what was done -->
        @if (editing()) {
          <div>
            <label for="du-next" class="field-label"
              >{{ t('dailyUpdates.form.next') }}
              <span class="field-optional">{{ t('common.optional') }}</span></label
            >
            <textarea
              #nextBox
              id="du-next"
              rows="2"
              dir="auto"
              class="field-input"
              [attr.maxlength]="limits.note"
              [attr.aria-invalid]="check.invalid('next')"
              [placeholder]="t('dailyUpdates.form.nextPlaceholder')"
              [value]="next()"
              (input)="next.set(nextBox.value); check.edited('next')"
              (blur)="check.touch('next')"
            ></textarea>
            @if (check.message('next'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
          </div>
          <div>
            <label for="du-blockers" class="field-label"
              >{{ t('dailyUpdates.form.blockers') }}
              <span class="field-optional">{{ t('common.optional') }}</span></label
            >
            <textarea
              #blockersBox
              id="du-blockers"
              rows="2"
              dir="auto"
              class="field-input"
              aria-describedby="du-blockers-hint"
              [attr.maxlength]="limits.note"
              [attr.aria-invalid]="check.invalid('blockers')"
              [value]="blockers()"
              (input)="blockers.set(blockersBox.value); check.edited('blockers')"
              (blur)="check.touch('blockers')"
            ></textarea>
            @if (check.message('blockers'); as problem) {
              <p class="field-error" role="alert">{{ problem }}</p>
            }
            <p id="du-blockers-hint" class="field-hint">
              {{ t('dailyUpdates.form.blockersHint') }}
            </p>
          </div>
        }

        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button type="button" class="btn-secondary" (click)="open.set(false)">
            {{ t('common.cancel') }}
          </button>
          @if (canAddAnother()) {
            <button
              type="button"
              class="btn-secondary"
              [disabled]="saving() || existing() !== null"
              (click)="save(true)"
            >
              {{ t('common.saveAndAddAnother') }}
            </button>
          }
          <button type="submit" class="btn-primary" [disabled]="saving() || existing() !== null">
            {{ saving() ? t('dailyUpdates.form.saving') : t('dailyUpdates.form.save') }}
          </button>
        </div>
      </form>
    </app-modal>
  `,
})
export class DailyUpdateFormDialog {
  readonly open = model(false);
  /** The update to edit; null adds a new one. */
  readonly update = input<DailyUpdate | null>(null);
  readonly saved = output<DailyUpdate>();

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly limits = TEXT_LIMITS;
  protected readonly today = todayKey();

  /** Writes for team members and project teams too. */
  protected readonly manager = computed(() => managesDailyUpdates(this.store.currentUser()));
  /** Active Tech Support members and engineers, besides the Manager themselves. */
  protected readonly people = computed(() => {
    const me = this.store.currentUser()?.id;
    const chosen = this.editing()?.userId;
    return byName(
      this.store
        .users()
        .filter((user) => user.id !== me && (canBeUpdateSubject(user) || user.id === chosen)),
    );
  });
  protected readonly teams = computed(() => {
    const chosen = this.editing()?.projectId;
    return byName(
      this.store.projects().filter((project) => project.active || project.id === chosen),
    );
  });

  /** The update being edited: the one given, or one opened from the "already exists" note. */
  protected readonly editing = signal<DailyUpdate | null>(null);
  protected readonly subject = signal<UpdateSubjectKey>('self');
  protected readonly date = signal('');
  protected readonly done = signal('');
  protected readonly next = signal('');
  protected readonly blockers = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** After "Save & add another": whose update was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly doneBox = viewChild<ElementRef<HTMLTextAreaElement>>('doneBox');

  /** A Manager adding one for someone else or a team can go on to the next person or team. */
  protected readonly canAddAnother = computed(
    () => this.manager() && this.editing() === null && this.subject() !== 'self',
  );

  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      subject: null,
      date: this.checks.first(
        this.checks.required(this.date()),
        this.date() > todayKey() ? this.t('validation.dateFuture') : null,
      ),
      done: this.checks.text(this.done(), TEXT_LIMITS.note),
      next: this.checks.optionalText(this.next(), TEXT_LIMITS.note),
      blockers: this.checks.optionalText(this.blockers(), TEXT_LIMITS.note),
    })),
  );

  /** When adding: the update this person or team already has for the chosen day, if any. */
  protected readonly existing = computed(() => {
    if (this.editing()) return null;
    const subject = this.subjectFields();
    const date = this.date();
    return (
      this.store.dailyUpdates().find((item) => item.date === date && sameSubject(item, subject)) ??
      null
    );
  });

  constructor() {
    // Each time it opens, start from the update being edited, or a fresh one for today.
    effect(() => {
      if (!this.open()) return;
      const update = this.update();
      untracked(() => {
        if (update) {
          this.startEditing(update);
        } else {
          this.editing.set(null);
          this.subject.set('self');
          this.date.set(todayKey());
          this.done.set('');
          this.next.set('');
          this.blockers.set('');
        }
        this.error.set(null);
        this.addedNext.set(null);
        this.check.reset();
      });
    });
  }

  protected startEditing(update: DailyUpdate): void {
    const me = this.store.currentUser()?.id;
    this.editing.set(update);
    this.subject.set(
      update.projectId
        ? `p:${update.projectId}`
        : update.userId && update.userId !== me
          ? `u:${update.userId}`
          : 'self',
    );
    this.date.set(update.date);
    this.done.set(update.done);
    this.next.set(update.next);
    this.blockers.set(update.blockers);
    this.error.set(null);
    this.addedNext.set(null);
    this.check.reset();
  }

  protected pickSubject(value: string): void {
    const valid = value === 'self' || value.startsWith('u:') || value.startsWith('p:');
    this.subject.set(valid ? (value as UpdateSubjectKey) : 'self');
  }

  /** The chosen subject as an update stores it. */
  private subjectFields(): Pick<DailyUpdateInput, 'userId' | 'projectId'> {
    const key = this.subject();
    if (key.startsWith('p:')) return { userId: null, projectId: key.slice(2) };
    if (key.startsWith('u:')) return { userId: key.slice(2), projectId: null };
    return { userId: this.store.currentUser()?.id ?? null, projectId: null };
  }

  /**
   * Saves the update. `addAnother` (a Manager adding one for someone else or a team) keeps the
   * form open on the same day, emptied for the next person or team.
   */
  protected async save(addAnother = false): Promise<void> {
    this.addedNext.set(null);
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    const input: DailyUpdateInput = {
      ...this.subjectFields(),
      date: this.date(),
      done: this.done(),
      next: this.next(),
      blockers: this.blockers(),
    };
    try {
      const current = this.editing();
      const update = current
        ? await this.store.updateDailyUpdate(current.id, input)
        : await this.store.createDailyUpdate(input);
      this.saved.emit(update);
      if (addAnother && !current) {
        this.startNext();
        return;
      }
      this.open.set(false);
    } catch (error) {
      const message = this.i18n.error(error);
      this.error.set(this.check.refuseFrom(error, UPDATE_FIELDS, message) ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /** Empties the texts for the next person or team, keeping the day. */
  private startNext(): void {
    const added = this.subjectName();
    this.done.set('');
    this.next.set('');
    this.blockers.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: added }));
    setTimeout(() => this.doneBox()?.nativeElement.focus());
  }

  /** Who the chosen subject is, as the "For" select shows it. */
  private subjectName(): string {
    const { userId, projectId } = this.subjectFields();
    if (projectId) {
      return this.t('dailyUpdates.teamOf', { project: this.store.project(projectId)?.name ?? '' });
    }
    return this.store.user(userId ?? '')?.name ?? '';
  }
}
