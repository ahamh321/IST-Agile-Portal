import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { addDays, dateKeyOf, toDateKey, todayKey } from '../../core/dates';
import { DataExport } from '../../core/export/data-export';
import { I18n } from '../../core/i18n/i18n';
import { Task } from '../../core/models';
import { QueueId, TaskFilters, TaskSort } from '../../core/task-filters';
import { ROLES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { TEAM_ROLES, isFinal, isOverdue } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { TaskListState } from '../tasks/task-list-state';

type StatKey =
  | 'awaitingApproval'
  | 'requests'
  | 'waitingConfirmation'
  | 'inProgress'
  | 'onHold'
  | 'overdue'
  | 'openQuestions'
  | 'doneRecently';

interface Stat {
  key: StatKey;
  count: number;
  /** Color of the number; written out in full so Tailwind generates it. */
  tone: string;
  /** Which task list the number opens. */
  opens: { queue: QueueId; filters?: Partial<TaskFilters>; sort?: TaskSort };
}

/**
 * Managers and the Admin: every task at a glance, everyone's workload (engineers, and Tech
 * Support with their trips), the open tasks per project, and the people in the portal. Master
 * data is edited on its own page. "Export to Excel" downloads all the data for analysis.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink, Avatar, RoleBadge],
  templateUrl: './dashboard-page.html',
})
export class DashboardPage {
  private readonly router = inject(Router);
  private readonly listState = inject(TaskListState);
  private readonly dataExport = inject(DataExport);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  private readonly today = todayKey();
  private readonly thirtyDaysAgo = toDateKey(addDays(new Date(), -30));

  protected readonly stats = computed<Stat[]>(() => {
    const tasks = this.store.tasks();
    const count = (test: (task: Task) => boolean) => tasks.filter(test).length;
    return [
      {
        key: 'awaitingApproval',
        count: count((task) => task.status === 'pending-approval'),
        tone: 'text-amber-700',
        opens: { queue: 'awaiting-approval' },
      },
      {
        key: 'requests',
        count: count((task) => task.request !== null),
        tone: 'text-amber-700',
        opens: { queue: 'requests' },
      },
      {
        key: 'waitingConfirmation',
        count: count((task) => task.status === 'assigned'),
        tone: 'text-sky-700',
        opens: { queue: 'all', filters: { status: 'assigned' } },
      },
      {
        key: 'inProgress',
        count: count((task) => task.status === 'in-progress'),
        tone: 'text-indigo-700',
        opens: { queue: 'all', filters: { status: 'in-progress' } },
      },
      {
        key: 'onHold',
        count: count((task) => task.status === 'on-hold'),
        tone: 'text-slate-700',
        opens: { queue: 'all', filters: { status: 'on-hold' } },
      },
      {
        key: 'overdue',
        count: count((task) => isOverdue(task, this.today)),
        tone: 'text-rose-700',
        // Soonest due first, so the overdue ones come first.
        opens: { queue: 'all', sort: { column: 'dueDate', direction: 'asc' } },
      },
      {
        key: 'openQuestions',
        count: this.store.openQuestionTaskIds().size,
        tone: 'text-amber-700',
        opens: { queue: 'open-questions' },
      },
      {
        key: 'doneRecently',
        count: count((task) => this.doneRecently(task)),
        tone: 'text-emerald-700',
        opens: { queue: 'all', filters: { status: 'done' } },
      },
    ];
  });

  /** Everyone who can be given tasks: the engineers, then Tech Support (their trips). */
  protected readonly workload = computed(() => {
    const people = [...this.store.activeUsers()]
      .filter((user) => TEAM_ROLES.includes(user.role))
      .sort((a, b) => Number(a.role === 'tech-support') - Number(b.role === 'tech-support'));
    return people.map((person) => {
      const mine = this.store.tasks().filter((task) => task.assigneeId === person.id);
      return {
        person,
        toConfirm: mine.filter((task) => task.status === 'assigned').length,
        inProgress: mine.filter((task) => task.status === 'in-progress').length,
        onHold: mine.filter((task) => task.status === 'on-hold').length,
        overdue: mine.filter((task) => isOverdue(task, this.today)).length,
        doneRecently: mine.filter((task) => this.doneRecently(task)).length,
      };
    });
  });

  /** Active projects, and archived ones only while they still have open tasks; busiest first. */
  protected readonly projects = computed(() => {
    const rows = this.store
      .projects()
      .map((project) => ({
        project,
        open: this.store.tasks().filter((task) => task.projectId === project.id && !isFinal(task))
          .length,
      }))
      .filter((row) => row.project.active || row.open > 0)
      .sort((a, b) => b.open - a.open || a.project.name.localeCompare(b.project.name));
    const most = Math.max(1, ...rows.map((row) => row.open));
    return rows.map((row) => ({ ...row, percent: Math.round((row.open / most) * 100) }));
  });

  /** Who can sign in now; the Master data page also lists the deactivated. */
  protected readonly people = computed(() =>
    ROLES.map((role) => ({
      role,
      users: this.store.activeUsers().filter((user) => user.role === role),
    })),
  );

  protected statLabel(stat: Stat): string {
    return this.t(`dashboard.stats.${stat.key}`);
  }

  protected openStat(stat: Stat): void {
    this.listState.show(stat.opens.queue, stat.opens.filters, stat.opens.sort);
    void this.router.navigateByUrl('/tasks');
  }

  protected exportData(): void {
    this.dataExport.download();
  }

  /** Opens the task list on a project's open tasks. */
  protected openProject(projectId: string): void {
    this.listState.show('all', { projectId });
    void this.router.navigateByUrl('/tasks');
  }

  /** Done in the last 30 days (a Done task's last update is when it was completed). */
  private doneRecently(task: Task): boolean {
    return task.status === 'done' && dateKeyOf(task.updatedAt) >= this.thirtyDaysAgo;
  }
}
