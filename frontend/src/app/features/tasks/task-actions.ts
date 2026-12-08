import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Task, User } from '../../core/models';
import { AssigneeChoices, TaskStore } from '../../core/task-store';
import { TaskAction } from '../../core/task-workflow';
import { Modal } from '../../shared/modal';
import { TaskDeletion } from './task-deletion';
import { TaskPeek } from './task-peek';

interface EngineerOption {
  id: string;
  /** "Karim Ehab · 2 active tasks" */
  label: string;
}

/** The assignee select's options: the project's team, and others only the Admin may pick. */
interface EngineerOptions {
  team: EngineerOption[];
  others: EngineerOption[];
}

type DialogKind =
  | 'approve'
  | 'reject'
  | 'reassign'
  | 'ask'
  | 'complete'
  | 'delete'
  | 'hold'
  | 'request-hold'
  | 'decline-request';

/**
 * The workflow buttons for the current user, and the dialogs behind them. `compact` gives small
 * buttons aligned to the start, for lists such as the tracking page.
 */
@Component({
  selector: 'app-task-actions',
  imports: [NgTemplateOutlet, RouterLink, Modal],
  templateUrl: './task-actions.html',
  host: { '[class.compact]': 'compact()' },
  styles: `
    :host(.compact) .btn-primary,
    :host(.compact) .btn-secondary {
      padding: 0.375rem 0.75rem;
      font-size: 0.75rem;
      line-height: 1rem;
    }
    :host(.compact) .actions-row {
      justify-content: flex-start;
    }
    :host(.compact) .actions-note {
      text-align: start;
    }
  `,
})
export class TaskActions {
  readonly task = input.required<Task>();
  readonly actions = input.required<TaskAction[]>();
  readonly compact = input(false);

  protected readonly store = inject(TaskStore);
  private readonly router = inject(Router);
  private readonly deletion = inject(TaskDeletion);
  private readonly peek = inject(TaskPeek);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly dialog = signal<DialogKind | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  // Dialog fields
  protected readonly engineerId = signal('');
  protected readonly priority = signal('');
  protected readonly dueDate = signal('');
  /** The estimate as typed, in hours (the input's text). */
  protected readonly estimateHours = signal('');
  protected readonly text = signal('');

  protected readonly projectName = computed(() => this.store.projectName(this.task().projectId));

  /**
   * Who the task can go to: its project's team, engineers or (for a trip) Tech Support, plus a
   * trip's creator (the Admin may also pick others, see canAssign), with how much each already
   * has on their plate.
   */
  private readonly choices = computed(() => this.store.assigneeChoices(this.task()));
  /** A trip, or another type Tech Support do: someone from Tech Support goes. */
  protected readonly isTrip = computed(() => this.choices().doneBy === 'tech-support');
  protected readonly engineerOptions = computed(() => this.toOptions(this.choices()));
  /** Reassigning offers the same engineers, except the one who has the task now. */
  protected readonly reassignOptions = computed(() => {
    const current = this.task().assigneeId;
    const { team, others } = this.choices();
    const notCurrent = (engineer: User) => engineer.id !== current;
    return this.toOptions({ team: team.filter(notCurrent), others: others.filter(notCurrent) });
  });

  /** Active priorities, plus the task's own one if it has been archived since. */
  protected readonly priorityOptions = computed(() =>
    this.store
      .priorities()
      .filter((priority) => priority.active || priority.id === this.task().priority),
  );

  /** The engineer's other task in progress: an engineer works on one task at a time. */
  private readonly otherInProgress = computed(() => {
    const task = this.task();
    return this.store
      .tasks()
      .find(
        (other) =>
          other.id !== task.id &&
          task.assigneeId !== null &&
          other.assigneeId === task.assigneeId &&
          other.status === 'in-progress',
      );
  });

  /** Confirming while busy only confirms receipt: the task waits on hold. */
  protected readonly confirmWaits = computed(
    () => this.has('confirm') && this.otherInProgress() !== undefined,
  );

  /** What starting this task does to the engineer's other one, if anything. */
  protected readonly note = computed(() => {
    const other = this.otherInProgress();
    if (!other) return '';
    if (this.has('confirm')) return this.t('timer.confirmWhileBusy', { id: other.id });
    const starts =
      this.has('resume') || (this.has('approve-request') && this.task().request?.type === 'resume');
    return starts
      ? this.t('timer.resumeHoldsOther', {
          id: other.id,
          name: this.store.userName(this.task().assigneeId),
        })
      : '';
  });

