import type { Permission, PermissionEffect, PermissionState } from './permissions';

/**
 * A role's id (Role.id). Roles are master data the Admin defines, each with its own permissions
 * (see permissions.ts); the task workflow goes by those permissions too (tasks.create,
 * tasks.manage, tasks.work, trips.work). Only the Admin role is fixed: ADMIN_ROLE.
 */
export type RoleId = string;

/**
 * The one fixed role: the Admins'. It has every permission but doing tasks and going on trips, and
 * can't be changed. Any Admin may give it to someone else.
 */
export const ADMIN_ROLE: RoleId = 'admin';

/**
 * The original Admin account (admin@ist.example), the one to fall back on: it always stays an
 * active Admin (`original-admin-fixed`), so there is always one. Other Admins are managed like
 * anyone else, by Admins.
 */
export const ORIGINAL_ADMIN_ID = 'u-admin';

/** A role the Admin defines in Master data → Roles & permissions. */
export interface Role {
  id: RoleId;
  /** Unique (ignoring case) across every role's name and nameAr. 2–40 characters. */
  name: string;
  /** The Arabic name; falls back to `name` when empty. */
  nameAr: string;
  /** False once archived: people keep it, but it can't be given to anyone new. */
  active: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: RoleId;
  /**
   * What they may do (derived, never stored as data of its own): the API fills it from the role,
   * the matrix and their individual settings (see effectivePermissions) on every user it returns.
   * The Admin has every permission but tasks.work and trips.work.
   */
  permissions: Permission[];
  /**
   * Whether the Admin gave them individual permissions (see UserAccess). Only told to people who
   * manage master data or roles; everyone else gets false (or nothing, from older data).
   */
  hasOverrides?: boolean;
  /**
   * False once an Admin deactivates them: they can't sign in or be given tasks, but their name
   * stays on their tasks. People with no task history can be deleted instead.
   */
  active: boolean;
  /**
   * True while they still have a temporary password (a new account, or one an Admin reset): the
   * published site asks them to choose their own before anything else.
   */
  mustChangePassword: boolean;
  // Their profile, which they edit themselves (see the profile page).
  /** A phone number to reach them, as typed. */
  phone: string | null;
  /** E.g. "Senior .NET engineer". */
  jobTitle: string | null;
  /** A few words about them. */
  bio: string | null;
  /** Their picture: a small image as a data URL (see PROFILE_PICTURE_* in profile.ts). */
  avatar: string | null;
  /** A second email to reach them (optional; they set it on their profile). Not for signing in. */
  secondaryEmail: string | null;
  /** The day they joined the company ('yyyy-mm-dd', optional; set in Master data → People). */
  joinedOn: string | null;
}

/**
 * One individual permission: the Admin's exception to a person's role (table
 * UserPermissionOverrides). At most one per person and permission.
 */
export interface PermissionOverride {
  userId: string;
  permission: Permission;
  effect: PermissionEffect;
  /** Why (optional, at most TEXT_LIMITS.accessReason characters). */
  reason: string | null;
  /** Who set it last. */
  grantedById: string;
  createdAt: string;
  updatedAt: string;
}

/** One change to someone's individual permissions (table PermissionAuditLog). */
export interface PermissionAuditEntry {
  id: number;
  /** Whose permissions changed. */
  userId: string;
  permission: Permission;
  previousState: PermissionState;
  newState: PermissionState;
  changedById: string;
  reason: string | null;
  at: string;
}

/**
 * A person's access, for the Admin (rbac.manage): `user.permissions` are the effective ones,
 * `roleDefaults` what their role gives, `overrides` their individual settings, and `audit` the
 * history of those, newest first.
 */
export interface UserAccess {
  user: User;
  roleDefaults: Permission[];
  overrides: PermissionOverride[];
  audit: PermissionAuditEntry[];
}

/** One of IST's products: Forwarding, Shipping, Fleet, Yard… */
export interface Product {
  id: string;
  name: string;
  /** False once archived: its projects keep it, but new projects can't use it. */
  active: boolean;
}

