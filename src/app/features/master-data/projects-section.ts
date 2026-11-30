import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Product, Project, Role, User } from '../../core/models';
import { ProjectTeamMembers, TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { Modal } from '../../shared/modal';

/** The main client filter: everyone, the projects without a main client, or one client's. */
const NO_CLIENT = 'none';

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
}

/**
 * The projects tab. Create a project with just its name, and add or edit systems, main client,
 * phase, target go-live date, or team anytime.
 */
@Component({
  selector: 'app-projects-section',
  imports: [RouterLink, Avatar, Modal],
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

  /** Every project, active ones first, then by name. */
  private readonly allRows = computed<ProjectRow[]>(() => {
    const tasks = this.store.tasks();
    return [...this.store.projects()]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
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
  /** The team being edited. */
  protected readonly memberIds = signal<ReadonlySet<string>>(new Set());
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);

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

  /** Who can be on the team: active Tech Support and engineers, plus the edited team's own. */
  protected readonly teamGroups = computed(() => [
    {
      role: 'tech-support',
      label: this.i18n.role('tech-support'),
      people: this.teamOptions('tech-support'),
    },
    {
      role: 'engineer',
      label: this.t('masterData.projects.engineers'),
      people: this.teamOptions('engineer'),
    },
  ]);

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
    return row.tasks > 0;
  }

  /** "Blal Eid and Ahmed Nasser" */
  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }

  protected setMember(userId: string, on: boolean): void {
    const ids = new Set(this.memberIds());
    if (on) ids.add(userId);
    else ids.delete(userId);
    this.memberIds.set(ids);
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
    this.phase.set(value);
    this.customPhase.set('');
  }

  protected save(): Promise<void> {
    const row = this.editing();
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

  private teamOptions(role: Role): User[] {
    const current = this.editing()?.project.memberIds ?? [];
    return byName(
      this.store
        .users()
        .filter((user) => user.role === role && (user.active || current.includes(user.id))),
    );
  }

  /** A new project starts with the filtered product and main client, if any. */
  private open(row: ProjectRow | null): void {
    const client = this.clientFilter();
    const initialProduct = row
      ? (row.project.productId ?? row.project.systemIds[0] ?? '')
      : this.productOptions().some((product) => product.id === this.productFilter())
        ? this.productFilter()
        : '';

    this.editing.set(row);
    this.productId.set(initialProduct);
    const initialSystems = new Set<string>(row?.project.systemIds ?? []);
    if (initialProduct) initialSystems.add(initialProduct);
    this.systemIds.set(initialSystems);

    this.clientId.set(
      row
        ? (row.project.clientId ?? '')
        : this.clientOptions().some((option) => option.id === client)
          ? client
          : '',
    );
    this.phase.set(row?.project.phase ?? '');
    this.customPhase.set('');
    this.targetGoLiveDate.set(row?.project.targetGoLiveDate ?? '');
    this.name.set(row?.project.name ?? this.suggestedName());
    this.memberIds.set(new Set(row?.project.memberIds ?? []));
    this.archived.set(row ? !row.project.active : false);
    this.error.set(null);
    this.message.set(null);
    this.dialogOpen.set(true);
  }

  private async run(command: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}

function byName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}
