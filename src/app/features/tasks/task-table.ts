import { Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Task } from '../../core/models';
import { SortColumn } from '../../core/task-filters';
import { TaskStore } from '../../core/task-store';
import { isOverdue } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge, TypeBadge } from '../../shared/badges';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { TaskListState } from './task-list-state';

/**
 * The task list: cards on phones (one tap opens a task, since double-tapping zooms on touch
 * screens), a sortable table from tablet width up (a click selects a row, a double-click or
 * Enter opens it).
 */
@Component({
  selector: 'app-task-table',
  imports: [RouterLink, Avatar, LocalDatePipe, PriorityBadge, StatusBadge, TypeBadge],
  templateUrl: './task-table.html',
})
export class TaskTable {
  readonly tasks = input.required<Task[]>();

  protected readonly store = inject(TaskStore);
  protected readonly state = inject(TaskListState);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly today = todayKey();

  /** The row a single click highlighted. */
  protected readonly selectedId = signal<string | null>(null);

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

  protected open(task: Task): void {
    void this.router.navigate(['/tasks', task.id]);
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
