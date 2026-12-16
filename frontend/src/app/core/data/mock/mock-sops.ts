import { TEXT_LIMITS } from '../../limits';
import { Sop, SopStatus, SopStep, User } from '../../models';
import { sopNotifications } from '../../notifications';
import { PortalApiError, SopApi, SopInput } from '../portal-api';
import { MockDatabase } from './mock-database';
import { notify } from './notifier';
import { requireText } from './validation';

/** SOPs and their approval: Tech Support write them, a Manager approves them. */
export class MockSops implements SopApi {
  constructor(private readonly db: MockDatabase) {}

  async createSop(input: SopInput): Promise<Sop> {
    await this.db.delay();
    const actor = this.db.actor();
    if (!this.db.may(actor, 'sops.write')) throw new PortalApiError('sop-not-allowed');
    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const steps = this.validSteps(input.steps);
    const projectId = input.projectId ? this.db.requireProjectId(input.projectId) : null;
    const requestedStatus = input.status ?? 'draft';
    if (requestedStatus === 'approved' && !this.db.may(actor, 'sops.approve')) {
      throw new PortalApiError('sop-not-allowed');
    }
    const status =
      requestedStatus === 'rejected'
        ? 'draft'
        : requestedStatus === 'approved' && this.db.may(actor, 'sops.approve')
          ? 'approved'
          : requestedStatus;
    const now = new Date().toISOString();
    const sop: Sop = {
      id: this.db.newId('sop'),
      title,
      description: input.description.trim(),
      projectId,
      version: 1,
      status,
      steps,
      createdById: actor.id,
      updatedById: actor.id,
      approvedById: status === 'approved' ? actor.id : null,
      approvedAt: status === 'approved' ? now : null,
      rejectionReason: null,
      revisions: [
        {
          version: 1,
          updatedAt: now,
          updatedById: actor.id,
          summary: input.revisionSummary?.trim() || 'Initial version',
          status,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    this.db.data.sops.unshift(sop);
    if (sop.status === 'pending-approval') this.tell('submitted', sop, actor);
    return this.db.saved(sop);
  }

  async updateSop(sopId: string, input: SopInput): Promise<Sop> {
    await this.db.delay();
    const actor = this.db.actor();
    const sop = this.requireSop(sopId);
    const previousStatus = sop.status;
    const canEditSop =
      this.db.may(actor, 'sops.approve') ||
      (this.db.may(actor, 'sops.write') &&
        sop.createdById === actor.id &&
        (sop.status === 'draft' || sop.status === 'rejected'));
    if (!canEditSop) throw new PortalApiError('sop-not-allowed');

    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const steps = this.validSteps(input.steps);
    const projectId = input.projectId ? this.db.requireProjectId(input.projectId) : null;
    const nextStatus = input.status ?? sop.status;
    const approving = nextStatus === 'approved' || nextStatus === 'rejected';
    if (approving && nextStatus !== previousStatus && !this.db.may(actor, 'sops.approve')) {
      throw new PortalApiError('sop-not-allowed');
    }

    sop.title = title;
    sop.description = input.description.trim();
    sop.projectId = projectId;
    sop.steps = steps;
    sop.version += 1;
    sop.status = nextStatus;
    const now = new Date().toISOString();
    if (nextStatus === 'approved' && this.db.may(actor, 'sops.approve')) {
      sop.approvedById = actor.id;
      sop.approvedAt = now;
      sop.rejectionReason = null;
    } else if (nextStatus === 'draft' || nextStatus === 'pending-approval') {
      sop.rejectionReason = null;
      sop.approvedById = null;
      sop.approvedAt = null;
    }
    this.addRevision(
      sop,
      actor,
      now,
      input.revisionSummary?.trim() || `Updated to v${sop.version}`,
      sop.status,
    );
    if (sop.status !== previousStatus && sop.status === 'pending-approval') {
      this.tell('submitted', sop, actor);
    } else if (sop.status !== previousStatus && sop.status === 'approved') {
      this.tell('approved', sop, actor);
    }
    return this.db.saved(sop);
  }

  async submitSop(sopId: string): Promise<Sop> {
    await this.db.delay();
    const actor = this.db.actor();
    const sop = this.requireSop(sopId);
    const own = sop.createdById === actor.id && this.db.may(actor, 'sops.write');
    if (!this.db.may(actor, 'sops.approve') && !own) {
      throw new PortalApiError('sop-not-allowed');
    }
    if (sop.status !== 'draft' && sop.status !== 'rejected') {
      throw new PortalApiError('sop-not-allowed');
    }
    if (sop.steps.length === 0) throw new PortalApiError('sop-steps-required');
    sop.status = 'pending-approval';
    sop.rejectionReason = null;
    sop.approvedById = null;
    sop.approvedAt = null;
    this.addRevision(
      sop,
      actor,
      new Date().toISOString(),
      'Submitted for approval',
      'pending-approval',
    );
    this.tell('submitted', sop, actor);
    return this.db.saved(sop);
  }

  async approveSop(sopId: string): Promise<Sop> {
    await this.db.delay();
    const actor = this.db.requirePermission('sops.approve', 'sop-not-allowed');
    const sop = this.requireSop(sopId);
    if (sop.status !== 'pending-approval') throw new PortalApiError('sop-not-allowed');
    const now = new Date().toISOString();
    sop.status = 'approved';
    sop.approvedById = actor.id;
    sop.approvedAt = now;
    sop.rejectionReason = null;
    this.addRevision(sop, actor, now, 'Approved SOP', 'approved');
    this.tell('approved', sop, actor);
    return this.db.saved(sop);
  }

  async rejectSop(sopId: string, reason: string): Promise<Sop> {
    await this.db.delay();
    const actor = this.db.requirePermission('sops.approve', 'sop-not-allowed');
    const sop = this.requireSop(sopId);
    if (sop.status !== 'pending-approval') throw new PortalApiError('sop-not-allowed');
    const text = requireText(reason, 'reason-required', TEXT_LIMITS.note);
    sop.status = 'rejected';
    sop.rejectionReason = text;
    sop.approvedById = null;
    sop.approvedAt = null;
    this.addRevision(sop, actor, new Date().toISOString(), `Rejected: ${text}`, 'rejected');
    this.tell('rejected', sop, actor);
    return this.db.saved(sop);
  }

  async deleteSop(sopId: string): Promise<void> {
    await this.db.delay();
    const actor = this.db.actor();
    const sop = this.requireSop(sopId);
    const allowed =
      this.db.may(actor, 'sops.approve') ||
      (this.db.may(actor, 'sops.write') && sop.createdById === actor.id && sop.status === 'draft');
    if (!allowed) throw new PortalApiError('sop-not-allowed');
    this.db.data.sops = this.db.data.sops.filter((item) => item.id !== sopId);
    this.db.persist();
  }

  // Helpers

  /** Tells the Admins about an SOP to approve, or its author how it was decided. */
  private tell(event: 'submitted' | 'approved' | 'rejected', sop: Sop, actor: User): void {
    const drafts = sopNotifications(event, sop, this.db.data.users, actor.id);
    notify(this.db, drafts, { subject: 'sop', id: sop.id, title: sop.title }, actor.id);
  }

  private requireSop(sopId: string): Sop {
    const sop = this.db.data.sops.find((item) => item.id === sopId);
    if (!sop || !this.db.sees('sopIds', sop.id)) throw new PortalApiError('sop-not-found');
    return sop;
  }

  /** Records who changed the SOP and when, in its revision history. */
  private addRevision(sop: Sop, actor: User, at: string, summary: string, status: SopStatus): void {
    sop.updatedById = actor.id;
    sop.updatedAt = at;
    sop.revisions.push({
      version: sop.version,
      updatedAt: at,
      updatedById: actor.id,
      summary,
      status,
    });
  }

  /** The steps with a title, numbered in order. An SOP needs at least one. */
  private validSteps(steps: SopInput['steps']): SopStep[] {
    const cleaned = steps
      .map((step, index) => ({
        id: step.id?.trim() || this.db.newId('step'),
        order: index + 1,
        title: step.title.trim(),
        description: step.description.trim(),
        note: step.note.trim(),
        completed: Boolean(step.completed),
      }))
      .filter((step) => step.title !== '');
    if (cleaned.length === 0) throw new PortalApiError('sop-steps-required');
    return cleaned;
  }
}
