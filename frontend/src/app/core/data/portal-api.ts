import { ErrorCode } from '../i18n/translations-en';
import { Permission, PermissionState, RolePermissions } from '../permissions';
import {
  Client,
  DailyUpdate,
  DelaySource,
  LabelColor,
  Meeting,
  MeetingStatus,
  Notification,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectDelay,
  ProjectLookup,
  ProjectLookupKind,
  Recurrence,
  Requirement,
  RequirementStatus,
  Role,
  RoleId,
  Sop,
  SopStatus,
  Sprint,
  SprintStatus,
  Task,
  TaskActivity,
  TaskLinkType,
  TaskType,
  User,
  UserAccess,
} from '../models';

/** Everything the signed-in user may see. Tasks they can't see are left out entirely. */
export interface PortalData {
  // Master data: everyone gets all of it, archived and deactivated entries included, since
  // their names stay on tasks.
  users: User[];
  products: Product[];
  projects: Project[];
  /** Main clients. */
  clients: Client[];
  taskTypes: TaskType[];
  priorities: Priority[];
  settings: PortalSettings;
  /** Configurable project phases (e.g. Discovery, Gap Analysis, UAT, Go-Live Preparation). */
  phases: string[];
  /** Management levels, support levels and programmes (see ProjectLookup). */
  projectLookups: ProjectLookup[];
  /** Every role, archived ones included (see Role). */
  roles: Role[];
  // The user's own work, plus their projects' tasks (see canSee in task-workflow.ts).
  tasks: Task[];
  activity: TaskActivity[];
  /** The signed-in user's own notifications, newest first. */
  notifications: Notification[];
  /** Dynamic SOPs and their approval state. */
  sops: Sop[];
  /** Scheduled meetings and user assignments. */
  meetings: Meeting[];
  /** Project requirements (manual and Excel-imported). */
  requirements: Requirement[];
  /** Active and resolved project delays (client vs internal). */
  delays: ProjectDelay[];
  /** Sprints, newest first. */
  sprints: Sprint[];
  /** The daily updates the user may see (see canSeeDailyUpdate), newest day first. */
  dailyUpdates: DailyUpdate[];
  /** What each role may open and do (see permissions.ts). */
  rolePermissions: RolePermissions;
}

/** What people change on their own profile. Email and role stay with the Managers and the Admin. */
export interface ProfileInput {
  name: string;
  phone: string | null;
  jobTitle: string | null;
  bio: string | null;
  /** Left out (undefined), it's kept; null clears it. A valid email when given. */
  secondaryEmail?: string | null;
}

/** The editable fields of a task. */
export interface TaskInput {
  title: string;
  description: string;
  /** A TaskType id. */
  type: string;
  /** A Priority id. */
  priority: string;
  /** The project (which gives the product and the main client). */
  projectId: string;
  /** 'yyyy-mm-dd'. Required for the types Tech Support do (a trip's day). */
  dueDate: string | null;
  /** 'HH:mm'. Tech Support's types only (a trip's time); ignored for the others. */
  dueTime: string | null;
  /** Tech Support's types only (where the trip goes); ignored for the others. */
  location: string | null;
  // Left out (undefined), these keep what the task has.
  /** Free labels: up to MAX_TAGS, each up to MAX_TAG_LENGTH characters. */
  tags?: string[];
  /** A requirement of the task's project. */
  requirementId?: string | null;
  /** Weekly or monthly needs a due date to count from. */
  recurrence?: Recurrence;
  /** See Task.startDate: not after dueDate, never for trips. Left out, it's kept. */
  startDate?: string | null;
  /** One of the project's phases. Left out, it's kept; refused if the project doesn't have it. */
  phase?: string | null;
}

export interface NewTaskInput extends TaskInput {
  /**
   * Required when an Admin creates the task (it skips approval): one or more engineers, or Tech
   * Support for their task types (at most MAX_ASSIGNEES). Ignored for Tech Support, whose tasks
   * wait for approval.
   */
  assigneeIds: string[];
  /** The Admin's estimate in minutes (null: the default from Settings). */
  estimateMinutes: number | null;
  /** The Done task this one follows up, if any. */
  followUpOf: string | null;
}

