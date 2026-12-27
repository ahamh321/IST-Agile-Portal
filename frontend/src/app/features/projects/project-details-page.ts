import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import {
  DelaySource,
  Project,
  ProjectDelay,
  ProjectLookup,
  ProjectLookupKind,
  MAX_RELATED_PROJECTS,
  User,
} from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { SelectAll, withAll } from '../../shared/select-all';
import { TaskListState } from '../tasks/task-list-state';
import { PeekCard, TaskPeek } from '../tasks/task-peek';

/** A project's name: at most 80 characters, as in Master data. */
const NAME_LIMIT = 80;

/** The API's refusals about one field of the project form, shown under it. */
const PROJECT_FIELDS = {
  'name-required': 'name',
  'project-exists': 'name',
  'description-required': 'description',
  'start-date-required': 'startDate',
  'invalid-due-date': 'startDate',
  'project-dates-invalid': 'endDate',
  'phase-invalid': 'phase',
  'parent-invalid': 'parent',
  'joined-on-invalid': 'team',
  'related-invalid': 'related',
  'too-many-related': 'related',
} as const;

/** The API's refusals about one field of the new related project's form, shown under it. */
const NEW_RELATED_FIELDS = {
  'name-required': 'name',
  'project-exists': 'name',
  'description-required': 'description',
  'start-date-required': 'startDate',
} as const;

/** The API's refusals about one field of the delay form, shown under it. */
const DELAY_FIELDS = {
  'delay-reason-required': 'reason',
  'date-required': 'startDate',
  'invalid-due-date': 'startDate',
  'delay-dates-invalid': 'expected',
} as const;

/**
 * Full view & editor for one project: delivery metadata (phase, associated systems + count,
 * target go-live date, main client, team), quick links to its tasks/requirements, and
 * client-vs-internal delay tracking with active & resolved history.
 */
@Component({
  selector: 'app-project-details-page',
  imports: [RouterLink, Avatar, Modal, PeekCard, SelectAll],
  templateUrl: './project-details-page.html',
})
export class ProjectDetailsPage {
  /** Bound from route `:id`. */
  readonly id = input.required<string>();
  /** Shown inside the popup (TaskPeek), which has its own bar: no link back to the projects. */
  readonly embedded = input(false);

  private readonly router = inject(Router);
  private readonly listState = inject(TaskListState);
  private readonly peek = inject(TaskPeek);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly project = computed(() => this.store.project(this.id()));
  /** Changes the project itself, like Master data does (`masterData.manage`). */
  protected readonly canEditProject = computed(() => this.store.can('masterData.manage'));
  /** Records and resolves delays (`delays.manage`). */
  protected readonly canManageDelays = computed(() => this.store.can('delays.manage'));

  protected readonly systems = computed(() => this.store.projectSystems(this.project()));
  protected readonly client = computed(() => this.store.projectClient(this.id()));
  protected readonly team = computed(() => this.store.projectTeam(this.id()));
  protected readonly projectTasks = computed(() =>
    this.store.tasks().filter((task) => task.projectId === this.id()),
  );
  protected readonly openTasksCount = computed(
    () => this.projectTasks().filter((task) => !isFinal(task)).length,
  );
  protected readonly requirementsCount = computed(
    () => this.store.projectRequirements(this.id()).length,
  );

  /** The main project this one belongs to, when it's a subproject. */
  protected readonly parent = computed(() => {
    const parentId = this.project()?.parentId;
    return parentId ? this.store.project(parentId) : undefined;
  });
  /** Its subprojects, each with how many of its tasks are still open. */
  protected readonly subprojects = computed(() =>
    this.store.subprojectsOf(this.id()).map((project) => ({
      project,
      openTasks: this.store
        .tasks()
        .filter((task) => task.projectId === project.id && !isFinal(task)).length,
    })),
  );
  protected readonly programmes = computed(() =>
    (this.project()?.programmeIds ?? []).map((id) => this.store.lookupName(id)),
  );

