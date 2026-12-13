import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import {
  QUEUES,
  QueueContext,
  queuesFor,
  applyFilters,
  isListed,
  sortTasks,
} from '../../core/task-filters';
import { TaskStore } from '../../core/task-store';
import { canCreateTasks, canManage } from '../../core/task-workflow';
import { doesTasks } from '../../core/permissions';
import { TaskBoard } from './task-board';
import { TaskCalendar } from './task-calendar';
import { TaskFilterBar } from './task-filter-bar';
import { TaskListState } from './task-list-state';
import { TaskTable } from './task-table';

/** The main screen: the role's queue tabs, filters and the task list, board, or calendar. */
@Component({
  selector: 'app-tasks-page',
  imports: [RouterLink, TaskBoard, TaskCalendar, TaskFilterBar, TaskTable],
  templateUrl: './tasks-page.html',
})
export class TasksPage {
  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly state = inject(TaskListState);
  protected readonly user = inject(Session).currentUser;

  private readonly context = computed<QueueContext | null>(() => {
    const user = this.user();
    return user
      ? {
          user,
          openQuestionTaskIds: this.store.openQuestionTaskIds(),
          myProjectIds: this.store.myProjectIds(),
        }
      : null;
  });

  /** Tasks that can appear at all: Done ones only when asked for (see isListed). */
  private readonly listedTasks = computed(() => {
    const filters = this.state.filters();
    return this.store.tasks().filter((task) => isListed(task, filters));
  });

  protected readonly tabs = computed(() => {
    const context = this.context();
    if (!context) return [];
    return queuesFor(context.user).map((id) => ({
      id,
      label: this.t(`queues.${id}.label`),
      count: this.listedTasks().filter((task) => QUEUES[id].matches(task, context)).length,
    }));
  });

  /** Tasks in the selected tab, before the other filters. */
  protected readonly queueTasks = computed(() => {
    const context = this.context();
    if (!context) return [];
    const queue = QUEUES[this.state.queue()];
    return this.listedTasks().filter((task) => queue.matches(task, context));
  });

  protected readonly visibleTasks = computed(() =>
    sortTasks(
      applyFilters(this.queueTasks(), this.state.filters(), this.store.projectsById()),
      this.state.sort(),
      this.store, // the names, priority levels and last activity the sort looks up
    ),
  );

  protected readonly showing = computed(() =>
    this.i18n.plural('tasks.showing', this.queueTasks().length, {
      shown: this.visibleTasks().length,
    }),
  );

  protected readonly emptyMessage = computed(() =>
    this.state.activeFilterCount() > 0
      ? this.t('tasks.noMatches')
      : this.t(`queues.${this.state.queue()}.empty`),
  );

  protected readonly intro = computed(() => {
    const user = this.user();
    if (!user) return '';
    if (canManage(user)) return this.t('tasks.intro.manager');
    if (canCreateTasks(user)) return this.t('tasks.intro.tech-support');
    if (doesTasks(user)) return this.t('tasks.intro.engineer');
    return this.t('tasks.intro.other-role');
  });

  protected readonly canCreate = computed(() => {
    const user = this.user();
    return user !== null && canCreateTasks(user);
  });
}
