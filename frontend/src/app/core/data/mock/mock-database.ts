import { InjectionToken, inject } from '@angular/core';
import { DataScope, dataScope } from '../../data-scope';
import { DEMO_DATA } from '../../demo-mode';
import { ErrorCode } from '../../i18n/translations-en';
import {
  PermissionAuditEntry,
  PermissionOverride,
  Project,
  Task,
  TaskActivity,
  User,
} from '../../models';
import {
  Permission,
  builtInRoles,
  cleanRolePermissions,
  PermissionOverrides,
  effectivePermissions,
  hasPermission,
} from '../../permissions';
import { Session } from '../../session';
import { taskNumber } from '../../task-filters';
import { canSee } from '../../task-workflow';
import {
  withActivityDefaults,
  withClientDefaults,
  withProjectDefaults,
  withRequirementPriority,
  withSettingsDefaults,
  withTaskDefaults,
  withUserDefaults,
} from '../defaults';
import { PortalApiError, PortalData } from '../portal-api';
import { DEFAULT_PROJECT_PHASES, DEMO_PASSWORD, createStartingData } from '../seed-data';

/** Simulated network delay, so loading and saving states show in the demo. Specs set it to 0. */
export const MOCK_LATENCY_MS = new InjectionToken<number>('MOCK_LATENCY_MS', {
  factory: () => 150,
});

/** Bump the version whenever the seed data changes, so browsers pick up the new demo data. */
export const DEMO_DATA_STORAGE_KEY = 'ist-agile-portal.data.v18';

/**
 * Where the published build keeps its data, apart from the demo's, so a new demo doesn't wipe it.
 * Newer fields are filled in when it's read (see defaults.ts), so a new version of the app keeps
 * what people entered. Bump it only when that can't work: it wipes the published site's data.
 */
export const PUBLISHED_DATA_STORAGE_KEY = 'ist-agile-portal.published.v2';

/** A deleted task, kept for a few minutes so its deleter can undo (see restoreTask). */
export interface TrashEntry {
  task: Task;
  activity: TaskActivity[];
  /** Its attachments' contents: attachment id → data URL. */
  files: Record<string, string>;
  deletedById: string;
  deletedAt: string;
}

/**
 * A session the "server" opened at sign-in, found by its token. The acting user of every request
 * comes from here (see MockDatabase.actor), never from what the browser says about itself.
 */
export interface SessionRecord {
  userId: string;
  /** ISO date-time. A session ends SESSION_MAX_MS after it began, however active it is. */
  createdAt: string;
}

/** The longest a session lasts: 7 days. (Idle sessions end sooner, see IDLE_TIMEOUT_MS.) */
export const SESSION_MAX_MS = 7 * 24 * 60 * 60_000;

/** Failed sign-ins for one email, to slow down password guessing. */
export interface LoginAttempts {
  failures: number;
  /** ISO date-time until which this email can't sign in; null when not locked. */
  lockedUntil: string | null;
}

/**
 * What the "server" stores: the portal data (with everyone's notifications) plus what never
 * leaves the mock backend: password hashes, file contents, the trash and failed sign-ins.
 */
export interface StoredData extends PortalData {
  /** userId → password hash (see passwords.ts; older data may hold the password itself). */
  passwords: Record<string, string>;
  /** attachment id → its content, as a data URL. */
  files: Record<string, string>;
  trash: TrashEntry[];
  /** lower-case email → its failed sign-ins. */
  loginAttempts: Record<string, LoginAttempts>;
  /** The highest task number given so far, so a deleted task's number is never given again. */
  lastTaskNumber: number;
  /** token → the open session. */
  sessions: Record<string, SessionRecord>;
  /**
   * Everyone's individual permissions (the backend's UserPermissionOverrides). Only the Admin
   * reads them (MasterDataApi.userAccess); everyone else sees only User.permissions.
   */
  permissionOverrides: PermissionOverride[];
  /** Every change to them, oldest first (the backend's PermissionAuditLog). */
  permissionAudit: PermissionAuditEntry[];
}

