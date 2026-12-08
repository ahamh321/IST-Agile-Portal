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
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { MAX_TAGS, TEXT_LIMITS, cleanTags } from '../../core/limits';
import { Recurrence } from '../../core/models';
import { Session } from '../../core/session';
import { taskNumber } from '../../core/task-filters';
import { AssigneeChoices, TaskStore } from '../../core/task-store';
import { canManage } from '../../core/task-workflow';
import { HasUnsavedChanges } from '../../core/unsaved-changes';

/**
 * Create a task (`/tasks/new`) or edit one (`/tasks/:id/edit`). A new task can be a follow-up of
 * a Done task (when a client asks for a change to finished work): tick "This is a follow-up" and
 * choose the task. `?followUp=IST-1004` (from a Done task's page) does both. Follow-ups then go
 * through the normal flow: Tech Support's need approval, an Admin's go straight to an engineer.
 * `?copy=IST-1004` (the "Duplicate" button) starts from another task's details instead.
 *
 * Leaving with unsaved changes asks first (unsavedChangesGuard, and the browser's own prompt on
 * closing or reloading the tab).
 */
@Component({
  selector: 'app-task-form-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './task-form-page.html',
  host: { '(window:beforeunload)': 'warnBeforeUnload($event)' },
})
export class TaskFormPage implements HasUnsavedChanges {
  /** From the route when editing; undefined when creating. */
  readonly id = input<string>();
  /** From the `?followUp=` query parameter: start as a follow-up of this Done task. */
  readonly followUp = input<string>();
  /** From the `?copy=` query parameter: start from this task's details (Duplicate). */
  readonly copy = input<string>();

  protected readonly limits = TEXT_LIMITS;
  protected readonly maxTags = MAX_TAGS;
  /** New due dates can't be in the past. */
  protected readonly today = todayKey();
  protected readonly recurrences: readonly Recurrence[] = ['none', 'weekly', 'monthly'];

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
    title: ['', [Validators.required, Validators.maxLength(TEXT_LIMITS.title)]],
    description: ['', [Validators.required, Validators.maxLength(TEXT_LIMITS.description)]],
    type: [this.store.activeTaskTypes()[0]?.id ?? '', Validators.required],
    priority: [this.store.settings().defaultPriorityId, Validators.required],
    /** Only narrows the project list: a task stores its project, and the project its client. */
    mainClientId: [''],
    projectId: ['', Validators.required],
    /** The due date; for a trip, the day it happens (required then). */
    dueDate: [''],
    /** Trips only: the time and the place. */
    dueTime: [''],
    location: ['', Validators.maxLength(TEXT_LIMITS.location)],
    /** Comma-separated, as typed (see cleanTags). */
    tags: [''],
    /** A requirement of the chosen project. */
    requirementId: [''],
    recurrence: this.fb.control<Recurrence>('none'),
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

  /** The chosen project's requirements, by code. */
  protected readonly requirementOptions = computed(() =>
    this.store
      .projectRequirements(this.chosenProject())
      .sort((a, b) => a.code.localeCompare(b.code)),
  );
  /** Tags already in use, offered while typing. */
  protected readonly knownTags = this.store.tags;
  private readonly chosenTags = toSignal(this.form.controls.tags.valueChanges, {
    initialValue: '',
  });
  /** The tags as they'll be saved, or null when there are too many or one is too long. */
  protected readonly tagList = computed(() => cleanTags(this.chosenTags().split(',')));

  protected readonly saving = signal(false);
  /** Set once saved, so leaving afterwards doesn't ask. */
  private readonly saved = signal(false);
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
        tags: task.tags.join(', '),
        requirementId: task.requirementId ?? '',
        recurrence: task.recurrence,
        assigneeId: '',
        estimateHours:
          (task.estimateMinutes ?? untracked(this.store.settings).defaultEstimateMinutes) / 60,
      });
    });

    // Opened from a task's "Duplicate" button: the same details, as a new task.
    effect(() => {
      const id = this.copy();
      if (!id || this.isEdit()) return;
      untracked(() => this.copyFrom(id));
    });

    // A requirement belongs to one project: another project drops it.
    effect(() => {
      const projectId = this.chosenProject();
      const requirement = this.form.controls.requirementId;
      const kept = untracked(() =>
        this.store.projectRequirements(projectId).some((item) => item.id === requirement.value),
      );
      if (requirement.value && !kept) requirement.setValue('');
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

  protected recurrenceLabel(option: Recurrence): string {
    return this.t(`recurrence.${option}`);
  }

  hasUnsavedChanges(): boolean {
    return this.form.dirty && !this.saved();
  }

  /** The browser asks before closing or reloading the tab with unsaved changes. */
  protected warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) event.preventDefault();
  }

  /**
   * Starts from another task's details: everything but who has it and what happened to it.
   * Archived master data isn't offered for new tasks, so those fields keep the form's own value.
   */
  private copyFrom(id: string): void {
    const source = this.store.task(id);
    if (!source) return;
    const keepIfActive = (list: readonly { id: string; active: boolean }[], value: string) =>
      list.find((item) => item.id === value && item.active)?.id;
    const { type, priority } = this.form.controls;
    const project = this.store.activeProjects().find((item) => item.id === source.projectId);
    this.form.patchValue({
      title: this.t('form.copyTitle', { title: source.title }).slice(0, TEXT_LIMITS.title),
      description: source.description,
      type: keepIfActive(this.store.taskTypes(), source.type) ?? type.value,
      priority: keepIfActive(this.store.priorities(), source.priority) ?? priority.value,
      mainClientId: '',
      projectId: project?.id ?? '',
      // A past due date can't be used again; the time and place can.
      dueDate: source.dueDate && source.dueDate >= this.today ? source.dueDate : '',
      dueTime: source.dueTime ?? '',
      location: source.location ?? '',
      tags: source.tags.join(', '),
      recurrence: source.recurrence,
    });
    this.form.markAsDirty();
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
    const tags = this.tagList();
    if (this.form.invalid || !tags || (this.isFollowUp() && !this.origin())) {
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
      tags,
      requirementId: value.requirementId || null,
      recurrence: value.recurrence,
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
      this.saved.set(true);
      await this.router.navigate(['/tasks', task.id]);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