/**
 * One IST project at one company, named after its company and/or systems. Tasks belong to a
 * project. A company with several projects can link to a main client.
 * Non-essential fields (systems/product, client, team, phase, target go-live date) are optional
 * on creation and can be added or updated later.
 */
export interface Project {
  id: string;
  name: string;
  /** Primary IST system/product id (optional; synced with systemIds[0] for backward compatibility). */
  productId: string | null;
  /** Multiple IST systems/products associated with this project. */
  systemIds: string[];
  /** The main client, when the company has several projects; null when none is set. */
  clientId: string | null;
  /**
   * The team: the people responsible for the project, of any role. They see all of its tasks, and
   * only those whose role does a task's type can be given it (the Admin can bypass the team).
   */
  memberIds: string[];
  /** Current dynamic project phase (e.g. "Gap Analysis", "UAT", "Go-Live Preparation"). */
  phase: string | null;
  /** Target go-live date ('yyyy-mm-dd'), editable by authorized users. */
  targetGoLiveDate: string | null;
  /** False once archived: it stays on its tasks, but can't be chosen for new ones. */
  active: boolean;
  /** What the project is about. Required for new projects (older ones may have ''). */
  description: string;
  /** 'yyyy-mm-dd'. Required for new projects (null on older ones). */
  startDate: string | null;
  /** 'yyyy-mm-dd', optional; not before startDate. */
  endDate: string | null;
  /** The phases it goes through, in order: names from PortalData.phases. `phase` is the current one. */
  phases: string[];
  /** A ProjectLookup of kind 'management-level', optional. */
  managementLevelId: string | null;
  /** A ProjectLookup of kind 'support-level', optional. */
  supportLevelId: string | null;
  /** ProjectLookups of kind 'programme', optional. */
  programmeIds: string[];
  /**
   * The project this one is a subproject of, or null. One level only: a parent is a top-level
   * project, and a project with subprojects can't become one. A subproject has its own team,
   * tasks and details, like any project.
   */
  parentId: string | null;
  /** When each team member joined the project ('yyyy-mm-dd'), by user id; optional per member. */
  memberJoinedOn: Record<string, string>;
  /**
   * When it was marked complete (ISO), or null while it's open. A completed project takes no new
   * tasks (like an archived one); it needs every task Done or Rejected first, and can be reopened.
   */
  completedAt: string | null;
  /** Who marked it complete, or null. */
  completedById: string | null;
  /**
   * Its related projects: two-way links apart from subprojects (no hierarchy). If A lists B, B
   * lists A. Never itself, its parent or its subprojects; at most MAX_RELATED_PROJECTS.
   */
  relatedIds: string[];
  /**
   * The project it was created from as a new related project (one of its relatedIds), or null. The
   * Projects page shows it under that project. Cleared when their link is removed.
   */
  createdFromId: string | null;
}

/** The most related projects a project can have. */
export const MAX_RELATED_PROJECTS = 20;

/** The kinds of project lookup lists in Master data. */
export type ProjectLookupKind = 'management-level' | 'support-level' | 'programme';

/**
 * An entry of one of the project lookup lists the Managers keep in Master data: management
 * levels, support levels and programmes. Names are unique within a kind (ignoring case).
 */
export interface ProjectLookup {
  id: string;
  kind: ProjectLookupKind;
  name: string;
  /** False once archived: projects keep it, but can't choose it anew. */
  active: boolean;
}

/**
 * A main client: a company with several projects, e.g. Eagle Trans with ForwardingEagleTrans,
 * FleetEagleTrans and ShippingEagleTrans. Lists of projects can be filtered by it.
 */
export interface Client {
  id: string;
  name: string;
  /** False once archived, like a project. */
  active: boolean;
  // Contact details. Required for new clients and when one is edited; older ones may have ''.
  email: string;
  phone: string;
  address: string;
  /** The person responsible for the account at the client, with their phone and email. */
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  /** The day they became a client ('yyyy-mm-dd'), optional; not in the future. */
  joinedOn: string | null;
}

