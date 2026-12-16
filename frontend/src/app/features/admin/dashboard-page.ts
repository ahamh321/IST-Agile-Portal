import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { addDays, dateKeyOf, toDateKey, todayKey } from '../../core/dates';
import { DataExport } from '../../core/export/data-export';
import { GoLiveUrgency, classifyGoLive } from '../../core/go-live';
import { I18n } from '../../core/i18n/i18n';
import { DelaySource, Product, Project, Task } from '../../core/models';
import { QueueId, TaskFilters, TaskSort } from '../../core/task-filters';
import { TaskStore } from '../../core/task-store';
import { isActive, isFinal, isOverdue } from '../../core/task-workflow';
import { workSide } from '../../core/permissions';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { TaskListState } from '../tasks/task-list-state';
import { PeekCard } from '../tasks/task-peek';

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

interface DashboardProjectRow {
  project: Project;
  open: number;
  percent: number;
  systems: Product[];
  systemsText: string;
  goLiveUrgency: GoLiveUrgency;
  daysToGoLive: number | null;
  activeDelays: number;
}

/**
 * Managers and the Admin: every task at a glance, everyone's workload (engineers, and Tech
 * Support with their trips), project delivery metadata (current phase, associated systems + count,
 * target go-live dates, active client/internal delays, upcoming meetings), and people in the portal.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink, Avatar, PeekCard, RoleBadge],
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
        tone: 'text-amber-700 dark:text-amber-400',
        opens: { queue: 'awaiting-approval' },
      },
      {
        key: 'requests',
        count: count((task) => task.request !== null),
        tone: 'text-amber-700 dark:text-amber-400',
        opens: { queue: 'requests' },
      },
      {
        key: 'waitingConfirmation',
        count: count((task) => task.status === 'assigned'),
        tone: 'text-sky-700 dark:text-sky-400',
        opens: { queue: 'all', filters: { status: 'assigned' } },
      },
      {
        key: 'inProgress',
        count: count((task) => task.status === 'in-progress'),
        tone: 'text-blue-700 dark:text-blue-400',
        opens: { queue: 'all', filters: { status: 'in-progress' } },
      },
      {
        key: 'onHold',
        count: count((task) => task.status === 'on-hold'),
        tone: 'text-slate-700 dark:text-slate-300',
        opens: { queue: 'all', filters: { status: 'on-hold' } },
      },
      {
        key: 'overdue',
        count: count((task) => isOverdue(task, this.today)),
        tone: 'text-rose-700 dark:text-rose-400',
        // Soonest due first, so the overdue ones come first.
        opens: { queue: 'all', sort: { column: 'dueDate', direction: 'asc' } },
      },
      {
        key: 'openQuestions',
        count: this.store.openQuestionTaskIds().size,
        tone: 'text-amber-700 dark:text-amber-400',
        opens: { queue: 'open-questions' },
      },
      {
        key: 'doneRecently',
        count: count((task) => this.doneRecently(task)),
        tone: 'text-emerald-700 dark:text-emerald-400',
        opens: { queue: 'all', filters: { status: 'done' } },
      },
    ];
  });

  /** Everyone who can be given tasks: the engineers, then Tech Support (their trips). */
  protected readonly workload = computed(() => {
    const people = [...this.store.ownPeople()]
      .filter((user) => workSide(user) !== null)
      .sort(
        (a, b) => Number(workSide(a) === 'tech-support') - Number(workSide(b) === 'tech-support'),
      );
    return people.map((person) => {
      // A shared task counts for each person on it; "to confirm" is their own confirmation.
      const mine = this.store.tasks().filter((task) => task.assigneeIds.includes(person.id));
      return {
        person,
        toConfirm: mine.filter((task) => isActive(task) && !task.confirmedIds.includes(person.id))
          .length,
        inProgress: mine.filter((task) => task.status === 'in-progress').length,
        onHold: mine.filter((task) => task.status === 'on-hold').length,
        overdue: mine.filter((task) => isOverdue(task, this.today)).length,
        doneRecently: mine.filter((task) => this.doneRecently(task)).length,
      };
    });
  });

  /** Active projects, and archived ones only while they still have open tasks; busiest first. */
  protected readonly projects = computed<DashboardProjectRow[]>(() => {
    const base = this.store
      .ownProjects()
      .map((project) => ({
        project,
        open: this.store.tasks().filter((task) => task.projectId === project.id && !isFinal(task))
          .length,
      }))
      .filter((row) => row.project.active || row.open > 0)
      .sort((a, b) => b.open - a.open || a.project.name.localeCompare(b.project.name));
    const most = Math.max(1, ...base.map((row) => row.open));
    return base.map((row) => {
      const systems = this.store.projectSystems(row.project);
      const goLive = classifyGoLive(row.project.targetGoLiveDate, this.today);
      return {
        ...row,
        percent: Math.round((row.open / most) * 100),
        systems,
        systemsText:
          systems.length > 0 ? systems.map((s) => s.name).join(', ') : this.t('projects.noSystems'),
        goLiveUrgency: goLive.urgency,
        daysToGoLive: goLive.days,
        activeDelays: this.store.activeProjectDelays(row.project.id).length,
      };
    });
  });

  /** Projects with upcoming (within 45 days) or past-due target go-live dates. */
  protected readonly upcomingGoLives = computed(() =>
    this.projects()
      .filter(
        (row) =>
          row.project.active &&
          row.project.targetGoLiveDate !== null &&
          row.daysToGoLive !== null &&
          row.daysToGoLive <= 45,
      )
      .sort((a, b) => (a.daysToGoLive ?? 0) - (b.daysToGoLive ?? 0)),
  );

  /** Active delays across active projects, grouped with client/internal counts. */
  protected readonly activeDelaysSummary = computed(() => {
    const active = this.store
      .delays()
      .filter((delay) => delay.actualResolutionDate === null)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    return {
      clientCount: active.filter((d) => d.source === 'client').length,
      internalCount: active.filter((d) => d.source === 'internal').length,
      items: active.slice(0, 6),
    };
  });

  /** Upcoming meetings sorted soonest first, automatically synced with CalendarPage. */
  protected readonly upcomingMeetings = computed(() =>
    this.store
      .meetings()
      .filter((m) => m.status !== 'cancelled' && m.status !== 'completed' && m.date >= this.today)
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
      .slice(0, 6),
  );

  /**
   * Who can sign in now (only their own teams for people who don't see all the data); the Master
   * data page also lists the deactivated.
   */
  protected readonly people = computed(() =>
    this.store
      .roles()
      .map((role) => ({
        role: role.id,
        users: this.store.ownPeople().filter((user) => user.role === role.id),
      }))
      .filter((group) => group.users.length > 0),
  );

  protected statLabel(stat: Stat): string {
    return this.t(`dashboard.stats.${stat.key}`);
  }

  protected openStat(stat: Stat): void {
    this.listState.show(stat.opens.queue, stat.opens.filters, stat.opens.sort);
    void this.router.navigateByUrl('/tasks');
  }

  protected delaySourceLabel(source: DelaySource): string {
    return this.t(`delays.sources.${source}`);
  }

  protected exportData(): void {
    this.dataExport.download();
  }

  /** Opens the task list on a project's open tasks. */
  protected openProject(projectId: string): void {
    this.listState.show('all', { projectId });
    void this.router.navigateByUrl('/tasks');
  }

  /**
   * Done in the last 30 days. The day comes from its "completed" entry: a later comment or file
   * on a Done task changes its last update, not when it was done.
   */
  private doneRecently(task: Task): boolean {
    if (task.status !== 'done') return false;
    const completed = this.store.activityFor(task.id).find((entry) => entry.type === 'completed');
    return dateKeyOf(completed?.at ?? task.updatedAt) >= this.thirtyDaysAgo;
  }
}
