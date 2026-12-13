import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import {
  TaskAction,
  availableActions,
  canManage,
  isActive,
  isOverdue,
  openQuestions,
  openSubtasks,
} from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge, TypeBadge } from '../../shared/badges';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { MarkdownPipe } from '../../shared/markdown';
import { TaskTimer } from '../../shared/task-timer';
import { TimeAgoPipe } from '../../shared/time-ago-pipe';
import { ActivityFeed } from './activity-feed';
import { TaskAttachments } from './details/task-attachments';
import { TaskChecklist } from './details/task-checklist';
import { TaskLinks, blockersOf, linksOf } from './details/task-links';
import { TaskPlanning } from './details/task-planning';
import { TaskSubtasks } from './details/task-subtasks';
import { TaskTimeLog } from './details/task-time-log';
import { TaskWatchButton } from './details/task-watch-button';
import { TaskActions } from './task-actions';
import { PeekCard, TaskLink } from './task-peek';

type StepState = 'complete' | 'current' | 'upcoming' | 'rejected' | 'held';
const STEPS = ['created', 'approved', 'confirmed', 'done'] as const;
type StepKey = (typeof STEPS)[number] | 'rejected' | 'onHold';

/** One task: its details, the actions the current user may take, and the activity timeline. */
@Component({
  selector: 'app-task-details-page',
  imports: [
    TaskLink,
    PeekCard,
    RouterLink,
    ActivityFeed,
    Avatar,
    LocalDatePipe,
    MarkdownPipe,
    PriorityBadge,
    StatusBadge,
    TaskActions,
    TaskAttachments,
    TaskChecklist,
    TaskLinks,
    TaskPlanning,
    TaskSubtasks,
    TaskTimeLog,
    TaskTimer,
    TaskWatchButton,
    TimeAgoPipe,
    TypeBadge,
  ],
  templateUrl: './task-details-page.html',
})
export class TaskDetailsPage {
  /** From the route (`/tasks/:id`), or the popup (TaskPeekDialog). */
  readonly id = input.required<string>();
  /** Shown inside the task popup: no "Back to tasks" link (the popup has its own bar). */
  readonly embedded = input(false);

  protected readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly isActive = isActive;
  /** A Manager or the Admin: the one who decides. */
  private readonly managing = computed(() => {
    const user = this.user();
    return user !== null && canManage(user);
  });

  protected readonly task = computed(() => this.store.task(this.id()));
  /** The products of the task's project, written out: "Fleet and Yard". */
  protected readonly productNames = computed(() => {
    const task = this.task();
    const products = this.store.projectSystems(this.store.project(task?.projectId ?? null));
    return products.length > 0 ? this.i18n.list(products.map((product) => product.name)) : '—';
  });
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

  /**
   * What the user may do now. A task split into subtasks can't be marked done until they all are,
   * so "Mark as done" waits (the subtasks section says why).
   */
  protected readonly actions = computed(() => {
    const task = this.task();
    const user = this.user();
    if (!task || !user) return [];
    const actions = availableActions(
      task,
      user,
      this.activity(),
      this.store.project(task.projectId),
    );
    const waiting = openSubtasks(task, this.store.tasks()).length > 0;
    return waiting ? actions.filter((action) => action !== 'complete') : actions;
  });

  /** The task this one is a subtask of, if the user can see it. */
  protected readonly parent = computed(() => {
    const id = this.task()?.parentId;
    return id ? this.store.task(id) : undefined;
  });
  protected readonly hasSubtasks = computed(() => this.store.subtasksOf(this.id()).length > 0);

  protected has(action: TaskAction): boolean {
    return this.actions().includes(action);
  }

  /** Open tasks this one waits for (they block it). */
  protected readonly blockers = computed(() => {
    const task = this.task();
    return task ? blockersOf(task, this.store.tasks()) : [];
  });
  protected readonly blockerIds = computed(() =>
    this.blockers()
      .map((task) => task.id)
      .join(', '),
  );
  protected readonly hasLinks = computed(() => {
    const task = this.task();
    return task !== undefined && linksOf(task, this.store.tasks()).length > 0;
  });
  /** The requirement it implements, if any. */
  protected readonly requirement = computed(() => {
    const id = this.task()?.requirementId;
    return id ? this.store.requirements().find((item) => item.id === id) : undefined;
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
    // A shared task names everyone on it.
    const assignee = this.i18n.list(task.assigneeIds.map((id) => this.store.userName(id)));
    const mine = task.assigneeIds.includes(user.id);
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
