import { Service, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { DEMO_DATA } from '../demo-mode';
import { ErrorCode, EN } from '../i18n/translations-en';
import {
  Client,
  DailyUpdate,
  Meeting,
  PortalSettings,
  Role,
  Priority,
  Product,
  Project,
  ProjectDelay,
  ProjectLookup,
  Requirement,
  Sop,
  Sprint,
  TaskLinkType,
  TaskType,
  User,
  UserAccess,
} from '../models';
import { RolePermissions, defaultRolePermissions } from '../permissions';
import { Session } from '../session';
import { DEFAULT_ESTIMATE_MINUTES, DEFAULT_WORK_SCHEDULE } from '../time-tracking';
import {
  ApprovalInput,
  AttachmentContent,
  AttachmentUpload,
  ChecklistItemInput,
  ClientInput,
  DailyUpdateInput,
  DelayInput,
  LabelInput,
  MeetingInput,
  NamedItemInput,
  NewClientInput,
  NewRoleInput,
  NewLabelInput,
  NewNamedItemInput,
  NewProjectLookupInput,
  NewProjectInput,
  NewTaskInput,
  NewUserInput,
  PortalApi,
  PortalApiError,
  PermissionOverrideInput,
  PortalData,
  ProfileInput,
  ProjectInput,
  ProjectLookupInput,
  RoleInput,
  RequirementImportItem,
  RequirementInput,
  SignedIn,
  SopInput,
  SprintInput,
  SubtaskInput,
  TaskChange,
  TaskInput,
  TaskPlanInput,
  TrackerTaskStatus,
  UserInput,
} from './portal-api';

/**
 * Every request carries it; the API refuses changes without it, so another site can't make the
 * browser send them (see RequireClientHeaderMiddleware in the backend).
 */
const CLIENT_HEADER = 'X-IST-Client';

/** How often an open page fetches what others changed (also when the tab comes back into view). */
export const REFRESH_EVERY_MS = 60_000;

/** Stands in for the session token: the real one is an HttpOnly cookie script can't read. */
const COOKIE_SESSION = 'cookie';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * The PortalApi on the backend (backend/src/IstAgilePortal.Api), over HTTP. The session is an
 * HttpOnly cookie the API sets at sign-in, so nothing that proves who the user is sits where
 * script can read it. Refusals arrive as `{ code, params }` and become PortalApiErrors, as the
 * mock API's do.
 */
@Service({ autoProvided: false })
export class HttpPortalApi implements PortalApi {
  private readonly session = inject(Session);
  private readonly demoData = inject(DEMO_DATA);
  private readonly base = `${environment.apiUrl}/api`;

  // ------------------------------------------------------------------ session

  async signIn(email: string, password: string): Promise<SignedIn> {
    const { user } = await this.send<{ user: User }>('POST', 'session', { email, password });
    return { user, token: COOKIE_SESSION };
  }

  async switchUser(userId: string): Promise<SignedIn> {
    const { user } = await this.send<{ user: User }>('POST', 'demo/switch-user', { userId });
    return { user, token: COOKIE_SESSION };
  }

  demoAccounts(): Promise<User[]> {
    return this.send<User[]>('GET', 'demo/accounts');
  }

  async signOut(): Promise<void> {
    await this.send('DELETE', 'session');
  }

  /** What the signed-in user may see. Signed out there is nothing to load. */
  async loadAll(): Promise<PortalData> {
    if (this.session.isSignedIn()) {
      try {
        return await this.send<PortalData>('GET', 'data');
      } catch (error) {
        if (!(error instanceof PortalApiError) || error.code !== 'sign-in-required') throw error;
        // The server ended the session (idle, signed out elsewhere, password reset): follow it.
      }
    }
    return emptyData();
  }

  /** The local copy's "Reset demo data": the API replaces everything with the demo data. */
  async resetDemoData(): Promise<PortalData> {
    if (!this.demoData) throw new PortalApiError('not-allowed');
    await this.send('POST', 'demo/reset', this.demoData());
    return this.loadAll();
  }

  /** Others change the shared data: reload every minute, and whenever the tab is shown again. */
  onExternalChange(listener: () => void): () => void {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') listener();
    };
    const timer = globalThis.setInterval?.(() => {
      if (globalThis.document?.visibilityState !== 'hidden') listener();
    }, REFRESH_EVERY_MS);
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    return () => {
      globalThis.clearInterval?.(timer);
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
    };
  }

  changePassword(currentPassword: string, newPassword: string): Promise<User> {
    return this.send('PUT', 'account/password', { currentPassword, newPassword });
  }

  updateProfile(input: ProfileInput): Promise<User> {
    return this.send('PUT', 'account/profile', input);
  }

  setProfilePicture(dataUrl: string | null): Promise<User> {
    return this.send('PUT', 'account/picture', { dataUrl });
  }

  markNotificationsRead(ids: readonly string[] | 'all'): Promise<void> {
    return this.send('POST', 'notifications/read', ids === 'all' ? { all: true } : { ids });
  }

  // ------------------------------------------------------------------ master data

  createUser(input: NewUserInput): Promise<User> {
    return this.send('POST', 'users', input);
  }

  updateUser(userId: string, input: UserInput): Promise<User> {
    return this.send('PUT', `users/${id(userId)}`, input);
  }

  deleteUser(userId: string): Promise<void> {
    return this.send('DELETE', `users/${id(userId)}`);
  }

  async resetPassword(userId: string): Promise<string> {
    const { password } = await this.send<{ password: string }>(
      'POST',
      `users/${id(userId)}/reset-password`,
    );
    return password;
  }

  createProduct(input: NewNamedItemInput): Promise<Product> {
    return this.send('POST', 'products', input);
  }

  updateProduct(productId: string, input: NamedItemInput): Promise<Product> {
    return this.send('PUT', `products/${id(productId)}`, input);
  }

  deleteProduct(productId: string): Promise<void> {
    return this.send('DELETE', `products/${id(productId)}`);
  }

  createProject(input: NewProjectInput): Promise<Project> {
    return this.send('POST', 'projects', input);
  }

  updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    return this.send('PUT', `projects/${id(projectId)}`, input);
  }

  deleteProject(projectId: string): Promise<void> {
    return this.send('DELETE', `projects/${id(projectId)}`);
  }

  completeProject(projectId: string): Promise<Project> {
    return this.send('POST', `projects/${id(projectId)}/complete`);
  }

  reopenProject(projectId: string): Promise<Project> {
    return this.send('POST', `projects/${id(projectId)}/reopen`);
  }

  addProjectPhase(name: string): Promise<string[]> {
    return this.send('POST', 'project-phases', { name });
  }

  createClient(input: NewClientInput): Promise<Client> {
    return this.send('POST', 'clients', input);
  }

  updateClient(clientId: string, input: ClientInput): Promise<Client> {
    return this.send('PUT', `clients/${id(clientId)}`, input);
  }

  deleteClient(clientId: string): Promise<void> {
    return this.send('DELETE', `clients/${id(clientId)}`);
  }

  createProjectLookup(input: NewProjectLookupInput): Promise<ProjectLookup> {
    return this.send('POST', 'project-lookups', input);
  }

  updateProjectLookup(lookupId: string, input: ProjectLookupInput): Promise<ProjectLookup> {
    return this.send('PUT', `project-lookups/${id(lookupId)}`, input);
  }

  deleteProjectLookup(lookupId: string): Promise<void> {
    return this.send('DELETE', `project-lookups/${id(lookupId)}`);
  }

  createRole(input: NewRoleInput): Promise<Role> {
    return this.send('POST', 'roles', input);
  }

  updateRole(roleId: string, input: RoleInput): Promise<Role> {
    return this.send('PUT', `roles/${id(roleId)}`, input);
  }

  deleteRole(roleId: string): Promise<void> {
    return this.send('DELETE', `roles/${id(roleId)}`);
  }

  createTaskType(input: NewLabelInput): Promise<TaskType> {
    return this.send('POST', 'task-types', input);
  }

  updateTaskType(typeId: string, input: LabelInput): Promise<TaskType> {
    return this.send('PUT', `task-types/${id(typeId)}`, input);
  }

  deleteTaskType(typeId: string): Promise<void> {
    return this.send('DELETE', `task-types/${id(typeId)}`);
  }

  createPriority(input: NewLabelInput): Promise<Priority> {
    return this.send('POST', 'priorities', input);
  }

  updatePriority(priorityId: string, input: LabelInput): Promise<Priority> {
    return this.send('PUT', `priorities/${id(priorityId)}`, input);
  }

  deletePriority(priorityId: string): Promise<void> {
    return this.send('DELETE', `priorities/${id(priorityId)}`);
  }

  reorderPriorities(ids: readonly string[]): Promise<Priority[]> {
    return this.send('PUT', 'priorities/order', { ids });
  }

  updateSettings(input: PortalSettings): Promise<PortalSettings> {
    return this.send('PUT', 'settings', input);
  }

  updateRolePermissions(matrix: RolePermissions): Promise<RolePermissions> {
    return this.send('PUT', 'role-permissions', matrix);
  }

  userAccess(userId: string): Promise<UserAccess> {
    return this.send('GET', `users/${id(userId)}/access`);
  }

  setPermissionOverride(userId: string, input: PermissionOverrideInput): Promise<UserAccess> {
    return this.send('PUT', `users/${id(userId)}/access`, input);
  }

  resetPermissionOverrides(userId: string, reason: string | null): Promise<UserAccess> {
    return this.send('POST', `users/${id(userId)}/access/reset`, { reason });
  }

  // ------------------------------------------------------------------ tasks

  createTask(input: NewTaskInput): Promise<TaskChange> {
    return this.send('POST', 'tasks', input);
  }

  updateTask(taskId: string, input: TaskInput): Promise<TaskChange> {
    return this.send('PUT', task(taskId), input);
  }

  deleteTask(taskId: string): Promise<void> {
    return this.send('DELETE', task(taskId));
  }

  restoreTask(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'restore'));
  }

  approve(taskId: string, input: ApprovalInput): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'approve'), input);
  }

  reject(taskId: string, reason: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'reject'), { reason });
  }

  confirm(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'confirm'));
  }

  hold(taskId: string, note: string | null): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'hold'), { note });
  }

  resume(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'resume'));
  }

  requestHold(taskId: string, reason: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'request-hold'), { reason });
  }

  requestResume(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'request-resume'));
  }

  cancelRequest(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'cancel-request'));
  }

  approveRequest(taskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'approve-request'));
  }

  declineRequest(taskId: string, reason: string | null): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'decline-request'), { reason });
  }

  complete(taskId: string, note: string | null): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'complete'), { note });
  }

  reassign(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'reassign'), { assigneeIds });
  }

  setAssignees(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'assignees'), { assigneeIds });
  }

  comment(taskId: string, text: string, mentionIds: readonly string[] = []): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'comments'), { text, mentionIds });
  }

  editEntry(
    taskId: string,
    entryId: string,
    text: string,
    mentionIds: readonly string[] = [],
  ): Promise<TaskChange> {
    return this.send('PUT', task(taskId, `entries/${id(entryId)}`), { text, mentionIds });
  }

  deleteEntry(taskId: string, entryId: string): Promise<TaskChange> {
    return this.send('DELETE', task(taskId, `entries/${id(entryId)}`));
  }

  ask(taskId: string, question: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'questions'), { question });
  }

  answer(taskId: string, questionId: string, text: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'answers'), { questionId, text });
  }

  setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'tracker-status'), { status });
  }

  setChecklist(taskId: string, items: readonly ChecklistItemInput[]): Promise<TaskChange> {
    return this.send('PUT', task(taskId, 'checklist'), { items });
  }

  addLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'links'), { type, otherTaskId });
  }

  removeLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    return this.send('DELETE', task(taskId, `links/${id(type)}/${id(otherTaskId)}`));
  }

  setWatching(taskId: string, watching: boolean): Promise<TaskChange> {
    return this.send('PUT', task(taskId, 'watching'), { watching });
  }

  addAttachment(taskId: string, file: AttachmentUpload): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'attachments'), file);
  }

  removeAttachment(taskId: string, attachmentId: string): Promise<TaskChange> {
    return this.send('DELETE', task(taskId, `attachments/${id(attachmentId)}`));
  }

  downloadAttachment(taskId: string, attachmentId: string): Promise<AttachmentContent> {
    return this.send('GET', task(taskId, `attachments/${id(attachmentId)}`));
  }

  logTime(taskId: string, minutes: number, note: string | null): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'time'), { minutes, note });
  }

  addSubtasks(taskId: string, subtasks: readonly SubtaskInput[]): Promise<TaskChange> {
    return this.send('POST', task(taskId, 'subtasks'), { subtasks });
  }

  planTask(taskId: string, input: TaskPlanInput): Promise<TaskChange> {
    return this.send('PUT', task(taskId, 'plan'), input);
  }

  // ------------------------------------------------------------------ SOPs, meetings, records

  createSop(input: SopInput): Promise<Sop> {
    return this.send('POST', 'sops', input);
  }

  updateSop(sopId: string, input: SopInput): Promise<Sop> {
    return this.send('PUT', `sops/${id(sopId)}`, input);
  }

  submitSop(sopId: string): Promise<Sop> {
    return this.send('POST', `sops/${id(sopId)}/submit`);
  }

  approveSop(sopId: string): Promise<Sop> {
    return this.send('POST', `sops/${id(sopId)}/approve`);
  }

  rejectSop(sopId: string, reason: string): Promise<Sop> {
    return this.send('POST', `sops/${id(sopId)}/reject`, { reason });
  }

  deleteSop(sopId: string): Promise<void> {
    return this.send('DELETE', `sops/${id(sopId)}`);
  }

  createMeeting(input: MeetingInput): Promise<Meeting> {
    return this.send('POST', 'meetings', input);
  }

  updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting> {
    return this.send('PUT', `meetings/${id(meetingId)}`, input);
  }

  deleteMeeting(meetingId: string): Promise<void> {
    return this.send('DELETE', `meetings/${id(meetingId)}`);
  }

  createRequirement(input: RequirementInput): Promise<Requirement> {
    return this.send('POST', 'requirements', input);
  }

  importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]> {
    return this.send('POST', 'requirements/import', { projectId, items });
  }

  updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement> {
    return this.send('PUT', `requirements/${id(requirementId)}`, input);
  }

  deleteRequirement(requirementId: string): Promise<void> {
    return this.send('DELETE', `requirements/${id(requirementId)}`);
  }

  createDelay(input: DelayInput): Promise<ProjectDelay> {
    return this.send('POST', 'delays', input);
  }

  updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay> {
    return this.send('PUT', `delays/${id(delayId)}`, input);
  }

  deleteDelay(delayId: string): Promise<void> {
    return this.send('DELETE', `delays/${id(delayId)}`);
  }

  createSprint(input: SprintInput): Promise<Sprint> {
    return this.send('POST', 'sprints', input);
  }

  updateSprint(sprintId: string, input: SprintInput): Promise<Sprint> {
    return this.send('PUT', `sprints/${id(sprintId)}`, input);
  }

  deleteSprint(sprintId: string): Promise<void> {
    return this.send('DELETE', `sprints/${id(sprintId)}`);
  }

  createDailyUpdate(input: DailyUpdateInput): Promise<DailyUpdate> {
    return this.send('POST', 'daily-updates', input);
  }

  updateDailyUpdate(updateId: string, input: DailyUpdateInput): Promise<DailyUpdate> {
    return this.send('PUT', `daily-updates/${id(updateId)}`, input);
  }

  deleteDailyUpdate(updateId: string): Promise<void> {
    return this.send('DELETE', `daily-updates/${id(updateId)}`);
  }

  // ------------------------------------------------------------------ the wire

  /**
   * One request. A refusal becomes a PortalApiError with the API's code; a code this frontend
   * doesn't know becomes 'unknown', and no answer at all 'offline'. When the API says the
   * session is over, the user is signed out here too.
   */
  private async send<T = void>(method: Method, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.base}/${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          [CLIENT_HEADER]: '1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new PortalApiError('offline');
    }
    if (response.status === 204) return undefined as T;
    const payload: unknown = await response.json().catch(() => null);
    if (response.ok) return payload as T;
    const { code, params } = refusal(payload);
    if (code === 'sign-in-required' && this.session.isSignedIn()) this.session.signOut();
    throw new PortalApiError(code, params);
  }
}