  protected has(action: TaskAction): boolean {
    return this.actions().includes(action);
  }

  protected openDialog(kind: DialogKind): void {
    const task = this.task();
    this.error.set(null);
    this.text.set('');
    this.engineerId.set(this.suggestedEngineer(kind));
    this.priority.set(task.priority);
    this.dueDate.set(task.dueDate ?? '');
    const estimate = task.estimateMinutes ?? this.store.settings().defaultEstimateMinutes;
    this.estimateHours.set(String(estimate / 60));
    this.dialog.set(kind);
  }

  protected closeDialog(): void {
    this.dialog.set(null);
  }

  protected confirm(): Promise<void> {
    return this.run(() => this.store.confirm(this.task().id));
  }

  protected approve(): Promise<void> {
    return this.run(() =>
      this.store.approve(this.task().id, {
        assigneeId: this.engineerId(),
        priority: this.priority(),
        dueDate: this.dueDate() || null,
        estimateMinutes: Number(this.estimateHours()) * 60,
      }),
    );
  }

  protected hold(): Promise<void> {
    return this.run(() => this.store.hold(this.task().id, this.text() || null));
  }

  protected resume(): Promise<void> {
    return this.run(() => this.store.resume(this.task().id));
  }

  protected requestHold(): Promise<void> {
    return this.run(() => this.store.requestHold(this.task().id, this.text()));
  }

  protected requestResume(): Promise<void> {
    return this.run(() => this.store.requestResume(this.task().id));
  }

  protected cancelRequest(): Promise<void> {
    return this.run(() => this.store.cancelRequest(this.task().id));
  }

  protected approveRequest(): Promise<void> {
    return this.run(() => this.store.approveRequest(this.task().id));
  }

  protected declineRequest(): Promise<void> {
    return this.run(() => this.store.declineRequest(this.task().id, this.text() || null));
  }

  protected reject(): Promise<void> {
    return this.run(() => this.store.reject(this.task().id, this.text()));
  }

  protected reassign(): Promise<void> {
    return this.run(() => this.store.reassign(this.task().id, this.engineerId()));
  }

  protected ask(): Promise<void> {
    return this.run(() => this.store.ask(this.task().id, this.text()));
  }

  protected complete(): Promise<void> {
    return this.run(() => this.store.complete(this.task().id, this.text() || null));
  }

  protected deleteTask(): Promise<void> {
    // The toast that follows offers Undo for a few minutes.
    return this.run(async () => {
      await this.deletion.delete([this.task().id]);
      // Deleted from the popup: it closes (the list may already be the page under it).
      this.peek.close();
      await this.router.navigateByUrl('/tasks');
    });
  }

  /**
   * Who the select starts with. A trip goes to whoever created it, by default. Approving a
   * follow-up suggests whoever did the original task, if they can still be given it. Otherwise
   * a team with a single person (left) suggests that one.
   */
  private suggestedEngineer(kind: DialogKind): string {
    const task = this.task();
    if (kind === 'approve') {
      const { team, others } = this.choices();
      const allowed = [...team, ...others];
      const creator = allowed.find((person) => person.id === task.createdById);
      if (creator) return creator.id;
      const originalId = task.followUpOf ? this.store.task(task.followUpOf.id)?.assigneeId : null;
      const original = allowed.find((person) => person.id === originalId);
      return original?.id ?? (team.length === 1 ? team[0].id : '');
    }
    if (kind === 'reassign') {
      const team = this.reassignOptions().team;
      return team.length === 1 ? team[0].id : '';
    }
    return '';
  }

  private toOptions({ team, others }: Pick<AssigneeChoices, 'team' | 'others'>): EngineerOptions {
    const counts = this.store.activeTaskCounts();
    const option = (engineer: User): EngineerOption => ({
      id: engineer.id,
      label: this.i18n.plural('actions.engineerOption', counts.get(engineer.id) ?? 0, {
        name: engineer.name,
      }),
    });
    return { team: team.map(option), others: others.map(option) };
  }

  private async run(command: () => Promise<unknown>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
      this.dialog.set(null);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