  protected readonly delays = computed(() =>
    [...this.store.projectDelays(this.id())].sort((a, b) => b.startDate.localeCompare(a.startDate)),
  );
  protected readonly activeDelays = computed(() =>
    this.delays().filter((d) => d.actualResolutionDate === null),
  );
  protected readonly resolvedDelays = computed(() =>
    this.delays().filter((d) => d.actualResolutionDate !== null),
  );

  protected readonly delayTab = signal<'active' | 'resolved'>('active');

  protected readonly goLiveStatus = computed(() => {
    const date = this.project()?.targetGoLiveDate ?? null;
    if (!date) return { state: 'none' as const, days: null };
    const today = todayKey();
    const diff = Math.round(
      (new Date(`${date}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) /
        86_400_000,
    );
    if (diff < 0) return { state: 'past' as const, days: diff };
    if (diff <= 30) return { state: 'upcoming' as const, days: diff };
    return { state: 'scheduled' as const, days: diff };
  });

  // Edit Project modal state
  protected readonly editOpen = signal(false);
  protected readonly editName = signal('');
  protected readonly editClientId = signal('');
  protected readonly editSystemIds = signal<ReadonlySet<string>>(new Set());
  protected readonly editPhase = signal('');
  protected readonly customPhase = signal('');
  protected readonly editGoLiveDate = signal('');
  protected readonly editMemberIds = signal<ReadonlySet<string>>(new Set());
  protected readonly editArchived = signal(false);
  protected readonly editDescription = signal('');
  protected readonly editStartDate = signal('');
  protected readonly editEndDate = signal('');
  /** The phases it goes through, in the master list's order. */
  protected readonly editPhases = signal<readonly string[]>([]);
  protected readonly editManagementLevelId = signal('');
  protected readonly editSupportLevelId = signal('');
  protected readonly editProgrammeIds = signal<ReadonlySet<string>>(new Set());
  protected readonly editParentId = signal('');
  /** Its related projects, as ticked in the form. */
  protected readonly editRelatedIds = signal<ReadonlySet<string>>(new Set());
  /** Narrows the related projects' list by name. */
  protected readonly relatedSearch = signal('');
  /** Each member's joining day, by user id ('' when not given). */
  protected readonly editJoinedOn = signal<Readonly<Record<string, string>>>({});
  protected readonly savingProject = signal(false);
  protected readonly projectError = signal<string | null>(null);
  protected readonly projectMessage = signal<string | null>(null);

  // Mark as complete, reopen and delete (masterData.manage)
  /** Who marked it complete and when, for the line under the title. */
  protected readonly completion = computed(() => {
    const project = this.project();
    if (!project?.completedAt) return null;
    const by = project.completedById ? this.store.user(project.completedById)?.name : undefined;
    return { date: this.i18n.date(project.completedAt), by: by ?? null };
  });
  /**
   * Has it history (tasks, requirements, delays, team daily updates)? Then it can't be deleted.
   * Judged from the data this person sees; the API checks everything.
   */
  protected readonly hasHistory = computed(() => {
    const id = this.id();
    return (
      this.projectTasks().length > 0 ||
      this.store.requirements().some((item) => item.projectId === id) ||
      this.store.delays().some((item) => item.projectId === id) ||
      this.store.dailyUpdates().some((item) => item.projectId === id)
    );
  });
  protected readonly completeOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly statusSaving = signal(false);
  protected readonly statusError = signal<string | null>(null);

  protected startComplete(): void {
    this.statusError.set(null);
    this.deleteOpen.set(false);
    this.completeOpen.set(true);
  }

  protected async confirmComplete(): Promise<void> {
    await this.changeStatus(async () => {
      await this.store.completeProject(this.id());
      this.completeOpen.set(false);
      this.projectMessage.set(this.t('projects.details.completed'));
    });
  }

  protected async reopen(): Promise<void> {
    this.statusError.set(null);
    await this.changeStatus(async () => {
      await this.store.reopenProject(this.id());
      this.projectMessage.set(this.t('projects.details.reopened'));
    });
  }

  protected startDelete(): void {
    this.statusError.set(null);
    this.deleteOpen.set(true);
  }

  protected async confirmDelete(): Promise<void> {
    await this.changeStatus(async () => {
      await this.store.deleteProject(this.id());
      this.deleteOpen.set(false);
      // The project is gone: leave its page (or its popup).
      if (this.embedded()) {
        if (this.peek.canGoBack()) this.peek.back();
        else this.peek.close();
      } else {
        await this.router.navigate(['/projects']);
      }
    });
  }

  private async changeStatus(change: () => Promise<void>): Promise<void> {
    if (this.statusSaving()) return;
    this.statusSaving.set(true);
    this.statusError.set(null);
    this.projectMessage.set(null);
    try {
      await change();
    } catch (error) {
      this.statusError.set(this.i18n.error(error));
    } finally {
      this.statusSaving.set(false);
    }
  }

  protected readonly nameLimit = NAME_LIMIT;
  protected readonly limits = TEXT_LIMITS;
  private readonly checks = new Checks(this.i18n);
  protected readonly today = todayKey();
  /**
   * The project form's problems: the name, description and start date are required, and the end
   * can't be before the start.
   */
  protected readonly projectCheck = new FormCheck(
    computed(() => {
      const joined = Object.values(this.editJoinedOn());
      return {
        name: this.checks.text(this.editName(), NAME_LIMIT),
        description: this.checks.text(this.editDescription(), TEXT_LIMITS.description),
        startDate: this.checks.required(this.editStartDate()),
        endDate: this.checks.dateOrder(this.editStartDate(), this.editEndDate()),
        phase: null,
        parent: null,
        related:
          this.editRelatedIds().size > MAX_RELATED_PROJECTS
            ? this.t('errors.too-many-related')
            : null,
        team: joined.some((day) => day > this.today) ? this.t('errors.joined-on-invalid') : null,
      };
    }),
  );

  /** The current phase's choices: the chosen phases, or every phase when none is chosen. */
  protected readonly currentPhaseOptions = computed(() => {
    const chosen = this.editPhases();
    return chosen.length > 0 ? chosen : this.store.phases();
  });
  /** Main projects it can become a subproject of (its current parent stays, even archived). */
  protected readonly parentOptions = computed(() => {
    const self = this.project();
    return [...this.store.projects()]
      .filter(
        (p) => p.id !== self?.id && p.parentId === null && (p.active || p.id === self?.parentId),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly hasSubprojects = computed(() => this.subprojects().length > 0);

  /** Its related projects, for the page: two-way links apart from subprojects. */
  protected readonly relatedProjects = computed(() =>
    this.store.relatedProjectsOf(this.id()).map((project) => ({
      project,
      openTasks: this.store
        .tasks()
        .filter((task) => task.projectId === project.id && !isFinal(task)).length,
    })),
  );
  /**
   * Projects it can be linked to: active and open ones other than itself, the form's parent and
   * its subprojects, plus those it's already linked to (archived or completed since).
   */
  protected readonly relatedOptions = computed(() => {
    const self = this.project();
    if (!self) return [];
    const parentId = this.editParentId();
    return [...this.store.projects()]
      .filter(
        (p) =>
          p.id !== self.id &&
          p.id !== parentId &&
          p.parentId !== self.id &&
          ((p.active && p.completedAt === null) || self.relatedIds.includes(p.id)),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  /** The list as narrowed by the search box; ticked ones always stay in view. */
  protected readonly relatedShown = computed(() => {
    const query = this.relatedSearch().trim().toLowerCase();
    const ticked = this.editRelatedIds();
    return query === ''
      ? this.relatedOptions()
      : this.relatedOptions().filter(
          (p) => ticked.has(p.id) || p.name.toLowerCase().includes(query),
        );
  });
  /** What "Select all" may tick: the shown projects that can take a new link. */
  protected readonly relatedChoices = computed(() =>
    this.relatedShown()
      .filter((p) => p.active && p.completedAt === null)
      .map((p) => p.id),
  );

  // A new related project, created from the edit form (only the required fields).
  protected readonly newRelatedOpen = signal(false);
  protected readonly newRelatedName = signal('');
  protected readonly newRelatedDescription = signal('');
  protected readonly newRelatedStartDate = signal('');
  protected readonly newRelatedSaving = signal(false);
  protected readonly newRelatedError = signal<string | null>(null);
  protected readonly newRelatedMessage = signal<string | null>(null);
  private readonly newRelatedNameInput =
    viewChild<ElementRef<HTMLInputElement>>('newRelatedNameInput');
  /** The team chosen in the form, by name, for their joining dates. */
  protected readonly chosenMembers = computed(() => {
    const ids = this.editMemberIds();
    return this.store
      .users()
      .filter((user) => ids.has(user.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly productOptions = computed(() => {
    const currentIds = new Set(this.systems().map((s) => s.id));
    return [...this.store.products()]
      .filter((p) => p.active || currentIds.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly clientOptions = computed(() => {
    const currentId = this.project()?.clientId;
    return [...this.store.clients()]
      .filter((c) => c.active || c.id === currentId)
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  /**
   * The team picker: everyone who can be on the team, grouped under their role. `choosable`: who
   * "Select all" may tick, the active ones (inactive members stay as they are).
   */
  protected readonly teamGroups = computed(() =>
    this.store.groupByRole(this.teamOptions()).map((group) => ({
      ...group,
      choosable: group.people.filter((person) => person.active).map((person) => person.id),
    })),
  );

  protected readonly teamChoosable = computed(() =>
    this.teamGroups().flatMap((group) => group.choosable),
  );
  protected readonly productChoices = computed(() => this.productOptions().map((p) => p.id));
  protected readonly programmeOptions = computed(() =>
    this.lookupOptions('programme', this.project()?.programmeIds ?? []),
  );
  protected readonly programmeChoices = computed(() =>
    this.programmeOptions().map((item) => item.id),
  );

  // Delay modal state
  protected readonly delayModalOpen = signal(false);
  protected readonly editingDelay = signal<ProjectDelay | null>(null);
  protected readonly delaySource = signal<DelaySource>('client');
  protected readonly delayReason = signal('');
  protected readonly delayStartDate = signal('');
  protected readonly delayExpectedDate = signal('');
  protected readonly delayActualDate = signal('');
  protected readonly delayNotes = signal('');
  protected readonly savingDelay = signal(false);
  protected readonly delayError = signal<string | null>(null);
  /** After "Save & add another": the delay just added, named at the top of the emptied form. */
  protected readonly delayAddedNext = signal<string | null>(null);
  private readonly reasonBox = viewChild<ElementRef<HTMLInputElement>>('reasonBox');
  /**
   * Each delay field's problem, shown in red under it. The reason and the start date are
   * required; the resolution dates can't be before the start.
   */
  /** The new related project's form: name, description and start date are required. */
  protected readonly newRelatedCheck = new FormCheck(
    computed(() => ({
      name: this.checks.text(this.newRelatedName(), NAME_LIMIT),
      description: this.checks.text(this.newRelatedDescription(), TEXT_LIMITS.description),
      startDate: this.checks.required(this.newRelatedStartDate()),
    })),
  );

  protected readonly delayCheck = new FormCheck(
    computed(() => {
      const start = this.delayStartDate();
      return {
        reason: this.checks.text(this.delayReason(), TEXT_LIMITS.note),
        startDate: this.checks.required(start),
        expected: this.checks.dateOrder(start, this.delayExpectedDate()),
        actual: this.checks.dateOrder(start, this.delayActualDate()),
        notes: this.checks.optionalText(this.delayNotes(), TEXT_LIMITS.description),
      };
    }),
  );

  protected delaySourceLabel(source: DelaySource): string {
    return this.t(`delays.sources.${source}`);
  }

  /** A lookup list's choices: its active entries, plus the one the project already has. */
  protected lookupOptions(kind: ProjectLookupKind, currentIds: readonly string[]): ProjectLookup[] {
    return this.store.lookups(kind).filter((item) => item.active || currentIds.includes(item.id));
  }

  /** "Joined 3 Mar 2025" under a team member, or null when the day isn't known. */
  protected joinedLabel(project: Project, userId: string): string | null {
    const day = project.memberJoinedOn[userId];
    return day ? this.t('projects.details.joinedProject', { date: this.i18n.date(day) }) : null;
  }

  protected togglePhase(name: string, on: boolean): void {
    const chosen = new Set(this.editPhases());
    if (on) chosen.add(name);
    else chosen.delete(name);
    this.editPhases.set(this.store.phases().filter((phase) => chosen.has(phase)));
    // The current phase must be one of the chosen ones.
    if (!on && this.editPhase() === name) this.editPhase.set('');
  }

  protected toggleProgramme(id: string, on: boolean): void {
    const next = new Set(this.editProgrammeIds());
    if (on) next.add(id);
    else next.delete(id);
    this.editProgrammeIds.set(next);
  }

  protected setJoinedOn(userId: string, day: string): void {
    this.editJoinedOn.update((all) => ({ ...all, [userId]: day }));
    this.projectCheck.edited('team');
  }

  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }

  protected openProjectTasks(): void {
    const p = this.project();
    if (!p) return;
    this.listState.show('all', { projectId: p.id, showDone: 'yes' });
    void this.router.navigateByUrl('/tasks');
  }

  protected startEditProject(): void {
    const p = this.project();
    if (!p) return;
    this.editName.set(p.name);
    this.editClientId.set(p.clientId ?? '');
    const sys = new Set<string>(p.systemIds);
    if (p.productId) sys.add(p.productId);
    this.editSystemIds.set(sys);
    this.editPhase.set(p.phase ?? '');
    this.customPhase.set('');
    this.editGoLiveDate.set(p.targetGoLiveDate ?? '');
    this.editMemberIds.set(new Set(p.memberIds));
    this.editArchived.set(!p.active);
    this.editDescription.set(p.description);
    this.editStartDate.set(p.startDate ?? '');
    this.editEndDate.set(p.endDate ?? '');
    this.editPhases.set([...p.phases]);
    this.editManagementLevelId.set(p.managementLevelId ?? '');
    this.editSupportLevelId.set(p.supportLevelId ?? '');
    this.editProgrammeIds.set(new Set(p.programmeIds));
    this.editParentId.set(p.parentId ?? '');
    this.editRelatedIds.set(new Set(p.relatedIds));
    this.relatedSearch.set('');
    this.closeNewRelated();
    this.editJoinedOn.set({ ...p.memberJoinedOn });
    this.projectError.set(null);
    this.projectMessage.set(null);
    this.projectCheck.reset();
    this.editOpen.set(true);
  }

  protected toggleEditSystem(id: string, on: boolean): void {
    const next = new Set(this.editSystemIds());
    if (on) next.add(id);
    else next.delete(id);
    this.editSystemIds.set(next);
  }

  protected toggleEditMember(id: string, on: boolean): void {
    const next = new Set(this.editMemberIds());
    if (on) next.add(id);
    else next.delete(id);
    this.editMemberIds.set(next);
  }

  /** "Select all" on the team or one group of it (people added without a date join today). */
  protected setEditMembers(ids: readonly string[], on: boolean): void {
    this.editMemberIds.set(withAll(this.editMemberIds(), ids, on));
  }

  protected toggleRelated(id: string, on: boolean): void {
    const next = new Set(this.editRelatedIds());
    if (on) next.add(id);
    else next.delete(id);
    this.editRelatedIds.set(next);
    this.projectCheck.edited('related');
  }

  protected setAllRelated(on: boolean): void {
    this.editRelatedIds.set(withAll(this.editRelatedIds(), this.relatedChoices(), on));
    this.projectCheck.edited('related');
  }

  protected openNewRelated(): void {
    this.newRelatedName.set('');
    this.newRelatedDescription.set('');
    this.newRelatedStartDate.set('');
    this.newRelatedError.set(null);
    this.newRelatedMessage.set(null);
    this.newRelatedCheck.reset();
    this.newRelatedOpen.set(true);
    setTimeout(() => this.newRelatedNameInput()?.nativeElement.focus());
  }

  protected closeNewRelated(): void {
    this.newRelatedOpen.set(false);
    this.newRelatedError.set(null);
  }

  /**
   * Creates the project and links it to this one straight away (both sides). It's also ticked in
   * the form, so saving the form keeps the link. "Add another" keeps the panel open, emptied.
   */
  protected async createRelated(addAnother = false): Promise<void> {
    const self = this.project();
    if (!self || this.newRelatedSaving()) return;
    if (!this.newRelatedCheck.submit()) return;
    this.newRelatedSaving.set(true);
    this.newRelatedError.set(null);
    try {
      const created = await this.store.createProject({
        name: this.newRelatedName(),
        description: this.newRelatedDescription(),
        startDate: this.newRelatedStartDate() || null,
        relatedIds: [self.id],
        createdFromId: self.id,
      });
      this.editRelatedIds.set(new Set([...this.editRelatedIds(), created.id]));
      this.newRelatedMessage.set(this.t('projects.details.relatedCreated', { name: created.name }));
      if (addAnother) {
        this.newRelatedName.set('');
        this.newRelatedDescription.set('');
        this.newRelatedStartDate.set('');
        this.newRelatedCheck.reset();
        setTimeout(() => this.newRelatedNameInput()?.nativeElement.focus());
      } else {
        this.newRelatedOpen.set(false);
      }
    } catch (error) {
      const message = this.i18n.error(error);
      this.newRelatedError.set(
        this.newRelatedCheck.refuseFrom(error, NEW_RELATED_FIELDS, message) ? null : message,
      );
    } finally {
      this.newRelatedSaving.set(false);
    }
  }

  protected setAllEditSystems(on: boolean): void {
    this.editSystemIds.set(withAll(this.editSystemIds(), this.productChoices(), on));
  }

  protected setAllEditProgrammes(on: boolean): void {
    this.editProgrammeIds.set(withAll(this.editProgrammeIds(), this.programmeChoices(), on));
  }

  /** "Select all" on the phases, in the master list's order; the current phase stays a chosen one. */
  protected setAllPhases(on: boolean): void {
    const before = this.editPhases();
    const chosen = withAll(before, this.store.phases(), on);
    this.editPhases.set(this.store.phases().filter((phase) => chosen.has(phase)));
    // As when unticking it by hand: the current phase was one of those just cleared.
    if (!on && before.includes(this.editPhase())) this.editPhase.set('');
    this.projectCheck.edited('phase');
  }

  protected async addCustomPhase(): Promise<void> {
    const value = this.customPhase().trim();
    if (!value) return;
    await this.store.addProjectPhase(value);
    if (this.editPhases().length > 0) this.togglePhase(value, true);
    this.editPhase.set(value);
    this.customPhase.set('');
  }

  protected async saveProject(): Promise<void> {
    const p = this.project();
    if (!p) return;
    if (!this.projectCheck.submit()) return;
    this.savingProject.set(true);
    this.projectError.set(null);
    try {
      const selectedSystems = [...this.editSystemIds()];
      const memberIds = [...this.editMemberIds()];
      const joined = this.editJoinedOn();
      const memberJoinedOn: Record<string, string> = {};
      for (const id of memberIds) if (joined[id]) memberJoinedOn[id] = joined[id];
      await this.store.updateProject(p.id, {
        description: this.editDescription(),
        startDate: this.editStartDate() || null,
        endDate: this.editEndDate() || null,
        phases: [...this.editPhases()],
        managementLevelId: this.editManagementLevelId() || null,
        supportLevelId: this.editSupportLevelId() || null,
        programmeIds: [...this.editProgrammeIds()],
        parentId: this.editParentId() || null,
        // Its parent is never also a related project: the API drops that link.
        relatedIds: [...this.editRelatedIds()].filter((id) => id !== this.editParentId()),
        memberJoinedOn,
        name: this.editName(),
        productId: selectedSystems[0] ?? null,
        systemIds: selectedSystems,
        clientId: this.editClientId() || null,
        memberIds,
        phase: this.editPhase().trim() || null,
        targetGoLiveDate: this.editGoLiveDate() || null,
        active: !this.editArchived(),
      });
      this.editOpen.set(false);
      this.projectMessage.set(this.t('projects.details.saved'));
    } catch (error) {
      const message = this.i18n.error(error);
      this.projectError.set(
        this.projectCheck.refuseFrom(error, PROJECT_FIELDS, message) ? null : message,
      );
    } finally {
      this.savingProject.set(false);
    }
  }

  protected startAddDelay(): void {
    this.editingDelay.set(null);
    this.delaySource.set('client');
    this.delayReason.set('');
    this.delayStartDate.set(todayKey());
    this.delayExpectedDate.set('');
    this.delayActualDate.set('');
    this.delayNotes.set('');
    this.delayError.set(null);
    this.delayAddedNext.set(null);
    this.delayCheck.reset();
    this.delayModalOpen.set(true);
  }

  protected setDelaySource(value: string): void {
    this.delaySource.set(value === 'internal' ? 'internal' : 'client');
  }

  protected startEditDelay(delay: ProjectDelay): void {
    this.editingDelay.set(delay);
    this.delaySource.set(delay.source);
    this.delayReason.set(delay.reason);
    this.delayStartDate.set(delay.startDate);
    this.delayExpectedDate.set(delay.expectedResolutionDate ?? '');
    this.delayActualDate.set(delay.actualResolutionDate ?? '');
    this.delayNotes.set(delay.notes);
    this.delayError.set(null);
    this.delayAddedNext.set(null);
    this.delayCheck.reset();
    this.delayModalOpen.set(true);
  }

  /**
   * Saves the delay. With `addAnother` (only while adding), the form stays open for the next one
   * on the same project: the source and start date stay, the rest is emptied.
   */
  protected async saveDelay(addAnother = false): Promise<void> {
    const p = this.project();
    if (!p) return;
    if (!this.delayCheck.submit()) return;
    this.savingDelay.set(true);
    this.delayError.set(null);
    const input = {
      projectId: p.id,
      source: this.delaySource(),
      reason: this.delayReason(),
      startDate: this.delayStartDate(),
      expectedResolutionDate: this.delayExpectedDate() || null,
      actualResolutionDate: this.delayActualDate() || null,
      notes: this.delayNotes(),
    };
    try {
      const existing = this.editingDelay();
      if (existing) {
        await this.store.updateDelay(existing.id, input);
      } else {
        await this.store.createDelay(input);
        if (addAnother) {
          this.startNextDelay(input.reason.trim());
          return;
        }
      }
      this.delayModalOpen.set(false);
      if (input.actualResolutionDate) {
        this.delayTab.set('resolved');
      } else {
        this.delayTab.set('active');
      }
    } catch (error) {
      const message = this.i18n.error(error);
      this.delayError.set(
        this.delayCheck.refuseFrom(error, DELAY_FIELDS, message) ? null : message,
      );
    } finally {
      this.savingDelay.set(false);
    }
  }

  private startNextDelay(added: string): void {
    this.delayReason.set('');
    this.delayExpectedDate.set('');
    this.delayActualDate.set('');
    this.delayNotes.set('');
    this.delayCheck.reset();
    this.delayAddedNext.set(this.t('validation.addedNext', { name: added }));
    setTimeout(() => this.reasonBox()?.nativeElement.focus());
  }

  protected async markDelayResolved(delay: ProjectDelay): Promise<void> {
    await this.store.updateDelay(delay.id, {
      projectId: delay.projectId,
      source: delay.source,
      reason: delay.reason,
      startDate: delay.startDate,
      expectedResolutionDate: delay.expectedResolutionDate,
      actualResolutionDate: todayKey(),
      notes: delay.notes,
    });
  }

  protected async removeDelay(delayId: string): Promise<void> {
    await this.store.deleteDelay(delayId);
  }

  /** Who can be on the team: every active person, of any role, plus the team's own members. */
  private teamOptions(): User[] {
    const current = this.project()?.memberIds ?? [];
    return this.store.users().filter((user) => user.active || current.includes(user.id));
  }
}
