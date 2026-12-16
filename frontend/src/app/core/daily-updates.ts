import { DailyUpdate, Project, User } from './models';
import { doesWork, hasPermission, managesTasks } from './permissions';

/**
 * Daily updates: pure rules, shared by the screens and the mock API.
 *
 * Everyone writes their own. People with `dailyUpdates.team` (Managers and the Admin by default)
 * also write them for a team member or for a project's team, and see and change those they see.
 */

/** Whether `user` writes updates for others and sees everyone's. */
export function managesDailyUpdates(user: Pick<User, 'permissions' | 'active'> | null): boolean {
  return hasPermission(user, 'dailyUpdates.team');
}

/**
 * Who a Manager can write an update for, besides themselves: active people who do tasks or go on
 * trips.
 */
export function canBeUpdateSubject(person: Pick<User, 'permissions' | 'active'>): boolean {
  return person.active && doesWork(person);
}

/**
 * Who sees an update: its author, the person it's about, the team of the project it's for, and
 * the people who see all the data (`tasks.manage`). People with `dailyUpdates.team` also see the
 * updates about the people and teams in their data scope (`dataScope()` in data-scope.ts).
 * `project` is the update's project (for a team update).
 */
export function canSeeDailyUpdate(
  update: Pick<DailyUpdate, 'authorId' | 'userId' | 'projectId'>,
  user: Pick<User, 'id' | 'permissions' | 'active'>,
  project: Pick<Project, 'memberIds'> | undefined,
): boolean {
  if (!user.active) return false;
  return (
    update.authorId === user.id ||
    update.userId === user.id ||
    (update.projectId !== null && !!project?.memberIds.includes(user.id)) ||
    managesTasks(user)
  );
}

/** Who changes or deletes an update: its author, or a Manager. */
export function canEditDailyUpdate(
  update: Pick<DailyUpdate, 'authorId'>,
  user: Pick<User, 'id' | 'permissions' | 'active'>,
): boolean {
  return user.active && (update.authorId === user.id || managesDailyUpdates(user));
}

/** Whether `a` and `b` are about the same person, or the same team. */
export function sameSubject(
  a: Pick<DailyUpdate, 'userId' | 'projectId'>,
  b: Pick<DailyUpdate, 'userId' | 'projectId'>,
): boolean {
  return a.userId === b.userId && a.projectId === b.projectId;
}

/** Newest day first; on the same day, the latest change first. */
export function byNewestDay(a: DailyUpdate, b: DailyUpdate): number {
  return b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt);
}
