import { Component, computed, inject, input, output } from '@angular/core';
import { I18n } from '../core/i18n/i18n';

/**
 * `selected` with every one of `options` added (`on`) or taken out (`!on`). Anything selected
 * that isn't an option (a locked box, an inactive person already chosen) stays as it is.
 */
export function withAll(
  selected: Iterable<string>,
  options: readonly string[],
  on: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const id of options) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** How many of `options` are selected: none, some or all. */
export function selectionState(
  selected: ReadonlySet<string> | readonly string[],
  options: readonly string[],
): 'none' | 'some' | 'all' {
  const chosen = selected instanceof Set ? selected : new Set(selected as readonly string[]);
  const count = options.filter((id) => chosen.has(id)).length;
  if (count === 0) return 'none';
  return count === options.length ? 'all' : 'some';
}

/**
 * The "Select all" box of a tick-list: checked when every option is ticked, half-checked when some
 * are. Ticking it selects every option, unticking it clears them (`toggle` says which); the parent
 * applies that with `withAll()`. `options` are only the boxes it may change: never pass disabled
 * or locked ones. It shows only when there are at least two options.
 */
@Component({
  selector: 'app-select-all',
  template: `
    @if (options().length >= 2) {
      <label
        class="inline-flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 pointer-coarse:min-h-10 dark:text-slate-300 dark:hover:bg-night-elevated"
      >
        <input
          #box
          type="checkbox"
          class="size-4 shrink-0 accent-brand-600 disabled:opacity-50 dark:accent-sky-400"
          [checked]="state() === 'all'"
          [indeterminate]="state() === 'some'"
          [disabled]="disabled()"
          [attr.aria-label]="label() || null"
          (change)="toggle.emit(box.checked)"
        />
        <span [class.sr-only]="compact()">{{ t('common.selectAll') }}</span>
      </label>
    }
  `,
})
export class SelectAll {
  protected readonly t = inject(I18n).t;
  /** The ids it may tick or untick. */
  readonly options = input.required<readonly string[]>();
  /** What's ticked now (it may hold more than the options). */
  readonly selected = input.required<ReadonlySet<string> | readonly string[]>();
  readonly disabled = input(false);
  /** The accessible name when "Select all" alone isn't clear, e.g. "Select all: Engineers". */
  readonly label = input('');
  /** Only the box shows (the text is for screen readers), as in a table header. */
  readonly compact = input(false);
  /** True: select every option; false: clear them. */
  readonly toggle = output<boolean>();

  protected readonly state = computed(() => selectionState(this.selected(), this.options()));
}
