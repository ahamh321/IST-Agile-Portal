import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { MAX_STORY_POINTS } from '../../core/limits';
import { Sprint, SprintStatus, Task } from '../../core/models';
import { taskNumber } from '../../core/task-filters';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge } from '../../shared/badges';
import { Toaster } from '../../shared/toaster';
import { burndown } from './burndown';
import { BurndownChart } from './burndown-chart';
import { SprintFormDialog } from './sprint-form-dialog';
import { TaskLink } from '../tasks/task-peek';

const STATUS_STYLES: Record<SprintStatus, string> = {
  planned: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  completed: 'bg-brand-100 text-brand-800 dark:bg-sky-500/15 dark:text-sky-300',
};

/**
 * Sprints: each sprint's tasks, its progress in story points and its burndown, next to the
 * backlog (open tasks in no sprint). Everyone sees them; the Managers and the Admin plan them:
 * add and edit sprints, move tasks in and out, and set story points.
 */
@Component({
  selector: 'app-sprints-page',
  imports: [TaskLink, 
    NgTemplateOutlet,
    RouterLink,
    Avatar,
    BurndownChart,
    PriorityBadge,
    SprintFormDialog,
    StatusBadge,
  ],
  templateUrl: './sprints-page.html',
})
export class SprintsPage {
  protected readonly store = inject(TaskStore);
  private readonly toaster = inject(Toaster);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly maxPoints = MAX_STORY_POINTS;
  protected readonly statusStyles = STATUS_STYLES;
  private readonly today = todayKey();

  /** Plans sprints (`sprints.manage`). */
  protected readonly canPlan = computed(() => this.store.can('sprints.manage'));

  /** The sprint shown: the active one at first, else the newest. */
  protected readonly selectedId = linkedSignal(
    () => this.store.activeSprint()?.id ?? this.store.sprints()[0]?.id ?? '',
  );
  protected readonly sprint = computed(() =>
    this.store.sprints().find((item) => item.id === this.selectedId()),
  );

  protected readonly sprintTasks = computed(() => {
    const sprint = this.sprint();
    return sprint ? this.byNumber(this.store.sprintTasks(sprint.id)) : [];
  });
  /** Open tasks in no sprint, newest first. */
  protected readonly backlog = computed(() =>
    this.byNumber(this.store.tasks().filter((task) => !task.sprintId && !isFinal(task))),
  );

  protected readonly totals = computed(() => {
    const tasks = this.sprintTasks();
    const points = (list: readonly Task[]) =>
      list.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0);
    const done = tasks.filter((task) => task.status === 'done');
    return {
      points: points(tasks),
      pointsDone: points(done),
      tasks: tasks.length,
      tasksDone: done.length,
      unpointed: tasks.filter((task) => task.storyPoints === null).length,
    };
  });

  protected readonly chartDays = computed(() => {
    const sprint = this.sprint();
    if (!sprint) return [];
    return burndown(
      sprint,
      this.sprintTasks(),
      (taskId) => this.store.activityFor(taskId),
      this.today,
    );
  });

  protected readonly formOpen = signal(false);
  protected readonly editing = signal<Sprint | null>(null);
  protected readonly busyId = signal<string | null>(null);

  protected statusLabel(status: SprintStatus): string {
    return this.t(`sprints.status.${status}`);
  }

  protected startNew(): void {
    this.editing.set(null);
    this.formOpen.set(true);
  }

  protected edit(sprint: Sprint): void {
    this.editing.set(sprint);
    this.formOpen.set(true);
  }

  /** Planned → active → completed. Completing sends unfinished tasks back to the backlog. */
  protected async advance(sprint: Sprint): Promise<void> {
    const next: SprintStatus = sprint.status === 'planned' ? 'active' : 'completed';
    if (next === 'completed' && !window.confirm(this.t('sprints.confirmComplete'))) return;
    await this.run(sprint.id, () =>
      this.store.updateSprint(sprint.id, {
        name: sprint.name,
        goal: sprint.goal,
        startDate: sprint.startDate,
        endDate: sprint.endDate,
        status: next,
      }),
    );
  }

  protected async remove(sprint: Sprint): Promise<void> {
    if (!window.confirm(this.t('sprints.confirmDelete', { name: sprint.name }))) return;
    await this.run(sprint.id, () => this.store.deleteSprint(sprint.id));
  }

  /** Puts a backlog task in the sprint shown, or a sprint task back in the backlog. */
  protected move(task: Task, sprintId: string | null): Promise<void> {
    return this.run(task.id, () =>
      this.store.planTask(task.id, { sprintId, storyPoints: task.storyPoints }),
    );
  }

  protected setPoints(task: Task, value: string): Promise<void> {
    const points = value.trim() === '' ? null : Number(value);
    if (points === task.storyPoints) return Promise.resolve();
    return this.run(task.id, () =>
      this.store.planTask(task.id, { sprintId: task.sprintId, storyPoints: points }),
    );
  }

  private byNumber(tasks: readonly Task[]): Task[] {
    return [...tasks].sort((a, b) => taskNumber(b.id) - taskNumber(a.id));
  }

  private async run(id: string, command: () => Promise<unknown>): Promise<void> {
    this.busyId.set(id);
    try {
      await command();
    } catch (error) {
      this.toaster.show(this.i18n.error(error), { kind: 'error' });
    } finally {
      this.busyId.set(null);
    }
  }
}