/**
 * The mock backend's storage and request context, shared by its domain handlers (mock-*.ts):
 * the stored data and saving it, ids, the simulated latency, and the acting user.
 *
 * Create it in an injection context: it reads the Session, the latency and DEMO_DATA.
 */
export class MockDatabase {
  private readonly session = inject(Session);
  private readonly latency = inject(MOCK_LATENCY_MS);
  /** The local copy's demo data; null in the published build, which starts with master data. */
  private readonly demoData = inject(DEMO_DATA);
  private readonly storageKey = this.demoData ? DEMO_DATA_STORAGE_KEY : PUBLISHED_DATA_STORAGE_KEY;
  /** The local copy (with demo data and its testing shortcuts), not the published build. */
  readonly demoMode = this.demoData !== null;
  private readonly listeners = new Set<() => void>();
  private sequence = 0;

  /** Everything stored. Always read it from here: `reset()` and other tabs replace it. */
  data: StoredData = readStoredData(this.storageKey) ?? this.seed();

  constructor() {
    // Another tab saved: take its data, so this tab doesn't overwrite it with older data.
    globalThis.addEventListener?.('storage', (event: StorageEvent) => {
      if (event.key !== this.storageKey || event.newValue === null) return;
      const fresh = parseStoredData(event.newValue);
      if (!fresh) return;
      this.data = fresh;
      for (const listener of this.listeners) listener();
    });
  }

