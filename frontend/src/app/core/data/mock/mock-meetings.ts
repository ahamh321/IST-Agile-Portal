import { TEXT_LIMITS } from '../../limits';
import { Meeting } from '../../models';
import { meetingNotifications } from '../../notifications';
import { canManage } from '../../task-workflow';
import { MeetingApi, MeetingInput, PortalApiError } from '../portal-api';
import { MockDatabase } from './mock-database';
import { notify } from './notifier';
import { optionalText, requireText, validDueDate, validTime } from './validation';

/** When a meeting has no time, it starts at this one. */
const DEFAULT_MEETING_TIME = '09:00';

/**
 * Meetings: anyone signed in schedules them; the people invited can edit them. The people invited
 * hear when a meeting is scheduled, changed or cancelled.
 */
export class MockMeetings implements MeetingApi {
  constructor(private readonly db: MockDatabase) {}

  async createMeeting(input: MeetingInput): Promise<Meeting> {
    await this.db.delay();
    const actor = this.db.requirePermission('meetings.schedule', 'meeting-not-allowed');
    const fields = this.validMeeting(input);
    const now = new Date().toISOString();
    const meeting: Meeting = {
      id: this.db.newId('mtg'),
      ...fields,
      status: input.status ?? 'scheduled',
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.db.data.meetings.push(meeting);
    this.notifyGuests(meeting, [], actor.id);
    return this.db.saved(meeting);
  }

  async updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting> {
    await this.db.delay();
    const actor = this.db.actor();
    const meeting = this.requireMeeting(meetingId);
    const canEditMeeting =
      canManage(actor) ||
      meeting.createdById === actor.id ||
      meeting.assigneeIds.includes(actor.id);
    if (!canEditMeeting) throw new PortalApiError('meeting-not-allowed');

    const before = [...meeting.assigneeIds];
    const fields = this.validMeeting(input, meeting);
    Object.assign(meeting, fields, {
      status: input.status ?? meeting.status,
      updatedAt: new Date().toISOString(),
    });
    this.notifyGuests(meeting, before, actor.id);
    return this.db.saved(meeting);
  }

  async deleteMeeting(meetingId: string): Promise<void> {
    await this.db.delay();
    const actor = this.db.actor();
    const meeting = this.requireMeeting(meetingId);
    if (!canManage(actor) && meeting.createdById !== actor.id) {
      throw new PortalApiError('meeting-not-allowed');
    }
    this.db.data.meetings = this.db.data.meetings.filter((item) => item.id !== meetingId);
    if (meeting.status !== 'cancelled' && meeting.status !== 'completed') {
      const drafts = meetingNotifications('cancelled', meeting, meeting.assigneeIds, actor.id);
      notify(this.db, drafts, this.about(meeting), actor.id);
    }
    this.db.persist();
  }

  /** Tells the people invited about a saved meeting (cancelled, or scheduled and changed). */
  private notifyGuests(meeting: Meeting, before: readonly string[], actorId: string): void {
    if (meeting.status === 'completed') return;
    const change = meeting.status === 'cancelled' ? 'cancelled' : 'saved';
    const drafts = meetingNotifications(change, meeting, before, actorId);
    notify(this.db, drafts, this.about(meeting), actorId);
  }

  private about(meeting: Meeting) {
    return { subject: 'meeting' as const, id: meeting.id, title: meeting.title };
  }

  private requireMeeting(meetingId: string): Meeting {
    const meeting = this.db.data.meetings.find((item) => item.id === meetingId);
    if (!meeting || !this.db.sees('meetingIds', meeting.id)) {
      throw new PortalApiError('meeting-not-found');
    }
    return meeting;
  }

  /** A meeting's fields, checked. `current` may keep invitees who have been deactivated since. */
  private validMeeting(input: MeetingInput, current?: Meeting) {
    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const date = validDueDate(input.date);
    if (!date) throw new PortalApiError('date-required');
    const time = validTime(input.time) ?? DEFAULT_MEETING_TIME;
    const projectId = input.projectId ? this.db.requireProjectId(input.projectId) : null;
    const assigneeIds = [...new Set(input.assigneeIds)];
    for (const id of assigneeIds) {
      const user = this.db.data.users.find((candidate) => candidate.id === id);
      const kept = current?.assigneeIds.includes(id) ?? false;
      if (!user || (!user.active && !kept) || (!kept && !this.db.sees('userIds', id))) {
        throw new PortalApiError('user-not-found');
      }
    }
    return {
      title,
      description: optionalText(input.description, TEXT_LIMITS.description) ?? '',
      date,
      time,
      projectId,
      assigneeIds,
      location: optionalText(input.location, TEXT_LIMITS.location),
    };
  }
}
