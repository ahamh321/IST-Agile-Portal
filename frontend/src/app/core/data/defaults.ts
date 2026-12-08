import { PortalSettings, Priority, Requirement, Task, TaskActivity, User } from '../models';
import { DEFAULT_WORK_SCHEDULE } from '../time-tracking';

/**
 * What fields added after data was first saved start as. Data from an older version of the app
 * (in a browser's storage, or the demo seed) gets them when it's read, so nothing has to be wiped.
 */

/** A task's planning and collaboration fields, empty. */
export function taskExtras(): Pick<
  Task,
  | 'tags'
  | 'checklist'
  | 'links'
  | 'requirementId'
  | 'watcherIds'
  | 'attachments'
  | 'recurrence'
  | 'sprintId'
  | 'storyPoints'
  | 'parentId'
> {
  return {
    tags: [],
    checklist: [],
    links: [],
    requirementId: null,
    watcherIds: [],
    attachments: [],
    recurrence: 'none',
    sprintId: null,
    storyPoints: null,
    parentId: null,
  };
}

/** A timeline entry's newer fields, empty. */
export function activityExtras(): Pick<
  TaskActivity,
  'mentionIds' | 'minutes' | 'editedAt' | 'deletedAt'
> {
  return { mentionIds: null, minutes: null, editedAt: null, deletedAt: null };
}

export function withTaskDefaults(task: Task): Task {
  return { ...taskExtras(), ...task };
}

export function withActivityDefaults(entry: TaskActivity): TaskActivity {
  return { ...activityExtras(), ...entry };
}

/**
 * `mustChangePassword` defaults to false (older data only had chosen or demo passwords), and the
 * profile starts empty.
 */
export function withUserDefaults(user: User): User {
  return {
    ...user,
    mustChangePassword: user.mustChangePassword ?? false,
    phone: user.phone ?? null,
    jobTitle: user.jobTitle ?? null,
    bio: user.bio ?? null,
    avatar: user.avatar ?? null,
  };
}

export function withSettingsDefaults(settings: PortalSettings): PortalSettings {
  return {
    ...settings,
    workSchedule: settings.workSchedule ?? {
      ...DEFAULT_WORK_SCHEDULE,
      days: [...DEFAULT_WORK_SCHEDULE.days],
    },
  };
}

/**
 * Requirements used to keep their priority as a name ("Medium"); now it's a Priority id. A name
 * becomes the priority of that name (ignoring case), or `fallbackId` when none matches.
 */
export function withRequirementPriority(
  requirement: Requirement,
  priorities: readonly Priority[],
  fallbackId: string,
): Requirement {
  if (priorities.some((priority) => priority.id === requirement.priority)) return requirement;
  const wanted = requirement.priority.trim().toLowerCase();
  const match = priorities.find(
    (priority) =>
      priority.name.toLowerCase() === wanted || priority.nameAr.trim().toLowerCase() === wanted,
  );
  return { ...requirement, priority: match?.id ?? fallbackId };
}