/** Colors a task type or a priority can have (see LABEL_COLORS in task-meta.ts). */
export type LabelColor =
  'red' | 'orange' | 'amber' | 'emerald' | 'teal' | 'sky' | 'blue' | 'violet' | 'pink' | 'slate';

/**
 * Master data shown as a colored label in both languages: task types and priorities. An Admin
 * manages them, like projects and clients.
 */
export interface Label {
  id: string;
  /** The name in English… */
  name: string;
  /** …and in Arabic ('' shows the English name in Arabic too). */
  nameAr: string;
  color: LabelColor;
  /** False once archived: it stays on its tasks, but can't be chosen for new ones. */
  active: boolean;
}

/**
 * Who does the tasks of a type. The stored values are kept from when roles were fixed:
 * 'engineer' means people whose role has `tasks.work` ("people who do tasks"), 'tech-support'
 * people whose role has `trips.work` ("people who go on trips", client visits).
 */
export type TaskDoneBy = 'engineer' | 'tech-support';

/** A kind of task: Bug, Feature, Trip… */
export interface TaskType extends Label {
  /**
   * Who is assigned its tasks. Engineers for most types; Tech Support for Trip, which is the only
   * such type for now (Master data shows it, but doesn't change it yet).
   */
  doneBy: TaskDoneBy;
}

/** How urgent a task is: Low, Medium… */
export interface Priority extends Label {
  /** 1 is the least urgent. Lists show and sort priorities by it. */
  level: number;
}

/**
 * When people work, so countdowns only use up working time. Days are 0 (Sunday) to 6 (Saturday);
 * IST works Sunday to Thursday.
 */
export interface WorkSchedule {
  days: number[];
  /** 'HH:mm', the start of the working day… */
  start: string;
  /** …and its end ('HH:mm', after the start). */
  end: string;
}

/** Defaults an Admin can change (master data → Settings). */
export interface PortalSettings {
  /** The estimate a task gets when it's assigned, unless the Admin changes it (minutes). */
  defaultEstimateMinutes: number;
  /** The priority new tasks start with. */
  defaultPriorityId: string;
  /** Working days and hours: the countdown of a task in progress runs only then. */
  workSchedule: WorkSchedule;
}

/**
 * Pending Approval → Assigned → In Progress ⇄ On Hold → Done (Rejected ends it early).
 * Each person has at most one task In Progress: the one whose countdown is running.
 */
export type TaskStatus =
  'pending-approval' | 'rejected' | 'assigned' | 'in-progress' | 'on-hold' | 'done';

/**
 * The assignee's request to stop or restart work. They can't put a task on hold or resume it
 * themselves: they ask, and an Admin approves or declines.
 */
export interface WorkRequest {
  type: 'hold' | 'resume';
  /** The assignee who asked. */
  byId: string;
  at: string; // ISO date-time
  /** Why it should stop (required for 'hold'). */
  reason: string | null;
}

/** The Done task a follow-up continues, as it was when the follow-up was created. */
export interface FollowUpOf {
  id: string;
  title: string;
  /** True once the original task has been deleted. */
  deleted: boolean;
}

/** One line of a task's checklist (its subtasks). */
export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

/**
 * How one task relates to another. Stored on the task it starts from; the other task shows the
 * inverse ("blocks" there reads "is blocked by").
 */
export type TaskLinkType = 'blocks' | 'relates' | 'duplicates';

export interface TaskLink {
  type: TaskLinkType;
  taskId: string;
}

/** A file on a task. Its content is fetched separately (PortalApi.downloadAttachment). */
export interface Attachment {
  id: string;
  /** The file name, cleaned of path characters. */
  name: string;
  /** Its MIME type, one of ATTACHMENT_TYPES. */
  type: string;
  /** In bytes. */
  size: number;
  uploadedById: string;
  at: string; // ISO date-time
}

/** How often a task comes back: when it's done, the next one is created for the next date. */
export type Recurrence = 'none' | 'weekly' | 'monthly';

