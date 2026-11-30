import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Clock } from '../../core/clock';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Product, Project, Task, TaskStatus, User } from '../../core/models';
import { taskNumber } from '../../core/task-filters';
import { ProjectTeamMembers, TaskStore } from '../../core/task-store';
import { TEAM_ROLES, isFinal } from '../../core/task-workflow';
import { remainingMinutes } from '../../core/time-tracking';
import { Avatar } from '../../shared/avatar';
import { StatusBadge } from '../../shared/badges';
import { TaskTimer } from '../../shared/task-timer';
import { TaskListState } from '../tasks/task-list-state';

/** How many of a project's other open tasks its card lists; the rest are a link away. */
const LISTED = 5;

/** The open tasks that aren't in progress, in workflow order. */
const WAITING_ORDER: Partial<Record<TaskStatus, number>> = {
  'pending-approval': 0,
  assigned: 1,
  'on-hold': 2,
};

type GoLiveUrgency = 'none' | 'past' | 'upcoming' | 'scheduled';

interface ProjectCard {
  project: Project;
  systems: Product[];
  systemsText: string;
  /** The main client's name, or null for a company with no main client. */
  client: string | null;
  team: ProjectTeamMembers;
  activeDelays: number;
  goLiveUrgency: GoLiveUrgency;
  daysToGoLive: number | null;
  /** In progress right now, the least time left first. */
  working: Task[];
  /** The other open tasks: waiting for approval or for the engineer to confirm, or on hold. */
  waiting: Task[];
  done: number;
  /** All its tasks, done and rejected ones included. */
  total: number;
}

/**
 * Managers and the Admin: every project with its team, phase, systems, target go-live date,
 * active delays, what is being worked on right now (with countdowns) and other open tasks.
 */
@Component({
  selector: 'app-projects-page',
  imports: [RouterLink, Avatar, StatusBadge, TaskTimer],
  templateUrl: './projects-page.html',
})
export class ProjectsPage {
  private readonly router = inject(Router);
  private readonly listState = inject(TaskListState);
  private readonly clock = inject(Clock);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly listed = LISTED;

  // Filters
  protected readonly search = signal('');
  protected readonly productFilter = signal('');
  protected readonly clientFilter = signal('');
  protected readonly memberFilter = signal('');
  protected readonly openOnly = signal(false);

  protected readonly products = computed(() => byName(this.store.products()));
  protected readonly clients = computed(() => byName(this.store.clients()));
  /** Everyone who can be on a team, for the team member filter. */
  protected readonly members = computed(() =>
    byName(this.store.activeUsers().filter((user) => TEAM_ROLES.includes(user.role))),
  );

  /**
   * Active projects, and archived ones only while they still have open tasks. Those being worked
   * on now come first, then the ones with the most open tasks.
   */
  private readonly cards = computed<ProjectCard[]>(() => {
    const now = this.clock.now();
    const today = todayKey();
    const leastTimeLeft = (a: Task, b: Task) =>
      (remainingMinutes(a, now) ?? 0) - (remainingMinutes(b, now) ?? 0);
    const inOrder = (a: Task, b: Task) =>
      (WAITING_ORDER[a.status] ?? 0) - (WAITING_ORDER[b.status] ?? 0) ||
      taskNumber(a.id) - taskNumber(b.id);
    const tasksByProject = new Map<string, Task[]>();
    for (const task of this.store.tasks()) {
      const list = tasksByProject.get(task.projectId);
      if (list) list.push(task);
      else tasksByProject.set(task.projectId, [task]);
    }
    return this.store
      .projects()
      .map((project) => {
        const tasks = tasksByProject.get(project.id) ?? [];
        const open = tasks.filter((task) => !isFinal(task));
        const systems = this.store.projectSystems(project);
        const goLive = classifyGoLive(project.targetGoLiveDate, today);
        return {
          project,
          systems,
          systemsText:
            systems.length > 0
              ? systems.map((s) => s.name).join(', ')
              : this.t('projects.noSystems'),
          client: project.clientId ? this.store.clientName(project.clientId) : null,
          team: this.store.projectTeam(project.id),
          activeDelays: this.store.activeProjectDelays(project.id).length,
          goLiveUrgency: goLive.urgency,
          daysToGoLive: goLive.days,
          working: open.filter((task) => task.status === 'in-progress').sort(leastTimeLeft),
          waiting: open.filter((task) => task.status !== 'in-progress').sort(inOrder),
          done: tasks.filter((task) => task.status === 'done').length,
          total: tasks.length,
        };
      })
      .filter((card) => card.project.active || openCount(card) > 0)
      .sort(
        (a, b) =>
          b.working.length - a.working.length ||
          openCount(b) - openCount(a) ||
          a.project.name.localeCompare(b.project.name),
      );
  });

  protected readonly visible = computed(() => {
    const search = this.search().trim().toLowerCase();
    const product = this.productFilter();
    const client = this.clientFilter();
    const member = this.memberFilter();
    const openOnly = this.openOnly();
    return this.cards().filter(
      (card) =>
        (search === '' || card.project.name.toLowerCase().includes(search)) &&
        (product === '' ||
          card.project.productId === product ||
          card.project.systemIds.includes(product)) &&
        (client === '' || card.project.clientId === client) &&
        (member === '' || card.project.memberIds.includes(member)) &&
        (!openOnly || openCount(card) > 0),
    );
  });

  protected readonly filtered = computed(
    () =>
      this.search().trim() !== '' ||
      this.productFilter() !== '' ||
      this.clientFilter() !== '' ||
      this.memberFilter() !== '' ||
      this.openOnly(),
  );

  protected readonly showing = computed(() =>
    this.i18n.plural('masterData.projects.showing', this.cards().length, {
      shown: this.visible().length,
    }),
  );

  protected clearFilters(): void {
    this.search.set('');
    this.productFilter.set('');
    this.clientFilter.set('');
    this.memberFilter.set('');
    this.openOnly.set(false);
  }

  /** "Blal Eid and Ahmed Nasser" */
  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }

  /** Opens the task list on the project's tasks: the open ones, or all with `withDone`. */
  protected openTasks(projectId: string, withDone: boolean): void {
    this.listState.show('all', { projectId, showDone: withDone ? 'yes' : '' });
    void this.router.navigateByUrl('/tasks');
  }
}

function classifyGoLive(
  dateKey: string | null,
  today: string,
): { urgency: GoLiveUrgency; days: number | null } {
  if (!dateKey) return { urgency: 'none', days: null };
  const msPerDay = 86_400_000;
  const targetMs = new Date(`${dateKey}T00:00:00`).getTime();
  const todayMs = new Date(`${today}T00:00:00`).getTime();
  const days = Math.round((targetMs - todayMs) / msPerDay);
  if (days < 0) return { urgency: 'past', days };
  if (days <= 30) return { urgency: 'upcoming', days };
  return { urgency: 'scheduled', days };
}

function openCount(card: ProjectCard): number {
  return card.working.length + card.waiting.length;
}

function byName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}
