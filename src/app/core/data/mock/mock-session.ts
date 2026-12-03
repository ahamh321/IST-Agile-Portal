import { addDays, toDateKey } from '../../dates';
import { User } from '../../models';
import { dueReminders } from '../../notifications';
import { hashPassword, isHashed, passwordProblem, verifyPassword } from '../../passwords';
import { canSee } from '../../task-workflow';
import { dataUrlBytes } from '../../attachments';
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
} from '../portal-api';
import { MockDatabase, clone } from './mock-database';
import { SYSTEM_ACTOR, notify } from './notifier';
import { optionalText, requireText } from './validation';

/** After this many wrong passwords in a row, the email is locked for LOCK_MS. */
export const MAX_FAILED_SIGN_INS = 5;
/** 5 minutes. */
export const LOCK_MS = 5 * 60_000;

/** Signing in, passwords, what each user may load, and their notifications. */
export class MockSession implements SessionApi, NotificationApi {
  constructor(private readonly db: MockDatabase) {}

  /**
   * Checks the password against its stored hash. Wrong passwords count against the email, and
   * the same error is given whether or not the email exists, so it can't be used to find accounts.
   */
  async signIn(email: string, password: string): Promise<User> {
    await this.db.delay();
    const wanted = email.trim().toLowerCase();
    const attempts = this.db.data.loginAttempts[wanted];
    if (attempts?.lockedUntil && Date.parse(attempts.lockedUntil) > Date.now()) {
      throw new PortalApiError('too-many-attempts');
    }
    const user = this.db.data.users.find((candidate) => candidate.email.toLowerCase() === wanted);
    const stored = user ? this.db.data.passwords[user.id] : undefined;
    const valid = stored !== undefined && (await verifyPassword(password, stored));
    if (!user || !stored || !valid) {
      this.recordFailure(wanted);
      throw new PortalApiError('invalid-credentials');
    }
    if (!user.active) throw new PortalApiError('account-inactive');
    delete this.db.data.loginAttempts[wanted];
    // Data from before hashing holds the password itself: store its hash from now on.
    if (!isHashed(stored)) this.db.data.passwords[user.id] = await hashPassword(password);
    this.db.persist();
    return clone(user);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<User> {
    await this.db.delay();
    const actor = this.db.actor();
    const stored = this.db.data.passwords[actor.id];
    if (!stored || !(await verifyPassword(currentPassword, stored))) {
      throw new PortalApiError('password-wrong');
    }
    const problem = passwordProblem(newPassword);
    if (problem) throw new PortalApiError(problem);
    if (newPassword === currentPassword) throw new PortalApiError('password-same');
    this.db.data.passwords[actor.id] = await hashPassword(newPassword);
    actor.mustChangePassword = false;
    return this.db.saved(actor);
  }

  /** People edit their own name and profile; email and role stay with the Managers. */
  async updateProfile(input: ProfileInput): Promise<User> {
    await this.db.delay();
    const actor = this.db.actor();
    const phone = optionalText(input.phone, TEXT_LIMITS.title);
    if (phone && !PHONE.test(phone)) throw new PortalApiError('phone-invalid');
    Object.assign(actor, {
      name: requireText(input.name, 'name-required', PROFILE_LIMITS.name),
      phone,
      jobTitle: optionalText(input.jobTitle, PROFILE_LIMITS.jobTitle),
      bio: optionalText(input.bio, PROFILE_LIMITS.bio),
    });
    return this.db.saved(actor);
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
    }
    actor.avatar = dataUrl;
    return this.db.saved(actor);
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

  /** Counts a wrong password; the MAX_FAILED_SIGN_INS-th locks the email for a while. */
  private recordFailure(email: string): void {
    const attempts = this.db.data.loginAttempts[email] ?? { failures: 0, lockedUntil: null };
    attempts.failures += 1;
    if (attempts.failures >= MAX_FAILED_SIGN_INS) {
      attempts.failures = 0;
      attempts.lockedUntil = new Date(Date.now() + LOCK_MS).toISOString();
    }
    this.db.data.loginAttempts[email] = attempts;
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
   * What the signed-in user may see: all master data (deactivated and archived entries too,
   * since their names stay on tasks), their own tasks and their projects' tasks (Admin: all), and
   * only their own notifications.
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
    return clone({
      users: data.users,
      products: data.products,
      projects: data.projects,
      clients: data.clients,
      taskTypes: data.taskTypes,
      priorities: data.priorities,
      settings: data.settings,
      phases: data.phases,
      tasks,
      activity: data.activity.filter((entry) => visibleIds.has(entry.taskId)),
      notifications: viewer
        ? data.notifications
            .filter((notification) => notification.userId === viewer.id)
            .sort((a, b) => b.at.localeCompare(a.at))
        : [],
      sops: viewer ? data.sops : [],
      meetings: viewer ? data.meetings : [],
      requirements: viewer ? data.requirements : [],
      delays: viewer ? data.delays : [],
      sprints: viewer ? sprints : [],
      rolePermissions: data.rolePermissions,
    });
  }
}
