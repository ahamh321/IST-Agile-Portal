import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Task } from '../../core/models';
import { SortColumn } from '../../core/task-filters';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { canManage, isOverdue } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge, TypeBadge } from '../../shared/badges';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { TaskBulkBar } from './task-bulk-bar';
import { TaskListState } from './task-list-state';
import { TaskLink, TaskPeek } from './task-peek';

/**
 * The task list: cards on phones (one tap opens a task, since double-tapping zooms on touch
 * screens), a sortable table from tablet width up (a click selects a row, a double-click or
 * Enter opens it).
 */
@Component({
  selector: 'app-task-table',
  imports: [
    TaskLink,
    RouterLink,
    Avatar,
    LocalDatePipe,
    PriorityBadge,
    StatusBadge,
    TaskBulkBar,
    TypeBadge,
  ],
  templateUrl: './task-table.html',
})
export class TaskTable {
  readonly tasks = input.required<Task[]>();

  protected readonly store = inject(TaskStore);
  protected readonly state = inject(TaskListState);
  private readonly peek = inject(TaskPeek);
  private readonly session = inject(Session);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly today = todayKey();

  /** The row a single click highlighted. */
  protected readonly selectedId = signal<string | null>(null);

  /** Managers and the Admin can tick rows to change several tasks at once (TaskBulkBar). */
  protected readonly bulk = computed(() => {
    const user = this.session.currentUser();
    return user !== null && canManage(user) && this.store.can('tasks.bulkEdit');
  });
  /** The ticked tasks; only ones the list still shows. */
  protected readonly checked = signal<string[]>([]);
  protected readonly allChecked = computed(
    () => this.tasks().length > 0 && this.checked().length === this.tasks().length,
  );

  constructor() {
    // Another tab, filter or search changes the rows: drop ticks on rows that went away.
    effect(() => {
      const shown = new Set(this.tasks().map((task) => task.id));
      this.checked.update((ids) => {
        const kept = ids.filter((id) => shown.has(id));
        return kept.length === ids.length ? ids : kept;
      });
    });
  }

  protected check(id: string, on: boolean): void {
    this.checked.update((ids) => (on ? [...ids, id] : ids.filter((item) => item !== id)));
  }

  protected checkAll(on: boolean): void {
    this.checked.set(on ? this.tasks().map((task) => task.id) : []);
  }

  protected overdue(task: Task): boolean {
    return isOverdue(task, this.today);
  }

  protected hasOpenQuestion(task: Task): boolean {
    return this.store.openQuestionTaskIds().has(task.id);
  }

  protected dueLabel(task: Task): string {
    return task.dueDate
      ? this.t('table.dueOn', { date: this.i18n.date(task.dueDate) })
      : this.t('table.noDue');
  }

  /** Opens the task in the popup, and highlights its row. */
  protected open(task: Task): void {
    this.selectedId.set(task.id);
    this.peek.open(task.id);
  }

  protected sortIndicator(column: SortColumn): string {
    const sort = this.state.sort();
    if (sort.column !== column) return '';
    return sort.direction === 'asc' ? '↑' : '↓';
  }

  protected ariaSort(column: SortColumn): 'ascending' | 'descending' | null {
    const sort = this.state.sort();
    if (sort.column !== column) return null;
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }
}
