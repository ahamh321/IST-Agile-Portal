import {
  DailyUpdate,
  Meeting,
  NotificationType,
  Project,
  Sop,
  Task,
  TaskActivity,
  User,
} from './models';
import { canManage } from './task-workflow';

/** A notification before it gets an id and a timestamp. */
export interface NotificationDraft {
  userId: string;
  type: NotificationType;
  assigneeId: string | null;
  text: string | null;
}

/**
 * Who hears about an activity entry: the notification rules, in one place. "The assignee" is
 * whoever has the task: the engineer, or the Tech Support member going on a trip.
 *
 * | Event                         | Notified                                              |
 * | ----------------------------- | ----------------------------------------------------- |
 * | Tech Support submits a task   | every Admin                                           |
 * | approved / Admin creates      | the creator (approved) and the assignee (assigned)    |
 * | rejected                      | the creator                                           |
 * | reassigned                    | the new assignee and the previous one                 |
 * | assignee confirms and starts  | the creator (not when it waits on hold)               |
 * | question asked                | the creator and every Admin                           |
 * | question answered             | the assignee who asked                                |
 * | marked done                   | the creator and every Admin                           |
 * | comment                       | the creator and the assignee                          |
 * | Admin edits an assigned task  | the assignee                                          |
 * | assignee asks to hold/resume  | every Admin                                           |
 * | Admin declines the request    | the assignee                                          |
 * | put on hold / in progress     | the assignee and the creator (not when it goes on     |
 * |                               | hold only because the Admin started another task)     |
 * | comment mentioning someone    | the people mentioned ("mentioned" instead of          |
 * |                               | "commented")                                          |
 *
 * Watchers (Task.watcherIds) also hear about comments, changes, holds, resumes and completion.
 *
 * The person who acted is never notified, so a Tech Support member going on their own trip isn't
 * told what they did themselves. `task` is the task as it is right after the entry, and
 * `activity` is that task's activity (to find who asked a question).
 */
export function notificationsFor(
  entry: TaskActivity,
  task: Task,
  activity: readonly TaskActivity[],
  users: readonly User[],
): NotificationDraft[] {
  const drafts: NotificationDraft[] = [];
  const admins = managers(users);
  const creator = task.createdById;
  const add = (
    recipients: readonly (string | null)[],
    type: NotificationType,
    extra: Partial<NotificationDraft> = {},
  ): void => {
    for (const userId of recipients) {
      if (!userId || userId === entry.actorId) continue;
      if (drafts.some((draft) => draft.userId === userId)) continue; // one per person and entry
      drafts.push({ userId, type, assigneeId: null, text: null, ...extra });
    }
  };

  switch (entry.type) {
    case 'created':
      // The next occurrence of a recurring task: back to its assignee, or to the Admins to
      // approve when it couldn't go back.
      if (entry.relatedTaskId) {
        if (task.assigneeId) add([task.assigneeId], 'task-assigned');
        else add(admins, 'task-submitted');
        break;
      }
      // Tech Support's tasks wait for an Admin; an Admin's own tasks are assigned straight away.
      if (users.find((user) => user.id === creator)?.role === 'tech-support') {
        add(admins, 'task-submitted');
      }
      break;
    case 'approved':
      add([entry.assigneeId], 'task-assigned');
      add([creator], 'task-approved', { assigneeId: entry.assigneeId });
      break;
    case 'rejected':
      add([creator], 'task-rejected', { text: entry.text });
      break;
    case 'reassigned':
      add([entry.assigneeId], 'task-assigned');
      add([entry.previousAssigneeId], 'task-unassigned', { assigneeId: entry.assigneeId });
      break;
    case 'confirmed':
      // Confirmed while busy, it waits on hold: the creator hears once it's put in progress.
      if (task.status === 'in-progress') add([creator], 'task-confirmed');
      break;
    case 'question':
      add([creator, ...admins], 'question-asked', { text: entry.text });
      break;
    case 'answer': {
      const question = activity.find((item) => item.id === entry.questionId);
      add([question?.actorId ?? null], 'question-answered', { text: entry.text });
      break;
    }
    case 'completed':
      add([creator], 'your-task-completed');
      add(admins, 'task-completed');
      break;
    case 'comment':
      add(entry.mentionIds ?? [], 'mentioned', { text: entry.text });
      add([creator, task.assigneeId], 'comment-added', { text: entry.text });
      break;
    case 'updated':
      add([task.assigneeId], 'task-updated');
      break;
    case 'hold-requested':
      add(admins, 'hold-requested', { text: entry.text });
      break;
    case 'resume-requested':
      add(admins, 'resume-requested');
      break;
    case 'request-declined':
      add([task.assigneeId], 'request-declined', { text: entry.text });
      break;
    case 'paused':
    case 'hold-approved':
      // On hold only because the Admin started another task: the assignee hears about that one.
      if (!entry.relatedTaskId) {
        add([task.assigneeId, creator], 'task-on-hold', { text: entry.text });
      }
      break;
    case 'resumed':
    case 'resume-approved':
      add([task.assigneeId, creator], 'task-resumed');
      break;
    case 'subtask-added':
      add([task.assigneeId], 'subtask-added');
      break;
    case 'subtask-completed':
      add([task.assigneeId, creator], 'subtask-completed');
      break;
    default: // follow-ups are new tasks, covered by 'created'; the rest notify nobody
      break;
  }
  const forWatchers = WATCHED[entry.type];
  if (forWatchers && !(entry.type === 'paused' && entry.relatedTaskId)) {
    add(task.watcherIds, forWatchers, { text: entry.text });
  }
  return drafts;
}

