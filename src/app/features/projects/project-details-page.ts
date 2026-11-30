import { Component, computed, inject, input, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { todayKey } from "../../core/dates";
import { I18n } from "../../core/i18n/i18n";
import { DelaySource, ProjectDelay, Role, User } from "../../core/models";
import { Session } from "../../core/session";
import { TaskStore } from "../../core/task-store";
import { canCreateTasks, canManage, isFinal } from "../../core/task-workflow";
import { Avatar } from "../../shared/avatar";
import { Modal } from "../../shared/modal";
import { TaskListState } from "../tasks/task-list-state";

/**
 * Full view & editor for one project: delivery metadata (phase, associated systems + count,
 * target go-live date, main client, team), quick links to its tasks/requirements, and
 * client-vs-internal delay tracking with active & resolved history.
 */
@Component({
  selector: "app-project-details-page",
  imports: [RouterLink, Avatar, Modal],
  templateUrl: "./project-details-page.html",
})
export class ProjectDetailsPage {
  /** Bound from route `:id`. */
  readonly id = input.required<string>();

  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly listState = inject(TaskListState);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly project = computed(() => this.store.project(this.id()));
  protected readonly canEditProject = computed(() => {
    const user = this.session.currentUser();
    return user !== null && canManage(user);
  });
  protected readonly canManageDelays = computed(() => {
    const user = this.session.currentUser();
    return user !== null && canCreateTasks(user);
  });

  protected readonly systems = computed(() =>
    this.store.projectSystems(this.project()),
  );
  protected readonly client = computed(() =>
    this.store.projectClient(this.id()),
  );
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

  protected readonly delays = computed(() =>
    [...this.store.projectDelays(this.id())].sort((a, b) =>
      b.startDate.localeCompare(a.startDate),
    ),
  );
  protected readonly activeDelays = computed(() =>
    this.delays().filter((d) => d.actualResolutionDate === null),
  );
  protected readonly resolvedDelays = computed(() =>
    this.delays().filter((d) => d.actualResolutionDate !== null),
  );

  protected readonly delayTab = signal<"active" | "resolved">("active");

  protected readonly goLiveStatus = computed(() => {
    const date = this.project()?.targetGoLiveDate ?? null;
    if (!date) return { state: "none" as const, days: null };
    const today = todayKey();
    const diff = Math.round(
      (new Date(`${date}T00:00:00`).getTime() -
        new Date(`${today}T00:00:00`).getTime()) /
        86_400_000,
    );
    if (diff < 0) return { state: "past" as const, days: diff };
    if (diff <= 30) return { state: "upcoming" as const, days: diff };
    return { state: "scheduled" as const, days: diff };
  });

  // Edit Project modal state
  protected readonly editOpen = signal(false);
  protected readonly editName = signal("");
  protected readonly editClientId = signal("");
  protected readonly editSystemIds = signal<ReadonlySet<string>>(new Set());
  protected readonly editPhase = signal("");
  protected readonly customPhase = signal("");
  protected readonly editGoLiveDate = signal("");
  protected readonly editMemberIds = signal<ReadonlySet<string>>(new Set());
  protected readonly editArchived = signal(false);
  protected readonly savingProject = signal(false);
  protected readonly projectError = signal<string | null>(null);
  protected readonly projectMessage = signal<string | null>(null);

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
  protected readonly teamGroups = computed(() => [
    {
      role: "tech-support" as Role,
      label: this.i18n.role("tech-support"),
      people: this.teamOptions("tech-support"),
    },
    {
      role: "engineer" as Role,
      label: this.t("masterData.projects.engineers"),
      people: this.teamOptions("engineer"),
    },
  ]);

  // Delay modal state
  protected readonly delayModalOpen = signal(false);
  protected readonly editingDelay = signal<ProjectDelay | null>(null);
  protected readonly delaySource = signal<DelaySource>("client");
  protected readonly delayReason = signal("");
  protected readonly delayStartDate = signal("");
  protected readonly delayExpectedDate = signal("");
  protected readonly delayActualDate = signal("");
  protected readonly delayNotes = signal("");
  protected readonly savingDelay = signal(false);
  protected readonly delayError = signal<string | null>(null);

  protected delaySourceLabel(source: DelaySource): string {
    return this.t(`delays.sources.${source}`);
  }

  protected names(people: readonly User[]): string {
    return this.i18n.list(people.map((person) => person.name));
  }

  protected openProjectTasks(): void {
    const p = this.project();
    if (!p) return;
    this.listState.show("all", { projectId: p.id, showDone: "yes" });
    void this.router.navigateByUrl("/tasks");
  }

  protected startEditProject(): void {
    const p = this.project();
    if (!p) return;
    this.editName.set(p.name);
    this.editClientId.set(p.clientId ?? "");
    const sys = new Set<string>(p.systemIds);
    if (p.productId) sys.add(p.productId);
    this.editSystemIds.set(sys);
    this.editPhase.set(p.phase ?? "");
    this.customPhase.set("");
    this.editGoLiveDate.set(p.targetGoLiveDate ?? "");
    this.editMemberIds.set(new Set(p.memberIds));
    this.editArchived.set(!p.active);
    this.projectError.set(null);
    this.projectMessage.set(null);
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

  protected async addCustomPhase(): Promise<void> {
    const value = this.customPhase().trim();
    if (!value) return;
    await this.store.addProjectPhase(value);
    this.editPhase.set(value);
    this.customPhase.set("");
  }

  protected async saveProject(): Promise<void> {
    const p = this.project();
    if (!p) return;
    this.savingProject.set(true);
    this.projectError.set(null);
    try {
      const selectedSystems = [...this.editSystemIds()];
      await this.store.updateProject(p.id, {
        name: this.editName(),
        productId: selectedSystems[0] ?? null,
        systemIds: selectedSystems,
        clientId: this.editClientId() || null,
        memberIds: [...this.editMemberIds()],
        phase: this.editPhase().trim() || null,
        targetGoLiveDate: this.editGoLiveDate() || null,
        active: !this.editArchived(),
      });
      this.editOpen.set(false);
      this.projectMessage.set(this.t("projects.details.saved"));
    } catch (error) {
      this.projectError.set(this.i18n.error(error));
    } finally {
      this.savingProject.set(false);
    }
  }

  protected startAddDelay(): void {
    this.editingDelay.set(null);
    this.delaySource.set("client");
    this.delayReason.set("");
    this.delayStartDate.set(todayKey());
    this.delayExpectedDate.set("");
    this.delayActualDate.set("");
    this.delayNotes.set("");
    this.delayError.set(null);
    this.delayModalOpen.set(true);
  }

  protected setDelaySource(value: string): void {
    this.delaySource.set(value === "internal" ? "internal" : "client");
  }

  protected startEditDelay(delay: ProjectDelay): void {
    this.editingDelay.set(delay);
    this.delaySource.set(delay.source);
    this.delayReason.set(delay.reason);
    this.delayStartDate.set(delay.startDate);
    this.delayExpectedDate.set(delay.expectedResolutionDate ?? "");
    this.delayActualDate.set(delay.actualResolutionDate ?? "");
    this.delayNotes.set(delay.notes);
    this.delayError.set(null);
    this.delayModalOpen.set(true);
  }

  protected async saveDelay(): Promise<void> {
    const p = this.project();
    if (!p) return;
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
      }
      this.delayModalOpen.set(false);
      if (input.actualResolutionDate) {
        this.delayTab.set("resolved");
      } else {
        this.delayTab.set("active");
      }
    } catch (error) {
      this.delayError.set(this.i18n.error(error));
    } finally {
      this.savingDelay.set(false);
    }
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

  private teamOptions(role: Role): User[] {
    const current = this.project()?.memberIds ?? [];
    return [...this.store.users()]
      .filter((u) => u.role === role && (u.active || current.includes(u.id)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
