import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TaskInput } from '../../core/data/portal-api';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { taskNumber } from '../../core/task-filters';
import { AssigneeChoices, TaskStore } from '../../core/task-store';
import { canManage } from '../../core/task-workflow';

/**
 * Create a task (`/tasks/new`) or edit one (`/tasks/:id/edit`). A new task can be a follow-up of
 * a Done task (when a client asks for a change to finished work): tick "This is a follow-up" and
 * choose the task. `?followUp=IST-1004` (from a Done task's page) does both. Follow-ups then go
 * through the normal flow: Tech Support's need approval, an Admin's go straight to an engineer.
 */
@Component({
  selector: 'app-task-form-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './task-form-page.html',
})
export class TaskFormPage {
  /** From the route when editing; undefined when creating. */
  readonly id = input<string>();
  /** From the `?followUp=` query parameter: start as a follow-up of this Done task. */
  readonly followUp = input<string>();

  private readonly router = inject(Router);
  protected readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly isEdit = computed(() => this.id() !== undefined);
  protected readonly existing = computed(() => {
    const id = this.id();
    return id ? this.store.task(id) : undefined;
  });
  /** Tasks created by an Admin skip approval, so the Admin picks the engineer here. */
  protected readonly needsEngineer = computed(() => {
    const user = this.user();
    return !this.isEdit() && user !== null && canManage(user);
  });

  // Master data to choose from: the active entries, plus whatever the edited task already has
  // (it may have been archived since). An assigned task keeps its assignee, so it can only change
  // to a type done by the same people (engineers, or Tech Support for trips).
  protected readonly typeOptions = computed(() => {
    const existing = this.existing();
    const keepDoneBy = existing?.assigneeId ? this.store.doneBy(existing.type) : null;
    return this.store
      .taskTypes()
      .filter((type) => type.active || type.id === existing?.type)
      .filter((type) => keepDoneBy === null || type.doneBy === keepDoneBy);
  });
  protected readonly priorityOptions = computed(() => {
    const current = this.existing()?.priority;
    return this.store.priorities().filter((priority) => priority.active || priority.id === current);
  });

  // Follow-up
  protected readonly isFollowUp = signal(false);
  protected readonly followUpId = signal('');
  /** The Done tasks the user can see, newest first. */
  protected readonly doneTasks = computed(() =>
    this.store
      .tasks()
      .filter((task) => task.status === 'done')
      .sort((a, b) => taskNumber(b.id) - taskNumber(a.id)),
  );
  /** The Done task this new task follows up, once one is chosen. */
  protected readonly origin = computed(() => {
    if (this.isEdit() || !this.isFollowUp()) return undefined;
    const task = this.store.task(this.followUpId());
    return task?.status === 'done' ? task : undefined;
  });

