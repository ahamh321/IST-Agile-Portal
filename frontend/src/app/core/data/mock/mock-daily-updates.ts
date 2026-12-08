import {
  canBeUpdateSubject,
  canEditDailyUpdate,
  canSeeDailyUpdate,
  managesDailyUpdates,
  sameSubject,
} from '../../daily-updates';
import { todayKey } from '../../dates';
import { TEXT_LIMITS } from '../../limits';
import { DailyUpdate, User } from '../../models';
import { dailyUpdateNotifications } from '../../notifications';
import { DailyUpdateApi, DailyUpdateInput, PortalApiError } from '../portal-api';
import { MockDatabase } from './mock-database';
import { notify } from './notifier';
import { limitText, requireText, validDueDate } from './validation';

/** Daily updates: everyone's own, and the Managers' for team members and project teams. */
export class MockDailyUpdates implements DailyUpdateApi {
  constructor(private readonly db: MockDatabase) {}

  async createDailyUpdate(input: DailyUpdateInput): Promise<DailyUpdate> {
    await this.db.delay();
    const actor = this.db.actor();
    const fields = this.validUpdate(input, actor, null);
    const now = new Date().toISOString();
    const update: DailyUpdate = {
      id: this.db.newId('du'),
      ...fields,
      authorId: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.db.data.dailyUpdates.push(update);
    // Written for someone else: they hear about it (a team update: the project's team).
    const project = this.db.projectOf(update);
    const title = project?.name ?? this.nameOf(update.userId);
    notify(
      this.db,
      dailyUpdateNotifications(update, project, actor.id),
      { subject: 'daily-update', id: update.id, title },
      actor.id,
    );
    return this.db.saved(update);
  }

  async updateDailyUpdate(updateId: string, input: DailyUpdateInput): Promise<DailyUpdate> {
    await this.db.delay();
    const actor = this.db.actor();
    const update = this.requireEditable(updateId, actor);
    const fields = this.validUpdate(input, actor, update);
    Object.assign(update, fields, { updatedAt: new Date().toISOString() });
    return this.db.saved(update);
  }

  async deleteDailyUpdate(updateId: string): Promise<void> {
    await this.db.delay();
    const actor = this.db.actor();
    this.requireEditable(updateId, actor);
    this.db.data.dailyUpdates = this.db.data.dailyUpdates.filter((item) => item.id !== updateId);
    this.db.persist();
  }

  /** The update, which `actor` must see and be allowed to change: its author, or a Manager. */
  private requireEditable(updateId: string, actor: User): DailyUpdate {
    const update = this.db.data.dailyUpdates.find((item) => item.id === updateId);
    const matrix = this.db.data.rolePermissions;
    // One they can't see is "not found", as for tasks.
    if (!update || !canSeeDailyUpdate(update, actor, this.db.projectOf(update), matrix)) {
      throw new PortalApiError('daily-update-not-found');
    }
    if (!canEditDailyUpdate(update, actor, this.db.data.rolePermissions)) {
      throw new PortalApiError('daily-update-not-allowed');
    }
    return update;
  }

  /**
   * An update's fields, checked. Your own needs no permission; anyone else's, or a team's, needs
   * `dailyUpdates.team`. One per person, or team, and day; `current` is the one being edited.
   */
  private validUpdate(input: DailyUpdateInput, actor: User, current: DailyUpdate | null) {
    const subject = this.validSubject(input, actor, current);
    const date = validDueDate(input.date);
    if (!date) throw new PortalApiError('date-required');
    if (date > todayKey()) throw new PortalApiError('daily-update-future');
    const done = requireText(input.done, 'daily-update-done-required', TEXT_LIMITS.note);
    const next = limitText(input.next.trim(), TEXT_LIMITS.note);
    const blockers = limitText(input.blockers.trim(), TEXT_LIMITS.note);
    const taken = this.db.data.dailyUpdates.some(
      (item) => item.id !== current?.id && item.date === date && sameSubject(item, subject),
    );
    if (taken) throw new PortalApiError('daily-update-exists');
    return { ...subject, date, done, next, blockers };
  }

  /** Whose update it is: the actor, a team member, or a project's team. */
  private validSubject(
    input: DailyUpdateInput,
    actor: User,
    current: DailyUpdate | null,
  ): { userId: string | null; projectId: string | null } {
    const manager = managesDailyUpdates(actor, this.db.data.rolePermissions);
    // Keeping the subject an update already has is always fine (e.g. a deactivated person's).
    const unchanged =
      current !== null &&
      sameSubject(current, { userId: input.userId, projectId: input.projectId });
    if (input.userId && input.projectId) throw new PortalApiError('daily-update-person-invalid');
    if (input.projectId) {
      if (!manager) throw new PortalApiError('daily-update-not-allowed');
      const projectId = this.db.requireProjectId(input.projectId);
      if (!unchanged && !this.db.projectOf({ projectId })?.active) {
        throw new PortalApiError('project-archived');
      }
      return { userId: null, projectId };
    }
    const userId = input.userId ?? actor.id;
    if (userId !== actor.id && !unchanged) {
      if (!manager) throw new PortalApiError('daily-update-not-allowed');
      const person = this.db.data.users.find((user) => user.id === userId);
      if (!person || !canBeUpdateSubject(person)) {
        throw new PortalApiError('daily-update-person-invalid');
      }
    }
    return { userId, projectId: null };
  }

  private nameOf(userId: string | null): string {
    return this.db.data.users.find((user) => user.id === userId)?.name ?? '';
  }
}
