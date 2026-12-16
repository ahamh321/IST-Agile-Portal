import { canSeeDailyUpdate, managesDailyUpdates } from './daily-updates';
import {
  Client,
  DailyUpdate,
  Meeting,
  Notification,
  Product,
  Project,
  ProjectDelay,
  Requirement,
  Sop,
  Task,
  TaskActivity,
  User,
} from './models';
import { createsTasks, hasPermission, managesTasks } from './permissions';

/**
 * Which of the company's data someone sees (`dataScope()`), shared by the mock API and ported to
 * the backend (`DataScope.cs`).
 *
 * People who manage tasks (`tasks.manage`: the Managers and the Admins) see everything. Everyone
 * else sees only what is related to them, whatever pages they may open:
 * - the tasks they created or are on, and every task of the projects whose team they're on
 *   (`canSee()`), with their timelines;
 * - those projects (their own, the visible tasks' ones and their parents), and the main clients
 *   and products of those projects;
 * - the people on those teams, and everyone named on what they see (tasks, timelines, meetings,
 *   SOPs, requirements, delays, daily updates, notifications);
 * - the meetings they organize or are invited to, and their projects' meetings; the SOPs,
 *   requirements and delays of their projects, and those they wrote; their daily updates
 *   (`canSeeDailyUpdate()`, plus, with `dailyUpdates.team`, the updates about the people and
 *   teams they see).
 *
 * People who create tasks may file one on any active project, theirs or not, so the other active
 * projects come too (`pickProjectIds`), without their teams (`memberIds` empty) or anything else
 * about them.
 *
 * Holders of `masterData.manage` also see what isn't linked to anyone yet (projects without a
 * team, main clients and products without a project, people on no team), so what they add doesn't
 * vanish before they set it up. Task types, priorities, settings, roles and sprints are the
 * portal's configuration, and everyone gets them.
 */
export function seesAllData(user: Pick<User, 'active' | 'permissions'> | null): boolean {
  return !!user && user.active && managesTasks(user);
}

/** What `dataScope()` reads: the stored data, before anything is left out. */
export interface ScopeSource {
  users: readonly User[];
  projects: readonly Project[];
  clients: readonly Client[];
  products: readonly Product[];
  /** The tasks the viewer may see (`canSee()`): the scope builds on them. */
  tasks: readonly Task[];
  activity: readonly TaskActivity[];
  meetings: readonly Meeting[];
  sops: readonly Sop[];
  requirements: readonly Requirement[];
  delays: readonly ProjectDelay[];
  dailyUpdates: readonly DailyUpdate[];
  /** The viewer's own notifications. */
  notifications: readonly Notification[];
}

/** The ids the viewer sees in each list; `all` when they see everything. */
export interface DataScope {
  all: boolean;
  userIds: ReadonlySet<string>;
  projectIds: ReadonlySet<string>;
  /** Other active projects, offered only for new tasks (to people who create tasks). */
  pickProjectIds: ReadonlySet<string>;
  clientIds: ReadonlySet<string>;
  productIds: ReadonlySet<string>;
  meetingIds: ReadonlySet<string>;
  sopIds: ReadonlySet<string>;
  requirementIds: ReadonlySet<string>;
  delayIds: ReadonlySet<string>;
  dailyUpdateIds: ReadonlySet<string>;
}

