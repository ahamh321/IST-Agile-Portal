import { Component, computed, inject, input, signal } from '@angular/core';
import { SubtaskInput } from '../../../core/data/portal-api';
import { todayKey } from '../../../core/dates';
import { I18n } from '../../../core/i18n/i18n';
import { MAX_SUBTASKS, TEXT_LIMITS } from '../../../core/limits';
import { Task } from '../../../core/models';
import { Session } from '../../../core/session';
import { TaskStore } from '../../../core/task-store';
import { isFinal } from '../../../core/task-workflow';
import { AssigneeList } from '../../../shared/assignee-list';
import { Checks, FormCheck } from '../../../shared/form-check';
import { StatusBadge } from '../../../shared/badges';
import { TaskLink } from '../task-peek';

/** One row of the split form, as typed. */
interface Row {
  key: number;
  title: string;
  assigneeId: string;
  /** Hours, as typed ('' for the default estimate). */
  hours: string;
  dueDate: string;
}

/**
 * A task's subtasks: each one with its status and engineer, and the progress of them all. A
 * Manager splits the task here (the 'split' action): each row becomes a task of its own, assigned
 * straight away. The parent is marked done once every subtask is.
 */
@Component({
  selector: 'app-task-subtasks',
  imports: [TaskLink, AssigneeList, StatusBadge],
  templateUrl: './task-subtasks.html',
})
export class TaskSubtasks {
  readonly task = input.required<Task>();
  /** Whether the user may split it (the 'split' action). */
  readonly canSplit = input(false);

  protected readonly store = inject(TaskStore);
  private readonly session = inject(Session);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly titleLimit = TEXT_LIMITS.title;
  protected readonly maxRows = MAX_SUBTASKS;
  protected readonly today = todayKey();

  protected readonly subtasks = computed(() => this.store.subtasksOf(this.task().id));
  protected readonly doneCount = computed(
    () => this.subtasks().filter((task) => task.status === 'done').length,
  );
  protected readonly openCount = computed(
    () => this.subtasks().filter((task) => !isFinal(task)).length,
  );

  /**
   * Who the subtasks can go to: the parent's project team, for its type (engineers, or Tech
   * Support for a trip), plus others for the Admin account (see assigneeChoices).
   */
  protected readonly choices = computed(() => {
    const task = this.task();
    return this.store.assigneeChoices({
      type: task.type,
      projectId: task.projectId,
      createdById: this.session.currentUser()?.id ?? null,
    });
  });

  protected readonly allChoices = computed(() => [
    ...this.choices().team,
    ...this.choices().others,
  ]);

  protected readonly splitting = signal(false);
  protected readonly rows = signal<Row[]>([]);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  private nextKey = 1;

  private readonly checks = new Checks(this.i18n);
  /**
   * Each row's problems, shown in red under its fields. The fields are named after the row's key
   * (`title-3`, `assignee-3`, `hours-3`, `due-3`), since rows come and go.
   */
  protected readonly check = new FormCheck<string>(
    computed(() => {
      const problems: Record<string, string | null> = {};
      for (const row of this.rows()) {
        problems[`title-${row.key}`] = this.checks.text(row.title, TEXT_LIMITS.title);
        problems[`assignee-${row.key}`] = row.assigneeId ? null : this.t('form.engineerError');
        problems[`hours-${row.key}`] = this.checks.number(row.hours, 0.5, 200);
        problems[`due-${row.key}`] = this.checks.dateFrom(row.dueDate, this.today);
      }
      return problems;
    }),
  );

  protected startSplit(): void {
    this.error.set(null);
    this.check.reset();
    this.rows.set([this.newRow(), this.newRow()]);
    this.splitting.set(true);
  }

  protected addRow(): void {
    this.rows.update((rows) => [...rows, this.newRow()]);
  }

  protected removeRow(key: number): void {
    this.rows.update((rows) => rows.filter((row) => row.key !== key));
  }

  protected update(key: number, field: Exclude<keyof Row, 'key'>, value: string): void {
    this.rows.update((rows) =>
      rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  }

  protected async save(): Promise<void> {
    if (this.rows().length === 0 || !this.check.submit()) return;
    const subtasks: SubtaskInput[] = this.rows().map((row) => ({
      title: row.title,
      description: '',
      // One person per subtask here; more can be added on the subtask (People).
      assigneeIds: [row.assigneeId],
      estimateMinutes: row.hours.trim() === '' ? null : Math.round(Number(row.hours) * 60),
      dueDate: row.dueDate || null,
    }));
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.addSubtasks(this.task().id, subtasks);
      this.splitting.set(false);
      this.rows.set([]);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }

  /** A team with one person for the task has them picked already. */
  private newRow(): Row {
    const team = this.choices().team;
    return {
      key: this.nextKey++,
      title: '',
      assigneeId: team.length === 1 ? team[0].id : '',
      hours: '',
      dueDate: '',
    };
  }
}
