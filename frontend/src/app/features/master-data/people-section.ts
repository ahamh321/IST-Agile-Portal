import { Component, computed, inject, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { Project, Role, User } from '../../core/models';
import { Session } from '../../core/session';
import { ROLES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { TEAM_ROLES, assignableRoles, isActive } from '../../core/task-workflow';
import { PROFILE_LIMITS } from '../../core/profile';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { JobTitleOptions } from '../../shared/job-title-options';
import { Modal } from '../../shared/modal';

interface PersonRow {
  user: User;
  /** Tasks they created or were given, in any status. */
  tasks: number;
  /** Assigned to them and not finished: they stay active until these are reassigned. */
  activeTasks: number;
  /** Anything in the task history refers to them: they can't be deleted or change role. */
  hasHistory: boolean;
  /** The projects whose team they're on; null for roles that aren't on teams. */
  projects: Project[] | null;
  self: boolean;
  /** Why the signed-in user can't edit them at all, or '' if they can. */
  locked: string;
}

/**
 * The people tab: add engineers and Tech Support (and, for the Admin, Managers), edit people,
 * deactivate those who leave (their names stay on their tasks), and delete people with no
 * history at all. Only the Admin changes Managers, and only the Admin edits the Admin account,
 * which can't be deactivated or deleted. The API enforces the same rules; the UI explains them.
 */
@Component({
  selector: 'app-people-section',
  imports: [Avatar, JobTitleOptions, Modal, RoleBadge],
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
  /** The roles the signed-in user can give: only the Admin makes Managers, nobody another Admin. */
  protected readonly roles = computed<Role[]>(() => {
    const me = this.me();
    return me ? assignableRoles(me) : [];
  });

  /** Active people first, in role order (Tech Support, Managers, engineers, the Admin). */
  protected readonly rows = computed<PersonRow[]>(() => {
    const tasks = this.store.tasks();
    const activity = this.store.activity();
    const me = this.me();
    return [...this.store.users()]
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role),
      )
      .map((user) => {
        const theirs = tasks.filter(
          (task) => task.createdById === user.id || task.assigneeId === user.id,
        );
        const inActivity = activity.some(
          (entry) =>
            entry.actorId === user.id ||
            entry.assigneeId === user.id ||
            entry.previousAssigneeId === user.id,
        );
        const self = user.id === me?.id;
        return {
          user,
          tasks: theirs.length,
          activeTasks: theirs.filter((task) => task.assigneeId === user.id && isActive(task))
            .length,
          hasHistory: theirs.length > 0 || inActivity,
          projects: TEAM_ROLES.includes(user.role) ? this.store.projectsOf(user.id) : null,
          self,
          locked: self || me?.role === 'admin' ? '' : this.lockedFor(user),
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
  protected readonly role = signal<Role>('engineer');
  /** Their position at the company (CTO, Software Engineer…): free text, with suggestions. */
  protected readonly jobTitle = signal('');
  protected readonly jobTitleLimit = PROFILE_LIMITS.jobTitle;
  protected readonly active = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);

  /** Your own account keeps its role, and the Admin account is always the Admin. */
  protected readonly fixedRole = computed(() => {
    const row = this.editing();
    return row !== null && (row.self || !this.roles().includes(row.user.role));
  });
  protected readonly roleLocked = computed(() => this.editing()?.hasHistory ?? false);
  protected readonly activeLocked = computed(() => {
    const row = this.editing();
    return row !== null && (row.self || (row.user.active && row.activeTasks > 0));
  });
  protected readonly activeHint = computed(() => {
    const row = this.editing();
    if (row?.self) return this.t('masterData.people.ownAccount');
    if (row?.user.active && row.activeTasks > 0) {
      return this.i18n.plural('masterData.people.activeTasks', row.activeTasks);
    }
    return this.t('masterData.people.activeHint');
  });
  /** Why the person can't be deleted, or '' if they can. */
  protected readonly deleteBlocked = computed(() => {
    const row = this.editing();
    if (row?.self) return this.t('masterData.people.cantDeleteSelf');
    if (row?.user.role === 'admin') return this.t('masterData.people.adminKept');
    if (row?.hasHistory) return this.t('masterData.people.cantDelete');
    return '';
  });

  protected startAdding(): void {
    this.open(null);
  }

  protected startEditing(row: PersonRow): void {
    this.open(row);
  }

  protected setRole(value: string): void {
    this.role.set(value as Role);
  }

  /** "FleetEagleTrans and TokyoMarine" */
  protected projectNames(projects: readonly Project[]): string {
    return this.i18n.list(projects.map((project) => project.name));
  }

  protected save(): Promise<void> {
    const row = this.editing();
    return this.run(async () => {
      const input = {
        name: this.name(),
        email: this.email(),
        role: this.role(),
        jobTitle: this.jobTitle().trim() || null,
      };
      if (row) {
        const user = await this.store.updateUser(row.user.id, { ...input, active: this.active() });
        this.message.set(this.t('masterData.saved', { name: user.name }));
      } else {
        const user = await this.store.createUser(input);
        this.message.set(this.t('masterData.people.added', { name: user.name }));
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
      this.message.set(
        this.t('masterData.people.passwordReset', { name: row.user.name, password }),
      );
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
      await this.store.deleteUser(row.user.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.user.name }));
    });
  }

  /** For a Manager: the Admin account and the other Managers are the Admin's to change. */
  private lockedFor(user: User): string {
    if (user.role === 'admin') return this.t('masterData.people.adminOnly');
    if (user.role === 'manager') return this.t('masterData.people.managersAdminOnly');
    return '';
  }

  private open(row: PersonRow | null): void {
    this.editing.set(row);
    this.name.set(row?.user.name ?? '');
    this.email.set(row?.user.email ?? '');
    this.role.set(row?.user.role ?? 'engineer');
    this.jobTitle.set(row?.user.jobTitle ?? '');
    this.active.set(row?.user.active ?? true);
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