  /** New tasks start with the first type, and the default priority and estimate (Settings). */
  protected readonly form = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(120)]],
    description: ['', [Validators.required, Validators.maxLength(4000)]],
    type: [this.store.activeTaskTypes()[0]?.id ?? '', Validators.required],
    priority: [this.store.settings().defaultPriorityId, Validators.required],
    /** Only narrows the project list: a task stores its project, and the project its client. */
    mainClientId: [''],
    projectId: ['', Validators.required],
    /** The due date; for a trip, the day it happens (required then). */
    dueDate: [''],
    /** Trips only: the time and the place. */
    dueTime: [''],
    location: ['', Validators.maxLength(120)],
    assigneeId: [''],
    /** Admin only: the estimate in hours; the engineer's countdown starts from it. */
    estimateHours: this.fb.control<number>(this.store.settings().defaultEstimateMinutes / 60, [
      Validators.min(0.5),
      Validators.max(200),
    ]),
  });

  private readonly chosenClient = toSignal(this.form.controls.mainClientId.valueChanges, {
    initialValue: '',
  });
  protected readonly chosenProject = toSignal(this.form.controls.projectId.valueChanges, {
    initialValue: '',
  });
  protected readonly chosenProjectName = computed(() =>
    this.store.projectName(this.chosenProject()),
  );
  private readonly chosenType = toSignal(this.form.controls.type.valueChanges, {
    initialValue: this.form.controls.type.value,
  });
  /** A trip, or another type Tech Support do: it has a day, a time and a place. */
  protected readonly isTrip = computed(
    () => this.store.doneBy(this.chosenType()) === 'tech-support',
  );

  /**
   * Who an Admin's new task can go to: the chosen project's team, engineers or (for a trip) Tech
   * Support; the Admin account may also pick people from outside it. Nobody until a project is
   * chosen.
   */
  protected readonly engineerChoices = computed<AssigneeChoices>(() => {
    const projectId = this.chosenProject();
    const type = this.chosenType();
    if (!projectId) return { doneBy: this.store.doneBy(type), team: [], others: [] };
    return this.store.assigneeChoices({ type, projectId, createdById: this.user()?.id ?? null });
  });

  /** Active projects (plus the edited task's own), only the chosen main client's if one is. */
  protected readonly projectOptions = computed(() => {
    const current = this.existing()?.projectId;
    const client = this.chosenClient();
    return this.store
      .projects()
      .filter((project) => project.active || project.id === current)
      .filter((project) => client === '' || project.clientId === client)
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  /** Active main clients, plus the chosen project's own (it may have been archived since). */
  protected readonly clientOptions = computed(() => {
    const kept = this.store.project(this.chosenProject())?.clientId;
    return this.store
      .clients()
      .filter((client) => client.active || client.id === kept)
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  /** What the chosen project is: "Product: Fleet · Main client: Eagle Trans". */
  protected readonly projectInfo = computed(() => {
    const project = this.store.project(this.chosenProject());
    if (!project) return '';
    const systems = this.store.projectSystems(project);
    const product =
      systems.length > 0
        ? systems.map((system) => system.name).join(', ')
        : this.store.productName(project.productId);
    const client = this.store.projectClient(project.id);
    return client
      ? this.t('form.projectInfoClient', { product, client: client.name })
      : this.t('form.projectInfo', { product });
  });

  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly followUpMissing = computed(
    () => this.submitted() && this.isFollowUp() && !this.origin(),
  );

  constructor() {
    // When editing, fill the form with the task.
    effect(() => {
      const id = this.id();
      const task = id ? untracked(() => this.store.task(id)) : undefined;
      if (!task) return;
      this.form.reset({
        title: task.title,
        description: task.description,
        type: task.type,
        priority: task.priority,
        mainClientId: '',
        projectId: task.projectId,
        dueDate: task.dueDate ?? '',
        dueTime: task.dueTime ?? '',
        location: task.location ?? '',
        assigneeId: '',
        estimateHours:
          (task.estimateMinutes ?? untracked(this.store.settings).defaultEstimateMinutes) / 60,
      });
    });

    // Opened from a Done task's "Create follow-up task" button.
    effect(() => {
      const id = this.followUp();
      if (!id || this.isEdit()) return;
      untracked(() => {
        this.isFollowUp.set(true);
        this.chooseOriginal(id);
      });
    });

    effect(() => {
      const engineer = this.form.controls.assigneeId;
      engineer.setValidators(this.needsEngineer() ? Validators.required : null);
      engineer.updateValueAndValidity();
    });

    // A trip needs its day.
    effect(() => {
      const date = this.form.controls.dueDate;
      date.setValidators(this.isTrip() ? Validators.required : null);
      date.updateValueAndValidity();
    });

    // Another project or type can't keep someone who can't be given it (not on the team, or not
    // the role the type is done by); a team with a single person suggests that one.
    effect(() => {
      if (!this.needsEngineer()) return;
      const { team, others } = this.engineerChoices();
      const engineer = this.form.controls.assigneeId;
      if (engineer.value && ![...team, ...others].some((item) => item.id === engineer.value)) {
        engineer.setValue('');
      }
      if (!engineer.value && team.length === 1) engineer.setValue(team[0].id);
    });

    // Choosing another main client drops a project that isn't theirs.
    effect(() => {
      const client = this.chosenClient();
      const projectId = this.form.controls.projectId;
      const project = untracked(() => this.store.project(projectId.value));
      if (client && project && project.clientId !== client) projectId.setValue('');
    });
  }

  protected setFollowUp(on: boolean): void {
    this.isFollowUp.set(on);
    if (!on) this.followUpId.set('');
  }

  /** Picks the task being followed up and starts from its details (all still editable). */
  protected chooseOriginal(id: string): void {
    this.followUpId.set(id);
    const original = this.store.task(id);
    if (!original) return;
    const { title, assigneeId } = this.form.controls;
    // Archived master data and deactivated engineers can't go on a new task: those keep the
    // form's own value (or are left for the user to choose).
    const { type, priority } = this.form.controls;
    const keepIfActive = (list: readonly { id: string; active: boolean }[], id: string | null) =>
      list.find((item) => item.id === id && item.active)?.id;
    const project = this.store.activeProjects().find((item) => item.id === original.projectId);
    const engineer = this.store.engineers().find((item) => item.id === original.assigneeId);
    this.form.patchValue({
      title: title.value.trim()
        ? title.value
        : this.t('form.followUpTitle', { title: original.title }).slice(0, 120),
      type: keepIfActive(this.store.taskTypes(), original.type) ?? type.value,
      priority: keepIfActive(this.store.priorities(), original.priority) ?? priority.value,
      // The same project, so the list shows every project again.
      mainClientId: '',
      projectId: project?.id ?? '',
      // An Admin's follow-up goes straight to an engineer: suggest whoever did the original (if
      // they're still on the project's team, which the effect above checks).
      assigneeId:
        this.needsEngineer() && !assigneeId.value ? (engineer?.id ?? '') : assigneeId.value,
    });
  }

  protected showError(control: AbstractControl): boolean {
    return control.invalid && (control.touched || this.submitted());
  }

  protected engineerLabel(engineerId: string, name: string): string {
    const active = this.store.activeTaskCounts().get(engineerId) ?? 0;
    return this.i18n.plural('actions.engineerOption', active, { name });
  }

  protected cancelLink(): string[] {
    const back = this.id() ?? this.followUp();
    return back ? ['/tasks', back] : ['/tasks'];
  }

  protected async save(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid || (this.isFollowUp() && !this.origin())) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const fields: TaskInput = {
      title: value.title,
      description: value.description,
      type: value.type,
      priority: value.priority,
      projectId: value.projectId,
      dueDate: value.dueDate || null,
      // Kept for trips only (the API drops them for the other types).
      dueTime: value.dueTime || null,
      location: value.location || null,
    };

    this.saving.set(true);
    this.error.set(null);
    try {
      const id = this.id();
      const task = id
        ? await this.store.updateTask(id, fields)
        : await this.store.createTask({
            ...fields,
            assigneeId: value.assigneeId || null,
            estimateMinutes: this.needsEngineer() ? Number(value.estimateHours) * 60 : null,
            followUpOf: this.origin()?.id ?? null,
          });
      await this.router.navigate(['/tasks', task.id]);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
