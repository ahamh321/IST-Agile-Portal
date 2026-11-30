import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Clock } from '../../core/clock';
import { I18n } from '../../core/i18n/i18n';
import { Task, TaskStatus, User } from '../../core/models';
import { Session } from '../../core/session';
import { taskNumber } from '../../core/task-filters';
import { TaskStore } from '../../core/task-store';
import {
  TaskAction,
  WORK_ACTIONS,
  availableActions,
  canManage,
  isFinal,
  openQuestions,
} from '../../core/task-workflow';
import { isTimerRunning, remainingMinutes } from '../../core/time-tracking';
import { Avatar } from '../../shared/avatar';
import { StatusBadge } from '../../shared/badges';
import { TaskTimer } from '../../shared/task-timer';
import { TaskActions } from '../tasks/task-actions';

interface WaitingTask {
  task: Task;
  /** When it was given to the engineer: the approval or the latest reassignment. */
  assignedAt: string;
}

interface EngineerCard {
  engineer: User;
  /** In progress: the one task the engineer works on now (at most one). */
  working: Task[];
  /** Confirmed but stopped, the least time left first. */
  onHold: Task[];
  /** Assigned and waiting for the engineer to confirm, longest waiting first. */
  waiting: WaitingTask[];
  running: boolean;
}

interface SupportCard {
  person: User;
  /** Their requests that are still open, in workflow order. */
  open: Task[];
  /** Engineers' questions on those requests that still need an answer. */
  questions: number;
  /** What they do themselves (their trips) and haven't finished, the soonest first. */
  assigned: Task[];
}

const STATUS_ORDER: Record<TaskStatus, number> = {
  'pending-approval': 0,
  assigned: 1,
  'in-progress': 2,
  'on-hold': 3,
  done: 4,
  rejected: 5,
};

/**
 * Who is working on what right now. The Admin sees every engineer (the task in progress, what's
 * on hold and what waits for confirmation) and each Tech Support member's open requests and the
 * trips they go on, and puts tasks on hold or back in progress from here. An engineer sees only
 * their own card, and asks an Admin to stop or restart work.
 */
@Component({
  selector: 'app-tracking-page',
  imports: [NgTemplateOutlet, RouterLink, Avatar, StatusBadge, TaskActions, TaskTimer],
  templateUrl: './tracking-page.html',
})
export class TrackingPage {
  protected readonly store = inject(TaskStore);
  private readonly clock = inject(Clock);
  private readonly user = inject(Session).currentUser;
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  /** A Manager or the Admin: sees everyone's cards. */
  protected readonly isAdmin = computed(() => {
    const user = this.user();
    return user !== null && canManage(user);
  });

  protected readonly engineers = computed<EngineerCard[]>(() => {
    const user = this.user();
    if (!user) return [];
    const now = this.clock.now();
    const people = this.isAdmin() ? this.store.engineers() : [user];
    const leastTimeLeft = (a: Task, b: Task) =>
      (remainingMinutes(a, now) ?? 0) - (remainingMinutes(b, now) ?? 0);
    return people.map((engineer) => {
      const mine = this.store.tasks().filter((task) => task.assigneeId === engineer.id);
      const working = mine.filter((task) => task.status === 'in-progress').sort(leastTimeLeft);
      const onHold = mine.filter((task) => task.status === 'on-hold').sort(leastTimeLeft);
      const waiting = mine
        .filter((task) => task.status === 'assigned')
        .map((task) => ({ task, assignedAt: this.assignedAt(task) }))
        .sort((a, b) => a.assignedAt.localeCompare(b.assignedAt));
      return { engineer, working, onHold, waiting, running: working.some(isTimerRunning) };
    });
  });

  /** Active Tech Support, and deactivated members only while they still have something open. */
  protected readonly support = computed<SupportCard[]>(() => {
    if (!this.isAdmin()) return [];
    const soonest = (a: Task, b: Task) =>
      `${a.dueDate ?? '9999'}T${a.dueTime ?? ''}`.localeCompare(
        `${b.dueDate ?? '9999'}T${b.dueTime ?? ''}`,
      ) || taskNumber(a.id) - taskNumber(b.id);
    return this.store
      .users()
      .filter((user) => user.role === 'tech-support')
      .map((person) => {
        const open = this.store
          .tasks()
          .filter((task) => task.createdById === person.id && !isFinal(task))
          .sort(
            (a, b) =>
              STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
              taskNumber(a.id) - taskNumber(b.id),
          );
        const questions = open.reduce(
          (total, task) => total + openQuestions(this.store.activityFor(task.id)).length,
          0,
        );
        const assigned = this.store
          .tasks()
          .filter((task) => task.assigneeId === person.id && !isFinal(task))
          .sort(soonest);
        return { person, open, questions, assigned };
      })
      .filter((card) => card.person.active || card.open.length + card.assigned.length > 0);
  });

  /** A trip's day and time, in the current language. */
  protected when(task: Task): string {
    return task.dueDate ? this.i18n.when(task.dueDate, task.dueTime) : '';
  }

  /** The stop / start actions the current user has on `task` (same rules as the task page). */
  protected workActions(task: Task): TaskAction[] {
    const user = this.user();
    if (!user) return [];
    return availableActions(
      task,
      user,
      this.store.activityFor(task.id),
      this.store.project(task.projectId),
    ).filter((action) => WORK_ACTIONS.includes(action));
  }

  private assignedAt(task: Task): string {
    const entries = this.store.activityFor(task.id);
    for (let index = entries.length - 1; index >= 0; index--) {
      const { type, at } = entries[index];
      if (type === 'approved' || type === 'reassigned') return at;
    }
    return task.updatedAt;
  }
}
