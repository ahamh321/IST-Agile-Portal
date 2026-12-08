import { Component, computed, inject, input, output, signal } from '@angular/core';
import { TaskInput } from '../../core/data/portal-api';
import { I18n } from '../../core/i18n/i18n';
import { Task } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { TaskAction, availableActions } from '../../core/task-workflow';
import { Toaster } from '../../shared/toaster';
import { TaskDeletion } from './task-deletion';

type BulkChange = 'priority' | 'sprint' | 'tag' | 'delete';

/** The workflow action each change needs on a task. */
const ACTION_FOR: Record<BulkChange, TaskAction> = {
  priority: 'edit',
  sprint: 'plan',
  tag: 'edit',
  delete: 'delete',
};

/** The fields `updateTask` needs, as the task has them. */
function inputOf(task: Task): TaskInput {
  return {
    title: task.title,
    description: task.description,
    type: task.type,
    priority: task.priority,
    projectId: task.projectId,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    location: task.location,
  };
}

/**
 * Changes several selected tasks at once (Managers and the Admin): their priority, their sprint,
 * a tag to add, or deleting them (with Undo). Each task goes through the same rules as on its own
 * page, so a task that can't take the change (a done one can't be edited) is counted and skipped.
 */
@Component({
  selector: 'app-task-bulk-bar',
  template: `
    <div
      class="mb-3 flex flex-wrap items-end gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3 dark:border-sky-500/30 dark:bg-sky-500/10"
      role="region"
      [attr.aria-label]="t('bulk.label')"
    >
      <p class="text-sm font-medium text-brand-900 dark:text-sky-100">
        {{ i18n.plural('bulk.selected', taskIds().length) }}
      </p>
      <div>
        <label for="bulk-change" class="field-label">{{ t('bulk.change') }}</label>
        <select
          #changeBox
          id="bulk-change"
          class="field-input mt-0.5"
          (change)="pick(changeBox.value)"
        >
          <option value="priority" [selected]="change() === 'priority'">
            {{ t('bulk.priority') }}
          </option>
          <option value="sprint" [selected]="change() === 'sprint'">{{ t('bulk.sprint') }}</option>
          <option value="tag" [selected]="change() === 'tag'">{{ t('bulk.tag') }}</option>
          <option value="delete" [selected]="change() === 'delete'">{{ t('bulk.delete') }}</option>
        </select>
      </div>
      @switch (change()) {
        @case ('priority') {
          <div>
            <label for="bulk-priority" class="field-label">{{ t('bulk.to') }}</label>
            <select
              #priorityBox
              id="bulk-priority"
              class="field-input mt-0.5"
              (change)="value.set(priorityBox.value)"
            >
              <option value="" [selected]="value() === ''" disabled>{{ t('bulk.choose') }}</option>
              @for (priority of store.activePriorities(); track priority.id) {
                <option [value]="priority.id" [selected]="value() === priority.id">
                  {{ store.labelName(priority) }}
                </option>
              }
            </select>
          </div>
        }
        @case ('sprint') {
          <div>
            <label for="bulk-sprint" class="field-label">{{ t('bulk.to') }}</label>
            <select
              #sprintBox
              id="bulk-sprint"
              class="field-input mt-0.5"
              (change)="value.set(sprintBox.value)"
            >
              <option value="" [selected]="value() === ''">{{ t('planning.backlog') }}</option>
              @for (sprint of openSprints(); track sprint.id) {
                <option [value]="sprint.id" [selected]="value() === sprint.id">
                  {{ sprint.name }}
                </option>
              }
            </select>
          </div>
        }
        @case ('tag') {
          <div>
            <label for="bulk-tag" class="field-label">{{ t('bulk.tagName') }}</label>
            <input
              #tagBox
              id="bulk-tag"
              dir="auto"
              maxlength="24"
              class="field-input mt-0.5"
              [value]="value()"
              (input)="value.set(tagBox.value)"
            />
          </div>
        }
      }
      <button
        type="button"
        [class]="change() === 'delete' ? 'btn-danger' : 'btn-primary'"
        [disabled]="working() || !ready()"
        (click)="apply()"
      >
        {{ working() ? t('bulk.working') : t('bulk.apply') }}
      </button>
      <button type="button" class="btn-ghost" (click)="cleared.emit()">
        {{ t('bulk.clear') }}
      </button>
    </div>
  `,
})
export class TaskBulkBar {
  readonly taskIds = input.required<readonly string[]>();
  /** The selection should be cleared (after applying a change, or on Clear). */
  readonly cleared = output();

  protected readonly store = inject(TaskStore);
  private readonly session = inject(Session);
  private readonly deletion = inject(TaskDeletion);
  private readonly toaster = inject(Toaster);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly change = signal<BulkChange>('priority');
  protected readonly value = signal('');
  protected readonly working = signal(false);
  protected readonly openSprints = computed(() =>
    this.store.sprints().filter((sprint) => sprint.status !== 'completed'),
  );
  /** Moving to the backlog needs no value; the other changes do. */
  protected readonly ready = computed(
    () => this.change() === 'delete' || this.change() === 'sprint' || this.value().trim() !== '',
  );

  protected pick(value: string): void {
    const changes: readonly BulkChange[] = ['priority', 'sprint', 'tag', 'delete'];
    this.change.set(changes.find((item) => item === value) ?? 'priority');
    this.value.set('');
  }

  protected async apply(): Promise<void> {
    const tasks = this.taskIds()
      .map((id) => this.store.task(id))
      .filter((task): task is Task => task !== undefined);
    const change = this.change();
    if (
      change === 'delete' &&
      !window.confirm(this.i18n.plural('bulk.confirmDelete', tasks.length))
    ) {
      return;
    }
    this.working.set(true);
    try {
      const allowed = tasks.filter((task) => this.can(task, ACTION_FOR[change]));
      if (change === 'delete') {
        if (allowed.length > 0) await this.deletion.delete(allowed.map((task) => task.id));
      } else {
        for (const task of allowed) await this.applyTo(task, change);
      }
      const skipped = tasks.length - allowed.length;
      if (change !== 'delete') {
        this.toaster.show(this.i18n.plural('bulk.done', allowed.length));
      }
      if (skipped > 0) {
        this.toaster.show(this.i18n.plural('bulk.skipped', skipped), { kind: 'error' });
      }
      this.cleared.emit();
    } catch (error) {
      this.toaster.show(this.i18n.error(error), { kind: 'error' });
    } finally {
      this.working.set(false);
    }
  }

  private applyTo(task: Task, change: Exclude<BulkChange, 'delete'>): Promise<Task> {
    const value = this.value().trim();
    switch (change) {
      case 'priority':
        return this.store.updateTask(task.id, { ...inputOf(task), priority: value });
      case 'sprint':
        return this.store.planTask(task.id, {
          sprintId: value || null,
          storyPoints: task.storyPoints,
        });
      case 'tag':
        return this.store.updateTask(task.id, { ...inputOf(task), tags: [...task.tags, value] });
    }
  }

  private can(task: Task, action: TaskAction): boolean {
    const user = this.session.currentUser();
    if (!user) return false;
    const project = this.store.project(task.projectId);
    return availableActions(task, user, this.store.activityFor(task.id), project).includes(action);
  }
}