export interface Task {
  id: string; // e.g. 'IST-1001'
  title: string;
  description: string;
  /** The TaskType's id. */
  type: string;
  /** The Priority's id. */
  priority: string;
  /** The project, which also gives the product and the main client. */
  projectId: string;
  /** 'yyyy-mm-dd'. For Tech Support's tasks (trips), the day it happens, which they need. */
  dueDate: string | null;
  /** 'yyyy-mm-dd', optional: when work should start. Not after dueDate (the end). Not for trips. */
  startDate: string | null;
  /** One of its project's phases (Project.phases), optional. */
  phase: string | null;
  /** Tech Support's tasks only: the time it starts ('HH:mm')… */
  dueTime: string | null;
  /** …and where, if not simply at the client's. Null for engineers' tasks. */
  location: string | null;
  status: TaskStatus;
  createdById: string;
  /**
   * Who does it, set on approval: one or more engineers, or Tech Support members for the types
   * Tech Support do (TaskType.doneBy), such as trips. Everyone on it is equal (a shared task), in
   * the order they were added. Empty while Pending Approval or Rejected, at least one otherwise,
   * at most MAX_ASSIGNEES.
   */
  assigneeIds: string[];
  /**
   * The people on it who confirmed they received it, in `assigneeIds` order. Empty while
   * Assigned; the first confirmation starts it (In Progress, or On Hold when someone on it is busy).
   */
  confirmedIds: string[];
  rejectionReason: string | null;
  followUpOf: FollowUpOf | null;
  /** Estimated working time in minutes. The Admin sets it when assigning (4 hours by default). */
  estimateMinutes: number | null;
  /** Work timer: minutes worked in earlier runs… */
  workedMinutes: number;
  /** …and when the current run started (ISO date-time); set only while In Progress. */
  workStartedAt: string | null;
  /** One assignee's open request to put it on hold or resume it, until an Admin decides. */
  request: WorkRequest | null;
  /** Free labels to group and filter tasks by ("vpn", "month-end"…). */
  tags: string[];
  /** Its subtasks, ticked off one by one. */
  checklist: ChecklistItem[];
  /** Other tasks it blocks, relates to or duplicates. */
  links: TaskLink[];
  /** The project requirement it implements, if any. */
  requirementId: string | null;
  /** People who asked to hear about it, besides its creator and assignees. */
  watcherIds: string[];
  attachments: Attachment[];
  /** Repeats weekly or monthly (from its due date) once it's done. */
  recurrence: Recurrence;
  /** The sprint it's planned in; null in the backlog. */
  sprintId: string | null;
  /** The Managers' size estimate for sprint planning. */
  storyPoints: number | null;
  /**
   * The task this one is a subtask of, when a Manager split a task into several. Subtasks are
   * tasks like any other (their own engineer, countdown and timeline); they can't be split again.
   */
  parentId: string | null;
  createdAt: string; // ISO date-time
  updatedAt: string; // ISO date-time
}

export type ActivityType =
  | 'created'
  | 'updated'
  | 'approved'
  | 'rejected'
  | 'reassigned' // a Manager replaced the people on it (assigneeIds: the new set)
  | 'assignees-changed' // people added (assigneeIds) or taken off (previousAssigneeIds)
  | 'confirmed'
  | 'completed'
  | 'comment'
  | 'question'
  | 'answer'
  | 'follow-up'
  | 'paused' // an Admin put it on hold (text: a note); with relatedTaskId, to start that task
  | 'resumed' // an Admin put it in progress
  | 'hold-requested' // the assignee asked to put it on hold (text: why)
  | 'resume-requested' // the assignee asked to resume it
  | 'hold-approved' // an Admin approved the request: now on hold
  | 'resume-approved' // an Admin approved the request: in progress again
  | 'request-declined' // an Admin declined the request (text: why, optional)
  | 'request-cancelled' // the assignee withdrew the request
  | 'time-logged' // someone logged work by hand (minutes, text: a note)
  | 'attachment-added' // text: the file name
  | 'attachment-removed' // text: the file name
  | 'link-added' // relatedTaskId, with text: the link type
  | 'link-removed' // relatedTaskId, with text: the link type
  | 'recurred' // done, and the next one was created (relatedTaskId)
  | 'subtask-added' // a Manager split it: relatedTaskId is the new subtask
  | 'subtask-completed' // one of its subtasks was marked done (relatedTaskId)
  | 'restored'; // put back right after being deleted

