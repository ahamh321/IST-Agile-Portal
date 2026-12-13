import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { Task, User } from '../../core/models';
import { AssigneeChoices, TaskStore } from '../../core/task-store';
import { TaskAction } from '../../core/task-workflow';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { TaskDeletion } from './task-deletion';
import { AssigneeOptions, AssigneeOption, AssigneePicker } from './assignee-picker';
import { TaskPeek } from './task-peek';

/** The API's refusals that are about one field of a dialog, shown under it. */
const DIALOG_FIELDS = {
  'engineer-required': 'engineer',
  'tech-support-required': 'engineer',
  'assignee-not-on-team': 'engineer',
  'assignee-required': 'engineer',
  'too-many-assignees': 'engineer',
  'assignee-busy': 'engineer',
  'already-assigned': 'engineer',
  'priority-required': 'priority',
  'priority-archived': 'priority',
  'date-required': 'dueDate',
  'due-date-past': 'dueDate',
  'invalid-due-date': 'dueDate',
  'invalid-estimate': 'estimate',
  'reason-required': 'text',
  'hold-reason-required': 'text',
  'question-required': 'text',
  'text-too-long': 'text',
} as const;

/** The dialogs whose text must be written (a reason or a question); the others' is optional. */
const TEXT_REQUIRED: readonly DialogKind[] = ['reject', 'ask', 'request-hold'];