  /** Waits for the simulated network delay. */
  delay(): Promise<void> {
    if (this.latency <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, this.latency));
  }

  newId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${(this.sequence++).toString(36)}`;
  }

  /** The next task id (IST-1038…). Numbers of deleted tasks are never given again. */
  nextTaskId(): string {
    const highest = Math.max(
      1000,
      this.data.lastTaskNumber,
      ...this.data.tasks.map((task) => taskNumber(task.id)),
      ...this.data.trash.map((entry) => taskNumber(entry.task.id)),
    );
    this.data.lastTaskNumber = highest + 1;
    return `IST-${highest + 1}`;
  }

  /** Calls `listener` when another tab changes the data; returns how to stop. */
  onExternalChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts again from fresh data. Open sessions of people who are still there stay open. */
  reset(): void {
    const sessions = this.data.sessions;
    this.data = this.seed();
    for (const [token, record] of Object.entries(sessions)) {
      if (this.data.users.some((user) => user.id === record.userId)) {
        this.data.sessions[token] = record;
      }
    }
    this.persist();
  }

  /**
   * Opens a session for `userId` and returns its token: 32 random bytes, so it can't be guessed.
   * Saved with the caller's next `persist()`.
   */
  openSession(userId: string): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const now = Date.now();
    // Expired sessions are cleared out on the way.
    for (const [key, record] of Object.entries(this.data.sessions)) {
      if (now - Date.parse(record.createdAt) > SESSION_MAX_MS) delete this.data.sessions[key];
    }
    this.data.sessions[token] = { userId, createdAt: new Date(now).toISOString() };
    return token;
  }

  /**
   * A copy of the signed-in user's own account for them: whether they have individual
   * permissions is for the people who manage them (see User.hasOverrides).
   */
  ownAccount(user: User): User {
    return { ...clone(user), hasOverrides: false };
  }

  /** Ends the current request's session (signing out). */
  closeCurrentSession(): void {
    const token = this.session.token();
    if (token && Object.hasOwn(this.data.sessions, token)) delete this.data.sessions[token];
  }

  /**
   * Ends every session of `userId` (after a password change or reset, or when they're
   * deactivated or deleted), except `keepToken`'s.
   */
  closeSessions(userId: string, keepToken: string | null = null): void {
    for (const [token, record] of Object.entries(this.data.sessions)) {
      if (record.userId === userId && token !== keepToken) delete this.data.sessions[token];
    }
  }

  /** The current request's session token (the Session's), if any. */
  currentToken(): string | null {
    return this.session.token();
  }

  /**
   * Saves everything. When the browser's storage is full, the change is undone (the data goes
   * back to what was last saved) and the caller gets `storage-full`, instead of a change that
   * seems saved and is gone after a reload.
   */
  persist(): void {
    if (writeStoredData(this.storageKey, this.data) !== 'full') return;
    this.data = readStoredData(this.storageKey) ?? this.data;
    throw new PortalApiError('storage-full');
  }

  /** Writes everything and returns a copy of `item`, so callers can't change stored data. */
  saved<T>(item: T): T {
    this.persist();
    return clone(item);
  }

  /**
   * The signed-in user, as the "server" knows them: found through the session token, never the
   * user the browser stored next to it. Null without a valid, unexpired session.
   */
  signedIn(): User | null {
    const token = this.session.token();
    if (!token || !Object.hasOwn(this.data.sessions, token)) return null;
    const record = this.data.sessions[token];
    if (Date.now() - Date.parse(record.createdAt) > SESSION_MAX_MS) return null;
    // A token with someone else's user stored beside it has been tampered with.
    if (record.userId !== this.session.currentUser()?.id) return null;
    return this.data.users.find((user) => user.id === record.userId) ?? null;
  }

  /** The signed-in user (see signedIn). A deactivated account can't do anything. */
  actor(): User {
    const user = this.signedIn();
    if (!user || !user.active) throw new PortalApiError('sign-in-required');
    return user;
  }

  /**
   * The acting user, who must have `permission` under the stored role-permission matrix (see
   * permissions.ts). Refused with `code` (`permission-denied` unless the caller has its own).
   */
  requirePermission(permission: Permission, code: ErrorCode = 'permission-denied'): User {
    const actor = this.actor();
    if (!this.may(actor, permission)) throw new PortalApiError(code);
    return actor;
  }

  /** Whether `user` has `permission` (User.permissions, kept fresh by refreshPermissions). */
  may(user: User, permission: Permission): boolean {
    return hasPermission(user, permission);
  }

  /**
   * Gives every stored user their effective permissions (their role under the stored matrix, with
   * their individual settings), as the server does on every user it returns. Call it after
   * anything changes roles, people's roles, the matrix or individual permissions; reading data
   * always goes through it (normalize).
   */
  refreshPermissions(): void {
    refreshPermissions(this.data);
  }

  projectOf(item: { projectId: string | null }): Project | undefined {
    return this.data.projects.find((project) => project.id === item.projectId);
  }

  /**
   * The id of an existing project, archived or not, that the acting user sees (their data scope):
   * any other project is "not found".
   */
  requireProjectId(projectId: string): string {
    const project = this.data.projects.find((item) => item.id === projectId);
    if (!project || !this.sees('projectIds', project.id)) {
      throw new PortalApiError('project-not-found');
    }
    return project.id;
  }

  /** What `viewer` sees of the data (data-scope.ts): the server's filter for loadAll and lookups. */
  scopeOf(viewer: User): DataScope {
    const data = this.data;
    return dataScope(viewer, {
      ...data,
      tasks: data.tasks.filter((task) => canSee(task, viewer, this.projectOf(task))),
      notifications: data.notifications.filter((item) => item.userId === viewer.id),
    });
  }

  /**
   * Whether the acting user's data scope includes `id` in `list`. Records outside it are
   * "not found" to them, exactly like records that don't exist.
   */
  sees(list: Exclude<keyof DataScope, 'all'>, id: string): boolean {
    const scope = this.scopeOf(this.actor());
    return scope.all || scope[list].has(id);
  }

  /** Fresh data, saved: the demo data, or (published build) the people and master data only. */
  private seed(): StoredData {
    const start = this.demoData?.() ?? createStartingData();
    const data = normalize({
      ...start,
      passwords: Object.fromEntries(start.users.map((user) => [user.id, DEMO_PASSWORD])),
      files: {},
      trash: [],
      loginAttempts: {},
      lastTaskNumber: 0,
      sessions: {},
      permissionOverrides: [],
      permissionAudit: [],
    });
    writeStoredData(this.storageKey, data);
    return data;
  }
}

/** A deep copy, so callers can't change the stored data by accident. */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readStoredData(key: string): StoredData | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parseStoredData(raw) : null;
  } catch {
    return null;
  }
}

/** Stored data, with whatever newer versions added filled in; null when it isn't usable. */
function parseStoredData(raw: string): StoredData | null {
  try {
    const data = JSON.parse(raw) as Partial<StoredData>;
    const lists = [
      data.users,
      data.products,
      data.projects,
      data.clients,
      data.taskTypes,
      data.priorities,
      data.tasks,
      data.activity,
      data.notifications,
    ];
    const isObject = (value: unknown) => typeof value === 'object' && value !== null;
    const complete =
      lists.every((list) => Array.isArray(list)) &&
      isObject(data.settings) &&
      isObject(data.passwords);
    return complete ? normalize(data as StoredData) : null;
  } catch {
    return null;
  }
}

/** Fills in what older data lacks (see defaults.ts). */
function normalize(data: StoredData): StoredData {
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);
  const settings = withSettingsDefaults(data.settings);
  const passwords = data.passwords;
  const roles = Array.isArray(data.roles) && data.roles.length > 0 ? data.roles : builtInRoles();
  const normalized: StoredData = {
    ...data,
    // Someone still on the shared starting password has to choose their own.
    users: data.users.map((user) =>
      withUserDefaults({
        ...user,
        mustChangePassword: user.mustChangePassword ?? passwords[user.id] === DEMO_PASSWORD,
      }),
    ),
    projects: data.projects.map(withProjectDefaults),
    clients: data.clients.map(withClientDefaults),
    projectLookups: list(data.projectLookups),
    // Data from before roles could be defined has the built-in ones.
    roles,
    settings,
    phases:
      Array.isArray(data.phases) && data.phases.length > 0
        ? data.phases
        : [...DEFAULT_PROJECT_PHASES],
    tasks: data.tasks.map(withTaskDefaults),
    activity: data.activity.map(withActivityDefaults),
    sops: list(data.sops),
    meetings: list(data.meetings),
    requirements: list(data.requirements).map((requirement) =>
      withRequirementPriority(requirement, data.priorities, settings.defaultPriorityId),
    ),
    delays: list(data.delays),
    sprints: list(data.sprints),
    dailyUpdates: list(data.dailyUpdates),
    // Data from before permissions could be edited gets the defaults (what it did then).
    rolePermissions: cleanRolePermissions(
      data.rolePermissions ?? {},
      roles.map((role) => role.id),
    ),
    files: isRecord(data.files) ? data.files : {},
    trash: list(data.trash).map((entry) => ({
      ...entry,
      task: withTaskDefaults(entry.task),
      activity: list(entry.activity).map(withActivityDefaults),
    })),
    loginAttempts: isRecord(data.loginAttempts) ? data.loginAttempts : {},
    lastTaskNumber: typeof data.lastTaskNumber === 'number' ? data.lastTaskNumber : 0,
    sessions: isRecord(data.sessions) ? data.sessions : {},
    // Data from before individual permissions has none.
    permissionOverrides: list(data.permissionOverrides),
    permissionAudit: list(data.permissionAudit),
  };
  refreshPermissions(normalized);
  return normalized;
}

/** See MockDatabase.refreshPermissions. */
function refreshPermissions(data: StoredData): void {
  for (const user of data.users) {
    const overrides = overridesOf(data, user.id);
    user.permissions = effectivePermissions(user.role, data.rolePermissions, overrides);
    user.hasOverrides = Object.keys(overrides).length > 0;
  }
}

/** A person's individual settings, by permission. */
export function overridesOf(data: StoredData, userId: string): PermissionOverrides {
  const overrides: PermissionOverrides = {};
  for (const item of data.permissionOverrides) {
    if (item.userId === userId) overrides[item.permission] = item.effect;
  }
  return overrides;
}

function isRecord<T>(value: Record<string, T> | undefined): value is Record<string, T> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Saves `data`. 'full': the storage has no room left. 'unavailable': the browser doesn't allow
 * storage (e.g. some private modes), so changes last until the page is reloaded.
 */
function writeStoredData(key: string, data: StoredData): 'saved' | 'full' | 'unavailable' {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return 'saved';
  } catch (error) {
    const quota =
      error instanceof DOMException &&
      (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return quota ? 'full' : 'unavailable';
  }
}