/** See the comment at the top of this file. */
export function dataScope(viewer: User, source: ScopeSource): DataScope {
  const everything = (items: readonly { id: string }[]) => new Set(items.map((item) => item.id));
  if (seesAllData(viewer)) {
    return {
      all: true,
      userIds: everything(source.users),
      projectIds: everything(source.projects),
      pickProjectIds: new Set(),
      clientIds: everything(source.clients),
      productIds: everything(source.products),
      meetingIds: everything(source.meetings),
      sopIds: everything(source.sops),
      requirementIds: everything(source.requirements),
      delayIds: everything(source.delays),
      dailyUpdateIds: everything(source.dailyUpdates),
    };
  }
  const setsUp = hasPermission(viewer, 'masterData.manage');

  // Projects: their teams, the visible tasks' projects, and the parents of those.
  const projectIds = new Set<string>();
  for (const project of source.projects) {
    if (project.memberIds.includes(viewer.id) || (setsUp && project.memberIds.length === 0)) {
      projectIds.add(project.id);
    }
  }
  for (const task of source.tasks) projectIds.add(task.projectId);
  for (const project of source.projects) {
    if (projectIds.has(project.id) && project.parentId) projectIds.add(project.parentId);
  }
  const projects = source.projects.filter((project) => projectIds.has(project.id));
  const mine = new Set(
    projects.filter((project) => project.memberIds.includes(viewer.id)).map((p) => p.id),
  );
  const ofMine = (projectId: string | null) => projectId !== null && projectIds.has(projectId);

  const clientIds = new Set(projects.flatMap((project) => project.clientId ?? []));
  const productIds = new Set(
    projects.flatMap((project) => [
      ...(project.productId ? [project.productId] : []),
      ...project.systemIds,
    ]),
  );
  if (setsUp) {
    const usedClients = new Set(source.projects.flatMap((project) => project.clientId ?? []));
    const usedProducts = new Set(
      source.projects.flatMap((project) => [project.productId ?? '', ...project.systemIds]),
    );
    for (const client of source.clients) if (!usedClients.has(client.id)) clientIds.add(client.id);
    for (const product of source.products) {
      if (!usedProducts.has(product.id)) productIds.add(product.id);
    }
  }

  const meetings = source.meetings.filter(
    (meeting) =>
      meeting.createdById === viewer.id ||
      meeting.assigneeIds.includes(viewer.id) ||
      (meeting.projectId !== null && mine.has(meeting.projectId)),
  );
  const sops = source.sops.filter((sop) => sop.createdById === viewer.id || ofMine(sop.projectId));
  const requirements = source.requirements.filter(
    (requirement) => requirement.createdById === viewer.id || ofMine(requirement.projectId),
  );
  const delays = source.delays.filter((delay) => ofMine(delay.projectId));

  // People: the teams, then everyone named on what the viewer sees.
  const userIds = new Set<string>([viewer.id]);
  const add = (...ids: (string | null | undefined)[]) => {
    for (const id of ids) if (id) userIds.add(id);
  };
  for (const project of projects) add(...project.memberIds);
  if (setsUp) {
    const onTeams = new Set(source.projects.flatMap((project) => project.memberIds));
    for (const user of source.users) if (!onTeams.has(user.id)) add(user.id);
  }
  for (const task of source.tasks) {
    add(task.createdById, task.request?.byId, ...task.assigneeIds, ...task.confirmedIds);
    add(...task.watcherIds, ...(task.attachments ?? []).map((file) => file.uploadedById));
  }
  const taskIds = new Set(source.tasks.map((task) => task.id));
  for (const entry of source.activity) {
    if (!taskIds.has(entry.taskId)) continue;
    add(
      entry.actorId,
      ...entry.assigneeIds,
      ...entry.previousAssigneeIds,
      ...(entry.mentionIds ?? []),
    );
  }
  for (const meeting of meetings) add(meeting.createdById, ...meeting.assigneeIds);
  for (const sop of sops) {
    add(
      sop.createdById,
      sop.updatedById,
      sop.approvedById,
      ...sop.revisions.map((r) => r.updatedById),
    );
  }
  for (const requirement of requirements) add(requirement.createdById);
  for (const delay of delays) add(delay.createdById);
  for (const notification of source.notifications) add(notification.actorId);

  // Daily updates: their own and their teams' (canSeeDailyUpdate), and with dailyUpdates.team the
  // ones about the people and teams they see.
  const writesForOthers = managesDailyUpdates(viewer);
  const projectOf = (id: string | null) => source.projects.find((project) => project.id === id);
  const updates = source.dailyUpdates.filter(
    (update) =>
      canSeeDailyUpdate(update, viewer, projectOf(update.projectId)) ||
      (writesForOthers &&
        ((update.userId !== null && userIds.has(update.userId)) || ofMine(update.projectId))),
  );
  for (const update of updates) add(update.authorId, update.userId);

  return {
    all: false,
    userIds,
    projectIds,
    pickProjectIds: new Set(
      createsTasks(viewer)
        ? source.projects
            .filter((project) => project.active && !projectIds.has(project.id))
            .map((project) => project.id)
        : [],
    ),
    clientIds,
    productIds,
    meetingIds: everything(meetings),
    sopIds: everything(sops),
    requirementIds: everything(requirements),
    delayIds: everything(delays),
    dailyUpdateIds: everything(updates),
  };
}