/** What watchers hear for each kind of entry; entries not listed don't concern them. */
const WATCHED: Partial<Record<TaskActivity['type'], NotificationType>> = {
  comment: 'comment-added',
  updated: 'task-updated',
  completed: 'task-completed',
  paused: 'task-on-hold',
  'hold-approved': 'task-on-hold',
  resumed: 'task-resumed',
  'resume-approved': 'task-resumed',
};

/**
 * A meeting: the people invited hear when it's scheduled, changed or cancelled. Someone newly
 * invited to a changed meeting is told they're invited. `before` is who was invited until now
 * (empty for a new meeting).
 */
export function meetingNotifications(
  change: 'saved' | 'cancelled',
  meeting: Pick<Meeting, 'assigneeIds'>,
  before: readonly string[],
  actorId: string,
): NotificationDraft[] {
  return meeting.assigneeIds
    .filter((userId) => userId !== actorId)
    .map((userId) => ({
      userId,
      type:
        change === 'cancelled'
          ? 'meeting-cancelled'
          : before.includes(userId)
            ? 'meeting-updated'
            : 'meeting-invited',
      assigneeId: null,
      text: null,
    }));
}

/**
 * An SOP: submitted for approval, every Admin hears; approved or rejected, its author hears
 * (with the reason).
 */
export function sopNotifications(
  event: 'submitted' | 'approved' | 'rejected',
  sop: Pick<Sop, 'createdById' | 'rejectionReason'>,
  users: readonly User[],
  actorId: string,
): NotificationDraft[] {
  const recipients = event === 'submitted' ? managers(users) : [sop.createdById];
  const type: NotificationType =
    event === 'submitted'
      ? 'sop-submitted'
      : event === 'approved'
        ? 'sop-approved'
        : 'sop-rejected';
  return recipients
    .filter((userId) => userId !== actorId)
    .map((userId) => ({
      userId,
      type,
      assigneeId: null,
      text: event === 'rejected' ? sop.rejectionReason : null,
    }));
}

/** A delay recorded on a project: its team and every Admin hear, with the reason. */
export function delayNotifications(
  project: Pick<Project, 'memberIds'>,
  reason: string,
  users: readonly User[],
  actorId: string,
): NotificationDraft[] {
  return [...new Set([...project.memberIds, ...managers(users)])]
    .filter((userId) => userId !== actorId)
    .map((userId) => ({ userId, type: 'delay-recorded', assigneeId: null, text: reason }));
}

/**
 * A daily update written for someone else: the person it's about hears, or for a team update,
 * the project's team. Nobody hears about their own update. The text is what was done.
 */
export function dailyUpdateNotifications(
  update: Pick<DailyUpdate, 'userId' | 'done'>,
  project: Pick<Project, 'memberIds'> | undefined,
  actorId: string,
): NotificationDraft[] {
  const type: NotificationType = update.userId ? 'daily-update-for-you' : 'team-daily-update';
  const recipients = update.userId ? [update.userId] : (project?.memberIds ?? []);
  return [...new Set(recipients)]
    .filter((userId) => userId !== actorId)
    .map((userId) => ({ userId, type, assigneeId: null, text: update.done }));
}

/**
 * Reminders for `user`'s active tasks with a due date: due today or tomorrow, or overdue. Each
 * comes once per task and due date (`already` says whether that one was sent).
 */
export function dueReminders(
  tasks: readonly Task[],
  user: Pick<User, 'id'>,
  today: string,
  tomorrow: string,
  already: (type: NotificationType, taskId: string, dueDate: string) => boolean,
): { task: Task; draft: NotificationDraft }[] {
  const reminders: { task: Task; draft: NotificationDraft }[] = [];
  for (const task of tasks) {
    const due = task.dueDate;
    const active = ['assigned', 'in-progress', 'on-hold'].includes(task.status);
    if (!due || !active || task.assigneeId !== user.id) continue;
    const type: NotificationType | null =
      due < today ? 'task-overdue' : due <= tomorrow ? 'task-due-soon' : null;
    if (!type || already(type, task.id, due)) continue;
    reminders.push({ task, draft: { userId: user.id, type, assigneeId: null, text: due } });
  }
  return reminders;
}

/** "Every Admin" in the table above: the Managers and the Admin account. */
function managers(users: readonly User[]): string[] {
  return users.filter((user) => canManage(user)).map((user) => user.id);
}

/** When a task is deleted: its creator and its assignee hear about it (not the person deleting). */
export function deletionNotifications(task: Task, actorId: string): NotificationDraft[] {
  return [...new Set([task.createdById, task.assigneeId])]
    .filter((userId): userId is string => userId !== null && userId !== actorId)
    .map((userId) => ({ userId, type: 'task-deleted', assigneeId: null, text: null }));
}
