import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { takesNewWork } from '../../core/project-status';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { TaskInput } from '../../core/data/portal-api';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { MAX_TAGS, TEXT_LIMITS, cleanTags } from '../../core/limits';
import { Recurrence, User } from '../../core/models';
import { Session } from '../../core/session';
import { taskNumber } from '../../core/task-filters';
import { AssigneeChoices, TaskStore } from '../../core/task-store';
import { canManage } from '../../core/task-workflow';
import { HasUnsavedChanges } from '../../core/unsaved-changes';
import { Checks, FormCheck } from '../../shared/form-check';
import { AssigneeOptions, AssigneePicker } from './assignee-picker';

/** 'HH:mm', as the API accepts it. */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The API's refusals that are about one field of the form, shown under it. */
const TASK_FIELDS = {
  'title-required': 'title',
  'description-required': 'description',
  'project-required': 'projectId',
  'project-archived': 'projectId',
  'type-required': 'type',
  'type-archived': 'type',
  'priority-required': 'priority',
  'priority-archived': 'priority',
  'date-required': 'dueDate',
  'due-date-past': 'dueDate',
  'invalid-due-date': 'dueDate',
  'recurrence-needs-date': 'dueDate',
  'invalid-time': 'dueTime',
  'invalid-estimate': 'estimateHours',
  'engineer-required': 'assigneeIds',
  'tech-support-required': 'assigneeIds',
  'assignee-not-on-team': 'assigneeIds',
  'assignee-required': 'assigneeIds',
  'too-many-assignees': 'assigneeIds',
  'tags-invalid': 'tags',
  'task-dates-invalid': 'startDate',
  'phase-invalid': 'phase',
} as const;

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
  imports: [ReactiveFormsModule, RouterLink, AssigneePicker],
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
  /**
   * Editing a subtask: it can't repeat (each new copy would keep its parent open for ever), so the
   * repeat select isn't offered and 'none' is sent. The API refuses it with 'recurrence-invalid'.
   */
  protected readonly isSubtask = computed(() => (this.existing()?.parentId ?? null) !== null);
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
    const keepDoneBy =
      existing && existing.assigneeIds.length > 0 ? this.store.doneBy(existing.type) : null;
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
    title: [''],
    description: [''],
    type: [this.store.activeTaskTypes()[0]?.id ?? ''],
    priority: [this.store.settings().defaultPriorityId],
    /** Only narrows the project list: a task stores its project, and the project its client. */
    mainClientId: [''],
    projectId: [''],
    /** Not for trips: when work should start; the due date is then the end. */
    startDate: [''],
    /** The due date; for a trip, the day it happens (required then). */
    dueDate: [''],
    /** One of the chosen project's phases. */
    phase: [''],
    /** Trips only: the time and the place. */
    dueTime: [''],
    location: [''],
    /** Comma-separated, as typed (see cleanTags). */
    tags: [''],
    /** A requirement of the chosen project. */
    requirementId: [''],
    recurrence: this.fb.control<Recurrence>('none'),
    /** Admin only: the people the new task goes to (one or more, who share it). */
    assigneeIds: this.fb.control<string[]>([]),
    /** Admin only: the estimate in hours; the engineer's countdown starts from it. */
    estimateHours: this.fb.control<number | null>(
      this.store.settings().defaultEstimateMinutes / 60,
    ),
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
   * Support; Admins may also pick people from outside it. Nobody until a project is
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
      .filter((project) => takesNewWork(project) || project.id === current)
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

  /** The chosen project's phases, in order; none when it has none (the select then hides). */
  protected readonly phaseOptions = computed(
    () => this.store.project(this.chosenProject())?.phases ?? [],
  );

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
  protected readonly error = signal<string | null>(null);

  /** The form's values as a signal, for the checks. */
  private readonly value = toSignal(
    this.form.valueChanges.pipe(map(() => this.form.getRawValue())),
    { initialValue: this.form.getRawValue() },
  );
  /**
   * Adding asks only for the required details: the optional ones (a trip's time and place, the
   * start and due dates of other tasks, the phase, repeat, requirement and tags) show once the
   * task exists, when editing it. While adding they're neither checked nor sent.
   */
  protected readonly adding = computed(() => !this.isEdit());
  /** A repeating task counts from its due date, so it needs one. */
  protected readonly needsDueDate = computed(
    () => this.isTrip() || (!this.adding() && this.value().recurrence !== 'none'),
  );
  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => {
      const value = this.value();
      const trip = this.isTrip();
      const engineer = this.needsEngineer();
      const adding = this.adding();
      // A new or changed due date can't be in the past; an edited task may keep its old one.
      const dateChanged = !this.isEdit() || value.dueDate !== (this.existing()?.dueDate ?? '');
      let dueDate: string | null = null;
      if (adding && !trip) dueDate = null;
      else if (!value.dueDate && trip) dueDate = this.t('form.dateError');
      else if (!value.dueDate && value.recurrence !== 'none') {
        dueDate = this.t('errors.recurrence-needs-date');
      } else if (dateChanged) dueDate = this.checks.dateFrom(value.dueDate, this.today);
      const startDate =
        !adding && !trip && value.startDate && value.dueDate && value.startDate > value.dueDate
          ? this.t('errors.task-dates-invalid')
          : null;
      return {
        followUp: this.isFollowUp() && !this.origin() ? this.t('form.followUpError') : null,
        projectId: value.projectId ? null : this.t('form.projectError'),
        type: value.type ? null : this.t('validation.choose'),
        priority: value.priority ? null : this.t('validation.choose'),
        startDate,
        dueDate,
        phase: null,
        dueTime:
          !adding && trip && value.dueTime && !TIME.test(value.dueTime)
            ? this.t('validation.time')
            : null,
        location:
          !adding && trip ? this.checks.optionalText(value.location, TEXT_LIMITS.location) : null,
        assigneeIds:
          engineer && value.assigneeIds.length === 0 ? this.t('actions.chooseOneOrMore') : null,
        estimateHours:
          engineer && this.checks.number(value.estimateHours, 0.5, 200, true)
            ? this.t('form.estimateError')
            : null,
        title: this.checks.text(value.title, TEXT_LIMITS.title),
        description: this.checks.text(value.description, TEXT_LIMITS.description),
        tags: !adding && this.tagList() === null ? this.t('errors.tags-invalid') : null,
      };
    }),
  );
  /**
   * "Save & add another" is for a plain new task only: not when editing, following up a Done
   * task or duplicating one.
   */
  protected readonly canAddAnother = computed(
    () => !this.isEdit() && !this.isFollowUp() && !this.copy() && !this.followUp(),
  );
  /** After "Save & add another": which task was just created, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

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
        startDate: task.startDate ?? '',
        dueDate: task.dueDate ?? '',
        phase: task.phase ?? '',
        dueTime: task.dueTime ?? '',
        location: task.location ?? '',
        tags: task.tags.join(', '),
        requirementId: task.requirementId ?? '',
        recurrence: task.parentId !== null ? 'none' : task.recurrence,
        assigneeIds: [],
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

    // A phase belongs to the project: one the chosen project doesn't have is dropped.
    effect(() => {
      const phases = this.phaseOptions();
      const phase = this.form.controls.phase;
      if (phase.value && !phases.includes(phase.value)) phase.setValue('');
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

    // Another project or type can't keep someone who can't be given it (not on the team, or not
    // the role the type is done by); a team with a single person suggests that one.
    effect(() => {
      if (!this.needsEngineer()) return;
      const { team, others } = this.engineerChoices();
      const people = this.form.controls.assigneeIds;
      const allowed = new Set([...team, ...others].map((item) => item.id));
      const kept = people.value.filter((id) => allowed.has(id));
      if (kept.length !== people.value.length) people.setValue(kept);
      if (kept.length === 0 && team.length === 1) people.setValue([team[0].id]);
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
   * Starts from another task's required details (the optional ones are added after saving, like
   * on any new task). Archived master data isn't offered for new tasks, so those fields keep the
   * form's own value.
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
      // A trip's date (the only date asked while adding); a past one can't be used again.
      dueDate: source.dueDate && source.dueDate >= this.today ? source.dueDate : '',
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
    const { title, assigneeIds } = this.form.controls;
    // Archived master data and deactivated engineers can't go on a new task: those keep the
    // form's own value (or are left for the user to choose).
    const { type, priority } = this.form.controls;
    const keepIfActive = (list: readonly { id: string; active: boolean }[], id: string | null) =>
      list.find((item) => item.id === id && item.active)?.id;
    const project = this.store.activeProjects().find((item) => item.id === original.projectId);
    const active = new Set(this.store.activeUsers().map((user) => user.id));
    const people = original.assigneeIds.filter((id) => active.has(id));
    this.form.patchValue({
      title: title.value.trim()
        ? title.value
        : this.t('form.followUpTitle', { title: original.title }).slice(0, 120),
      type: keepIfActive(this.store.taskTypes(), original.type) ?? type.value,
      priority: keepIfActive(this.store.priorities(), original.priority) ?? priority.value,
      // The same project, so the list shows every project again.
      mainClientId: '',
      projectId: project?.id ?? '',
      // An Admin's follow-up goes straight to people: suggest whoever did the original (if
      // they're still on the project's team, which the effect above checks).
      assigneeIds:
        this.needsEngineer() && assigneeIds.value.length === 0 ? people : assigneeIds.value,
    });
  }

  /** The people chosen for an Admin's new task. */
  protected readonly chosenPeople = computed(() => this.value().assigneeIds);

  /** The choices, each with how many active tasks the person has. */
  protected readonly engineerPickerOptions = computed<AssigneeOptions>(() => {
    const { team, others } = this.engineerChoices();
    const option = (person: User) => ({
      id: person.id,
      label: this.engineerLabel(person.id, person.name),
    });
    return { team: team.map(option), others: others.map(option) };
  });

  protected pickPeople(ids: string[]): void {
    this.form.controls.assigneeIds.setValue(ids);
    this.form.controls.assigneeIds.markAsDirty();
    this.check.edited('assigneeIds');
  }

  protected engineerLabel(engineerId: string, name: string): string {
    const active = this.store.activeTaskCounts().get(engineerId) ?? 0;
    return this.i18n.plural('actions.engineerOption', active, { name });
  }

  protected cancelLink(): string[] {
    const back = this.id() ?? this.followUp();
    return back ? ['/tasks', back] : ['/tasks'];
  }

  /**
   * Saves the task. `addAnother` (a plain new task only) stays on the form and empties it for the
   * next task, keeping the project, type, priority, assignee and estimate.
   */
  protected async save(addAnother = false): Promise<void> {
    this.addedNext.set(null);
    const adding = this.adding();
    const tags = adding ? [] : this.tagList();
    if (!this.check.submit() || !tags) return;
    const value = this.form.getRawValue();
    // While adding, only a trip's date is asked; the optional details come when editing.
    const optional = <T>(given: T, none: T): T => (adding ? none : given);
    const fields: TaskInput = {
      title: value.title,
      description: value.description,
      type: value.type,
      priority: value.priority,
      projectId: value.projectId,
      dueDate: adding && !this.isTrip() ? null : value.dueDate || null,
      // Trips have a day, not a range.
      startDate: this.isTrip() ? null : optional(value.startDate || null, null),
      phase: optional(value.phase || null, null),
      // Kept for trips only (the API drops them for the other types).
      dueTime: optional(value.dueTime || null, null),
      location: optional(value.location || null, null),
      tags,
      requirementId: optional(value.requirementId || null, null),
      recurrence: this.isSubtask() ? 'none' : optional(value.recurrence, 'none'),
    };

    this.saving.set(true);
    this.error.set(null);
    try {
      const id = this.id();
      const task = id
        ? await this.store.updateTask(id, fields)
        : await this.store.createTask({
            ...fields,
            assigneeIds: this.needsEngineer() ? value.assigneeIds : [],
            estimateMinutes: this.needsEngineer() ? Number(value.estimateHours) * 60 : null,
            followUpOf: this.origin()?.id ?? null,
          });
      if (addAnother && !id) {
        this.startNext(`${task.id} · ${task.title}`);
        return;
      }
      this.saved.set(true);
      await this.router.navigate(['/tasks', task.id]);
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = this.check.refuseFrom(error, TASK_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Empties the form for the next task, keeping where it goes and how it's set up, and puts the
   * cursor in the first emptied field (a trip's date, otherwise the title). Nothing typed yet, so
   * leaving doesn't ask.
   */
  private startNext(added: string): void {
    this.form.patchValue({
      title: '',
      description: '',
      startDate: '',
      dueDate: '',
      dueTime: '',
      location: '',
      tags: '',
      requirementId: '',
      recurrence: 'none',
    });
    this.form.markAsPristine();
    this.form.markAsUntouched();
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: added }));
    const first = this.isTrip() ? '#task-due' : '#task-title';
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(first)?.focus());
  }
}
