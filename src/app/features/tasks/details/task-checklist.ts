import { Component, computed, inject, input, signal } from '@angular/core';
import { ChecklistItemInput } from '../../../core/data/portal-api';
import { I18n } from '../../../core/i18n/i18n';
import { MAX_CHECKLIST_ITEMS, TEXT_LIMITS } from '../../../core/limits';
import { Task } from '../../../core/models';
import { TaskStore } from '../../../core/task-store';

/**
 * A task's checklist: its subtasks, ticked off one by one. Its creator, its assignee and the
 * Managers change it while the task is open (the 'checklist' action); everyone else sees it.
 */
@Component({
  selector: 'app-task-checklist',
  template: `
    <section class="card p-6">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {{ t('checklist.title') }}
        </h2>
        @if (items().length > 0) {
          <span class="text-xs text-slate-500 dark:text-slate-400">{{
            t('checklist.progress', { done: doneCount(), total: items().length })
          }}</span>
        }
      </div>

      @if (items().length > 0) {
        <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            class="h-full rounded-full bg-emerald-500 transition-all"
            [style.width.%]="(doneCount() / items().length) * 100"
          ></div>
        </div>
        <ul class="mt-4 space-y-2">
          @for (item of items(); track item.id) {
            <li class="flex items-start gap-3">
              <input
                #doneBox
                type="checkbox"
                class="mt-0.5 size-4 shrink-0 accent-emerald-600"
                [id]="'check-' + item.id"
                [checked]="item.done"
                [disabled]="!editable() || saving()"
                (change)="toggle(item.id, doneBox.checked)"
              />
              <label
                class="min-w-0 flex-1 text-sm"
                [for]="'check-' + item.id"
                [class]="
                  item.done
                    ? 'text-slate-400 line-through dark:text-slate-500'
                    : 'text-slate-800 dark:text-slate-200'
                "
                ><span dir="auto">{{ item.text }}</span></label
              >
              @if (editable()) {
                <button
                  type="button"
                  class="btn-ghost -my-1 px-2 py-1 text-xs"
                  [attr.aria-label]="t('checklist.remove', { item: item.text })"
                  [disabled]="saving()"
                  (click)="remove(item.id)"
                >
                  ✕
                </button>
              }
            </li>
          }
        </ul>
      } @else if (!editable()) {
        <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">{{ t('checklist.empty') }}</p>
      }

      @if (editable() && items().length < maxItems) {
        <form class="mt-4 flex gap-2" (submit)="$event.preventDefault(); add()">
          <label for="checklist-new" class="sr-only">{{ t('checklist.newItem') }}</label>
          <input
            #newBox
            id="checklist-new"
            dir="auto"
            autocomplete="off"
            class="field-input mt-0"
            [attr.maxlength]="maxLength"
            [placeholder]="t('checklist.placeholder')"
            [value]="draft()"
            (input)="draft.set(newBox.value)"
          />
          <button
            type="submit"
            class="btn-secondary shrink-0"
            [disabled]="saving() || !draft().trim()"
          >
            {{ t('checklist.add') }}
          </button>
        </form>
      }
      @if (error()) {
        <p class="error-text mt-2" role="alert">{{ error() }}</p>
      }
    </section>
  `,
})
export class TaskChecklist {
  readonly task = input.required<Task>();
  /** Whether the user may change it (the 'checklist' action). */
  readonly editable = input(false);

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly maxItems = MAX_CHECKLIST_ITEMS;
  protected readonly maxLength = TEXT_LIMITS.checklistItem;

  protected readonly items = computed(() => this.task().checklist);
  protected readonly doneCount = computed(() => this.items().filter((item) => item.done).length);
  protected readonly draft = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async toggle(id: string, done: boolean): Promise<void> {
    await this.save(this.items().map((item) => (item.id === id ? { ...item, done } : item)));
  }

  protected async remove(id: string): Promise<void> {
    await this.save(this.items().filter((item) => item.id !== id));
  }

  protected async add(): Promise<void> {
    const text = this.draft().trim();
    if (!text) return;
    if (await this.save([...this.items(), { text, done: false }])) this.draft.set('');
  }

  private async save(items: ChecklistItemInput[]): Promise<boolean> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.setChecklist(this.task().id, items);
      return true;
    } catch (error) {
      this.error.set(this.i18n.error(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
