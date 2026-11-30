import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { availableActions, canManage, isOverdue, openQuestions } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge, TypeBadge } from '../../shared/badges';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { TaskTimer } from '../../shared/task-timer';
import { TimeAgoPipe } from '../../shared/time-ago-pipe';
import { ActivityFeed } from './activity-feed';
import { TaskActions } from './task-actions';

type StepState = 'complete' | 'current' | 'upcoming' | 'rejected' | 'held';
const STEPS = ['created', 'approved', 'confirmed', 'done'] as const;
type StepKey = (typeof STEPS)[number] | 'rejected' | 'onHold';

/** One task: its details, the actions the current user may take, and the activity timeline. */
@Component({
  selector: 'app-task-details-page',
  imports: [
    RouterLink,
    ActivityFeed,
    Avatar,
    LocalDatePipe,
    PriorityBadge,
    StatusBadge,
    TaskActions,
    TaskTimer,
    TimeAgoPipe,
    TypeBadge,
  ],
  templateUrl: './task-details-page.html',
})
export class TaskDetailsPage {
  /** From the route (`/tasks/:id`). */
  readonly id = input.required<string>();

  protected readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  /** A Manager or the Admin: the one who decides. */
  private readonly managing = computed(() => {
    const user = this.user();
    return user !== null && canManage(user);
  });

  protected readonly task = computed(() => this.store.task(this.id()));
  /** A trip (a type Tech Support do): it has a day, a time and a place. */
  protected readonly isTrip = computed(() => {
    const task = this.task();
    return task !== undefined && this.store.doneBy(task.type) === 'tech-support';
  });
  protected readonly activity = computed(() => this.store.activityFor(this.id()));
  protected readonly followUps = computed(() => this.store.followUpsOf(this.id()));
  protected readonly openQuestionCount = computed(() => openQuestions(this.activity()).length);
  protected readonly openQuestionsLabel = computed(() =>
    this.i18n.plural('details.openQuestions', this.openQuestionCount()),
  );

  protected readonly actions = computed(() => {
    const task = this.task();
    const user = this.user();
    return task && user
      ? availableActions(task, user, this.activity(), this.store.project(task.projectId))
      : [];
  });

  protected readonly overdue = computed(() => {
    const task = this.task();
    return task !== undefined && isOverdue(task);
  });

  private readonly rejectedBy = computed(() => {
    const entries = this.activity();
    for (let index = entries.length - 1; index >= 0; index--) {
      if (entries[index].type === 'rejected') return this.store.userName(entries[index].actorId);
    }
    return this.t('details.someAdmin');
  });

  /** Created → Approved → Confirmed → Done, with the task's position in it. */
  protected readonly steps = computed(() => {
    const task = this.task();
    if (!task) return [];
    const reached = {
      'pending-approval': 1,
      assigned: 2,
      'in-progress': 3,
      'on-hold': 2,
      done: 4,
      rejected: 1,
    }[task.status];
    return STEPS.map((step, index) => {
      let state: StepState =
        index < reached ? 'complete' : index === reached ? 'current' : 'upcoming';
      if (task.status === 'rejected' && index === 1) state = 'rejected';
      if (task.status === 'on-hold' && index === 2) state = 'held';
      if (task.status === 'done' && index === 3) state = 'complete';
      const key: StepKey = state === 'rejected' ? 'rejected' : state === 'held' ? 'onHold' : step;
      return { label: this.t(`details.steps.${key}`), state };
    });
  });

  /** The engineer's open request to put the task on hold or resume it, explained. */
  protected readonly request = computed(() => {
    const task = this.task();
    const request = task?.request;
    if (!request) return null;
    const name = this.store.userName(request.byId);
    return {
      line: this.t(request.type === 'hold' ? 'details.request.hold' : 'details.request.resume', {
        name,
      }),
      at: request.at,
      reason: request.reason,
      hint: this.t(this.managing() ? 'details.request.forAdmin' : 'details.request.waiting'),
    };
  });

  /** One sentence on what happens next, addressed to the current user when it's their turn. */
  protected readonly nextStep = computed(() => {
    const task = this.task();
    const user = this.user();
    if (!task || !user) return '';
    const assignee = this.store.userName(task.assigneeId);
    const mine = task.assigneeId === user.id;
    switch (task.status) {
      case 'pending-approval':
        return this.t(this.managing() ? 'details.next.pendingForAdmin' : 'details.next.pending');
      case 'assigned':
        return mine
          ? this.t('details.next.assignedToYou')
          : this.t('details.next.assigned', { assignee });
      case 'in-progress':
        return mine
          ? this.t('details.next.inProgressByYou')
          : this.t('details.next.inProgress', { assignee });
      case 'on-hold':
        if (mine) return this.t('details.next.onHoldForYou');
        return this.managing()
          ? this.t('details.next.onHoldForAdmin', { assignee })
          : this.t('details.next.onHold', { assignee });
      case 'done':
        return this.t('details.next.done', { assignee });
      case 'rejected':
        return this.t('details.next.rejected', { admin: this.rejectedBy() });
    }
  });
}
