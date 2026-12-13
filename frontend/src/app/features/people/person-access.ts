import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { User, UserAccess } from '../../core/models';
import {
  PERMISSION_GROUPS,
  PERMISSION_STATES,
  Permission,
  PermissionOverrides,
  PermissionSource,
  PermissionState,
  canOverride,
} from '../../core/permissions';
import { TaskStore } from '../../core/task-store';
import { debounced } from '../../shared/debounce';
import { Modal } from '../../shared/modal';

/** One permission's row: what the role gives, the individual setting and the result. */
interface AccessRow {
  permission: Permission;
  label: string;
  hint: string;
  roleHas: boolean;
  state: PermissionState;
  source: PermissionSource;
  allowed: boolean;
  /** Can't be set individually (see canOverride): shown, but not changeable. */
  locked: boolean;
}

const SOURCES: readonly PermissionSource[] = ['role', 'allowed', 'denied', 'none'];

/**
 * A person's access, for the Admin (rbac.manage) on the person page: every permission, grouped as
 * in Roles & permissions, with the role's default, an Inherit / Allow / Deny setting (each change
 * saved at once, with the optional reason) and the effective result with its source; a reset to
 * the role's defaults; and the history of the settings.
 */
@Component({
  selector: 'app-person-access',
  imports: [Modal],
  templateUrl: './person-access.html',
})
export class PersonAccess {
  readonly user = input.required<User>();

  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly states = PERMISSION_STATES;
  protected readonly sources = SOURCES;
  protected readonly reasonLimit = TEXT_LIMITS.accessReason;
  protected readonly searchLimit = TEXT_LIMITS.search;

  private readonly userId = computed(() => this.user().id);
  protected readonly access = signal<UserAccess | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** The permission being saved, or 'reset'. */
  protected readonly saving = signal<Permission | 'reset' | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  protected readonly reason = signal('');

  // Filters
  protected readonly search = signal('');
  protected readonly searchSoon = debounced((value: string) => this.search.set(value));
  protected readonly onlyCustomized = signal(false);
  protected readonly source = signal<PermissionSource | 'all'>('all');

  // "Reset all to role defaults"
  protected readonly resetOpen = signal(false);
  protected readonly resetReason = signal('');

  private readonly overrides = computed<PermissionOverrides>(() => {
    const overrides: PermissionOverrides = {};
    for (const item of this.access()?.overrides ?? []) overrides[item.permission] = item.effect;
    return overrides;
  });
  protected readonly customizedCount = computed(() => this.access()?.overrides.length ?? 0);

  /** Every permission with its access, before the filters. */
  private readonly allRows = computed(() => {
    const access = this.access();
    if (!access) return [];
    const role = access.user.role;
    const defaults = new Set(access.roleDefaults);
    const overrides = this.overrides();
    return PERMISSION_GROUPS.map((group) => ({
      key: group.key,
      label: this.t(`permissions.groups.${group.key}`),
      rows: group.permissions.map((permission): AccessRow => {
        const locked = !canOverride(role, permission);
        const state: PermissionState = locked ? 'inherit' : (overrides[permission] ?? 'inherit');
        const roleHas = defaults.has(permission);
        // Deny wins, then allow, then the role (permissionSource in permissions.ts).
        const source: PermissionSource =
          state === 'deny' ? 'denied' : state === 'allow' ? 'allowed' : roleHas ? 'role' : 'none';
        return {
          permission,
          label: this.label(permission),
          hint: this.t(`permissions.hints.${permission}`),
          roleHas,
          state,
          source,
          allowed: source === 'role' || source === 'allowed',
          locked,
        };
      }),
    }));
  });

  /** The groups and rows the filters leave. */
  protected readonly groups = computed(() => {
    const query = this.search().trim().toLowerCase();
    const only = this.onlyCustomized();
    const source = this.source();
    return this.allRows()
      .map((group) => ({
        ...group,
        rows: group.rows.filter(
          (row) =>
            (!only || row.state !== 'inherit') &&
            (source === 'all' || row.source === source) &&
            (!query ||
              row.label.toLowerCase().includes(query) ||
              row.hint.toLowerCase().includes(query) ||
              row.permission.toLowerCase().includes(query)),
        ),
      }))
      .filter((group) => group.rows.length > 0);
  });

  /** The settings' history, newest first, as sentences. */
  protected readonly history = computed(() =>
    (this.access()?.audit ?? []).map((entry) => ({
      id: entry.id,
      text: this.t('access.historyEntry', {
        actor: this.store.user(entry.changedById)?.name ?? '—',
        permission: this.label(entry.permission),
        from: this.t(`access.states.${entry.previousState}`),
        to: this.t(`access.states.${entry.newState}`),
      }),
      reason: entry.reason,
      at: this.i18n.date(entry.at, 'dateTime'),
    })),
  );

  constructor() {
    // Load again only when the person changes (the store hands out new user objects on each load).
    effect(() => {
      const id = this.userId();
      untracked(() => void this.fetch(id));
    });
  }

  protected label(permission: Permission): string {
    return this.t(`permissions.names.${permission}`);
  }

  protected sourceLabel(source: PermissionSource): string {
    return this.t(`access.sources.${source}`);
  }

  protected stateLabel(state: PermissionState): string {
    return this.t(`access.states.${state}`);
  }

  protected setSource(value: string): void {
    this.source.set(
      SOURCES.includes(value as PermissionSource) ? (value as PermissionSource) : 'all',
    );
  }

  /** Saves one setting at once, with the reason typed above the list (if any). */
  protected async set(row: AccessRow, state: PermissionState): Promise<void> {
    if (row.locked || state === row.state || this.saving()) return;
    this.saving.set(row.permission);
    this.error.set(null);
    this.message.set(null);
    try {
      const access = await this.store.setPermissionOverride(this.userId(), {
        permission: row.permission,
        state,
        reason: this.reason().trim() || null,
      });
      this.access.set(access);
      this.message.set(
        this.t('access.saved', { permission: row.label, state: this.stateLabel(state) }),
      );
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(null);
    }
  }

  protected startReset(): void {
    this.resetReason.set(this.reason());
    this.error.set(null);
    this.resetOpen.set(true);
  }

  protected async reset(): Promise<void> {
    if (this.saving()) return;
    this.saving.set('reset');
    this.error.set(null);
    this.message.set(null);
    try {
      const access = await this.store.resetPermissionOverrides(
        this.userId(),
        this.resetReason().trim() || null,
      );
      this.access.set(access);
      this.resetOpen.set(false);
      this.message.set(this.t('access.resetDone', { name: access.user.name }));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(null);
    }
  }

  private async fetch(userId: string): Promise<void> {
    this.access.set(null);
    this.loadError.set(null);
    try {
      const access = await this.store.userAccess(userId);
      if (this.userId() === userId) this.access.set(access);
    } catch (error) {
      this.loadError.set(this.i18n.error(error));
    }
  }
}