export interface TaskActivity {
  id: string;
  taskId: string;
  type: ActivityType;
  actorId: string;
  at: string; // ISO date-time
  text: string | null; // comment, question, answer, rejection reason or done note
  /**
   * 'approved': the people given it. 'reassigned': the whole new set. 'assignees-changed': the
   * people added. Empty for the other entries.
   */
  assigneeIds: string[];
  /** 'reassigned': the whole previous set. 'assignees-changed': the people taken off. */
  previousAssigneeIds: string[];
  questionId: string | null; // 'answer': the question it answers
  /**
   * 'follow-up': the follow-up task that was created. 'paused': the task started instead.
   * 'confirmed': the task in progress that this one waits behind.
   */
  relatedTaskId: string | null;
  changedFields: (keyof Task)[] | null; // 'updated'
  /** 'comment': the people it mentions (@name), who are notified. */
  mentionIds: string[] | null;
  /** 'time-logged': how long. */
  minutes: number | null;
  /** Comments and questions: when their author last changed the text. */
  editedAt: string | null;
  /** Comments: when it was deleted (the text is gone; the entry stays in the timeline). */
  deletedAt: string | null;
}

/** What a notification is about; each has a sentence under `notifications.types`. */
export type NotificationType =
  | 'task-submitted' // to Admins: a new task waits for approval
  | 'task-approved' // to the creator: approved and assigned to someone
  | 'task-assigned' // to the assignee: a task is now theirs
  | 'task-rejected' // to the creator
  | 'task-unassigned' // to the previous assignee, after a reassignment
  | 'task-removed' // to someone taken off a shared task
  | 'task-confirmed' // to the creator: the assignee started
  | 'question-asked' // to the creator and Admins: needs an answer
  | 'question-answered' // to the assignee who asked
  | 'your-task-completed' // to the creator: done, the client can be told
  | 'task-completed' // to Admins
  | 'comment-added' // to the creator and the assignee
  | 'task-updated' // to the assignee, when an Admin edits the task
  | 'task-deleted' // to the creator and the assignee
  | 'hold-requested' // to Admins: the assignee asks to put a task on hold
  | 'resume-requested' // to Admins: the assignee asks to resume a task
  | 'request-declined' // to the assignee
  | 'task-on-hold' // to the assignee and the creator
  | 'task-resumed' // to the assignee and the creator
  | 'mentioned' // to whoever a comment mentions
  | 'task-due-soon' // to the assignee: due today or tomorrow (text: the date)
  | 'task-overdue' // to the assignee: past its due date (text: the date)
  | 'meeting-invited' // to the people invited
  | 'meeting-updated' // to the people invited, when it changes
  | 'meeting-cancelled' // to the people invited
  | 'sop-submitted' // to Admins: an SOP waits for approval
  | 'sop-approved' // to its author
  | 'sop-rejected' // to its author (text: why)
  | 'delay-recorded' // to the project's team and the Admins (text: the reason)
  | 'subtask-added' // to the parent's assignee: their task was split
  | 'subtask-completed' // to the parent's assignee and creator: a subtask is done
  | 'daily-update-for-you' // to the person a Manager wrote a daily update for (text: what was done)
  | 'team-daily-update'; // to a project's team: a Manager wrote its daily update (text: what was done)

/** What a notification is about, which decides where opening it leads. */
export type NotificationSubject = 'task' | 'meeting' | 'sop' | 'project' | 'daily-update';

