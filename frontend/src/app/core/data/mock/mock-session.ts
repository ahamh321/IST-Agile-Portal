import { DataScope } from '../../data-scope';
import { byNewestDay } from '../../daily-updates';
import { addDays, toDateKey } from '../../dates';
import { User } from '../../models';
import { dueReminders } from '../../notifications';
import { hasPermission } from '../../permissions';
import {
  hashPassword,
  needsRehash,
  passwordProblem,
  temporaryPassword,
  verifyPassword,
} from '../../passwords';
import { canSee } from '../../task-workflow';
import { contentMatchesType, dataUrlBytes } from '../../attachments';
import { TEXT_LIMITS } from '../../limits';
import {
  PHONE,
  PROFILE_LIMITS,
  PROFILE_PICTURE_MAX_BYTES,
  PROFILE_PICTURE_TYPES,
} from '../../profile';
import {
  NotificationApi,
  PortalApiError,
  PortalData,
  ProfileInput,
  SessionApi,
  SignedIn,
} from '../portal-api';
import { LoginAttempts, MockDatabase, clone } from './mock-database';
import { SYSTEM_ACTOR, notify } from './notifier';
import { emailShape, optionalJobTitle, optionalText, requireText } from './validation';

/** After this many wrong passwords in a row, the email is locked for LOCK_MS. */
export const MAX_FAILED_SIGN_INS = 5;
/** 5 minutes. */
export const LOCK_MS = 5 * 60_000;

/** Signing in, passwords, what each user may load, and their notifications. */
export class MockSession implements SessionApi, NotificationApi {
  /**
   * A hash no password matches, checked when the email has no account, so a wrong email takes as
   * long as a wrong password and the timing doesn't tell which emails exist.
   */
  private decoy: Promise<string> | null = null;

  constructor(private readonly db: MockDatabase) {}

  /**
   * Checks the password against its stored hash. Wrong passwords count against the email, and
   * the same error is given whether or not the email exists, so it can't be used to find accounts.
   */
  async signIn(email: string, password: string): Promise<SignedIn> {
    await this.db.delay();
    const wanted = email.trim().toLowerCase();
    if (this.isLocked(wanted)) throw new PortalApiError('too-many-attempts');
    const user = this.db.data.users.find((candidate) => candidate.email.toLowerCase() === wanted);
    const stored = user ? this.db.data.passwords[user.id] : undefined;
    // Always one hash check, whether or not the account exists (see `decoy`).
    this.decoy ??= hashPassword(temporaryPassword());
    const valid = await verifyPassword(password, stored ?? (await this.decoy));
    if (!user || !stored || !valid) {
      this.recordFailure(wanted);
      throw new PortalApiError('invalid-credentials');
    }
    if (!user.active) throw new PortalApiError('account-inactive');
    delete this.db.data.loginAttempts[wanted];
    // Data from before hashing (or hashed more cheaply) gets a current hash from now on.
    if (needsRehash(stored)) this.db.data.passwords[user.id] = await hashPassword(password);
    const token = this.db.openSession(user.id);
    this.db.persist();
    return { user: this.db.ownAccount(user), token };
  }

  async switchUser(userId: string): Promise<SignedIn> {
    await this.db.delay();
    // A testing shortcut of the local copy: the published build never signs in without a password.
    if (!this.db.demoMode) throw new PortalApiError('not-allowed');
    const user = this.db.data.users.find(
      (candidate) => candidate.id === userId && candidate.active,
    );
    if (!user) throw new PortalApiError('user-not-found');
    this.db.closeCurrentSession();
    const token = this.db.openSession(user.id);
    this.db.persist();
    return { user: this.db.ownAccount(user), token };
  }

  async demoAccounts(): Promise<User[]> {
    await this.db.delay();
    if (!this.db.demoMode) throw new PortalApiError('not-allowed');
    this.db.actor();
    return clone(this.db.data.users.filter((user) => user.active));
  }

