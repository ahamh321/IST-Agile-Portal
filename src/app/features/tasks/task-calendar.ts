import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { addDays, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Task } from '../../core/models';
import { STATUS_META } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { isOverdue } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge } from '../../shared/badges';
import { TaskLink } from './task-peek';

interface CalendarDay {
  key: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  tasks: Task[];
}

/** Monthly calendar grid grouping tasks by dueDate, plus an unscheduled tray for tasks without dates. */
@Component({
  selector: 'app-task-calendar',
  imports: [TaskLink, RouterLink, Avatar, PriorityBadge, StatusBadge],
  templateUrl: './task-calendar.html',
})
export class TaskCalendar {
  readonly tasks = input.required<Task[]>();

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly today = todayKey();

  protected readonly cursor = signal<Date>(startOfCurrentMonth());
  private readonly expandedKeys = signal<ReadonlySet<string>>(new Set());

  protected readonly monthTitle = computed(() =>
    new Intl.DateTimeFormat(this.i18n.locale(), { month: 'long', year: 'numeric' }).format(
      this.cursor(),
    ),
  );

  protected readonly weekdayNames = computed(() => {
    const formatter = new Intl.DateTimeFormat(this.i18n.locale(), { weekday: 'short' });
    // 2026-11-01 is a Sunday (index 0 .. 6)
    const sunday = new Date(2026, 10, 1);
    return Array.from({ length: 7 }, (_, i) => formatter.format(addDays(sunday, i)));
  });

  private readonly tasksByDate = computed(() => {
    const map = new Map<string, Task[]>();
    for (const task of this.tasks()) {
      if (!task.dueDate) continue;
      const list = map.get(task.dueDate);
      if (list) list.push(task);
      else map.set(task.dueDate, [task]);
    }
    return map;
  });

  protected readonly unscheduled = computed(() =>
    this.tasks().filter((task) => task.dueDate === null),
  );

  protected readonly days = computed<CalendarDay[]>(() => {
    const monthStart = this.cursor();
    const year = monthStart.getFullYear();
    const month = monthStart.getMonth();
    const firstWeekday = monthStart.getDay();
    const gridStart = addDays(monthStart, -firstWeekday);
    const byDate = this.tasksByDate();

    return Array.from({ length: 42 }, (_, index) => {
      const date = addDays(gridStart, index);
      const key = toDateKey(date);
      return {
        key,
        dayNumber: date.getDate(),
        inMonth: date.getFullYear() === year && date.getMonth() === month,
        isToday: key === this.today,
        tasks: byDate.get(key) ?? [],
      };
    });
  });

  protected shiftMonth(delta: number): void {
    this.cursor.update((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  }

  protected goToday(): void {
    this.cursor.set(startOfCurrentMonth());
  }

  protected statusDot(task: Task): string {
    return STATUS_META[task.status].dot;
  }

  protected overdue(task: Task): boolean {
    return isOverdue(task, this.today);
  }

  protected isExpanded(key: string): boolean {
    return this.expandedKeys().has(key);
  }

  protected toggleExpanded(key: string): void {
    this.expandedKeys.update((keys) => {
      const next = new Set(keys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
}

function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
