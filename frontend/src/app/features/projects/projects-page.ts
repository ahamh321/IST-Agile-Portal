import { Component, computed, inject, signal } from '@angular/core';
import { takesNewWork } from '../../core/project-status';
import { Router, RouterLink } from '@angular/router';
import { Clock } from '../../core/clock';
import { byName } from '../../core/collections';
import { todayKey } from '../../core/dates';
import { GoLiveUrgency, classifyGoLive } from '../../core/go-live';
import { I18n } from '../../core/i18n/i18n';
import { AssigneeList } from '../../shared/assignee-list';
import { Product, Project, Task, TaskStatus, User } from '../../core/models';
import { taskNumber } from '../../core/task-filters';
import { ProjectTeamMembers, TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { remainingMinutes } from '../../core/time-tracking';
import { StatusBadge } from '../../shared/badges';
import { TaskTimer } from '../../shared/task-timer';
import { TaskListState } from '../tasks/task-list-state';
import { TEXT_LIMITS } from '../../core/limits';
import { debounced } from '../../shared/debounce';
import { PeekCard, TaskLink } from '../tasks/task-peek';

/** How many of a project's other open tasks its card lists; the rest are a link away. */
const LISTED = 5;

/** The open tasks that aren't in progress, in workflow order. */
const WAITING_ORDER: Partial<Record<TaskStatus, number>> = {
  'pending-approval': 0,
  assigned: 1,
  'on-hold': 2,
};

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
  /** The projects shown under this one instead of on their own card (see shownUnder()). */
  nested: Project[];
  /** Its subprojects, and the related projects created from it, that this person sees. */
  subprojectCount: number;
  relatedCount: number;
}

/**
 * The project this one is shown under on the Projects page: its main project, or the project it
 * was created from as a related project while they're still linked. Null for a project of its own.
 */
function shownUnder(project: Project): string | null {
  if (project.parentId) return project.parentId;
  if (project.createdFromId && project.relatedIds.includes(project.createdFromId)) {
    return project.createdFromId;
  }
  return null;
}

/**
 * Managers and the Admin: every project with its team, phase, systems, target go-live date,
 * active delays, what is being worked on right now (with countdowns) and other open tasks.
 */
@Component({
  selector: 'app-projects-page',
  imports: [TaskLink, PeekCard, RouterLink, AssigneeList, StatusBadge, TaskTimer],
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
  protected readonly searchMaxLength = TEXT_LIMITS.search;
  /** Filters once typing stops, not on every key. */
  protected readonly searchSoon = debounced((value: string) => this.search.set(value));
  protected readonly productFilter = signal('');
  protected readonly clientFilter = signal('');
  protected readonly memberFilter = signal('');
  protected readonly openOnly = signal(false);

  protected readonly products = computed(() => byName(this.store.products()));
  protected readonly clients = computed(() => byName(this.store.clients()));
  /** Everyone active (anyone can be on a team), for the team member filter. */
  protected readonly members = computed(() => byName(this.store.ownPeople()));

  /**
   * Projects that take new work, and archived or completed ones only while they still have open tasks. Those being worked
   * on now come first, then the ones with the most open tasks. Subprojects and the related projects created from a project
   * go under that project's card, not on cards of their own, unless its card isn't shown.
   */
  private readonly cards = computed<ProjectCard[]>(() => {
    const now = this.clock.now();
    const today = todayKey();
    const schedule = this.store.settings().workSchedule;
    const leastTimeLeft = (a: Task, b: Task) =>
      (remainingMinutes(a, now, schedule) ?? 0) - (remainingMinutes(b, now, schedule) ?? 0);
    const inOrder = (a: Task, b: Task) =>
      (WAITING_ORDER[a.status] ?? 0) - (WAITING_ORDER[b.status] ?? 0) ||
      taskNumber(a.id) - taskNumber(b.id);
    const tasksByProject = new Map<string, Task[]>();
    for (const task of this.store.tasks()) {
      const list = tasksByProject.get(task.projectId);
      if (list) list.push(task);
      else tasksByProject.set(task.projectId, [task]);
    }
    const own = this.store.ownProjects();
    const all = own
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
          nested: [] as Project[],
          subprojectCount: own.filter((p) => p.parentId === project.id).length,
          relatedCount: own.filter((p) => !p.parentId && shownUnder(p) === project.id).length,
        };
      })
      .filter((card) => takesNewWork(card.project) || openCount(card) > 0);
    const byId = new Map(all.map((card) => [card.project.id, card]));
    /** The card a project goes under: the top of its chain that has a card, or its own. */
    const home = (card: ProjectCard): ProjectCard => {
      let found = card;
      const seen = new Set<string>([card.project.id]);
      for (let id = shownUnder(card.project); id && !seen.has(id);) {
        seen.add(id);
        const next = byId.get(id);
        if (next) found = next;
        id = next ? shownUnder(next.project) : null;
      }
      return found;
    };
    const top: ProjectCard[] = [];
    for (const card of all) {
      const under = home(card);
      if (under === card) top.push(card);
      else under.nested.push(card.project);
    }
    return top.sort(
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
        (search === '' ||
          [card.project, ...card.nested].some((p) => p.name.toLowerCase().includes(search))) &&
        (product === '' ||
          card.project.productId === product ||
          card.project.systemIds.includes(product)) &&
        (client === '' || card.project.clientId === client) &&
        (member === '' ||
          [card.project, ...card.nested].some((p) => p.memberIds.includes(member))) &&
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

  /** Opens the task list on the project's tasks: the open ones, or all with `withDone`. */
  protected openTasks(projectId: string, withDone: boolean): void {
    this.listState.show('all', { projectId, showDone: withDone ? 'yes' : '' });
    void this.router.navigateByUrl('/tasks');
  }

  /** "Blal Eid and Ahmed Nasser" */
  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }

  /** The people on a task, by id, as a list in the current language. */
  protected assigneeNames(ids: readonly string[]): string {
    return this.i18n.list(ids.map((id) => this.store.userName(id)));
  }
}

function openCount(card: ProjectCard): number {
  return card.working.length + card.waiting.length;
}
