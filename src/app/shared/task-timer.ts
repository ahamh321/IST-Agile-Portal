import { Component, computed, inject, input } from '@angular/core';
import { Clock } from '../core/clock';
import { I18n } from '../core/i18n/i18n';
import { Task } from '../core/models';
import { TaskStore } from '../core/task-store';
import {
  isTimerRunning,
  isWorkingTime,
  percentUsed,
  remainingMinutes,
  workedMinutes,
} from '../core/time-tracking';

@Component({
  selector: 'app-task-timer',
  template: `
    @if (task().estimateMinutes !== null) {
      @let remaining = left();
      @let running = isRunning();
      <div class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span
            class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium"
            [class]="
              running
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 ring-inset dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/25'
                : 'bg-slate-100 text-slate-600 ring-1 ring-slate-500/15 ring-inset dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-600/40'
            "
          >
            <span
              class="size-1.5 rounded-full"
              [class]="
                running ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-slate-400 dark:bg-slate-500'
              "
              aria-hidden="true"
            ></span>
            {{
              running ? (offHours() ? t('timer.offHours') : t('timer.running')) : t('timer.paused')
            }}
          </span>
          @if (remaining !== null) {
            <span
              class="font-mono font-medium tabular-nums"
              [class]="
                remaining < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-700 dark:text-slate-200'
              "
            >
              {{
                remaining < 0
                  ? t('timer.over', { time: i18n.duration(remaining) })
                  : t('timer.left', { time: i18n.duration(remaining) })
              }}
            </span>
          }
        </div>

        <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            class="h-full rounded-full transition-all"
            [class]="
              remaining !== null && remaining < 0
                ? 'bg-rose-500 dark:bg-rose-400'
                : 'bg-brand-600 dark:bg-sky-400'
            "
            [style.width.%]="percent()"
          ></div>
        </div>

        @if (detailed()) {
          <dl class="grid grid-cols-2 gap-2 pt-1 text-xs">
            <div>
              <dt class="text-slate-500 dark:text-slate-400">{{ t('timer.estimate') }}</dt>
              <dd class="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                {{ i18n.duration(task().estimateMinutes ?? 0) }}
              </dd>
            </div>
            <div>
              <dt class="text-slate-500 dark:text-slate-400">{{ t('timer.worked') }}</dt>
              <dd class="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                {{ i18n.duration(worked()) }}
              </dd>
            </div>
          </dl>
          @if (!running && worked() === 0 && task().status === 'assigned') {
            <p class="text-xs text-slate-500 dark:text-slate-400">{{ t('timer.notStarted') }}</p>
          }
        }
      </div>
    }
  `,
})
export class TaskTimer {
  readonly task = input.required<Task>();
  readonly detailed = input(false);

  private readonly clock = inject(Clock);
  private readonly store = inject(TaskStore);
  /** Countdowns use up working hours only (master data → Settings). */
  private readonly schedule = computed(() => this.store.settings().workSchedule);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly isRunning = computed(() => isTimerRunning(this.task()));
  protected readonly worked = computed(() =>
    workedMinutes(this.task(), this.clock.now(), this.schedule()),
  );
  protected readonly left = computed(() =>
    remainingMinutes(this.task(), this.clock.now(), this.schedule()),
  );
  protected readonly percent = computed(() =>
    percentUsed(this.task(), this.clock.now(), this.schedule()),
  );
  /** Running, but outside working hours: the countdown waits until work starts again. */
  protected readonly offHours = computed(
    () => this.isRunning() && !isWorkingTime(this.clock.now(), this.schedule()),
  );
}
