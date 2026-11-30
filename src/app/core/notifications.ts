import { NotificationType, Task, TaskActivity, User } from './models';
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
    case 'follow-up': // the follow-up itself is a new task: covered by 'created' / 'approved'
    case 'request-cancelled':
      break;
  }
  return drafts;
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