/** A person an Admin adds. They start with the demo password (see DEMO_PASSWORD). */
export interface NewUserInput {
  name: string;
  email: string;
  /** An active role (Role.id), never the Admin's. */
  role: RoleId;
  /** Their position at the company (free text); null clears it, and leaving it out keeps it. */
  jobTitle?: string | null;
  /** Required in the People form; left out (undefined), it's kept. */
  phone?: string | null;
  /** The day they joined the company: optional, not in the future. Left out, it's kept. */
  joinedOn?: string | null;
}

/** An Admin's changes to a person. */
export interface UserInput extends NewUserInput {
  /** False deactivates them (see User.active). */
  active: boolean;
}

/** A new main client: its name and contact details (see Client). */
export interface NewClientInput {
  name: string;
  email: string;
  phone: string;
  address: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  joinedOn: string | null;
}

export interface ClientInput extends NewClientInput {
  /** False archives it. */
  active: boolean;
}

/** A new entry of a project lookup list (management level, support level or programme). */
export interface NewProjectLookupInput {
  kind: ProjectLookupKind;
  name: string;
}

export interface ProjectLookupInput {
  name: string;
  active: boolean;
}

/** A new role (see Role). Only the Admin (rbac.manage) adds or changes roles. */
export interface NewRoleInput {
  name: string;
  nameAr: string;
}

export interface RoleInput extends NewRoleInput {
  /** False archives it: its people keep it, but nobody new gets it. */
  active: boolean;
}

/** A new product: just its name. */
export interface NewNamedItemInput {
  name: string;
}

/** Changes to a product or main client. */
export interface NamedItemInput extends NewNamedItemInput {
  /** False archives it (see Project.active). */
  active: boolean;
}

/**
 * A new project. Only `name` is required; product/systems, main client, team, phase, and
 * target go-live date are all optional and can be added or edited later.
 */
export interface NewProjectInput {
  name: string;
  productId?: string | null;
  systemIds?: string[];
  clientId?: string | null;
  /** Its team: active people of any role (see Project.memberIds). */
  memberIds?: string[];
  phase?: string | null;
  targetGoLiveDate?: string | null;
  // Required on create; on update, left out (undefined) keeps what the project has.
  description?: string;
  startDate?: string | null;
  endDate?: string | null;
  phases?: string[];
  managementLevelId?: string | null;
  supportLevelId?: string | null;
  programmeIds?: string[];
  /** Makes it a subproject of a top-level project (see Project.parentId). */
  parentId?: string | null;
  /** By user id, for members of memberIds only; others are dropped. */
  memberJoinedOn?: Record<string, string>;
  /**
   * Its related projects (see Project.relatedIds); left out keeps them. A new link goes to an
   * active, open project other than itself, its parent and its subprojects (`related-invalid`).
   */
  relatedIds?: string[];
  /**
   * New projects only: the project it's created from as a related project. It must be in
   * relatedIds (`related-invalid`); ignored on updates.
   */
  createdFromId?: string | null;
}

export interface ProjectInput extends NewProjectInput {
  active: boolean;
}

/** A new task type or priority. */
export interface NewLabelInput {
  name: string;
  nameAr: string;
  color: LabelColor;
}

/** An Admin's changes to a task type or priority. */
export interface LabelInput extends NewLabelInput {
  /** False archives it. */
  active: boolean;
}

export interface ApprovalInput {
  /**
   * Who does it: one or more engineers, or Tech Support members for their task types (trips), at
   * most MAX_ASSIGNEES. They share it, and each confirms receipt.
   */
  assigneeIds: string[];
  /** A Priority id. */
  priority: string;
  dueDate: string | null;
  /** How long the task should take, in minutes; the assignee's countdown starts from this. */
  estimateMinutes: number;
}

/** What every command returns: the task as it is now, plus the activity entries it added. */
export interface TaskChange {
  task: Task;
  added: TaskActivity[];
  /**
   * Other tasks the command changed as well, usually none. Each person has one task in progress
   * at a time, so putting a task in progress puts their other one on hold.
   */
  others: Task[];
}

export interface SopStepInput {
  id?: string;
  title: string;
  description: string;
  note: string;
  completed: boolean;
}

