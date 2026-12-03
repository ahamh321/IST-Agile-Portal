import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../../core/i18n/i18n';
import { TranslationKey } from '../../../core/i18n/translations-en';
import { Task, TaskLinkType } from '../../../core/models';
import { taskNumber } from '../../../core/task-filters';
import { TaskStore } from '../../../core/task-store';
import { isFinal } from '../../../core/task-workflow';
import { StatusBadge } from '../../../shared/badges';
import { TaskLink } from '../task-peek';

/** A link as this task sees it: the other task, and which way the link goes. */
export interface TaskLinkView {
  type: TaskLinkType;
  /** 'out': this task blocks/duplicates the other; 'in': the other one does it to this task. */
  direction: 'out' | 'in';
  other: Task;
}

const LABELS: Record<TaskLinkType, Record<TaskLinkView['direction'], TranslationKey>> = {
  blocks: { out: 'links.blocks', in: 'links.blockedBy' },
  relates: { out: 'links.relates', in: 'links.relates' },
  duplicates: { out: 'links.duplicates', in: 'links.duplicatedBy' },
};

/**
 * Every link between `task` and the other tasks the user can see, from this task's side: its own
 * links, and the links other tasks make to it.
 */
export function linksOf(task: Task, tasks: readonly Task[]): TaskLinkView[] {
  const byId = new Map(tasks.map((item) => [item.id, item]));
  const views: TaskLinkView[] = [];
  for (const link of task.links) {
    const other = byId.get(link.taskId);
    if (other) views.push({ type: link.type, direction: 'out', other });
  }
  for (const other of tasks) {
    for (const link of other.links) {
      if (link.taskId === task.id) views.push({ type: link.type, direction: 'in', other });
    }
  }
  return views;
}

/** The open tasks that block `task` (it waits for them). */
export function blockersOf(task: Task, tasks: readonly Task[]): Task[] {
  return linksOf(task, tasks)
    .filter((link) => link.type === 'blocks' && link.direction === 'in' && !isFinal(link.other))
    .map((link) => link.other);
}

/** Linked tasks: what this one blocks, is blocked by, duplicates or relates to. */
@Component({
  selector: 'app-task-links',
  imports: [TaskLink, RouterLink, StatusBadge],
  template: `
    <section class="card p-6">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
        {{ t('links.title') }}
      </h2>
      @if (links().length > 0) {
        <ul class="mt-3 space-y-2">
          @for (link of links(); track link.other.id + link.type + link.direction) {
            <li class="flex flex-wrap items-center gap-2 text-sm">
              <span class="text-slate-500 dark:text-slate-400">{{ label(link) }}</span>
              <a
                [appTaskLink]="link.other.id"
                class="font-mono text-xs font-medium text-brand-700 hover:underline dark:text-sky-400"
                >{{ link.other.id }}</a
              >
              <span class="min-w-0 flex-1 truncate text-slate-900 dark:text-slate-100" dir="auto">{{
                link.other.title
              }}</span>
              <app-status-badge [status]="link.other.status" />
              @if (editable()) {
                <button
                  type="button"
                  class="btn-ghost px-2 py-1 text-xs"
                  [disabled]="saving()"
                  [attr.aria-label]="t('links.remove', { id: link.other.id })"
                  (click)="remove(link)"
                >
                  ✕
                </button>
              }
            </li>
          }
        </ul>
      } @else {
        <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">{{ t('links.empty') }}</p>
      }

      @if (editable()) {
        <form
          class="mt-4 grid gap-2 sm:grid-cols-[auto_1fr_auto]"
          (submit)="$event.preventDefault(); add()"
        >
          <label for="link-type" class="sr-only">{{ t('links.type') }}</label>
          <select
            #typeBox
            id="link-type"
            class="field-input mt-0"
            (change)="type.set(asType(typeBox.value))"
          >
            @for (option of types; track option) {
              <option [value]="option" [selected]="type() === option">
                {{ t(labels[option].out) }}
              </option>
            }
          </select>
          <label for="link-task" class="sr-only">{{ t('links.task') }}</label>
          <select
            #taskBox
            id="link-task"
            class="field-input mt-0"
            (change)="otherId.set(taskBox.value)"
          >
            <option value="" [selected]="otherId() === ''">{{ t('links.chooseTask') }}</option>
            @for (candidate of candidates(); track candidate.id) {
              <option [value]="candidate.id" [selected]="otherId() === candidate.id">
                {{ candidate.id }} · {{ candidate.title }}
              </option>
            }
          </select>
          <button type="submit" class="btn-secondary" [disabled]="saving() || !otherId()">
            {{ t('links.add') }}
          </button>
        </form>
      }
      @if (error()) {
        <p class="error-text mt-2" role="alert">{{ error() }}</p>
      }
    </section>
  `,
})
export class TaskLinks {
  readonly task = input.required<Task>();
  /** Whether the user may add and remove links (the 'link' action). */
  readonly editable = input(false);

  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly labels = LABELS;
  protected readonly types: readonly TaskLinkType[] = ['blocks', 'relates', 'duplicates'];

  protected readonly links = computed(() => linksOf(this.task(), this.store.tasks()));
  /** The other tasks it could link to, newest first. */
  protected readonly candidates = computed(() =>
    this.store
      .tasks()
      .filter((task) => task.id !== this.task().id)
      .sort((a, b) => taskNumber(b.id) - taskNumber(a.id)),
  );

  protected readonly type = signal<TaskLinkType>('blocks');
  protected readonly otherId = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected label(link: TaskLinkView): string {
    return this.t(LABELS[link.type][link.direction]);
  }

  protected asType(value: string): TaskLinkType {
    return this.types.find((type) => type === value) ?? 'relates';
  }

  protected async add(): Promise<void> {
    const saved = await this.run(() =>
      this.store.addLink(this.task().id, this.type(), this.otherId()),
    );
    if (saved) this.otherId.set('');
  }

  protected remove(link: TaskLinkView): Promise<boolean> {
    return this.run(() => this.store.removeLink(this.task().id, link.type, link.other.id));
  }

  private async run(command: () => Promise<unknown>): Promise<boolean> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
      return true;
    } catch (error) {
      this.error.set(this.i18n.error(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
