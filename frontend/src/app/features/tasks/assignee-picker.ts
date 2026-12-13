import { Component, computed, inject, input, output } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { SelectAll, withAll } from '../../shared/select-all';

/** One person the task can go to: "Karim Ehab · 2 active tasks". */
export interface AssigneeOption {
  id: string;
  label: string;
}

/** The project's team, and (for the Admin account only) everyone else who does such tasks. */
export interface AssigneeOptions {
  team: AssigneeOption[];
  others: AssigneeOption[];
}

/**
 * The people a task goes to, as a tick-list (a task can be shared, see Task.assigneeIds): the
 * project's team, then for the Admin a "Not on the team" group, each with a Select all. The
 * order picked is kept: people already chosen stay first, new ticks are added at the end. The
 * label, hints and error are the parent's; `labelledBy` names the list for screen readers.
 */
@Component({
  selector: 'app-assignee-picker',
  imports: [SelectAll],
  template: `
    <div
      role="group"
      class="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700/80"
      [attr.aria-labelledby]="labelledBy() || null"
      [attr.aria-invalid]="invalid() || null"
      [class.border-rose-400]="invalid()"
    >
      @for (group of groups(); track group.key) {
        <div>
          @if (group.heading) {
            <p class="section-label px-1.5 pt-1">{{ group.heading }}</p>
          }
          <app-select-all
            class="block"
            [options]="group.ids"
            [selected]="selected()"
            [label]="t('common.selectAllIn', { name: group.heading || groupName() })"
            (toggle)="setAll(group.ids, $event)"
          />
          <ul class="mt-1 space-y-0.5">
            @for (option of group.options; track option.id) {
              <li>
                <label
                  class="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-slate-700 hover:bg-slate-50 pointer-coarse:min-h-10 dark:text-slate-200 dark:hover:bg-night-elevated"
                >
                  <input
                    #box
                    type="checkbox"
                    class="size-4 shrink-0 accent-brand-600 dark:accent-sky-400"
                    [attr.data-person]="option.id"
                    [checked]="selected().includes(option.id)"
                    (change)="set(option.id, box.checked)"
                  />
                  <span class="min-w-0">{{ option.label }}</span>
                </label>
              </li>
            }
          </ul>
        </div>
      }
    </div>
  `,
})
export class AssigneePicker {
  readonly options = input.required<AssigneeOptions>();
  /** The people ticked, in order. */
  readonly selected = input.required<readonly string[]>();
  /** The project's name, for the team group's heading. */
  readonly projectName = input('');
  /** The id of the element that labels the list. */
  readonly labelledBy = input('');
  readonly invalid = input(false);
  readonly selectedChange = output<string[]>();

  protected readonly t = inject(I18n).t;

  /** The team group has a heading only when the Admin's other group follows it. */
  protected readonly groups = computed(() => {
    const { team, others } = this.options();
    const split = others.length > 0;
    const groups = [];
    if (team.length > 0) {
      groups.push({
        key: 'team',
        heading: split ? this.t('actions.teamEngineers', { project: this.projectName() }) : '',
        options: team,
        ids: team.map((option) => option.id),
      });
    }
    if (split) {
      groups.push({
        key: 'others',
        heading: this.t('actions.otherEngineers'),
        options: others,
        ids: others.map((option) => option.id),
      });
    }
    return groups;
  });

  protected readonly groupName = computed(() =>
    this.t('actions.teamEngineers', { project: this.projectName() }),
  );

  protected set(id: string, on: boolean): void {
    const current = this.selected();
    if (on && !current.includes(id)) this.selectedChange.emit([...current, id]);
    else if (!on) this.selectedChange.emit(current.filter((item) => item !== id));
  }

  protected setAll(ids: readonly string[], on: boolean): void {
    const current = this.selected();
    const next = withAll(current, ids, on);
    // Keep the existing order, then the newly ticked ones in the list's order.
    this.selectedChange.emit([
      ...current.filter((id) => next.has(id)),
      ...ids.filter((id) => next.has(id) && !current.includes(id)),
    ]);
  }
}
