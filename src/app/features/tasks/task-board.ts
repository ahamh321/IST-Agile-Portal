import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Task, TaskStatus } from '../../core/models';
import { Session } from '../../core/session';
import { STATUSES, STATUS_META } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { TaskAction, availableActions, isOverdue } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, TypeBadge } from '../../shared/badges';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { TaskListState } from './task-list-state';

interface BoardColumn {
  status: TaskStatus;
  label: string;
  dot: string;
  tasks: Task[];
}

/**
 * Kanban board view grouped by workflow status. Preserves workflow rules from task-workflow.ts:
 * zero-modal transitions run directly on drop or quick-button click; transitions needing choices
 * (approve, reject, complete, hold note) open the task details screen cleanly.
 */
@Component({
  selector: 'app-task-board',
  imports: [RouterLink, Avatar, PriorityBadge, TypeBadge, LocalDatePipe],
  templateUrl: './task-board.html',
})
export class TaskBoard {
  readonly tasks = input.required<Task[]>();

  protected readonly store = inject(TaskStore);
  private readonly state = inject(TaskListState);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly today = todayKey();

  protected readonly draggingId = signal<string | null>(null);
  protected readonly dragOverStatus = signal<TaskStatus | null>(null);
  protected readonly busyId = signal<string | null>(null);

  protected readonly columns = computed<BoardColumn[]>(() => {
    const allTasks = this.tasks();
    const filters = this.state.filters();
    const byStatus = new Map<TaskStatus, Task[]>();
    for (const status of STATUSES) byStatus.set(status, []);
    for (const task of allTasks) {
      byStatus.get(task.status)?.push(task);
    }

    return STATUSES.filter((status) => {
      const count = byStatus.get(status)?.length ?? 0;
      if (status === 'rejected') return count > 0 || filters.status === 'rejected';
      if (status === 'done') return count > 0 || filters.showDone === 'yes' || filters.status === 'done';
      return true;
    }).map((status) => ({
      status,
      label: this.i18n.status(status),
      dot: STATUS_META[status].dot,
      tasks: byStatus.get(status) ?? [],
    }));
  });

  protected overdue(task: Task): boolean {
    return isOverdue(task, this.today);
  }

  protected hasOpenQuestion(task: Task): boolean {
    return this.store.openQuestionTaskIds().has(task.id);
  }

  protected quickAction(task: Task): { action: TaskAction; label: string } | null {
    const user = this.session.currentUser();
    if (!user) return null;
    const allowed = availableActions(
      task,
      user,
      this.store.activityFor(task.id),
      this.store.project(task.projectId),
    );
    if (allowed.includes('confirm')) return { action: 'confirm', label: this.t('actions.confirm') };
    if (allowed.includes('resume')) return { action: 'resume', label: this.t('actions.resume') };
    if (allowed.includes('request-resume')) {
      return { action: 'request-resume', label: this.t('actions.requestResume') };
    }
    if (allowed.includes('approve-request') && task.request) {
      return {
        action: 'approve-request',
        label:
          task.request.type === 'hold'
            ? this.t('actions.approveHold')
            : this.t('actions.approveResume'),
      };
    }
    if (allowed.includes('approve')) return { action: 'approve', label: this.t('actions.approve') };
    return null;
  }

  protected async runQuickAction(event: Event, task: Task, action: TaskAction): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    if (action === 'approve') {
      await this.router.navigate(['/tasks', task.id]);
      return;
    }
    this.busyId.set(task.id);
    try {
      if (action === 'confirm') await this.store.confirm(task.id);
      else if (action === 'resume') await this.store.resume(task.id);
      else if (action === 'request-resume') await this.store.requestResume(task.id);
      else if (action === 'approve-request') await this.store.approveRequest(task.id);
    } finally {
      this.busyId.set(null);
    }
  }

  protected onDragStart(event: DragEvent, task: Task): void {
    this.draggingId.set(task.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', task.id);
    }
  }

  protected onDragEnd(): void {
    this.draggingId.set(null);
    this.dragOverStatus.set(null);
  }

  protected onDragOver(event: DragEvent, status: TaskStatus): void {
    const taskId = this.draggingId();
    if (!taskId) return;
    const task = this.store.task(taskId);
    if (!task || task.status === status || !this.canMoveTo(task, status)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (this.dragOverStatus() !== status) this.dragOverStatus.set(status);
  }

  protected onDragLeave(status: TaskStatus): void {
    if (this.dragOverStatus() === status) this.dragOverStatus.set(null);
  }

  protected async onDrop(event: DragEvent, status: TaskStatus): Promise<void> {
    event.preventDefault();
    const taskId = this.draggingId() ?? event.dataTransfer?.getData('text/plain') ?? null;
    this.draggingId.set(null);
    this.dragOverStatus.set(null);
    if (!taskId) return;
    const task = this.store.task(taskId);
    if (!task || task.status === status) return;
    await this.moveTo(task, status);
  }

  private canMoveTo(task: Task, target: TaskStatus): boolean {
    const user = this.session.currentUser();
    if (!user) return false;
    const allowed = availableActions(
      task,
      user,
      this.store.activityFor(task.id),
      this.store.project(task.projectId),
    );
    switch (target) {
      case 'assigned':
        return allowed.includes('approve');
      case 'in-progress':
        return (
          allowed.includes('confirm') ||
          allowed.includes('resume') ||
          allowed.includes('request-resume') ||
          (allowed.includes('approve-request') && task.request?.type === 'resume')
        );
      case 'on-hold':
        return (
          allowed.includes('hold') ||
          allowed.includes('request-hold') ||
          (allowed.includes('approve-request') && task.request?.type === 'hold')
        );
      case 'done':
        return allowed.includes('complete');
      case 'rejected':
        return allowed.includes('reject');
      default:
        return false;
    }
  }

  private async moveTo(task: Task, target: TaskStatus): Promise<void> {
    const user = this.session.currentUser();
    if (!user) return;
    const allowed = availableActions(
      task,
      user,
      this.store.activityFor(task.id),
      this.store.project(task.projectId),
    );

    if (target === 'in-progress') {
      this.busyId.set(task.id);
      try {
        if (allowed.includes('confirm')) await this.store.confirm(task.id);
        else if (allowed.includes('resume')) await this.store.resume(task.id);
        else if (allowed.includes('request-resume')) await this.store.requestResume(task.id);
        else if (allowed.includes('approve-request') && task.request?.type === 'resume') {
          await this.store.approveRequest(task.id);
        }
      } finally {
        this.busyId.set(null);
      }
      return;
    }

    if (target === 'on-hold' && allowed.includes('approve-request') && task.request?.type === 'hold') {
      this.busyId.set(task.id);
      try {
        await this.store.approveRequest(task.id);
      } finally {
        this.busyId.set(null);
      }
      return;
    }

    if (this.canMoveTo(task, target)) {
      await this.router.navigate(['/tasks', task.id]);
    }
  }
}
