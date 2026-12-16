import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { byName } from '../../core/collections';
import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { ADMIN_ROLE, ORIGINAL_ADMIN_ID, Project, Role, RoleId, User } from '../../core/models';
import { doesWork, isPowerful } from '../../core/permissions';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { isActive } from '../../core/task-workflow';
import { PROFILE_LIMITS } from '../../core/profile';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { Checks, FormCheck } from '../../shared/form-check';
import { JobTitleOptions } from '../../shared/job-title-options';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { Modal } from '../../shared/modal';
import { SelectAll, withAll } from '../../shared/select-all';
import { DetailChecks } from './detail-checks';
import { PeekCard } from '../tasks/task-peek';
import { editFromLink } from './edit-from-link';

/** The API's refusals that are about one field of the form, shown under it. */
const PERSON_FIELDS = {
  'name-required': 'name',
  'email-invalid': 'email',
  'email-taken': 'email',
  'job-title-invalid': 'jobTitle',
  'phone-required': 'phone',
  'phone-invalid': 'phone',
  'joined-on-invalid': 'joinedOn',
  'role-invalid': 'role',
} as const;

interface PersonRow {
  user: User;
  /** Tasks they created or were given, in any status. */
  tasks: number;
  /** Assigned to them and not finished: they stay active until these are reassigned. */
  activeTasks: number;
  /** Anything in the task history refers to them: they can't be deleted or change role. */
  hasHistory: boolean;
  /** The projects whose team they're on (anyone can be on a team). */
  projects: Project[];
  /** Their role does tasks or trips: being on no team is worth a warning. */
  works: boolean;
  self: boolean;
  /** Why the signed-in user can't edit them at all, or '' if they can. */
  locked: string;
}

/**
 * The people tab: add engineers and Tech Support (and, for Admins, Managers and Admins), edit
 * people, deactivate those who leave (their names stay on their tasks), and delete people with no
 * history at all. Only Admins change Managers and Admin accounts; the original Admin account
 * can't be deactivated, deleted or given another role. The API enforces the same rules; the UI explains them.
 */
@Component({
  selector: 'app-people-section',
  imports: [Avatar, JobTitleOptions, LocalDatePipe, Modal, PeekCard, RoleBadge, SelectAll],
  templateUrl: './people-section.html',
})
export class PeopleSection {
  private readonly store = inject(TaskStore);
  private readonly session = inject(Session);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  private readonly me = this.session.currentUser;
  /** Gives people temporary passwords (`people.resetPassword`). */
  protected readonly canResetPasswords = computed(() => this.store.can('people.resetPassword'));
  /**
   * The roles the signed-in user can give (store.assignableRoles): only Admins give roles that
   * manage tasks or master data, the Admin role included.
   */
  protected readonly roles = this.store.assignableRoles;

  /** Everyone, by role name (A to Z, in the current language), then by name within each role. */
  protected readonly rows = computed<PersonRow[]>(() => {
    const tasks = this.store.tasks();
    const activity = this.store.activity();
    const me = this.me();
    const roleName = (user: User) => this.store.roleName(user.role);
    return [...this.store.users()]
      .sort(
        (a, b) =>
          roleName(a).localeCompare(roleName(b), this.i18n.lang()) ||
          a.name.localeCompare(b.name, this.i18n.lang()),
      )
      .map((user) => {
        const theirs = tasks.filter(
          (task) => task.createdById === user.id || task.assigneeIds.includes(user.id),
        );
        const inActivity = activity.some(
          (entry) =>
            entry.actorId === user.id ||
            entry.assigneeIds.includes(user.id) ||
            entry.previousAssigneeIds.includes(user.id),
        );
        const self = user.id === me?.id;
        return {
          user,
          tasks: theirs.length,
          // Shared tasks count: they stay active until taken off every active task.
          activeTasks: theirs.filter((task) => task.assigneeIds.includes(user.id) && isActive(task))
            .length,
          hasHistory: theirs.length > 0 || inActivity,
          projects: this.store.projectsOf(user.id),
          works: doesWork(user),
          self,
          locked: self || me?.role === ADMIN_ROLE ? '' : this.lockedFor(user),
        };
      });
  });

