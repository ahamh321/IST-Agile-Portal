import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { byName } from '../../core/collections';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { Product, Project, ProjectLookup, ProjectLookupKind, User } from '../../core/models';
import { ProjectTeamMembers, TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { SelectAll, withAll } from '../../shared/select-all';
import { DetailChecks } from './detail-checks';
import { PeekCard } from '../tasks/task-peek';
import { editFromLink } from './edit-from-link';

/** The main client filter: everyone, the projects without a main client, or one client's. */
const NO_CLIENT = 'none';

/** The longest project name the form takes (its maxlength). */
const NAME_LIMIT = 80;

/** The API's refusals that are about the name field, shown under it. */
const PROJECT_FIELDS = {
  'name-required': 'name',
  'project-exists': 'name',
  'description-required': 'description',
  'start-date-required': 'startDate',
  'project-dates-invalid': 'endDate',
  'phase-invalid': 'phases',
  'lookup-invalid': 'lookups',
  'parent-invalid': 'parent',
  'joined-on-invalid': 'team',
} as const;

interface ProjectRow {
  project: Project;
  systems: Product[];
  systemsText: string;
  /** The main client's name, or null for a company with no main client. */
  client: string | null;
  team: ProjectTeamMembers;
  /** Tasks on it (trips included), in any status: deleting needs none. */
  tasks: number;
  open: number;
  /** The project it's a subproject of, if any. */
  parent: Project | null;
  /** Its own subprojects: it can't be deleted, nor become a subproject, while it has any. */
  subprojects: Project[];
}

/**
 * The projects tab. Create a project with just its name, and add or edit systems, main client,
 * phase, target go-live date, or team anytime.
 */
@Component({
  selector: 'app-projects-section',
  imports: [RouterLink, Avatar, Modal, PeekCard, SelectAll],
  templateUrl: './projects-section.html',
})
export class ProjectsSection {
  /** A main client id (or 'none') to start filtered by. */
  readonly client = input<string>();
  /** A product id to start filtered by. */
  readonly product = input<string>();

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly noClient = NO_CLIENT;

  protected readonly clientFilter = linkedSignal(() => this.client() ?? '');
  protected readonly productFilter = linkedSignal(() => this.product() ?? '');

  protected readonly products = computed(() => byName(this.store.products()));
  protected readonly clients = computed(() => byName(this.store.clients()));
  protected readonly phases = computed(() => this.store.phases());

  /**
   * Every project, most recent first: by start date, newest first (projects have no creation date),
   * those without one last, then by name.
   */
  private readonly allRows = computed<ProjectRow[]>(() => {
    const tasks = this.store.tasks();
    return [...this.store.projects()]
      .sort(
        (a, b) =>
          (b.startDate ?? '').localeCompare(a.startDate ?? '') || a.name.localeCompare(b.name),
      )
      .map((project) => {
        const theirs = tasks.filter((task) => task.projectId === project.id);
        const systems = this.store.projectSystems(project);
        return {
          project,
          systems,
          systemsText:
            systems.length > 0
              ? systems.map((s) => s.name).join(', ')
              : this.t('projects.noSystems'),
          client: project.clientId ? this.store.clientName(project.clientId) : null,
          team: this.store.projectTeam(project.id),
          tasks: theirs.length,
          open: theirs.filter((task) => !isFinal(task)).length,
          parent: project.parentId ? (this.store.project(project.parentId) ?? null) : null,
          subprojects: this.store.subprojectsOf(project.id),
        };
      });
  });

  protected readonly rows = computed(() => {
    const client = this.clientFilter();
    const product = this.productFilter();
    return this.allRows().filter(
      ({ project }) =>
        (client === '' ||
          (client === NO_CLIENT ? project.clientId === null : project.clientId === client)) &&
        (product === '' || project.productId === product || project.systemIds.includes(product)),
    );
  });

  protected readonly showing = computed(() =>
    this.i18n.plural('masterData.projects.showing', this.allRows().length, {
      shown: this.rows().length,
    }),
  );

  // The add / edit dialog
  /** The project being edited; null while adding a new one. */
  protected readonly editing = signal<ProjectRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly productId = signal('');
  protected readonly systemIds = signal<ReadonlySet<string>>(new Set());
  protected readonly clientId = signal('');
  protected readonly phase = signal('');
  protected readonly customPhase = signal('');
  protected readonly targetGoLiveDate = signal('');
  protected readonly description = signal('');
  protected readonly startDate = signal('');
  protected readonly endDate = signal('');
  /** The phases it goes through (names from the phase list). */
  protected readonly chosenPhases = signal<ReadonlySet<string>>(new Set());
  protected readonly managementLevelId = signal('');
  protected readonly supportLevelId = signal('');
  protected readonly programmeIds = signal<ReadonlySet<string>>(new Set());
  /** The project it's a subproject of ('' for a main project). */
  protected readonly parentId = signal('');
  /** The team being edited. */
  protected readonly memberIds = signal<ReadonlySet<string>>(new Set());
  /** When each member joined the project ('yyyy-mm-dd'), by user id. */
  protected readonly memberJoinedOn = signal<Readonly<Record<string, string>>>({});
  protected readonly descriptionLimit = TEXT_LIMITS.description;
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);
  protected readonly nameLimit = NAME_LIMIT;
  private readonly checks = new Checks(this.i18n);
  private readonly details = new DetailChecks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => {
      const joined = this.memberJoinedOn();
      return {
        name: this.checks.text(this.name(), NAME_LIMIT),
        description: this.checks.text(this.description(), TEXT_LIMITS.description),
        startDate: this.startDate() ? null : this.t('validation.required'),
        endDate: this.checks.dateOrder(this.startDate(), this.endDate()),
        phases: null,
        lookups: null,
        parent: null,
        team: this.checks.first(
          ...[...this.memberIds()].map((id) => this.details.pastDay(joined[id])),
        ),
      };
    }),
  );
  /** After "Save & add another": what was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('projectName');

  /** Active products and main clients, plus the edited project's own if archived since. */
  protected readonly productOptions = computed(() => {
    const current = this.editing()?.project;
    const currentIds = new Set([
      ...(current?.systemIds ?? []),
      ...(current?.productId ? [current.productId] : []),
    ]);
    return this.products().filter((product) => product.active || currentIds.has(product.id));
  });
  protected readonly clientOptions = computed(() => {
    const current = this.editing()?.project.clientId;
    return this.clients().filter((client) => client.active || client.id === current);
  });

  /** The current phase is one of the chosen phases, when any are chosen. */
  protected readonly currentPhaseOptions = computed(() => {
    const chosen = this.chosenPhases();
    return chosen.size > 0 ? this.phases().filter((item) => chosen.has(item)) : this.phases();
  });

  /** Active entries of each list, plus the edited project's own if archived since. */
  protected readonly managementLevels = computed(() =>
    this.lookupOptions('management-level', [this.editing()?.project.managementLevelId]),
  );
  protected readonly supportLevels = computed(() =>
    this.lookupOptions('support-level', [this.editing()?.project.supportLevelId]),
  );
  protected readonly programmes = computed(() =>
    this.lookupOptions('programme', this.editing()?.project.programmeIds ?? []),
  );

  /** A subproject's parent: an active main project other than itself (or its current parent). */
  protected readonly parentOptions = computed(() => {
    const project = this.editing()?.project;
    return byName(
      this.store
        .projects()
        .filter(
          (item) =>
            item.id !== project?.id &&
            item.parentId === null &&
            (item.active || item.id === project?.parentId),
        ),
    );
  });
  /** A project with subprojects can't become one itself. */
  protected readonly parentLocked = computed(() => (this.editing()?.subprojects.length ?? 0) > 0);

  /**
   * The team picker: everyone who can be on the team, grouped under their role (see
   * `TaskStore.groupByRole`). `choosable` is who "Select all" may tick: the active ones (inactive
   * members stay as they are).
   */
  protected readonly teamGroups = computed(() =>
    this.store.groupByRole(this.teamOptions()).map((group) => ({
      ...group,
      choosable: group.people.filter((person) => person.active).map((person) => person.id),
    })),
  );

  /** "Select all" for the whole team: every active person offered. */
  protected readonly teamChoosable = computed(() =>
    this.teamGroups().flatMap((group) => group.choosable),
  );
  protected readonly productChoices = computed(() =>
    this.productOptions().map((product) => product.id),
  );
  protected readonly programmeChoices = computed(() => this.programmes().map((item) => item.id));

  /** The usual name: the product, then the company ("Fleet" + "Eagle Trans" → FleetEagleTrans). */
  private readonly suggestedName = computed(() => {
    const product = this.store.products().find((item) => item.id === this.productId());
    const client = this.store.clients().find((item) => item.id === this.clientId());
    return product ? `${product.name}${client?.name ?? ''}`.replace(/\s+/g, '') : '';
  });

  /** "12 tasks · 5 open", or "0 tasks". */
  protected usage(row: ProjectRow): string {
    const tasks = this.i18n.plural('masterData.taskCount', row.tasks);
    return row.tasks > 0
      ? `${tasks} · ${this.t('masterData.openCount', { count: row.open })}`
      : tasks;
  }

  protected inUse(row: ProjectRow): boolean {
    return row.tasks > 0 || row.subprojects.length > 0;
  }

  protected setPhaseChosen(name: string, on: boolean): void {
    const next = new Set(this.chosenPhases());
    if (on) next.add(name);
    else next.delete(name);
    this.chosenPhases.set(next);
    // The current phase must stay one of the chosen ones.
    if (next.size > 0 && this.phase() && !next.has(this.phase())) this.phase.set('');
    this.check.edited('phases');
  }

  protected setProgramme(id: string, on: boolean): void {
    const next = new Set(this.programmeIds());
    if (on) next.add(id);
    else next.delete(id);
    this.programmeIds.set(next);
    this.check.edited('lookups');
  }

  protected setJoinedOn(userId: string, day: string): void {
    this.memberJoinedOn.update((all) => ({ ...all, [userId]: day }));
    this.check.edited('team');
  }

  protected setMember(userId: string, on: boolean): void {
    this.setMembers([userId], on);
  }

  /** Ticks or unticks several people at once ("Select all"). */
  protected setMembers(userIds: readonly string[], on: boolean): void {
    this.memberIds.set(withAll(this.memberIds(), userIds, on));
    // A newly ticked member joins today, unless another day is typed.
    this.memberJoinedOn.update((all) => {
      const next = { ...all };
      for (const userId of userIds) {
        if (on && !next[userId]) next[userId] = todayKey();
        if (!on) delete next[userId];
      }
      return next;
    });
    this.check.edited('team');
  }

  /** "Select all" on the phases; the current phase must stay one of the chosen ones. */
  protected setAllPhases(on: boolean): void {
    const next = withAll(this.chosenPhases(), this.phases(), on);
    this.chosenPhases.set(next);
    if (next.size > 0 && this.phase() && !next.has(this.phase())) this.phase.set('');
    this.check.edited('phases');
  }

  protected setAllProgrammes(on: boolean): void {
    this.programmeIds.set(withAll(this.programmeIds(), this.programmeChoices(), on));
    this.check.edited('lookups');
  }

  /** "Select all" on the products, keeping productId one of them (as setSystem does). */
  protected setAllSystems(on: boolean): void {
    const before = this.suggestedName();
    const next = withAll(this.systemIds(), this.productChoices(), on);
    this.systemIds.set(next);
    if (on && !this.productId()) {
      this.productId.set(this.productChoices().find((id) => next.has(id)) ?? '');
    } else if (!on && this.productId() && !next.has(this.productId())) {
      this.productId.set([...next][0] ?? '');
    }
    this.followSuggestion(before);
  }

  protected setSystem(systemId: string, on: boolean): void {
    const before = this.suggestedName();
    const next = new Set(this.systemIds());
    if (on) next.add(systemId);
    else next.delete(systemId);
    this.systemIds.set(next);

    // Keep productId aligned with the selected systems
    if (on && !this.productId()) {
      this.productId.set(systemId);
    } else if (!on && this.productId() === systemId) {
      this.productId.set([...next][0] ?? '');
    }
    this.followSuggestion(before);
  }

  protected clearFilters(): void {
    this.clientFilter.set('');
    this.productFilter.set('');
  }

  protected startAdding(): void {
    this.open(null);
  }

  /** The Edit button on an item's own page opens its form here (`?edit=<id>`). */
  private readonly linkedEdit = editFromLink(
    () => this.rows(),
    (row) => row.project.id,
    (row) => this.startEditing(row),
  );

  protected startEditing(row: ProjectRow): void {
    this.open(row);
  }

  // Until the name is typed by hand, it follows the product and main client.

  protected setProduct(id: string): void {
    const before = this.suggestedName();
    const prevPrimary = this.productId();
    this.productId.set(id);
    const nextSystems = new Set(this.systemIds());
    if (prevPrimary && nextSystems.size <= 1) {
      nextSystems.delete(prevPrimary);
    }
    if (id) nextSystems.add(id);
    this.systemIds.set(nextSystems);
    this.followSuggestion(before);
  }

  protected setClient(id: string): void {
    const before = this.suggestedName();
    this.clientId.set(id);
    this.followSuggestion(before);
  }

  protected async addCustomPhase(): Promise<void> {
    const value = this.customPhase().trim();
    if (!value) return;
    await this.store.addProjectPhase(value);
    this.chosenPhases.update((chosen) => (chosen.size > 0 ? new Set(chosen).add(value) : chosen));
    this.phase.set(value);
    this.customPhase.set('');
  }

  /**
   * Saves the project. `addAnother` (only while adding) keeps the form open, emptied for the next
   * project of the same main client.
   */
  protected save(addAnother = false): Promise<void> {
    const row = this.editing();
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    const selectedSystems = [...this.systemIds()];
    const primaryProduct = this.productId() || selectedSystems[0] || null;
    if (primaryProduct && !selectedSystems.includes(primaryProduct)) {
      selectedSystems.unshift(primaryProduct);
    }

    const fields = {
      name: this.name(),
      productId: primaryProduct,
      systemIds: selectedSystems,
      clientId: this.clientId() || null,
      memberIds: [...this.memberIds()],
      phase: this.phase().trim() || null,
      targetGoLiveDate: this.targetGoLiveDate() || null,
      description: this.description().trim(),
      startDate: this.startDate() || null,
      endDate: this.endDate() || null,
      // In the phase list's order.
      phases: this.phases().filter((item) => this.chosenPhases().has(item)),
      managementLevelId: this.managementLevelId() || null,
      supportLevelId: this.supportLevelId() || null,
      programmeIds: [...this.programmeIds()],
      parentId: this.parentId() || null,
      memberJoinedOn: Object.fromEntries(
        [...this.memberIds()]
          .map((id) => [id, this.memberJoinedOn()[id] ?? ''] as const)
          .filter(([, day]) => day !== ''),
      ),
    };
    return this.run(async () => {
      if (row) {
        const project = await this.store.updateProject(row.project.id, {
          ...fields,
          active: !this.archived(),
        });
        this.message.set(this.t('masterData.saved', { name: project.name }));
      } else {
        const project = await this.store.createProject(fields);
        this.message.set(this.t('masterData.projects.added', { name: project.name }));
        if (addAnother) {
          this.startNext(project.name);
          return;
        }
      }
      this.dialogOpen.set(false);
    });
  }

  protected askToDelete(): void {
    this.error.set(null);
    this.dialogOpen.set(false);
    this.deleteOpen.set(true);
  }

  protected confirmDelete(): Promise<void> {
    const row = this.editing();
    if (!row) return Promise.resolve();
    return this.run(async () => {
      await this.store.deleteProject(row.project.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.project.name }));
    });
  }

  private followSuggestion(before: string): void {
    const name = this.name().trim();
    if (name === '' || name === before) this.name.set(this.suggestedName());
  }

  private lookupOptions(
    kind: ProjectLookupKind,
    current: readonly (string | null | undefined)[],
  ): ProjectLookup[] {
    return this.store.lookups(kind).filter((item) => item.active || current.includes(item.id));
  }

  /** Who can be on the team: every active person, of any role, plus the team's own members. */
  private teamOptions(): User[] {
    const current = this.editing()?.project.memberIds ?? [];
    return this.store.users().filter((user) => user.active || current.includes(user.id));
  }

  /** Empties the form for the next project and puts the cursor in the name. */
  private startNext(addedName: string): void {
    this.productId.set('');
    this.clientId.set('');
    this.parentId.set('');
    this.systemIds.set(new Set());
    this.phase.set('');
    this.customPhase.set('');
    this.targetGoLiveDate.set('');
    this.memberIds.set(new Set());
    this.memberJoinedOn.set({});
    this.description.set('');
    this.startDate.set('');
    this.endDate.set('');
    this.chosenPhases.set(new Set());
    this.managementLevelId.set('');
    this.supportLevelId.set('');
    this.programmeIds.set(new Set());
    this.name.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: addedName }));
    setTimeout(() => this.nameBox()?.nativeElement.focus());
  }

  /**
   * Adding asks only for the required details (name, description, start date): the optional ones
   * show once the project exists, when editing it, so a new project starts with none of them.
   */
  private open(row: ProjectRow | null): void {
    const initialProduct = row ? (row.project.productId ?? row.project.systemIds[0] ?? '') : '';

    this.editing.set(row);
    this.productId.set(initialProduct);
    const initialSystems = new Set<string>(row?.project.systemIds ?? []);
    if (initialProduct) initialSystems.add(initialProduct);
    this.systemIds.set(initialSystems);

    this.clientId.set(row?.project.clientId ?? '');
    this.phase.set(row?.project.phase ?? '');
    this.customPhase.set('');
    this.targetGoLiveDate.set(row?.project.targetGoLiveDate ?? '');
    this.name.set(row?.project.name ?? this.suggestedName());
    this.memberIds.set(new Set(row?.project.memberIds ?? []));
    this.memberJoinedOn.set({ ...(row?.project.memberJoinedOn ?? {}) });
    this.description.set(row?.project.description ?? '');
    this.startDate.set(row?.project.startDate ?? '');
    this.endDate.set(row?.project.endDate ?? '');
    this.chosenPhases.set(new Set(row?.project.phases ?? []));
    this.managementLevelId.set(row?.project.managementLevelId ?? '');
    this.supportLevelId.set(row?.project.supportLevelId ?? '');
    this.programmeIds.set(new Set(row?.project.programmeIds ?? []));
    this.parentId.set(row?.project.parentId ?? '');
    this.archived.set(row ? !row.project.active : false);
    this.error.set(null);
    this.message.set(null);
    this.addedNext.set(null);
    this.check.reset();
    this.dialogOpen.set(true);
  }

  private async run(command: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = this.check.refuseFrom(error, PROJECT_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /** "Blal Eid and Ahmed Nasser" */
  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }
}
