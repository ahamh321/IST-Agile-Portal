import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { BurndownDay } from './burndown';

const WIDTH = 640;
const HEIGHT = 240;
const PAD = { top: 16, end: 72, bottom: 28, start: 36 };

/**
 * A sprint's burndown: open story points per day (solid, brand blue) against the ideal straight
 * line (dashed, slate). One y-axis, recessive grid, a legend and direct labels at the line ends,
 * a crosshair with the day's numbers on hover or focus, and the same numbers as a table.
 *
 * Colors (checked with the dataviz palette validator): blue-600 / slate-500 on light surfaces,
 * sky-500 / slate-500 on dark ones. The ideal line is a gray reference on purpose, and it's
 * dashed and labelled, so the two lines never differ by color alone.
 */
@Component({
  selector: 'app-burndown-chart',
  template: `
    <div
      class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300"
    >
      <span class="flex items-center gap-1.5">
        <svg class="h-2 w-5" viewBox="0 0 20 8" aria-hidden="true">
          <line
            x1="0"
            y1="4"
            x2="20"
            y2="4"
            class="stroke-blue-600 dark:stroke-sky-500"
            stroke-width="2"
          />
        </svg>
        {{ t('sprints.chart.remaining') }}
      </span>
      <span class="flex items-center gap-1.5">
        <svg class="h-2 w-5" viewBox="0 0 20 8" aria-hidden="true">
          <line
            x1="0"
            y1="4"
            x2="20"
            y2="4"
            class="stroke-slate-500"
            stroke-width="2"
            stroke-dasharray="4 3"
          />
        </svg>
        {{ t('sprints.chart.ideal') }}
      </span>
    </div>

    <!-- Time runs left to right in both languages, so the drawing is always LTR. -->
    <div class="relative mt-3" dir="ltr">
      <svg
        class="block h-auto w-full"
        [attr.viewBox]="'0 0 ' + width + ' ' + height"
        role="img"
        [attr.aria-label]="t('sprints.chart.label')"
      >
        @for (tick of yTicks(); track tick.value) {
          <line
            [attr.x1]="pad.start"
            [attr.x2]="width - pad.end"
            [attr.y1]="tick.y"
            [attr.y2]="tick.y"
            class="stroke-slate-200 dark:stroke-slate-800"
            stroke-width="1"
          />
          <text
            [attr.x]="pad.start - 8"
            [attr.y]="tick.y + 4"
            text-anchor="end"
            class="fill-slate-500 text-[11px] dark:fill-slate-400"
          >
            {{ tick.value }}
          </text>
        }
        @for (label of xLabels(); track label.index) {
          <text
            [attr.x]="x(label.index)"
            [attr.y]="height - 8"
            text-anchor="middle"
            class="fill-slate-500 text-[11px] dark:fill-slate-400"
          >
            {{ label.text }}
          </text>
        }

        <polyline
          [attr.points]="idealPoints()"
          fill="none"
          class="stroke-slate-500"
          stroke-width="2"
          stroke-dasharray="6 4"
          stroke-linecap="round"
        />
        <polyline
          [attr.points]="remainingPoints()"
          fill="none"
          class="stroke-blue-600 dark:stroke-sky-500"
          stroke-width="2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />

        <!-- Direct labels at the ends of the lines -->
        @if (idealEnd(); as end) {
          <text
            [attr.x]="end.x + 6"
            [attr.y]="end.y + 4"
            class="fill-slate-600 text-[11px] dark:fill-slate-300"
          >
            {{ t('sprints.chart.ideal') }}
          </text>
        }
        @if (remainingEnd(); as end) {
          <circle
            [attr.cx]="end.x"
            [attr.cy]="end.y"
            r="4"
            class="fill-blue-600 stroke-white dark:fill-sky-500 dark:stroke-night-surface"
            stroke-width="2"
          />
          <text
            [attr.x]="end.x + 8"
            [attr.y]="end.y - 6"
            class="fill-slate-900 text-[11px] font-semibold dark:fill-slate-100"
          >
            {{ end.value }}
          </text>
        }

        @if (hovered(); as day) {
          <line
            [attr.x1]="x(day.index)"
            [attr.x2]="x(day.index)"
            [attr.y1]="pad.top"
            [attr.y2]="height - pad.bottom"
            class="stroke-slate-400 dark:stroke-slate-500"
            stroke-width="1"
          />
          @if (day.remaining !== null) {
            <circle
              [attr.cx]="x(day.index)"
              [attr.cy]="y(day.remaining)"
              r="4"
              class="fill-blue-600 stroke-white dark:fill-sky-500 dark:stroke-night-surface"
              stroke-width="2"
            />
          }
        }

        <!-- Hit areas, a column per day: wider than the line, for mouse, touch and keyboard -->
        @for (day of days(); track day.date; let index = $index) {
          <rect
            [attr.x]="x(index) - step() / 2"
            [attr.y]="pad.top"
            [attr.width]="step()"
            [attr.height]="height - pad.top - pad.bottom"
            fill="transparent"
            tabindex="0"
            [attr.aria-label]="describe(day)"
            (pointerenter)="hoveredIndex.set(index)"
            (pointerleave)="hoveredIndex.set(null)"
            (focus)="hoveredIndex.set(index)"
            (blur)="hoveredIndex.set(null)"
          />
        }
      </svg>

      @if (hovered(); as day) {
        <div
          class="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-night-surface"
          [style.left.%]="(x(day.index) / width) * 100"
          [attr.dir]="i18n.dir()"
        >
          <p class="font-medium text-slate-900 dark:text-slate-100">
            {{ i18n.date(day.date, 'weekday') }}
          </p>
          <p class="mt-1 text-slate-600 dark:text-slate-300">
            {{ t('sprints.chart.remaining') }}:
            <span class="font-semibold tabular-nums">{{ day.remaining ?? '—' }}</span>
          </p>
          <p class="text-slate-600 dark:text-slate-300">
            {{ t('sprints.chart.ideal') }}: <span class="tabular-nums">{{ day.ideal }}</span>
          </p>
        </div>
      }
    </div>

    <details class="mt-3 text-xs">
      <summary class="cursor-pointer text-slate-500 dark:text-slate-400">
        {{ t('sprints.chart.table') }}
      </summary>
      <div class="mt-2 max-h-48 overflow-y-auto">
        <table class="w-full text-start">
          <thead class="text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" class="py-1 text-start font-medium">{{ t('sprints.chart.day') }}</th>
              <th scope="col" class="py-1 text-end font-medium">
                {{ t('sprints.chart.remaining') }}
              </th>
              <th scope="col" class="py-1 text-end font-medium">{{ t('sprints.chart.ideal') }}</th>
            </tr>
          </thead>
          <tbody class="text-slate-700 dark:text-slate-300">
            @for (day of days(); track day.date) {
              <tr>
                <td class="py-0.5">{{ i18n.date(day.date) }}</td>
                <td class="py-0.5 text-end tabular-nums">{{ day.remaining ?? '—' }}</td>
                <td class="py-0.5 text-end tabular-nums">{{ day.ideal }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </details>
  `,
})
export class BurndownChart {
  readonly days = input.required<readonly BurndownDay[]>();

  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly pad = PAD;