export interface Notification {
  id: string;
  /** Who it's for. */
  userId: string;
  type: NotificationType;
  /** What it's about: a task, a meeting, an SOP, a project (for a delay) or a daily update. */
  subject: NotificationSubject;
  /** Its id (IST-1004 for a task). */
  subjectId: string;
  /** Kept so the notification still makes sense after the subject is deleted. */
  subjectTitle: string;
  /** Who did it. Never the same person as userId. */
  actorId: string;
  /**
   * The other person, for "assigned to {assignee}" and "reassigned to {assignee}": the first of
   * the people given the task, when there are several.
   */
  assigneeId: string | null;
  /** A rejection reason, comment, question or answer, shown under the sentence. */
  text: string | null;
  at: string; // ISO date-time
  readAt: string | null;
}

// --- SOP & Approvals (Req 2) ---

export type SopStatus = 'draft' | 'pending-approval' | 'approved' | 'rejected';

export interface SopStep {
  id: string;
  order: number;
  title: string;
  description: string;
  /** Separate note/comment specific to this SOP line. */
  note: string;
  completed: boolean;
}

export interface SopRevision {
  version: number;
  updatedAt: string; // ISO date-time
  updatedById: string;
  summary: string;
  status: SopStatus;
}

export interface Sop {
  id: string;
  title: string;
  description: string;
  projectId: string | null;
  /** Latest version number, incremented when saved/updated. */
  version: number;
  status: SopStatus;
  steps: SopStep[];
  createdById: string;
  updatedById: string;
  approvedById: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  revisions: SopRevision[];
  createdAt: string;
  updatedAt: string;
}

// --- Meetings & Calendar Tracker (Req 3) ---

export type MeetingStatus = 'scheduled' | 'in-progress' | 'completed' | 'cancelled';

export interface Meeting {
  id: string;
  title: string;
  description: string;
  /** 'yyyy-mm-dd' */
  date: string;
  /** 'HH:mm' */
  time: string;
  projectId: string | null;
  assigneeIds: string[];
  location: string | null;
  status: MeetingStatus;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

// --- Requirements & Excel Upload (Req 7) ---

export type RequirementStatus = 'draft' | 'approved' | 'in-progress' | 'completed';

export interface Requirement {
  id: string;
  projectId: string;
  code: string;
  title: string;
  description: string;
  module: string;
  /** A Priority id (master data). */
  priority: string;
  status: RequirementStatus;
  source: 'manual' | 'excel';
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

// --- Project Delay Tracking (Req 8) ---

export type DelaySource = 'client' | 'internal';

export interface ProjectDelay {
  id: string;
  projectId: string;
  source: DelaySource;
  reason: string;
  /** 'yyyy-mm-dd' */
  startDate: string;
  /** 'yyyy-mm-dd' | null */
  expectedResolutionDate: string | null;
  /** 'yyyy-mm-dd' | null; null indicates an active delay, non-null indicates resolved. */
  actualResolutionDate: string | null;
  notes: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

// --- Sprints ---

export type SprintStatus = 'planned' | 'active' | 'completed';

/**
 * A time box of work. Managers plan tasks into it (Task.sprintId) with story points; its burndown
 * follows the points still open each day.
 */
export interface Sprint {
  id: string;
  name: string;
  goal: string;
  /** 'yyyy-mm-dd' */
  startDate: string;
  /** 'yyyy-mm-dd', on or after the start. */
  endDate: string;
  status: SprintStatus;
  createdAt: string;
  updatedAt: string;
}

// --- Daily updates ---

/**
 * A standup-style daily update: what was done, what's next and what's in the way. It is about
 * one person (`userId`) or one project's team (`projectId`): exactly one of the two is set.
 * People write their own; Managers (`dailyUpdates.team`) also write them for team members and
 * for a project's team. There is at most one per person, or per team, and date.
 */
export interface DailyUpdate {
  id: string;
  /** 'yyyy-mm-dd': the day it's about, today or earlier. */
  date: string;
  /** Whose update it is, when it's a person's; null for a team's. */
  userId: string | null;
  /** The project whose team it's for; null for a person's. */
  projectId: string | null;
  /** Who wrote it: the person themselves, or a Manager. */
  authorId: string;
  done: string;
  /** Empty when not given. */
  next: string;
  /** Empty when nothing is in the way. */
  blockers: string;
  createdAt: string;
  updatedAt: string;
}
