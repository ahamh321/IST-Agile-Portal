import { ErrorCode } from '../i18n/translations-en';
import {
  Client,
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
  Requirement,
  RequirementStatus,
  Role,
  Sop,
  SopStatus,
  Task,
  TaskActivity,
  TaskType,
  User,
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
}

export interface NewTaskInput extends TaskInput {
  /**
   * Required when an Admin creates the task (it skips approval): an engineer, or Tech Support for
   * their task types. Ignored for Tech Support, whose tasks wait for approval.
   */
  assigneeId: string | null;
  /** The Admin's estimate in minutes (null: the default from Settings). */
  estimateMinutes: number | null;
  /** The Done task this one follows up, if any. */
  followUpOf: string | null;
}

/** A person an Admin adds. They start with the demo password (see DEMO_PASSWORD). */
export interface NewUserInput {
  name: string;
  email: string;
  role: Role;
}

/** An Admin's changes to a person. */
export interface UserInput extends NewUserInput {
  /** False deactivates them (see User.active). */
  active: boolean;
}

/** A new product or main client: just its name. */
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
  /** Its team: active Tech Support members and engineers (see Project.memberIds). */
  memberIds?: string[];
  phase?: string | null;
  targetGoLiveDate?: string | null;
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
  /** Who does it: an engineer, or a Tech Support member for their task types (trips). */
  assigneeId: string;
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

export type TrackerTaskStatus = 'pending' | 'in-progress' | 'completed';

/**
 * The only boundary between the screens and the data source. Phase 1 binds MockPortalApi
 * (browser storage) in app.config.ts; the backend phase replaces that one line with an
 * HTTP implementation. The acting user is implied (the session or, later, the login token).
 */
export abstract class PortalApi {
  /** Checks an email and password; the backend phase returns a token here as well. */
  abstract signIn(email: string, password: string): Promise<User>;
  abstract loadAll(): Promise<PortalData>;

  // Master data, Admin only. Anything tasks use can't be deleted (that would break their
  // history): deactivate the person, or archive the project, client, task type or priority.

  /** Adds an engineer or a Tech Support member. */
  abstract createUser(input: NewUserInput): Promise<User>;
  /**
   * The role can only change while they have no tasks; engineers with active tasks stay active.
   * Deactivating someone or changing their role takes them off their projects' teams.
   */
  abstract updateUser(userId: string, input: UserInput): Promise<User>;
  abstract deleteUser(userId: string): Promise<void>;
  abstract createProduct(input: NewNamedItemInput): Promise<Product>;
  abstract updateProduct(productId: string, input: NamedItemInput): Promise<Product>;
  /** Only products no project uses. */
  abstract deleteProduct(productId: string): Promise<void>;
  abstract createProject(input: NewProjectInput): Promise<Project>;
  abstract updateProject(projectId: string, input: ProjectInput): Promise<Project>;
  /** Only projects no task uses. */
  abstract deleteProject(projectId: string): Promise<void>;
  /** Adds a configurable project phase to the master list. */
  abstract addProjectPhase(name: string): Promise<string[]>;
  /** Main clients; deleting one needs no project to use it. */
  abstract createClient(input: NewNamedItemInput): Promise<Client>;
  abstract updateClient(clientId: string, input: NamedItemInput): Promise<Client>;
  abstract deleteClient(clientId: string): Promise<void>;
  /** New task types are done by engineers; only Trip is done by Tech Support, for now. */
  abstract createTaskType(input: NewLabelInput): Promise<TaskType>;
  /** Who does the type's tasks (TaskType.doneBy) stays as it is. */
  abstract updateTaskType(typeId: string, input: LabelInput): Promise<TaskType>;
  /** Only types no task uses, and not Trip: it's the only type Tech Support do, for now. */
  abstract deleteTaskType(typeId: string): Promise<void>;
  /** A new priority starts as the most urgent; reorder it after. */
  abstract createPriority(input: NewLabelInput): Promise<Priority>;
  /** The default priority (see Settings) can't be archived. */
  abstract updatePriority(priorityId: string, input: LabelInput): Promise<Priority>;
  abstract deletePriority(priorityId: string): Promise<void>;
  /** Every priority's id, most urgent first. Returns the priorities with their new levels. */
  abstract reorderPriorities(ids: readonly string[]): Promise<Priority[]>;
  abstract updateSettings(input: PortalSettings): Promise<PortalSettings>;

  // Tasks
  abstract createTask(input: NewTaskInput): Promise<TaskChange>;
  abstract updateTask(taskId: string, input: TaskInput): Promise<TaskChange>;
  abstract deleteTask(taskId: string): Promise<void>;
  abstract approve(taskId: string, input: ApprovalInput): Promise<TaskChange>;
  abstract reject(taskId: string, reason: string): Promise<TaskChange>;
  /**
   * The assignee received the task: it goes In Progress and its countdown starts, or On Hold if
   * they already have a task in progress.
   */
  abstract confirm(taskId: string): Promise<TaskChange>;
  /** Admin: stops work on a task in progress. */
  abstract hold(taskId: string, note: string | null): Promise<TaskChange>;
  /** Admin: puts a task on hold back in progress (the assignee's other one goes on hold). */
  abstract resume(taskId: string): Promise<TaskChange>;
  /** The assignee asks an Admin to put their task on hold. */
  abstract requestHold(taskId: string, reason: string): Promise<TaskChange>;
  /** The assignee asks an Admin to put their task back in progress. */
  abstract requestResume(taskId: string): Promise<TaskChange>;
  abstract cancelRequest(taskId: string): Promise<TaskChange>;
  /** Admin: does what the assignee asked for. */
  abstract approveRequest(taskId: string): Promise<TaskChange>;
  abstract declineRequest(taskId: string, reason: string | null): Promise<TaskChange>;
  /** With an optional note: for a trip, how it went. */
  abstract complete(taskId: string, note: string | null): Promise<TaskChange>;
  abstract reassign(taskId: string, assigneeId: string): Promise<TaskChange>;
  abstract comment(taskId: string, text: string): Promise<TaskChange>;
  abstract ask(taskId: string, question: string): Promise<TaskChange>;
  abstract answer(taskId: string, questionId: string, text: string): Promise<TaskChange>;
  /** Calendar/Tracker quick status transition (Pending / In Progress / Completed). */
  abstract setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange>;

  // SOP & Approvals (Req 2)
  abstract createSop(input: SopInput): Promise<Sop>;
  abstract updateSop(sopId: string, input: SopInput): Promise<Sop>;
  abstract submitSop(sopId: string): Promise<Sop>;
  abstract approveSop(sopId: string): Promise<Sop>;
  abstract rejectSop(sopId: string, reason: string): Promise<Sop>;
  abstract deleteSop(sopId: string): Promise<void>;

  // Meetings (Req 3)
  abstract createMeeting(input: MeetingInput): Promise<Meeting>;
  abstract updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting>;
  abstract deleteMeeting(meetingId: string): Promise<void>;

  // Requirements & Excel Import (Req 7)
  abstract createRequirement(input: RequirementInput): Promise<Requirement>;
  abstract importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]>;
  abstract updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement>;
  abstract deleteRequirement(requirementId: string): Promise<void>;

  // Project Delays (Req 8)
  abstract createDelay(input: DelayInput): Promise<ProjectDelay>;
  abstract updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay>;
  abstract deleteDelay(delayId: string): Promise<void>;

  /** Marks the signed-in user's notifications as read: the given ids, or all of them. */
  abstract markNotificationsRead(ids: readonly string[] | 'all'): Promise<void>;
  abstract resetDemoData(): Promise<PortalData>;
}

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
