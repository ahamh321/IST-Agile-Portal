import {
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { byName } from '../../core/collections';
import { canBeUpdateSubject, managesDailyUpdates, sameSubject } from '../../core/daily-updates';
import { DailyUpdateInput } from '../../core/data/portal-api';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { DailyUpdate } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Modal } from '../../shared/modal';

/**
 * Whose update it is, as the "For" select holds it: 'self', 'u:<userId>' for a team member or
 * 'p:<projectId>' for a project's team.
 */
export type UpdateSubjectKey = 'self' | `u:${string}` | `p:${string}`;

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
      <form class="space-y-4" (submit)="$event.preventDefault(); save()">
        <div class="grid gap-4 sm:grid-cols-2">
          @if (manager()) {
            <div>
              <label for="du-for" class="field-label">{{ t('dailyUpdates.form.for') }}</label>
              <select
                #forBox
                id="du-for"
                class="field-input"
                [disabled]="editing() !== null"
                (change)="pickSubject(forBox.value)"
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
            </div>
          }
          <div>
            <label for="du-date" class="field-label">{{ t('dailyUpdates.form.date') }}</label>
            <input
              #dateBox
              id="du-date"
              type="date"
              class="field-input"
              [max]="today"
              [value]="date()"
              (input)="date.set(dateBox.value)"
            />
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
          <label for="du-done" class="field-label">{{ t('dailyUpdates.form.done') }}</label>
          <textarea
            #doneBox
            id="du-done"
            rows="3"
            dir="auto"
            class="field-input"
            [attr.maxlength]="limits.note"
            [placeholder]="t('dailyUpdates.form.donePlaceholder')"
            [value]="done()"
            (input)="done.set(doneBox.value)"
          ></textarea>
        </div>
        <div>
          <label for="du-next" class="field-label"
            >{{ t('dailyUpdates.form.next') }}
            <span class="font-normal text-slate-400 dark:text-slate-500">{{
              t('common.optional')
            }}</span></label
          >
          <textarea
            #nextBox
            id="du-next"
            rows="2"
            dir="auto"
            class="field-input"
            [attr.maxlength]="limits.note"
            [placeholder]="t('dailyUpdates.form.nextPlaceholder')"
            [value]="next()"
            (input)="next.set(nextBox.value)"
          ></textarea>
        </div>
        <div>
          <label for="du-blockers" class="field-label"
            >{{ t('dailyUpdates.form.blockers') }}
            <span class="font-normal text-slate-400 dark:text-slate-500">{{
              t('common.optional')
            }}</span></label
          >
          <textarea
            #blockersBox
            id="du-blockers"
            rows="2"
            dir="auto"
            class="field-input"
            aria-describedby="du-blockers-hint"
            [attr.maxlength]="limits.note"
            [value]="blockers()"
            (input)="blockers.set(blockersBox.value)"
          ></textarea>
          <p id="du-blockers-hint" class="field-hint">{{ t('dailyUpdates.form.blockersHint') }}</p>
        </div>

        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button type="button" class="btn-secondary" (click)="open.set(false)">
            {{ t('common.cancel') }}
          </button>
          <button
            type="submit"
            class="btn-primary"
            [disabled]="saving() || !done().trim() || !date() || existing() !== null"
          >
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
  protected readonly manager = computed(() =>
    managesDailyUpdates(this.store.currentUser(), this.store.rolePermissions()),
  );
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

  protected async save(): Promise<void> {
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
      this.open.set(false);
      this.saved.emit(update);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
