/**
 * Managers run the workflow (approvals, assignments, master data). There is one Admin account,
 * to fall back on: it can do everything a Manager can, and it alone manages the Managers.
 */
export type Role = 'tech-support' | 'engineer' | 'manager' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  /**
   * False once an Admin deactivates them: they can't sign in or be given tasks, but their name
   * stays on their tasks. People with no task history can be deleted instead.
   */
  active: boolean;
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
   * The team: the Tech Support members and engineers responsible for the project. They see all of
   * its tasks, and only its engineers can be given them (the Admin can bypass that).
   */
  memberIds: string[];
  /** Current dynamic project phase (e.g. "Gap Analysis", "UAT", "Go-Live Preparation"). */
  phase: string | null;
  /** Target go-live date ('yyyy-mm-dd'), editable by authorized users. */
  targetGoLiveDate: string | null;
  /** False once archived: it stays on its tasks, but can't be chosen for new ones. */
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

/** Who does the tasks of a type: engineers, or Tech Support (for trips, client visits). */
export type TaskDoneBy = Extract<Role, 'engineer' | 'tech-support'>;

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

/** Defaults an Admin can change (master data → Settings). */
export interface PortalSettings {
  /** The estimate a task gets when it's assigned, unless the Admin changes it (minutes). */
  defaultEstimateMinutes: number;
  /** The priority new tasks start with. */
  defaultPriorityId: string;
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
  /** Tech Support's tasks only: the time it starts ('HH:mm')… */
  dueTime: string | null;
  /** …and where, if not simply at the client's. Null for engineers' tasks. */
  location: string | null;
  status: TaskStatus;
  createdById: string;
  /**
   * Who does it, set on approval: an engineer, or a Tech Support member for the types Tech
   * Support do (TaskType.doneBy), such as trips.
   */
  assigneeId: string | null;
  rejectionReason: string | null;
  followUpOf: FollowUpOf | null;
  /** Estimated working time in minutes. The Admin sets it when assigning (4 hours by default). */
  estimateMinutes: number | null;
  /** Work timer: minutes worked in earlier runs… */
  workedMinutes: number;
  /** …and when the current run started (ISO date-time); set only while In Progress. */
  workStartedAt: string | null;
  /** The assignee's open request to put it on hold or resume it, until an Admin decides. */
  request: WorkRequest | null;
  createdAt: string; // ISO date-time
  updatedAt: string; // ISO date-time
}

export type ActivityType =
  | 'created'
  | 'updated'
  | 'approved'
  | 'rejected'
  | 'reassigned'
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
  | 'request-cancelled'; // the assignee withdrew the request

export interface TaskActivity {
  id: string;
  taskId: string;
  type: ActivityType;
  actorId: string;
  at: string; // ISO date-time
  text: string | null; // comment, question, answer, rejection reason or done note
  assigneeId: string | null; // 'approved' and 'reassigned'
  previousAssigneeId: string | null; // 'reassigned': who had the task before
  questionId: string | null; // 'answer': the question it answers
  /**
   * 'follow-up': the follow-up task that was created. 'paused': the task started instead.
   * 'confirmed': the task in progress that this one waits behind.
   */
  relatedTaskId: string | null;
  changedFields: (keyof Task)[] | null; // 'updated'
}

/** What a notification is about; each has a sentence under `notifications.types`. */
export type NotificationType =
  | 'task-submitted' // to Admins: a new task waits for approval
  | 'task-approved' // to the creator: approved and assigned to someone
  | 'task-assigned' // to the assignee: a task is now theirs
  | 'task-rejected' // to the creator
  | 'task-unassigned' // to the previous assignee, after a reassignment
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
  | 'task-resumed'; // to the assignee and the creator

export interface Notification {
  id: string;
  /** Who it's for. */
  userId: string;
  type: NotificationType;
  /** What it's about: a task (the only kind of subject for now). */
  subject: 'task';
  /** The task's id (IST-1004). */
  subjectId: string;
  /** Kept so the notification still makes sense after the task is deleted. */
  subjectTitle: string;
  /** Who did it. Never the same person as userId. */
  actorId: string;
  /** The other person, for "assigned to {assignee}" and "reassigned to {assignee}". */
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