  async signOut(): Promise<void> {
    await this.db.delay();
    this.db.closeCurrentSession();
    this.db.persist();
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<User> {
    await this.db.delay();
    const actor = this.db.actor();
    // Guessing the current password counts against the account, as at sign-in.
    const email = actor.email.toLowerCase();
    if (this.isLocked(email)) throw new PortalApiError('too-many-attempts');
    const stored = this.db.data.passwords[actor.id];
    if (!stored || !(await verifyPassword(currentPassword, stored))) {
      this.recordFailure(email);
      throw new PortalApiError('password-wrong');
    }
    delete this.db.data.loginAttempts[email];
    const problem = passwordProblem(newPassword);
    if (problem) throw new PortalApiError(problem);
    if (newPassword === currentPassword) throw new PortalApiError('password-same');
    this.db.data.passwords[actor.id] = await hashPassword(newPassword);
    actor.mustChangePassword = false;
    // Anyone else signed in as them (with the old password) is signed out; this session stays.
    this.db.closeSessions(actor.id, this.db.currentToken());
    return this.db.ownAccount(this.db.saved(actor));
  }

  /** People edit their own name and profile; email and role stay with the Managers. */
  async updateProfile(input: ProfileInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.actor();
    const phone = optionalText(input.phone, TEXT_LIMITS.title);
    if (phone && !PHONE.test(phone)) throw new PortalApiError('phone-invalid');
    // A second email to reach them: a real address, not their sign-in one.
    let secondaryEmail = actor.secondaryEmail;
    if (input.secondaryEmail !== undefined) {
      secondaryEmail = input.secondaryEmail?.trim()
        ? emailShape(input.secondaryEmail, 'secondary-email-invalid', true)
        : null;
      if (secondaryEmail && secondaryEmail.toLowerCase() === actor.email.toLowerCase()) {
        throw new PortalApiError('secondary-email-invalid');
      }
    }
    Object.assign(actor, {
      secondaryEmail,
      name: requireText(input.name, 'name-required', PROFILE_LIMITS.name),
      phone,
      jobTitle: optionalJobTitle(input.jobTitle),
      bio: optionalText(input.bio, PROFILE_LIMITS.bio),
    });
    return this.db.ownAccount(this.db.saved(actor));
  }

  /**
   * The signed-in user's picture: a PNG, JPEG, WebP or GIF data URL of at most
   * PROFILE_PICTURE_MAX_BYTES (the page shrinks pictures before sending them). Null removes it.
   */
  async setProfilePicture(dataUrl: string | null): Promise<User> {
    await this.db.delay();
    const actor = this.db.actor();
    if (dataUrl !== null) {
      const type = /^data:([a-z/+.-]+);base64,/.exec(dataUrl)?.[1] ?? '';
      const size = PROFILE_PICTURE_TYPES.includes(type) ? dataUrlBytes(dataUrl, type) : null;
      if (size === null) throw new PortalApiError('picture-type');
      if (size > PROFILE_PICTURE_MAX_BYTES) throw new PortalApiError('picture-too-large');
      // The content's first bytes must be that kind of picture too, not just its label.
      if (!contentMatchesType(dataUrl, type)) throw new PortalApiError('picture-type');
    }
    actor.avatar = dataUrl;
    return this.db.ownAccount(this.db.saved(actor));
  }

  async loadAll(): Promise<PortalData> {
    await this.db.delay();
    this.sendDueReminders();
    return this.visibleData();
  }

  async resetDemoData(): Promise<PortalData> {
    await this.db.delay();
    this.db.reset();
    return this.visibleData();
  }

  onExternalChange(listener: () => void): () => void {
    return this.db.onExternalChange(listener);
  }

  async markNotificationsRead(ids: readonly string[] | 'all'): Promise<void> {
    await this.db.delay();
    const actor = this.db.actor();
    const now = new Date().toISOString();
    for (const notification of this.db.data.notifications) {
      const wanted = ids === 'all' || ids.includes(notification.id);
      if (notification.userId === actor.id && wanted && !notification.readAt) {
        notification.readAt = now;
      }
    }
    this.db.persist();
  }

  /**
   * The failed sign-ins recorded for `email`. The email is whatever was typed, so only the map's
   * own entries count: "__proto__" or "constructor" must not reach Object.prototype.
   */
  private attemptsFor(email: string): LoginAttempts | undefined {
    const all = this.db.data.loginAttempts;
    return Object.hasOwn(all, email) ? all[email] : undefined;
  }

  private isLocked(email: string): boolean {
    const lockedUntil = this.attemptsFor(email)?.lockedUntil;
    return !!lockedUntil && Date.parse(lockedUntil) > Date.now();
  }

  /** Counts a wrong password; the MAX_FAILED_SIGN_INS-th locks the email for a while. */
  private recordFailure(email: string): void {
    const attempts: LoginAttempts = { failures: 0, lockedUntil: null, ...this.attemptsFor(email) };
    attempts.failures += 1;
    if (attempts.failures >= MAX_FAILED_SIGN_INS) {
      attempts.failures = 0;
      attempts.lockedUntil = new Date(Date.now() + LOCK_MS).toISOString();
    }
    // Defined, not assigned: assigning to "__proto__" would replace the map's prototype.
    Object.defineProperty(this.db.data.loginAttempts, email, {
      value: attempts,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    this.db.persist();
  }

  /**
   * The signed-in user's reminders for their tasks due today or tomorrow, or overdue: once per
   * task and due date. A server would send these on a schedule; the prototype does it on load.
   */
  private sendDueReminders(): void {
    const user = this.db.signedIn();
    if (!user) return;
    const now = new Date();
    const notifications = this.db.data.notifications;
    const reminders = dueReminders(
      this.db.data.tasks,
      user,
      toDateKey(now),
      toDateKey(addDays(now, 1)),
      (type, taskId, dueDate) =>
        notifications.some(
          (item) =>
            item.userId === user.id &&
            item.type === type &&
            item.subjectId === taskId &&
            item.text === dueDate,
        ),
    );
    if (reminders.length === 0) return;
    for (const { task, draft } of reminders) {
      notify(this.db, [draft], { subject: 'task', id: task.id, title: task.title }, SYSTEM_ACTOR);
    }
    this.db.persist();
  }

  /**
   * What the signed-in user may see: their data scope (data-scope.ts: everything for people who
   * manage tasks, otherwise what is related to them, archived and deactivated entries included,
   * since their names stay on tasks), the portal's configuration, and only their own
   * notifications. Signed out (the mock only; the backend refuses), the master data as before.
   */
  private visibleData(): PortalData {
    const data = this.db.data;
    const signedIn = this.db.signedIn();
    const viewer = signedIn && data.users.find((user) => user.id === signedIn.id && user.active);
    const tasks = viewer
      ? data.tasks.filter((task) => canSee(task, viewer, this.db.projectOf(task)))
      : [];
    const visibleIds = new Set(tasks.map((task) => task.id));
    const sprints = [...data.sprints].sort((a, b) => b.startDate.localeCompare(a.startDate));
    // Who has individual permissions is for the people who manage people or roles only.
    const seesAccess =
      !!viewer &&
      (hasPermission(viewer, 'masterData.manage') || hasPermission(viewer, 'rbac.manage'));
    const scope = viewer ? this.db.scopeOf(viewer) : null;
    const within = <T extends { id: string }>(
      items: readonly T[],
      list: Exclude<keyof DataScope, 'all'>,
    ): T[] => (scope ? items.filter((item) => scope.all || scope[list].has(item.id)) : [...items]);
    return clone({
      users: within(data.users, 'userIds').map((user) => ({
        ...user,
        hasOverrides: seesAccess && !!user.hasOverrides,
      })),
      products: within(data.products, 'productIds'),
      projects: data.projects
        .filter(
          (project) =>
            !scope ||
            scope.all ||
            scope.projectIds.has(project.id) ||
            scope.pickProjectIds.has(project.id),
        )
        // Offered for new tasks only: nothing about their team.
        .map((project) =>
          scope && !scope.all && !scope.projectIds.has(project.id)
            ? { ...project, memberIds: [], memberJoinedOn: {}, relatedIds: [] }
            : scope && !scope.all
              ? // Only the related projects this person sees.
                {
                  ...project,
                  relatedIds: project.relatedIds.filter((id) => scope.projectIds.has(id)),
                  createdFromId:
                    project.createdFromId && scope.projectIds.has(project.createdFromId)
                      ? project.createdFromId
                      : null,
                }
              : project,
        ),
      clients: within(data.clients, 'clientIds'),
      taskTypes: data.taskTypes,
      priorities: data.priorities,
      settings: data.settings,
      phases: data.phases,
      projectLookups: data.projectLookups,
      roles: data.roles,
      tasks,
      activity: data.activity.filter((entry) => visibleIds.has(entry.taskId)),
      notifications: viewer
        ? data.notifications
            .filter((notification) => notification.userId === viewer.id)
            .sort((a, b) => b.at.localeCompare(a.at))
        : [],
      sops: viewer ? within(data.sops, 'sopIds') : [],
      meetings: viewer ? within(data.meetings, 'meetingIds') : [],
      requirements: viewer ? within(data.requirements, 'requirementIds') : [],
      delays: viewer ? within(data.delays, 'delayIds') : [],
      sprints: viewer ? sprints : [],
      dailyUpdates: viewer ? within(data.dailyUpdates, 'dailyUpdateIds').sort(byNewestDay) : [],
      rolePermissions: data.rolePermissions,
    });
  }
}