export interface SopInput {
  title: string;
  description: string;
  projectId: string | null;
  steps: SopStepInput[];
  /** Optional status when saving (e.g. 'draft' | 'pending-approval' | 'approved'). */
  status?: SopStatus;
  /** Summary of changes recorded in revision history. */
  revisionSummary?: string;
}

export interface MeetingInput {
  title: string;
  description: string;
  date: string;
  time: string;
  projectId: string | null;
  assigneeIds: string[];
  location: string | null;
  status?: MeetingStatus;
}

export interface RequirementInput {
  projectId: string;
  code: string;
  title: string;
  description: string;
  module: string;
  priority: string;
  status: RequirementStatus;
}

export interface RequirementImportItem {
  code: string;
  title: string;
  description: string;
  module: string;
  priority: string;
  status: RequirementStatus;
}

export interface DelayInput {
  projectId: string;
  source: DelaySource;
  reason: string;
  startDate: string;
  expectedResolutionDate: string | null;
  actualResolutionDate: string | null;
  notes: string;
}

/**
 * A daily update as written. Set `userId` for a person's update (your own, or a Manager's for a
 * team member), or `projectId` for a project's team (Managers only), not both.
 */
export interface DailyUpdateInput {
  /** 'yyyy-mm-dd', today or earlier. */
  date: string;
  userId: string | null;
  projectId: string | null;
  done: string;
  next: string;
  blockers: string;
}

export type TrackerTaskStatus = 'pending' | 'in-progress' | 'completed';

/** A line of a task's checklist, as saved: an id keeps an existing line. */
export interface ChecklistItemInput {
  id?: string;
  text: string;
  done: boolean;
}

/** A file to attach: its content as a data URL (base64). */
export interface AttachmentUpload {
  name: string;
  type: string;
  dataUrl: string;
}

/** An attachment's content, for download or preview. */
export interface AttachmentContent {
  name: string;
  type: string;
  dataUrl: string;
}

/** One subtask a Manager splits off a task: who does it and how long it should take. */
export interface SubtaskInput {
  title: string;
  /** Empty: the parent's description. */
  description: string;
  /** One or more people, as on any task. */
  assigneeIds: string[];
  /** Null: the default estimate (Settings). */
  estimateMinutes: number | null;
  /** Null: the parent's due date. */
  dueDate: string | null;
}

/** Sprint planning for one task: its sprint (null: the backlog) and story points. */
export interface TaskPlanInput {
  sprintId: string | null;
  storyPoints: number | null;
}

export interface SprintInput {
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
  status: SprintStatus;
}

/**
 * A session the API opened: the user, and the token that proves who they are. Every later request
 * carries the token (the Session keeps it), and the API takes the acting user from it, never from
 * anything else the browser says. The backend phase returns the same thing, or sets the token as
 * an HTTP-only cookie instead.
 */
export interface SignedIn {
  user: User;
  token: string;
}

/** Signing in and loading everything the signed-in user may see. */
export interface SessionApi {
  /** Checks an email and password, and opens a session. */
  signIn(email: string, password: string): Promise<SignedIn>;
  /**
   * The local copy's "Switch user": a session for anyone active, without a password. Refused
   * (`not-allowed`) in the published build; the backend doesn't offer it.
   */
  switchUser(userId: string): Promise<SignedIn>;
  /**
   * The local copy's "Switch user" list: every active account, for someone signed in. The loaded
   * data holds only what the user may see (data-scope.ts), so the menu can't use it. Refused
   * (`not-allowed`) in the published build.
   */
  demoAccounts(): Promise<User[]>;
  /** Ends the current session, so its token no longer works. Fine when there is none. */
  signOut(): Promise<void>;
  loadAll(): Promise<PortalData>;
  resetDemoData(): Promise<PortalData>;
  /**
   * Calls `listener` when the data changes somewhere else (another tab now; the server's push
   * messages later), so the screens can reload. Returns a function that stops listening.
   */
  onExternalChange(listener: () => void): () => void;
  /** The signed-in user chooses a new password (see PASSWORD_RULES). */
  changePassword(currentPassword: string, newPassword: string): Promise<User>;
  /** The signed-in user's own profile: name, phone, job title, bio. */
  updateProfile(input: ProfileInput): Promise<User>;
  /** The signed-in user's picture, as a data URL (see profile.ts); null removes it. */
  setProfilePicture(dataUrl: string | null): Promise<User>;
}