  // The add / edit dialog
  /** The person being edited; null while adding someone new. */
  protected readonly editing = signal<PersonRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly role = signal<RoleId>('engineer');
  protected readonly phone = signal('');
  /** The day they joined the company ('yyyy-mm-dd'), optional. */
  protected readonly joinedOn = signal('');
  /** Their position at the company (CTO, Software Engineer…): free text, with suggestions. */
  protected readonly jobTitle = signal('');
  protected readonly jobTitleLimit = PROFILE_LIMITS.jobTitle;
  protected readonly nameLimit = PROFILE_LIMITS.name;
  private readonly checks = new Checks(this.i18n);
  private readonly details = new DetailChecks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      name: this.checks.text(this.name(), PROFILE_LIMITS.name),
      email: this.checks.email(this.email()),
      phone: this.details.phone(this.phone()),
      joinedOn: this.details.pastDay(this.joinedOn()),
      role: null,
      jobTitle: this.checks.jobTitle(this.jobTitle()),
    })),
  );
  /** After "Save & add another": who was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('personName');
  protected readonly active = signal(true);
  /** The projects whose team the person is on, as ticked in the form (editing only). */
  protected readonly projectIds = signal<ReadonlySet<string>>(new Set());
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);
  /** The temporary password just given, shown once in its own popup to pass on. */
  protected readonly reset = signal<{ name: string; password: string } | null>(null);
  protected readonly resetOpen = signal(false);
  protected readonly copied = signal(false);

  /** Your own account keeps its role, and the original Admin account is always an Admin. */
  protected readonly fixedRole = computed(() => {
    const row = this.editing();
    return row !== null && (row.self || row.user.id === ORIGINAL_ADMIN_ID);
  });
  /** With history, the role stays. */
  protected readonly roleLocked = computed(() => this.editing()?.hasHistory ?? false);

  /**
   * The role select: the roles the signed-in user may give, plus the edited person's own role
   * (even archived); only their own role once they have history.
   */
  protected readonly roleChoices = computed<Role[]>(() => {
    const row = this.editing();
    const current = row ? this.store.role(row.user.role) : undefined;
    if (row && this.roleLocked()) return current ? [current] : [];
    const allowed = this.roles();
    return current && !allowed.some((role) => role.id === current.id)
      ? [current, ...allowed]
      : allowed;
  });
  protected readonly activeLocked = computed(() => {
    const row = this.editing();
    return (
      row !== null &&
      (row.self ||
        (row.user.id === ORIGINAL_ADMIN_ID && row.user.active) ||
        (row.user.active && row.activeTasks > 0))
    );
  });
  protected readonly activeHint = computed(() => {
    const row = this.editing();
    if (row?.self) return this.t('masterData.people.ownAccount');
    if (row?.user.id === ORIGINAL_ADMIN_ID) return this.t('masterData.people.adminKept');
    if (row?.user.active && row.activeTasks > 0) {
      return this.i18n.plural('masterData.people.activeTasks', row.activeTasks);
    }
    return this.t('masterData.people.activeHint');
  });
  /**
   * Their projects can be ticked here when they're edited (anyone, of any role, can be on a
   * team) and the form keeps them active with the same role: a new role or deactivating takes
   * them off every team, so then the list waits until that's saved.
   */
  protected readonly projectsEditable = computed(() => {
    const row = this.editing();
    return row !== null && this.role() === row.user.role && this.active();
  });
  /** The projects offered: the active ones, plus archived ones they're already on. */
  protected readonly projectChoices = computed<Project[]>(() => {
    const row = this.editing();
    if (!row) return [];
    return byName(
      this.store
        .projects()
        .filter((project) => project.active || project.memberIds.includes(row.user.id)),
    );
  });
  /** What "Select all" may tick: the active projects (archived ones stay as they are). */
  protected readonly projectChoiceIds = computed(() =>
    this.projectChoices()
      .filter((project) => project.active)
      .map((project) => project.id),
  );

  protected setProject(projectId: string, on: boolean): void {
    this.projectIds.set(withAll(this.projectIds(), [projectId], on));
  }

  protected setAllProjects(on: boolean): void {
    this.projectIds.set(withAll(this.projectIds(), this.projectChoiceIds(), on));
  }

  /** Why the person can't be deleted, or '' if they can. */
  protected readonly deleteBlocked = computed(() => {
    const row = this.editing();
    if (row?.self) return this.t('masterData.people.cantDeleteSelf');
    if (row?.user.id === ORIGINAL_ADMIN_ID) return this.t('masterData.people.adminKept');
    if (row?.hasHistory) return this.t('masterData.people.cantDelete');
    return '';
  });

  protected startAdding(): void {
    this.open(null);
  }

  /** The Edit button on an item's own page opens its form here (`?edit=<id>`). */
  private readonly linkedEdit = editFromLink(
    () => this.rows(),
    (row) => row.user.id,
    (row) => this.startEditing(row),
  );

  protected startEditing(row: PersonRow): void {
    this.open(row);
  }

  protected setRole(value: string): void {
    if (!this.roleChoices().some((role) => role.id === value)) return;
    this.role.set(value);
    this.check.edited('role');
  }

  /** A role's name in the current language. */
  protected roleName(role: User | RoleId): string {
    return this.store.roleName(role);
  }

  /** The list in one section per role, in the order of `rows()`. */
  protected readonly groups = computed(() => {
    const groups: { roleId: RoleId; name: string; rows: PersonRow[] }[] = [];
    for (const row of this.rows()) {
      const last = groups.at(-1);
      if (last?.roleId === row.user.role) last.rows.push(row);
      else groups.push({ roleId: row.user.role, name: this.roleName(row.user), rows: [row] });
    }
    return groups;
  });

  /** "FleetEagleTrans and TokyoMarine" */
  /**
   * Saves the person. `addAnother` (only while adding) keeps the form open and empties it for the
   * next person, keeping the role chosen.
   */
  protected save(addAnother = false): Promise<void> {
    const row = this.editing();
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    return this.run(async () => {
      const input = {
        name: this.name(),
        email: this.email(),
        role: this.role(),
        phone: this.phone().trim(),
        joinedOn: this.joinedOn() || null,
        jobTitle: this.jobTitle().trim() || null,
      };
      if (row) {
        const teams = this.projectsEditable();
        const user = await this.store.updateUser(row.user.id, { ...input, active: this.active() });
        if (teams) await this.saveProjects(user.id);
        this.message.set(this.t('masterData.saved', { name: user.name }));
      } else {
        const user = await this.store.createUser(input);
        this.message.set(this.t('masterData.people.added', { name: user.name }));
        if (addAnother) {
          this.startNext(user.name);
          return;
        }
      }
      this.dialogOpen.set(false);
    });
  }

  /**
   * A new temporary password for the person being edited, shown once to pass on to them; they
   * choose their own when they next sign in.
   */
  protected resetPassword(): Promise<void> {
    const row = this.editing();
    if (
      !row ||
      !window.confirm(this.t('masterData.people.confirmReset', { name: row.user.name }))
    ) {
      return Promise.resolve();
    }
    return this.run(async () => {
      const password = await this.store.resetPassword(row.user.id);
      this.dialogOpen.set(false);
      this.reset.set({ name: row.user.name, password });
      this.copied.set(false);
      this.resetOpen.set(true);
    });
  }

  /** Copies the temporary password; where the clipboard is refused, it can still be selected. */
  protected async copyPassword(): Promise<void> {
    const reset = this.reset();
    if (!reset) return;
    try {
      await navigator.clipboard.writeText(reset.password);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  protected closeReset(): void {
    this.resetOpen.set(false);
    this.reset.set(null);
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
      await this.store.deleteUser(row.user.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.user.name }));
    });
  }

  /**
   * Puts the person on the ticked projects' teams and takes them off the unticked ones, one
   * project at a time, changing nothing else (a newly added member joins today).
   */
  private async saveProjects(userId: string): Promise<void> {
    const wanted = this.projectIds();
    const offered = new Set(this.projectChoices().map((project) => project.id));
    for (const project of this.store.projects()) {
      if (!offered.has(project.id)) continue;
      const on = wanted.has(project.id);
      if (on === project.memberIds.includes(userId)) continue;
      const memberJoinedOn = { ...project.memberJoinedOn };
      if (on) memberJoinedOn[userId] = todayKey();
      else delete memberJoinedOn[userId];
      await this.store.updateProject(project.id, {
        name: project.name,
        productId: project.productId,
        systemIds: project.systemIds,
        active: project.active,
        memberIds: on
          ? [...project.memberIds, userId]
          : project.memberIds.filter((id) => id !== userId),
        memberJoinedOn,
      });
    }
  }

  /**
   * For anyone but an Admin: Admin accounts, and people whose role manages tasks or master data,
   * are the Admins' to change.
   */
  private lockedFor(user: User): string {
    if (user.role === ADMIN_ROLE) return this.t('masterData.people.adminOnly');
    if (isPowerful(user.role, this.store.rolePermissions())) {
      return this.t('masterData.people.managersAdminOnly');
    }
    return '';
  }

  /** Empties the form for the next person, keeping the role, and puts the cursor in the name. */
  private startNext(addedName: string): void {
    this.name.set('');
    this.email.set('');
    this.phone.set('');
    this.joinedOn.set('');
    this.jobTitle.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: addedName }));
    setTimeout(() => this.nameBox()?.nativeElement.focus());
  }

  private open(row: PersonRow | null): void {
    this.editing.set(row);
    this.name.set(row?.user.name ?? '');
    this.email.set(row?.user.email ?? '');
    this.role.set(row?.user.role ?? this.defaultRole());
    this.phone.set(row?.user.phone ?? '');
    this.joinedOn.set(row?.user.joinedOn ?? '');
    this.jobTitle.set(row?.user.jobTitle ?? '');
    this.active.set(row?.user.active ?? true);
    this.projectIds.set(new Set(row?.projects.map((project) => project.id) ?? []));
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
      const pinned = this.check.refuseFrom(error, PERSON_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  /** A new person's role: Software Engineer when it can be given, otherwise the first one. */
  private defaultRole(): RoleId {
    const roles = this.roles();
    return roles.find((role) => role.id === 'engineer')?.id ?? roles[0]?.id ?? '';
  }

  protected projectNames(projects: readonly Project[]): string {
    return this.i18n.list(projects.map((project) => project.name));
  }
}
