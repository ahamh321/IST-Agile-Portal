import { TEXT_LIMITS } from '../../limits';
import { ProjectDelay, User } from '../../models';
import { delayNotifications } from '../../notifications';
import { DelayApi, DelayInput, PortalApiError } from '../portal-api';
import { MockDatabase } from './mock-database';
import { notify } from './notifier';
import { requireText, validDueDate } from './validation';

/** Project delays, on the client's side or IST's, and when they're resolved. */
export class MockDelays implements DelayApi {
  constructor(private readonly db: MockDatabase) {}

  async createDelay(input: DelayInput): Promise<ProjectDelay> {
    await this.db.delay();
    const actor = this.requireWriter();
    const fields = this.validDelay(input);
    const now = new Date().toISOString();
    const delayRecord: ProjectDelay = {
      id: this.db.newId('dly'),
      ...fields,
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.db.data.delays.unshift(delayRecord);
    // The project's team and the Admins hear about a new delay.
    const project = this.db.projectOf(delayRecord);
    if (project) {
      const drafts = delayNotifications(project, delayRecord.reason, this.db.data.users, actor.id);
      notify(
        this.db,
        drafts,
        { subject: 'project', id: project.id, title: project.name },
        actor.id,
      );
    }
    return this.db.saved(delayRecord);
  }

  async updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay> {
    await this.db.delay();
    this.requireWriter();
    const delayRecord = this.db.data.delays.find((item) => item.id === delayId);
    if (!delayRecord || !this.db.sees('delayIds', delayRecord.id)) {
      throw new PortalApiError('delay-not-found');
    }
    const fields = this.validDelay(input);
    Object.assign(delayRecord, fields, { updatedAt: new Date().toISOString() });
    return this.db.saved(delayRecord);
  }

  async deleteDelay(delayId: string): Promise<void> {
    await this.db.delay();
    this.requireWriter();
    const delays = this.db.data.delays;
    const exists = delays.some((item) => item.id === delayId);
    if (!exists || !this.db.sees('delayIds', delayId)) throw new PortalApiError('delay-not-found');
    this.db.data.delays = delays.filter((item) => item.id !== delayId);
    this.db.persist();
  }

  /** The acting user, who must be allowed to record delays. */
  private requireWriter(): User {
    return this.db.requirePermission('delays.manage', 'not-allowed');
  }

  /** A delay's fields, checked: resolution dates can't come before the start. */
  private validDelay(input: DelayInput) {
    const projectId = this.db.requireProjectId(input.projectId);
    const reason = requireText(input.reason, 'delay-reason-required', TEXT_LIMITS.note);
    const startDate = validDueDate(input.startDate);
    if (!startDate) throw new PortalApiError('date-required');
    const expectedResolutionDate = validDueDate(input.expectedResolutionDate);
    const actualResolutionDate = validDueDate(input.actualResolutionDate);
    if (
      (expectedResolutionDate && expectedResolutionDate < startDate) ||
      (actualResolutionDate && actualResolutionDate < startDate)
    ) {
      throw new PortalApiError('delay-dates-invalid');
    }
    return {
      projectId,
      source: input.source,
      reason,
      startDate,
      expectedResolutionDate,
      actualResolutionDate,
      notes: input.notes.trim(),
    };
  }
}