/** The API's `{ code, params }`, checked: only codes the frontend can put into words. */
function refusal(payload: unknown): { code: ErrorCode; params: Record<string, string> } {
  const value = (payload ?? {}) as { code?: unknown; params?: unknown };
  const known = typeof value.code === 'string' && Object.hasOwn(EN.errors, value.code);
  const params: Record<string, string> = {};
  if (value.params && typeof value.params === 'object') {
    for (const [key, item] of Object.entries(value.params)) {
      if (typeof item === 'string') params[key] = item;
    }
  }
  return { code: known ? (value.code as ErrorCode) : 'unknown', params };
}

/** One path segment: ids come from data, so they are encoded. */
function id(value: string): string {
  return encodeURIComponent(value);
}

function task(taskId: string, action?: string): string {
  return action ? `tasks/${id(taskId)}/${action}` : `tasks/${id(taskId)}`;
}

/** What a signed-out visitor holds: nothing. */
function emptyData(): PortalData {
  return {
    users: [],
    products: [],
    projects: [],
    clients: [],
    taskTypes: [],
    priorities: [],
    settings: {
      defaultEstimateMinutes: DEFAULT_ESTIMATE_MINUTES,
      defaultPriorityId: '',
      workSchedule: DEFAULT_WORK_SCHEDULE,
    },
    phases: [],
    projectLookups: [],
    roles: [],
    tasks: [],
    activity: [],
    notifications: [],
    sops: [],
    meetings: [],
    requirements: [],
    delays: [],
    sprints: [],
    dailyUpdates: [],
    rolePermissions: defaultRolePermissions(),
  };
}