/**
 * Master data, Admin only. Anything tasks use can't be deleted (that would break their history):
 * deactivate the person, or archive the project, client, task type or priority.
 */
export interface MasterDataApi {
  /** Adds an engineer or a Tech Support member. */
  createUser(input: NewUserInput): Promise<User>;
  /**
   * The role can only change while they have no tasks; engineers with active tasks stay active.
   * Deactivating someone or changing their role takes them off their projects' teams.
   */
  updateUser(userId: string, input: UserInput): Promise<User>;
  deleteUser(userId: string): Promise<void>;
  createProduct(input: NewNamedItemInput): Promise<Product>;
  updateProduct(productId: string, input: NamedItemInput): Promise<Product>;
  /** Only products no project uses. */
  deleteProduct(productId: string): Promise<void>;
  createProject(input: NewProjectInput): Promise<Project>;
  updateProject(projectId: string, input: ProjectInput): Promise<Project>;
  /** Only projects no task uses. */
  deleteProject(projectId: string): Promise<void>;
  /**
   * Marks it complete (Project.completedAt): refused while any of its tasks is open
   * (`project-has-open-tasks`) or any active subproject is still open (`project-has-open-subprojects`).
   */
  completeProject(projectId: string): Promise<Project>;
  /** Opens a completed project again. */
  reopenProject(projectId: string): Promise<Project>;
  /** Adds a configurable project phase to the master list. */
  addProjectPhase(name: string): Promise<string[]>;
  /** Main clients; deleting one needs no project to use it. */
  createClient(input: NewClientInput): Promise<Client>;
  updateClient(clientId: string, input: ClientInput): Promise<Client>;
  deleteClient(clientId: string): Promise<void>;
  /** Management levels, support levels and programmes; deleting one needs no project to use it. */
  createProjectLookup(input: NewProjectLookupInput): Promise<ProjectLookup>;
  updateProjectLookup(lookupId: string, input: ProjectLookupInput): Promise<ProjectLookup>;
  deleteProjectLookup(lookupId: string): Promise<void>;
  /**
   * Roles (rbac.manage: the Admin). A new one starts with no permissions; its id comes from its
   * name. The Admin role can't be changed (`role-locked`). Deleting one needs nobody to have it
   * (`role-in-use`: archive it instead), and removes its matrix entry.
   */
  createRole(input: NewRoleInput): Promise<Role>;
  updateRole(roleId: string, input: RoleInput): Promise<Role>;
  deleteRole(roleId: string): Promise<void>;
  /** New task types are done by engineers; only Trip is done by Tech Support, for now. */
  createTaskType(input: NewLabelInput): Promise<TaskType>;
  /** Who does the type's tasks (TaskType.doneBy) stays as it is. */
  updateTaskType(typeId: string, input: LabelInput): Promise<TaskType>;
  /** Only types no task uses, and not Trip: it's the only type Tech Support do, for now. */
  deleteTaskType(typeId: string): Promise<void>;
  /** A new priority starts as the most urgent; reorder it after. */
  createPriority(input: NewLabelInput): Promise<Priority>;
  /** The default priority (see Settings) can't be archived. */
  updatePriority(priorityId: string, input: LabelInput): Promise<Priority>;
  deletePriority(priorityId: string): Promise<void>;
  /** Every priority's id, most urgent first. Returns the priorities with their new levels. */
  reorderPriorities(ids: readonly string[]): Promise<Priority[]>;
  updateSettings(input: PortalSettings): Promise<PortalSettings>;
  /**
   * Gives the person a new temporary password, returned once so the Admin can pass it on; they
   * must choose their own when they next sign in.
   */
  resetPassword(userId: string): Promise<string>;
  /**
   * The Admin's role-permission matrix (`rbac.manage`). Locked settings keep their fixed values
   * (see isLocked); returns the matrix as saved.
   */
  updateRolePermissions(matrix: RolePermissions): Promise<RolePermissions>;
  /**
   * A person's access: role defaults, individual settings, effective permissions and their
   * history (`rbac.manage`, else `admin-only`).
   */
  userAccess(userId: string): Promise<UserAccess>;
  /**
   * Sets one individual permission ('inherit' removes it), logged with the optional reason. Not on
   * one's own account (`own-account`), an Admin's or a locked permission
   * (`override-not-allowed`); unknown permissions are `permission-invalid`. Someone who no longer
   * does tasks or goes on trips leaves their teams.
   */
  setPermissionOverride(userId: string, input: PermissionOverrideInput): Promise<UserAccess>;
  /** Removes every individual permission (each one logged): the role decides again. */
  resetPermissionOverrides(userId: string, reason: string | null): Promise<UserAccess>;
}