  protected readonly hoveredIndex = signal<number | null>(null);
  protected readonly hovered = computed(() => {
    const index = this.hoveredIndex();
    const day = index === null ? undefined : this.days()[index];
    return day && index !== null ? { ...day, index } : null;
  });

  /** The top of the scale: the total, rounded up to a tidy number. */
  private readonly top = computed(() => {
    const max = Math.max(1, ...this.days().map((day) => Math.max(day.ideal, day.remaining ?? 0)));
    const unit = max > 50 ? 10 : max > 20 ? 5 : max > 8 ? 2 : 1;
    return Math.ceil(max / unit) * unit;
  });

  protected readonly step = computed(
    () => (WIDTH - PAD.start - PAD.end) / Math.max(1, this.days().length - 1),
  );

  protected readonly yTicks = computed(() => {
    const top = this.top();
    return [0, 0.25, 0.5, 0.75, 1].map((share) => {
      const value = Math.round(top * share);
      return { value, y: this.y(value) };
    });
  });

  /** About six dates along the bottom, always the first and the last. */
  protected readonly xLabels = computed(() => {
    const days = this.days();
    const every = Math.max(1, Math.ceil(days.length / 6));
    return days
      .map((day, index) => ({ index, text: this.shortDate(day.date) }))
      .filter((_, index) => index % every === 0 || index === days.length - 1);
  });

  protected readonly idealPoints = computed(() =>
    this.days()
      .map((day, index) => `${this.x(index)},${this.y(day.ideal)}`)
      .join(' '),
  );
  protected readonly remainingPoints = computed(() =>
    this.days()
      .flatMap((day, index) =>
        day.remaining === null ? [] : [`${this.x(index)},${this.y(day.remaining)}`],
      )
      .join(' '),
  );
  protected readonly idealEnd = computed(() => {
    const days = this.days();
    const last = days.length - 1;
    return last < 0 ? null : { x: this.x(last), y: this.y(days[last].ideal) };
  });
  protected readonly remainingEnd = computed(() => {
    const days = this.days();
    // The last day with a value (findLastIndex is ES2023; the target is ES2022).
    let last = days.length - 1;
    while (last >= 0 && days[last].remaining === null) last--;
    if (last < 0) return null;
    const value = days[last].remaining ?? 0;
    return { x: this.x(last), y: this.y(value), value };
  });

  protected x(index: number): number {
    return PAD.start + index * this.step();
  }

  protected y(value: number): number {
    const plot = HEIGHT - PAD.top - PAD.bottom;
    return PAD.top + plot - (value / this.top()) * plot;
  }

  protected describe(day: BurndownDay): string {
    return this.t('sprints.chart.point', {
      date: this.i18n.date(day.date),
      remaining: day.remaining === null ? '—' : String(day.remaining),
      ideal: String(day.ideal),
    });
  }

  private shortDate(date: string): string {
    const [, month, day] = date.split('-');
    return `${Number(day)}/${Number(month)}`;
  }
}
