import {
  Component,
  ElementRef,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { ADMIN_ROLE, Role } from '../../core/models';
import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  Permission,
  ROLE_NAME_MAX,
  RolePermissions,
  isLocked,
  validRoleName,
} from '../../core/permissions';
import { TaskStore } from '../../core/task-store';
import { FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { SelectAll, withAll } from '../../shared/select-all';

/** The API's refusals that are about one field of the role form, shown under it. */
const ROLE_FIELDS = {
  'role-name-invalid': 'name',
  'role-exists': 'name',
  'text-too-long': 'name',
} as const;

/** A column of the matrix: a role by its id. */
interface RoleColumn {
  id: string;
  label: string;
  /** The permissions "Select all" may tick in this column: every one that isn't locked. */
  open: readonly Permission[];
  /** How many people have the role. */
  people: number;
}

interface RoleRow {
  role: Role;
  /** The Admin role: fixed, with every permission. */
  admin: boolean;
  /** How many people have it (active or not): while anyone does, it can't be deleted. */
  people: number;
}

/**
 * Roles & permissions (see permissions.ts). The Admin (`rbac.manage`) adds, renames, archives and
 * deletes roles, and ticks what each one may open and do, the task workflow included; others see
 * it read-only. The Admin role and the Admin-only permissions are locked, so nobody is locked out.
 */
@Component({
  selector: 'app-roles-section',
  imports: [Modal, SelectAll],
  templateUrl: './roles-section.html',
})
export class RolesSection {
  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly groups = PERMISSION_GROUPS;

  protected readonly canEdit = computed(() => this.store.can('rbac.manage'));

  /** Every role, active first, in the roles list's order, with how many people have each. */
  protected readonly rows = computed<RoleRow[]>(() => {
    const users = this.store.users();
    return [...this.store.roles()]
      .sort((a, b) => Number(b.active) - Number(a.active))
      .map((role) => ({
        role,
        admin: role.id === ADMIN_ROLE,
        people: users.filter((user) => user.role === role.id).length,
      }));
  });

  /** The matrix's columns: the active roles, plus archived roles people still have. */
  protected readonly columns = computed<RoleColumn[]>(() =>
    this.rows()
      .filter((row) => row.role.active || row.people > 0)
      .map((row) => ({
        id: row.role.id,
        label: this.store.roleName(row.role.id),
        open: PERMISSIONS.filter((permission) => !isLocked(row.role.id, permission)),
        people: row.people,
      })),
  );

  /** The matrix as being edited; starts from (and resets to) the saved one. */
  protected readonly draft = linkedSignal<RolePermissions>(() =>
    copy(this.store.rolePermissions()),
  );
  protected readonly changed = computed(
    () => JSON.stringify(this.draft()) !== JSON.stringify(this.store.rolePermissions()),
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);

  // The role dialog
  /** The role being edited; null while adding one. */
  protected readonly editing = signal<RoleRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly nameAr = signal('');
  protected readonly archived = signal(false);
  protected readonly roleSaving = signal(false);
  protected readonly roleError = signal<string | null>(null);
  protected readonly nameLimit = ROLE_NAME_MAX;
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      name: this.nameProblem(this.name(), true),
      nameAr: this.nameProblem(this.nameAr(), false),
    })),
  );
  /** After "Save & add another": what was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('roleName');

  protected has(role: string, permission: Permission): boolean {
    return (this.draft()[role] ?? []).includes(permission);
  }

  protected locked(role: string, permission: Permission): boolean {
    return isLocked(role, permission);
  }

  protected label(permission: Permission): string {
    return this.t(`permissions.names.${permission}`);
  }

  protected hint(permission: Permission): string {
    return this.t(`permissions.hints.${permission}`);
  }

  protected groupLabel(key: (typeof PERMISSION_GROUPS)[number]['key']): string {
    return this.t(`permissions.groups.${key}`);
  }

  protected roleLabel(role: Role): string {
    return this.store.roleName(role.id);
  }

  /** Why the role can't be deleted: people have it. */
  protected cantDelete(row: RoleRow): string {
    return this.t('masterData.roles.cantDelete', {
      people: this.i18n.plural('masterData.roles.peopleCount', row.people),
    });
  }

  protected toggle(role: string, permission: Permission, on: boolean): void {
    this.message.set(null);
    this.draft.update((matrix) => {
      const current = matrix[role] ?? [];
      return {
        ...matrix,
        [role]: on
          ? [...current.filter((item) => item !== permission), permission]
          : current.filter((item) => item !== permission),
      };
    });
  }

  /**
   * "Select all" in a role's column: ticks (or clears) every permission that isn't locked, in the
   * draft, like ticking each box; Save sends the whole matrix once.
   */
  protected toggleColumn(column: RoleColumn, on: boolean): void {
    this.message.set(null);
    this.draft.update((matrix) => {
      const current = matrix[column.id] ?? [];
      const next = withAll(current, column.open, on);
      return {
        ...matrix,
        [column.id]: [
          ...current.filter((item) => next.has(item)),
          ...column.open.filter((item) => next.has(item) && !current.includes(item)),
        ],
      };
    });
  }

  protected reset(): void {
    this.draft.set(copy(this.store.rolePermissions()));
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      await this.store.updateRolePermissions(this.draft());
      this.message.set(this.t('permissions.saved'));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }

  protected startAdding(): void {
    this.open(null);
  }

  protected startEditing(row: RoleRow): void {
    this.open(row);
  }

  /** Asks before deleting a role nobody has. */
  protected startDeleting(row: RoleRow): void {
    this.editing.set(row);
    this.roleError.set(null);
    this.message.set(null);
    this.deleteOpen.set(true);
  }

  /**
   * Saves the role. `addAnother` (only while adding) keeps the form open, emptied for the next
   * role.
   */
  protected saveRole(addAnother = false): Promise<void> {
    const row = this.editing();
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    const input = {
      name: this.name().trim(),
      nameAr: this.nameAr().trim(),
    };
    return this.runRole(async () => {
      if (row) {
        const role = await this.store.updateRole(row.role.id, {
          ...input,
          active: !this.archived(),
        });
        this.message.set(this.t('masterData.saved', { name: role.name }));
      } else {
        const role = await this.store.createRole(input);
        this.message.set(this.t('masterData.roles.added', { name: role.name }));
        if (addAnother) {
          this.name.set('');
          this.nameAr.set('');
          this.check.reset();
          this.addedNext.set(this.t('validation.addedNext', { name: role.name }));
          setTimeout(() => this.nameBox()?.nativeElement.focus());
          return;
        }
      }
      this.dialogOpen.set(false);
    });
  }

  protected askToDelete(): void {
    this.roleError.set(null);
    this.dialogOpen.set(false);
    this.deleteOpen.set(true);
  }

  protected confirmDelete(): Promise<void> {
    const row = this.editing();
    if (!row) return Promise.resolve();
    return this.runRole(async () => {
      await this.store.deleteRole(row.role.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.role.name }));
    }, false);
  }

  /** The same rule as the API: 2 to 40 characters with a letter (the Arabic name is optional). */
  private nameProblem(value: string, required: boolean): string | null {
    const text = value.trim();
    if (!text) return required ? this.t('validation.required') : null;
    return validRoleName(text) ? null : this.t('errors.role-name-invalid');
  }

  private open(row: RoleRow | null): void {
    this.editing.set(row);
    this.name.set(row?.role.name ?? '');
    this.nameAr.set(row?.role.nameAr ?? '');
    this.archived.set(row ? !row.role.active : false);
    this.roleError.set(null);
    this.message.set(null);
    this.addedNext.set(null);
    this.check.reset();
    this.dialogOpen.set(true);
  }

  /** Runs a change; `pin` puts refusals about a field under it (the form's, not the delete's). */
  private async runRole(command: () => Promise<void>, pin = true): Promise<void> {
    this.roleSaving.set(true);
    this.roleError.set(null);
    try {
      await command();
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = pin && this.check.refuseFrom(error, ROLE_FIELDS, message);
      this.roleError.set(pinned ? null : message);
    } finally {
      this.roleSaving.set(false);
    }
  }
}

function copy(matrix: RolePermissions): RolePermissions {
  return JSON.parse(JSON.stringify(matrix)) as RolePermissions;
}