/** One individual permission to set (see MasterDataApi.setPermissionOverride). */
export interface PermissionOverrideInput {
  permission: Permission;
  state: PermissionState;
  reason: string | null;
}

/** Tasks and their workflow (see task-workflow.ts). */
export interface TaskApi {
  createTask(input: NewTaskInput): Promise<TaskChange>;
  updateTask(taskId: string, input: TaskInput): Promise<TaskChange>;
  deleteTask(taskId: string): Promise<void>;
  approve(taskId: string, input: ApprovalInput): Promise<TaskChange>;
  reject(taskId: string, reason: string): Promise<TaskChange>;
  /**
   * One of the people on the task received it. The first confirmation starts it: In Progress with
   * its countdown running, or On Hold if anyone on it already has a task in progress. Later ones
   * are recorded and change nothing else.
   */
  confirm(taskId: string): Promise<TaskChange>;
  /** Admin: stops work on a task in progress. */
  hold(taskId: string, note: string | null): Promise<TaskChange>;
  /** Admin: puts a task on hold back in progress (each assignee's other one goes on hold). */
  resume(taskId: string): Promise<TaskChange>;
  /** The assignee asks an Admin to put their task on hold. */
  requestHold(taskId: string, reason: string): Promise<TaskChange>;
  /** The assignee asks an Admin to put their task back in progress. */
  requestResume(taskId: string): Promise<TaskChange>;
  cancelRequest(taskId: string): Promise<TaskChange>;
  /** Admin: does what the assignee asked for. */
  approveRequest(taskId: string): Promise<TaskChange>;
  declineRequest(taskId: string, reason: string | null): Promise<TaskChange>;
  /** With an optional note: for a trip, how it went. */
  complete(taskId: string, note: string | null): Promise<TaskChange>;
  /** Admin: replaces the people on an active task (those who stay keep their confirmation). */
  reassign(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange>;
  /**
   * Its creator, its people or a Manager: the people on an active task become `assigneeIds`.
   * Those added confirm themselves; nobody confirmed left sends a started task back to Assigned.
   */
  setAssignees(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange>;
  /** `mentionIds`: people the comment mentions (@name), who must be able to see the task. */
  comment(taskId: string, text: string, mentionIds?: readonly string[]): Promise<TaskChange>;
  /** The author changes a comment, or an unanswered question. */
  editEntry(
    taskId: string,
    entryId: string,
    text: string,
    mentionIds?: readonly string[],
  ): Promise<TaskChange>;
  /** The author or a Manager deletes a comment: its text goes, the entry says it was deleted. */
  deleteEntry(taskId: string, entryId: string): Promise<TaskChange>;
  /** Replaces the checklist (its subtasks). */
  setChecklist(taskId: string, items: readonly ChecklistItemInput[]): Promise<TaskChange>;
  addLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange>;
  removeLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange>;
  /** Starts or stops hearing about the task. */
  setWatching(taskId: string, watching: boolean): Promise<TaskChange>;
  /** See ATTACHMENT_TYPES and the size limits in attachments.ts. */
  addAttachment(taskId: string, file: AttachmentUpload): Promise<TaskChange>;
  removeAttachment(taskId: string, attachmentId: string): Promise<TaskChange>;
  downloadAttachment(taskId: string, attachmentId: string): Promise<AttachmentContent>;
  /** Adds time worked by hand (minutes), with an optional note. */
  logTime(taskId: string, minutes: number, note: string | null): Promise<TaskChange>;
  /**
   * Admin: splits the task into subtasks (up to MAX_SUBTASKS at a time), each assigned straight
   * away to someone on the project's team. Returns the parent, with the subtasks in `others`.
   */
  addSubtasks(taskId: string, subtasks: readonly SubtaskInput[]): Promise<TaskChange>;
  /** Admin: the task's sprint and story points. */
  planTask(taskId: string, input: TaskPlanInput): Promise<TaskChange>;
  /** Puts back a task its deleter removed in the last few minutes (see RESTORE_WINDOW_MS). */
  restoreTask(taskId: string): Promise<TaskChange>;
  ask(taskId: string, question: string): Promise<TaskChange>;
  answer(taskId: string, questionId: string, text: string): Promise<TaskChange>;
  /**
   * The calendar's quick status change, through the same rules as the task page (see
   * TRACKER_ACTIONS): confirm or resume, mark done, or put on hold.
   */
  setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange>;
}

/** The signed-in user's notifications. */
export interface NotificationApi {
  /** Marks the signed-in user's notifications as read: the given ids, or all of them. */
  markNotificationsRead(ids: readonly string[] | 'all'): Promise<void>;
}

/** SOPs and their approval (Req 2). */
export interface SopApi {
  createSop(input: SopInput): Promise<Sop>;
  updateSop(sopId: string, input: SopInput): Promise<Sop>;
  submitSop(sopId: string): Promise<Sop>;
  approveSop(sopId: string): Promise<Sop>;
  rejectSop(sopId: string, reason: string): Promise<Sop>;
  deleteSop(sopId: string): Promise<void>;
}

/** Meetings (Req 3). */
export interface MeetingApi {
  createMeeting(input: MeetingInput): Promise<Meeting>;
  updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting>;
  deleteMeeting(meetingId: string): Promise<void>;
}

/** Project requirements, typed in or imported from Excel (Req 7). */
export interface RequirementApi {
  createRequirement(input: RequirementInput): Promise<Requirement>;
  importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]>;
  updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement>;
  deleteRequirement(requirementId: string): Promise<void>;
}

/** Sprints, planned by the Managers and the Admin. */
export interface SprintApi {
  createSprint(input: SprintInput): Promise<Sprint>;
  /** Completing a sprint sends its unfinished tasks back to the backlog. */
  updateSprint(sprintId: string, input: SprintInput): Promise<Sprint>;
  /** Its tasks go back to the backlog. */
  deleteSprint(sprintId: string): Promise<void>;
}

/** Project delays (Req 8). */
export interface DelayApi {
  createDelay(input: DelayInput): Promise<ProjectDelay>;
  updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay>;
  deleteDelay(delayId: string): Promise<void>;
}

/** Daily updates: everyone's own, and the Managers' for team members and project teams. */
export interface DailyUpdateApi {
  createDailyUpdate(input: DailyUpdateInput): Promise<DailyUpdate>;
  updateDailyUpdate(updateId: string, input: DailyUpdateInput): Promise<DailyUpdate>;
  deleteDailyUpdate(updateId: string): Promise<void>;
}

/**
 * The only boundary between the screens and the data source. Phase 1 binds MockPortalApi
 * (browser storage) in app.config.ts; the backend phase replaces that one line with an
 * HTTP implementation. The acting user is implied (the session or, later, the login token).
 *
 * It is the sum of the domain interfaces above (interface segregation): code that needs only one
 * domain can depend on that interface alone. The abstract class is the DI token; the interface
 * of the same name gives it the members (declaration merging).
 */
export interface PortalApi
  extends
    SessionApi,
    MasterDataApi,
    TaskApi,
    NotificationApi,
    SopApi,
    MeetingApi,
    RequirementApi,
    DelayApi,
    SprintApi,
    DailyUpdateApi {}

export abstract class PortalApi {}

/**
 * A request the API refused. It carries a code, not a sentence, so the screen can show the
 * message in the user's language (`errors.<code>` in the translations). The real backend will
 * return the same codes.
 */
export class PortalApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(code);
    this.name = 'PortalApiError';
  }
}
