import {
  Client,
  PortalSettings,
  Priority,
  Project,
  Requirement,
  Task,
  TaskActivity,
  User,
} from '../models';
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
  | 'startDate'
  | 'phase'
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
    startDate: null,
    phase: null,
  };
}

/** A timeline entry's newer fields, empty. */
export function activityExtras(): Pick<
  TaskActivity,
  'mentionIds' | 'minutes' | 'editedAt' | 'deletedAt'
> {
  return { mentionIds: null, minutes: null, editedAt: null, deletedAt: null };
}

/** A task saved before tasks could be shared had one `assigneeId`. */
type OlderTask = Task & { assigneeId?: string | null };
/** …and its timeline one `assigneeId` and `previousAssigneeId`. */
type OlderActivity = TaskActivity & {
  assigneeId?: string | null;
  previousAssigneeId?: string | null;
};

/**
 * Older data had one assignee: it becomes the only person on the task, confirmed once the task
 * was started (In Progress, On Hold or Done).
 */
export function withTaskDefaults(saved: Task): Task {
  const { assigneeId, ...task } = saved as OlderTask;
  const assigneeIds = Array.isArray(task.assigneeIds)
    ? task.assigneeIds
    : assigneeId
      ? [assigneeId]
      : [];
  const started = ['in-progress', 'on-hold', 'done'].includes(task.status);
  return {
    ...taskExtras(),
    ...task,
    assigneeIds,
    confirmedIds: Array.isArray(task.confirmedIds)
      ? task.confirmedIds
      : started
        ? [...assigneeIds]
        : [],
  };
}

export function withActivityDefaults(saved: TaskActivity): TaskActivity {
  const { assigneeId, previousAssigneeId, ...entry } = saved as OlderActivity;
  return {
    ...activityExtras(),
    ...entry,
    assigneeIds: Array.isArray(entry.assigneeIds)
      ? entry.assigneeIds
      : assigneeId
        ? [assigneeId]
        : [],
    previousAssigneeIds: Array.isArray(entry.previousAssigneeIds)
      ? entry.previousAssigneeIds
      : previousAssigneeId
        ? [previousAssigneeId]
        : [],
  };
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
    secondaryEmail: user.secondaryEmail ?? null,
    joinedOn: user.joinedOn ?? null,
    // Filled from the role and the matrix after loading (MockDatabase.refreshPermissions).
    permissions: Array.isArray(user.permissions) ? user.permissions : [],
  };
}

/** A main client's contact details, empty when older data lacks them. */
export function withClientDefaults(client: Client): Client {
  return {
    ...client,
    email: client.email ?? '',
    phone: client.phone ?? '',
    address: client.address ?? '',
    contactName: client.contactName ?? '',
    contactPhone: client.contactPhone ?? '',
    contactEmail: client.contactEmail ?? '',
    joinedOn: client.joinedOn ?? null,
  };
}

/** A project's details, subproject link and team joining dates, empty when older data lacks them. */
export function withProjectDefaults(project: Project): Project {
  return {
    ...project,
    productId: project.productId ?? null,
    systemIds: Array.isArray(project.systemIds)
      ? project.systemIds
      : project.productId
        ? [project.productId]
        : [],
    phase: project.phase ?? null,
    targetGoLiveDate: project.targetGoLiveDate ?? null,
    description: project.description ?? '',
    startDate: project.startDate ?? null,
    endDate: project.endDate ?? null,
    phases: Array.isArray(project.phases) ? project.phases : [],
    managementLevelId: project.managementLevelId ?? null,
    supportLevelId: project.supportLevelId ?? null,
    programmeIds: Array.isArray(project.programmeIds) ? project.programmeIds : [],
    parentId: project.parentId ?? null,
    memberJoinedOn:
      typeof project.memberJoinedOn === 'object' && project.memberJoinedOn !== null
        ? project.memberJoinedOn
        : {},
    completedAt: project.completedAt ?? null,
    completedById: project.completedById ?? null,
    relatedIds: Array.isArray(project.relatedIds) ? project.relatedIds : [],
    createdFromId: project.createdFromId ?? null,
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
