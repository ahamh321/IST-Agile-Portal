import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { ADMIN_ROLE, Task } from '../../core/models';
import { createsTasks, doesTasks, goesOnTrips } from '../../core/permissions';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { RoleBadge, StatusBadge } from '../../shared/badges';
import { TaskTimer } from '../../shared/task-timer';
import { PeekCard, TaskLink } from '../tasks/task-peek';
import { PersonAccess } from './person-access';

/** How many done tasks, created tasks and daily updates a section lists at most. */
const RECENT_DONE = 5;
const CREATED_SHOWN = 10;
const UPDATES_SHOWN = 5;

const newestFirst = (a: Task, b: Task) => b.updatedAt.localeCompare(a.updatedAt);

/**
 * Everything about one person (`/people/:id`, or in the popup): their details, projects, the work
 * they have now, their trips, the tasks they created and their recent daily updates. The tasks
 * and updates are only the ones the viewer can already see (the store holds nothing else).
 */
@Component({
  selector: 'app-person-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    Avatar,
    RoleBadge,
    StatusBadge,
    TaskTimer,
    TaskLink,
    PeekCard,
    PersonAccess,
  ],
  templateUrl: './person-page.html',
})
export class PersonPage {
  /** Bound from route `:id`. */
  readonly id = input.required<string>();

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly person = computed(() => this.store.user(this.id()));
  protected readonly canEdit = computed(() => this.store.can('masterData.manage'));
  protected readonly projects = computed(() => this.store.projectsOf(this.id()));
  /**
   * The Access section: for whoever manages roles (the Admin), on anyone but their own account
   * and the Admin account, which are fixed.
   */
  protected readonly access = computed<'edit' | 'fixed' | null>(() => {
    const person = this.person();
    if (!person || !this.store.can('rbac.manage')) return null;
    if (person.role === ADMIN_ROLE || person.id === this.store.currentUser()?.id) return 'fixed';
    return 'edit';
  });

  private readonly assigned = computed(() =>
    this.store.tasks().filter((task) => task.assigneeIds.includes(this.id())),
  );
  private readonly isTrip = (task: Task) => this.store.doneBy(task.type) === 'tech-support';

  /** Their tasks other than trips, by status. */
  protected readonly work = computed(() => {
    const tasks = this.assigned().filter((task) => !this.isTrip(task));
    return {
      inProgress: tasks.filter((task) => task.status === 'in-progress'),
      onHold: tasks.filter((task) => task.status === 'on-hold').sort(newestFirst),
      waiting: tasks.filter((task) => task.status === 'assigned').sort(newestFirst),
      done: tasks
        .filter((task) => task.status === 'done')
        .sort(newestFirst)
        .slice(0, RECENT_DONE),
    };
  });
  /** The work sections, each with its tasks; the ones still running show their countdown. */
  protected readonly workGroups = computed(() => {
    const work = this.work();
    return [
      { label: this.t('entity.person.inProgress'), tasks: work.inProgress, timer: true },
      { label: this.t('entity.person.onHold'), tasks: work.onHold, timer: true },
      { label: this.t('entity.person.waiting'), tasks: work.waiting, timer: false },
      { label: this.t('entity.person.recentlyDone'), tasks: work.done, timer: false },
    ];
  });
  protected readonly hasWork = computed(() =>
    this.workGroups().some((group) => group.tasks.length > 0),
  );
  protected readonly showWork = computed(() => {
    const person = this.person();
    return this.hasWork() || (!!person && doesTasks(person));
  });

  /** The trips they go on: the open ones by day, then the latest done. */
  protected readonly trips = computed(() => {
    const trips = this.assigned().filter((task) => this.isTrip(task));
    const byDay = (a: Task, b: Task) =>
      (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
      (a.dueTime ?? '').localeCompare(b.dueTime ?? '');
    return [
      ...trips.filter((task) => !isFinal(task)).sort(byDay),
      ...trips
        .filter((task) => task.status === 'done')
        .sort(newestFirst)
        .slice(0, RECENT_DONE),
    ];
  });
  protected readonly showTrips = computed(() => {
    const person = this.person();
    return this.trips().length > 0 || (!!person && goesOnTrips(person));
  });

  /** The tasks they created: the open ones first, newest first. */
  private readonly allCreated = computed(() =>
    this.store
      .tasks()
      .filter((task) => task.createdById === this.id())
      .sort(
        (a, b) => Number(isFinal(a)) - Number(isFinal(b)) || b.createdAt.localeCompare(a.createdAt),
      ),
  );
  protected readonly created = computed(() => ({
    shown: this.allCreated().slice(0, CREATED_SHOWN),
    count: this.allCreated().length,
  }));
  protected readonly showCreated = computed(() => {
    const person = this.person();
    return this.created().count > 0 || (!!person && createsTasks(person));
  });

  /** Their latest daily updates (the ones about them), newest first. */
  protected readonly dailyUpdates = computed(() =>
    this.store
      .dailyUpdates()
      .filter((update) => update.userId === this.id())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, UPDATES_SHOWN),
  );

  protected joinedProject(projectId: string): string | null {
    const day = this.store.project(projectId)?.memberJoinedOn[this.id()];
    return day ? this.t('entity.person.joinedProject', { date: this.i18n.date(day) }) : null;
  }
}
