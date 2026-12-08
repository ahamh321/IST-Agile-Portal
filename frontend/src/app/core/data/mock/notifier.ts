import { Notification, NotificationSubject } from '../../models';
import { NotificationDraft } from '../../notifications';
import { MockDatabase } from './mock-database';

/** What a notification is about: its kind, id and title (kept in case it's deleted later). */
export interface NotificationAbout {
  subject: NotificationSubject;
  id: string;
  title: string;
}

/** Who sent reminders: nobody in particular. The bell shows these without a name. */
export const SYSTEM_ACTOR = '';

/**
 * Stores notifications (see notifications.ts for who gets what). They're saved with the change
 * that caused them: call `persist()` (or `saved()`) after.
 */
export function notify(
  db: MockDatabase,
  drafts: readonly NotificationDraft[],
  about: NotificationAbout,
  actorId: string,
): void {
  const at = new Date().toISOString();
  for (const draft of drafts) {
    // Deactivated people can't sign in to read them.
    if (!db.data.users.some((user) => user.id === draft.userId && user.active)) continue;
    const notification: Notification = {
      id: db.newId('n'),
      ...draft,
      subject: about.subject,
      subjectId: about.id,
      subjectTitle: about.title,
      actorId,
      at,
      readAt: null,
    };
    db.data.notifications.push(notification);
  }
}