type DialogKind =
  | 'approve'
  | 'reject'
  | 'reassign'
  | 'assignees'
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
  imports: [RouterLink, Modal, AssigneePicker],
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
  /** The people chosen in the approve, reassign or people dialog, in order. */
  protected readonly assigneeIds = signal<string[]>([]);
  protected readonly priority = signal('');
  protected readonly dueDate = signal('');
  /** The estimate as typed, in hours (the input's text). */
  protected readonly estimateHours = signal('');
  protected readonly text = signal('');
  /** The longest reason, note or question the API takes. */
  protected readonly textLimit = TEXT_LIMITS.note;

  private readonly checks = new Checks(this.i18n);
  /** The open dialog's problems, shown in red under each field. */
  protected readonly check = new FormCheck(
    computed(() => {
      const kind = this.dialog();
      const task = this.task();
      const choosing = kind === 'approve' || kind === 'reassign' || kind === 'assignees';
      const approving = kind === 'approve';
      // A new or changed due date can't be in the past; the task's own may stay.
      const dueDate = this.dueDate();
      let dateProblem: string | null = null;
      if (approving && !dueDate && this.isTrip()) dateProblem = this.t('form.dateError');
      else if (approving && dueDate !== (task.dueDate ?? '')) {
        dateProblem = this.checks.dateFrom(dueDate, todayKey());
      }
      return {
        engineer:
          choosing && this.assigneeIds().length === 0 ? this.t('actions.chooseOneOrMore') : null,
        priority: approving && !this.priority() ? this.t('validation.choose') : null,
        dueDate: dateProblem,
        estimate:
          approving && this.checks.number(this.estimateHours(), 0.5, 200, true)
            ? this.t('form.estimateError')
            : null,
        text: !kind
          ? null
          : TEXT_REQUIRED.includes(kind)
            ? this.checks.text(this.text(), TEXT_LIMITS.note)
            : this.checks.optionalText(this.text(), TEXT_LIMITS.note),
      };
    }),
  );
  /** Whether the open dialog's text is required (a reason or a question). */
  protected readonly textRequired = computed(() => {
    const kind = this.dialog();
    return kind !== null && TEXT_REQUIRED.includes(kind);
  });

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
  /**
   * The people dialog offers the same choices, plus whoever is on the task now but no longer
   * among them (so they can be taken off).
   */
  protected readonly peopleOptions = computed(() => {
    const { team, others } = this.choices();
    const offered = new Set([...team, ...others].map((person) => person.id));
    const extra = this.task()
      .assigneeIds.filter((id) => !offered.has(id))
      .map((id) => this.store.user(id))
      .filter((person): person is User => person !== undefined);
    return this.toOptions({ team: [...team, ...extra], others });
  });

  /** Active priorities, plus the task's own one if it has been archived since. */
  protected readonly priorityOptions = computed(() =>
    this.store
      .priorities()
      .filter((priority) => priority.active || priority.id === this.task().priority),
  );

  /**
   * The other tasks in progress of the people on this one, each with who on this task is on it:
   * everyone works on one task at a time.
   */
  private readonly othersInProgress = computed(() => {
    const task = this.task();
    const busy = new Map<string, { id: string; people: string[] }>();
    for (const other of this.store.tasks()) {
      if (other.id === task.id || other.status !== 'in-progress') continue;
      const people = task.assigneeIds.filter((id) => other.assigneeIds.includes(id));
      if (people.length > 0) busy.set(other.id, { id: other.id, people });
    }
    return [...busy.values()];
  });

  /**
   * The first confirmation, while someone on the task is busy, only confirms receipt: the task
   * waits on hold. Later confirmations of a started task only confirm receipt too.
   */
  protected readonly confirmWaits = computed(
    () =>
      this.has('confirm') &&
      (this.task().status !== 'assigned' || this.othersInProgress().length > 0),
  );

  /** What confirming or starting this task does to the other tasks in progress, if anything. */
  protected readonly note = computed(() => {
    const others = this.othersInProgress();
    const task = this.task();
    if (others.length === 0) return '';
    const me = this.store.currentUser()?.id;
    if (this.has('confirm') && task.status === 'assigned') {
      const mine = others.find((other) => me !== undefined && other.people.includes(me));
      if (mine) return this.t('timer.confirmWhileBusy', { id: mine.id });
      return this.t('timer.confirmWhileOtherBusy', {
        id: others[0].id,
        name: this.names(others[0].people),
      });
    }
    const starts =
      this.has('resume') || (this.has('approve-request') && task.request?.type === 'resume');
    return starts
      ? others
          .map((other) =>
            this.t('timer.resumeHoldsOther', { id: other.id, name: this.names(other.people) }),
          )
          .join(' ')
      : '';
  });

  protected has(action: TaskAction): boolean {
    return this.actions().includes(action);
  }

  protected openDialog(kind: DialogKind): void {
    const task = this.task();
    this.error.set(null);
    this.text.set('');
    this.assigneeIds.set(this.suggestedPeople(kind));
    this.priority.set(task.priority);
    this.dueDate.set(task.dueDate ?? '');
    const estimate = task.estimateMinutes ?? this.store.settings().defaultEstimateMinutes;
    this.estimateHours.set(String(estimate / 60));
    this.check.reset();
    this.dialog.set(kind);
  }

  protected closeDialog(): void {
    this.dialog.set(null);
  }

  protected confirm(): Promise<void> {
    return this.run(() => this.store.confirm(this.task().id));
  }

  protected approve(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() =>
      this.store.approve(this.task().id, {
        assigneeIds: this.assigneeIds(),
        priority: this.priority(),
        dueDate: this.dueDate() || null,
        estimateMinutes: Number(this.estimateHours()) * 60,
      }),
    );
  }

  protected hold(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.hold(this.task().id, this.text() || null));
  }

  protected resume(): Promise<void> {
    return this.run(() => this.store.resume(this.task().id));
  }

  protected requestHold(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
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
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.declineRequest(this.task().id, this.text() || null));
  }

  protected reject(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.reject(this.task().id, this.text()));
  }

  protected reassign(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.reassign(this.task().id, this.assigneeIds()));
  }

  protected saveAssignees(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.setAssignees(this.task().id, this.assigneeIds()));
  }

  /** The people picked in a dialog changed. */
  protected pick(ids: string[]): void {
    this.assigneeIds.set(ids);
    this.check.edited('engineer');
  }

  protected ask(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
    return this.run(() => this.store.ask(this.task().id, this.text()));
  }

  protected complete(): Promise<void> {
    if (!this.check.submit()) return Promise.resolve();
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
   * Who the list starts with. A trip goes to whoever created it, by default. Approving a
   * follow-up suggests the people who did the original task, if they can still be given it.
   * Otherwise a team with a single person suggests that one. The people dialog starts with
   * everyone on the task; reassigning starts empty (the choice replaces them all).
   */
  private suggestedPeople(kind: DialogKind): string[] {
    const task = this.task();
    if (kind === 'assignees') return [...task.assigneeIds];
    if (kind !== 'approve') return [];
    const { team, others } = this.choices();
    const allowed = new Set([...team, ...others].map((person) => person.id));
    if (allowed.has(task.createdById)) return [task.createdById];
    const original = task.followUpOf ? this.store.task(task.followUpOf.id) : undefined;
    const before = (original?.assigneeIds ?? []).filter((id) => allowed.has(id));
    if (before.length > 0) return before;
    return team.length === 1 ? [team[0].id] : [];
  }

  /** "Karim Ehab and Ahmed El-Gabry" */
  private names(ids: readonly string[]): string {
    return this.i18n.list(ids.map((id) => this.store.userName(id)));
  }

  private toOptions({ team, others }: Pick<AssigneeChoices, 'team' | 'others'>): AssigneeOptions {
    const counts = this.store.activeTaskCounts();
    const option = (engineer: User): AssigneeOption => ({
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
      const message = this.i18n.error(error);
      const pinned = this.dialog() !== null && this.check.refuseFrom(error, DIALOG_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}
