import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../../core/i18n/i18n';
import { MAX_STORY_POINTS } from '../../../core/limits';
import { Task } from '../../../core/models';
import { TaskStore } from '../../../core/task-store';

/**
 * A task's sprint and story points. Everyone sees them; the Managers and the Admin change them
 * (the 'plan' action). Completed sprints aren't offered, except the one the task is already in.
 */
@Component({
  selector: 'app-task-planning',
  imports: [RouterLink],
  template: `
    <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
      {{ t('planning.title') }}
    </h2>
    @if (editable()) {
      <form class="mt-3 grid grid-cols-[1fr_6rem] gap-2" (submit)="$event.preventDefault(); save()">
        <div>
          <label for="plan-sprint" class="field-label">{{ t('planning.sprint') }}</label>
          <select
            #sprintBox
            id="plan-sprint"
            class="field-input"
            (change)="sprintId.set(sprintBox.value)"
          >
            <option value="" [selected]="sprintId() === ''">{{ t('planning.backlog') }}</option>
            @for (sprint of sprintOptions(); track sprint.id) {
              <option [value]="sprint.id" [selected]="sprintId() === sprint.id">
                {{ sprint.name }}
              </option>
            }
          </select>
        </div>
        <div>
          <label for="plan-points" class="field-label">{{ t('planning.points') }}</label>
          <input
            #pointsBox
            id="plan-points"
            type="number"
            min="0"
            [max]="maxPoints"
            step="1"
            inputmode="numeric"
            class="field-input"
            [value]="points()"
            (input)="points.set(pointsBox.value)"
          />
        </div>
        <div class="col-span-2 flex justify-end">
          <button
            type="submit"
            class="btn-secondary px-3 py-1.5 text-xs"
            [disabled]="saving() || !changed()"
          >
            {{ saving() ? t('planning.saving') : t('planning.save') }}
          </button>
        </div>
      </form>
      @if (error()) {
        <p class="error-text mt-2" role="alert">{{ error() }}</p>
      }
    } @else {
      <dl class="mt-3 space-y-2 text-sm">
        <div class="flex justify-between gap-3">
          <dt class="text-slate-500 dark:text-slate-400">{{ t('planning.sprint') }}</dt>
          <dd class="font-medium text-slate-900 dark:text-slate-100">
            @if (sprint(); as current) {
              <a routerLink="/sprints" class="hover:underline">{{ current.name }}</a>
            } @else {
              {{ t('planning.backlog') }}
            }
          </dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-slate-500 dark:text-slate-400">{{ t('planning.points') }}</dt>
          <dd class="font-medium text-slate-900 dark:text-slate-100">
            {{ task().storyPoints ?? '—' }}
          </dd>
        </div>
      </dl>
    }
  `,
})
export class TaskPlanning {
  readonly task = input.required<Task>();
  /** Whether the user plans sprints (the 'plan' action). */
  readonly editable = input(false);

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly maxPoints = MAX_STORY_POINTS;

  protected readonly sprint = computed(() =>
    this.store.sprints().find((sprint) => sprint.id === this.task().sprintId),
  );
  protected readonly sprintOptions = computed(() =>
    this.store
      .sprints()
      .filter((sprint) => sprint.status !== 'completed' || sprint.id === this.task().sprintId),
  );

  protected readonly sprintId = linkedSignal(() => this.task().sprintId ?? '');
  protected readonly points = linkedSignal(() => String(this.task().storyPoints ?? ''));
  protected readonly changed = computed(
    () =>
      this.sprintId() !== (this.task().sprintId ?? '') ||
      this.points() !== String(this.task().storyPoints ?? ''),
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      const points = this.points().trim();
      await this.store.planTask(this.task().id, {
        sprintId: this.sprintId() || null,
        storyPoints: points === '' ? null : Number(points),
      });
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
