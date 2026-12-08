import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { Role } from '../../core/models';
import { PERMISSION_GROUPS, Permission, RolePermissions, isLocked } from '../../core/permissions';
import { ROLES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';

/**
 * Roles & permissions: which role may open which page and use which feature (role-based access
 * control, see permissions.ts). The Admin changes it (`rbac.manage`); Managers see it. Locked
 * settings (the Admin's, and the Admin-only permissions) can't change, so nobody is locked out.
 * The task workflow itself stays with the roles, which the note at the bottom says.
 */
@Component({
  selector: 'app-roles-section',
  templateUrl: './roles-section.html',
})
export class RolesSection {
  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly groups = PERMISSION_GROUPS;
  protected readonly roles: readonly Role[] = ROLES;

  protected readonly canEdit = computed(() => this.store.can('rbac.manage'));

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

  protected has(role: Role, permission: Permission): boolean {
    return this.draft()[role].includes(permission);
  }

  protected locked(role: Role, permission: Permission): boolean {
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

  protected toggle(role: Role, permission: Permission, on: boolean): void {
    this.message.set(null);
    this.draft.update((matrix) => ({
      ...matrix,
      [role]: on
        ? [...matrix[role].filter((item) => item !== permission), permission]
        : matrix[role].filter((item) => item !== permission),
    }));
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
}

function copy(matrix: RolePermissions): RolePermissions {
  return JSON.parse(JSON.stringify(matrix)) as RolePermissions;
}
