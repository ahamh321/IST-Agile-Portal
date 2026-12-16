import { Service } from '@angular/core';
import {
  Client,
  DailyUpdate,
  Meeting,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectDelay,
  ProjectLookup,
  Requirement,
  Role,
  Sop,
  Sprint,
  TaskLinkType,
  TaskType,
  User,
  UserAccess,
} from '../models';
import { RolePermissions } from '../permissions';
import { MockAttachments } from './mock/mock-attachments';
import { MockDailyUpdates } from './mock/mock-daily-updates';
import { MockDatabase } from './mock/mock-database';
import { MockDelays } from './mock/mock-delays';
import { MockMasterData } from './mock/mock-master-data';
import { MockMeetings } from './mock/mock-meetings';
import { MockRequirements } from './mock/mock-requirements';
import { MockSession } from './mock/mock-session';
import { MockSops } from './mock/mock-sops';
import { MockSprints } from './mock/mock-sprints';
import { MockSubtasks } from './mock/mock-subtasks';
import { MockTaskDetails } from './mock/mock-task-details';
import { MockTasks } from './mock/mock-tasks';
import { TaskAccess } from './mock/task-access';
import { TaskJournal } from './mock/task-journal';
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
  PermissionOverrideInput,
  PortalData,
  ProfileInput,
  ProjectInput,
  ProjectLookupInput,
  RoleInput,
  RequirementImportItem,
  RequirementInput,
  SopInput,
  SignedIn,
  SprintInput,
  SubtaskInput,
  TaskChange,
  TaskInput,
  TaskPlanInput,
  TrackerTaskStatus,
  UserInput,
} from './portal-api';

export {
  DEMO_DATA_STORAGE_KEY,
  MOCK_LATENCY_MS,
  PUBLISHED_DATA_STORAGE_KEY,
} from './mock/mock-database';

/**
 * Stand-in for the backend. Keeps the data in localStorage: the demo data in the local copy, and
 * in the published build only what people enter, on top of the people and master data (see
 * DEMO_DATA). Enforces the same rules the real API will (see task-workflow.ts), including who can
 * see which task, and creates the notifications (see notifications.ts) in the same save as each
 * activity entry. The acting user comes from the Session, the way a server reads it from the login
 * token. Refusals are PortalApiErrors with a code the UI translates.
 *
 * This class only routes each call to the handler of its domain (in `mock/`), which all share one
 * MockDatabase: its storage, ids, latency and acting user.
 */
@Service({ autoProvided: false })
export class MockPortalApi implements PortalApi {
  private readonly db = new MockDatabase();
  private readonly journal = new TaskJournal(this.db);
  private readonly access = new TaskAccess(this.db, this.journal);
  private readonly session = new MockSession(this.db);
  private readonly masterData = new MockMasterData(this.db);
  private readonly tasks = new MockTasks(this.db, this.journal, this.access);
  private readonly taskDetails = new MockTaskDetails(this.db, this.journal, this.access);
  private readonly attachments = new MockAttachments(this.db, this.journal, this.access);
  private readonly sprints = new MockSprints(this.db);
  private readonly subtasks = new MockSubtasks(this.db, this.journal, this.access);
  private readonly sops = new MockSops(this.db);
  private readonly meetings = new MockMeetings(this.db);
  private readonly requirements = new MockRequirements(this.db);
  private readonly delays = new MockDelays(this.db);
  private readonly dailyUpdates = new MockDailyUpdates(this.db);

  // Session and notifications

  signIn(email: string, password: string): Promise<SignedIn> {
    return this.session.signIn(email, password);
  }
  switchUser(userId: string): Promise<SignedIn> {
    return this.session.switchUser(userId);
  }

  demoAccounts(): Promise<User[]> {
    return this.session.demoAccounts();
  }
  signOut(): Promise<void> {
    return this.session.signOut();
  }

  /**
   * For specs: opens a session for `userId` without a password and returns its token (the
   * spec helper `signInAs` uses it). Not part of PortalApi, so the screens can't call it.
   */
  openSessionForTesting(userId: string): string {
    const token = this.db.openSession(userId);
    this.db.persist();
    return token;
  }
  loadAll(): Promise<PortalData> {
    return this.session.loadAll();
  }
  resetDemoData(): Promise<PortalData> {
    return this.session.resetDemoData();
  }
  markNotificationsRead(ids: readonly string[] | 'all'): Promise<void> {
    return this.session.markNotificationsRead(ids);
  }
  onExternalChange(listener: () => void): () => void {
    return this.session.onExternalChange(listener);
  }
  changePassword(currentPassword: string, newPassword: string): Promise<User> {
    return this.session.changePassword(currentPassword, newPassword);
  }
  updateProfile(input: ProfileInput): Promise<User> {
    return this.session.updateProfile(input);
  }
  setProfilePicture(dataUrl: string | null): Promise<User> {
    return this.session.setProfilePicture(dataUrl);
  }

  // Master data

  createUser(input: NewUserInput): Promise<User> {
    return this.masterData.createUser(input);
  }
  updateUser(userId: string, input: UserInput): Promise<User> {
    return this.masterData.updateUser(userId, input);
  }
  deleteUser(userId: string): Promise<void> {
    return this.masterData.deleteUser(userId);
  }
  createProduct(input: NewNamedItemInput): Promise<Product> {
    return this.masterData.createProduct(input);
  }
  updateProduct(productId: string, input: NamedItemInput): Promise<Product> {
    return this.masterData.updateProduct(productId, input);
  }
  deleteProduct(productId: string): Promise<void> {
    return this.masterData.deleteProduct(productId);
  }
  createProject(input: NewProjectInput): Promise<Project> {
    return this.masterData.createProject(input);
  }
  updateProject(projectId: string, input: ProjectInput): Promise<Project> {
    return this.masterData.updateProject(projectId, input);
  }
  deleteProject(projectId: string): Promise<void> {
    return this.masterData.deleteProject(projectId);
  }
  completeProject(projectId: string): Promise<Project> {
    return this.masterData.completeProject(projectId);
  }
  reopenProject(projectId: string): Promise<Project> {
    return this.masterData.reopenProject(projectId);
  }
  addProjectPhase(name: string): Promise<string[]> {
    return this.masterData.addProjectPhase(name);
  }
  createClient(input: NewClientInput): Promise<Client> {
    return this.masterData.createClient(input);
  }
  updateClient(clientId: string, input: ClientInput): Promise<Client> {
    return this.masterData.updateClient(clientId, input);
  }
  deleteClient(clientId: string): Promise<void> {
    return this.masterData.deleteClient(clientId);
  }
  createProjectLookup(input: NewProjectLookupInput): Promise<ProjectLookup> {
    return this.masterData.createProjectLookup(input);
  }
  updateProjectLookup(lookupId: string, input: ProjectLookupInput): Promise<ProjectLookup> {
    return this.masterData.updateProjectLookup(lookupId, input);
  }
  deleteProjectLookup(lookupId: string): Promise<void> {
    return this.masterData.deleteProjectLookup(lookupId);
  }
  createRole(input: NewRoleInput): Promise<Role> {
    return this.masterData.createRole(input);
  }
  updateRole(roleId: string, input: RoleInput): Promise<Role> {
    return this.masterData.updateRole(roleId, input);
  }
  deleteRole(roleId: string): Promise<void> {
    return this.masterData.deleteRole(roleId);
  }
  createTaskType(input: NewLabelInput): Promise<TaskType> {
    return this.masterData.createTaskType(input);
  }
  updateTaskType(typeId: string, input: LabelInput): Promise<TaskType> {
    return this.masterData.updateTaskType(typeId, input);
  }
  deleteTaskType(typeId: string): Promise<void> {
    return this.masterData.deleteTaskType(typeId);
  }
  createPriority(input: NewLabelInput): Promise<Priority> {
    return this.masterData.createPriority(input);
  }
  updatePriority(priorityId: string, input: LabelInput): Promise<Priority> {
    return this.masterData.updatePriority(priorityId, input);
  }
  deletePriority(priorityId: string): Promise<void> {
    return this.masterData.deletePriority(priorityId);
  }
  reorderPriorities(ids: readonly string[]): Promise<Priority[]> {
    return this.masterData.reorderPriorities(ids);
  }
  updateSettings(input: PortalSettings): Promise<PortalSettings> {
    return this.masterData.updateSettings(input);
  }
  resetPassword(userId: string): Promise<string> {
    return this.masterData.resetPassword(userId);
  }
  updateRolePermissions(matrix: RolePermissions): Promise<RolePermissions> {
    return this.masterData.updateRolePermissions(matrix);
  }
  userAccess(userId: string): Promise<UserAccess> {
    return this.masterData.userAccess(userId);
  }
  setPermissionOverride(userId: string, input: PermissionOverrideInput): Promise<UserAccess> {
    return this.masterData.setPermissionOverride(userId, input);
  }
  resetPermissionOverrides(userId: string, reason: string | null): Promise<UserAccess> {
    return this.masterData.resetPermissionOverrides(userId, reason);
  }

  // Tasks

  createTask(input: NewTaskInput): Promise<TaskChange> {
    return this.tasks.createTask(input);
  }
  updateTask(taskId: string, input: TaskInput): Promise<TaskChange> {
    return this.tasks.updateTask(taskId, input);
  }
  deleteTask(taskId: string): Promise<void> {
    return this.tasks.deleteTask(taskId);
  }
  approve(taskId: string, input: ApprovalInput): Promise<TaskChange> {
    return this.tasks.approve(taskId, input);
  }
  reject(taskId: string, reason: string): Promise<TaskChange> {
    return this.tasks.reject(taskId, reason);
  }
  confirm(taskId: string): Promise<TaskChange> {
    return this.tasks.confirm(taskId);
  }
  hold(taskId: string, note: string | null): Promise<TaskChange> {
    return this.tasks.hold(taskId, note);
  }
  resume(taskId: string): Promise<TaskChange> {
    return this.tasks.resume(taskId);
  }
  requestHold(taskId: string, reason: string): Promise<TaskChange> {
    return this.tasks.requestHold(taskId, reason);
  }
  requestResume(taskId: string): Promise<TaskChange> {
    return this.tasks.requestResume(taskId);
  }
  cancelRequest(taskId: string): Promise<TaskChange> {
    return this.tasks.cancelRequest(taskId);
  }
  approveRequest(taskId: string): Promise<TaskChange> {
    return this.tasks.approveRequest(taskId);
  }
  declineRequest(taskId: string, reason: string | null): Promise<TaskChange> {
    return this.tasks.declineRequest(taskId, reason);
  }
  complete(taskId: string, note: string | null): Promise<TaskChange> {
    return this.tasks.complete(taskId, note);
  }
  reassign(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    return this.tasks.reassign(taskId, assigneeIds);
  }

  setAssignees(taskId: string, assigneeIds: readonly string[]): Promise<TaskChange> {
    return this.tasks.setAssignees(taskId, assigneeIds);
  }
  comment(taskId: string, text: string, mentionIds?: readonly string[]): Promise<TaskChange> {
    return this.tasks.comment(taskId, text, mentionIds);
  }
  ask(taskId: string, question: string): Promise<TaskChange> {
    return this.tasks.ask(taskId, question);
  }
  answer(taskId: string, questionId: string, text: string): Promise<TaskChange> {
    return this.tasks.answer(taskId, questionId, text);
  }
  setTrackerTaskStatus(taskId: string, status: TrackerTaskStatus): Promise<TaskChange> {
    return this.tasks.setTrackerTaskStatus(taskId, status);
  }
  restoreTask(taskId: string): Promise<TaskChange> {
    return this.tasks.restoreTask(taskId);
  }

  // Around a task's work

  editEntry(
    taskId: string,
    entryId: string,
    text: string,
    mentionIds?: readonly string[],
  ): Promise<TaskChange> {
    return this.taskDetails.editEntry(taskId, entryId, text, mentionIds);
  }
  deleteEntry(taskId: string, entryId: string): Promise<TaskChange> {
    return this.taskDetails.deleteEntry(taskId, entryId);
  }
  setChecklist(taskId: string, items: readonly ChecklistItemInput[]): Promise<TaskChange> {
    return this.taskDetails.setChecklist(taskId, items);
  }
  addLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    return this.taskDetails.addLink(taskId, type, otherTaskId);
  }
  removeLink(taskId: string, type: TaskLinkType, otherTaskId: string): Promise<TaskChange> {
    return this.taskDetails.removeLink(taskId, type, otherTaskId);
  }
  setWatching(taskId: string, watching: boolean): Promise<TaskChange> {
    return this.taskDetails.setWatching(taskId, watching);
  }
  logTime(taskId: string, minutes: number, note: string | null): Promise<TaskChange> {
    return this.taskDetails.logTime(taskId, minutes, note);
  }
  planTask(taskId: string, input: TaskPlanInput): Promise<TaskChange> {
    return this.taskDetails.planTask(taskId, input);
  }
  addSubtasks(taskId: string, subtasks: readonly SubtaskInput[]): Promise<TaskChange> {
    return this.subtasks.addSubtasks(taskId, subtasks);
  }

  // Attachments

  addAttachment(taskId: string, file: AttachmentUpload): Promise<TaskChange> {
    return this.attachments.addAttachment(taskId, file);
  }
  removeAttachment(taskId: string, attachmentId: string): Promise<TaskChange> {
    return this.attachments.removeAttachment(taskId, attachmentId);
  }
  downloadAttachment(taskId: string, attachmentId: string): Promise<AttachmentContent> {
    return this.attachments.downloadAttachment(taskId, attachmentId);
  }

  // Sprints

  createSprint(input: SprintInput): Promise<Sprint> {
    return this.sprints.createSprint(input);
  }
  updateSprint(sprintId: string, input: SprintInput): Promise<Sprint> {
    return this.sprints.updateSprint(sprintId, input);
  }
  deleteSprint(sprintId: string): Promise<void> {
    return this.sprints.deleteSprint(sprintId);
  }

  // SOPs

  createSop(input: SopInput): Promise<Sop> {
    return this.sops.createSop(input);
  }
  updateSop(sopId: string, input: SopInput): Promise<Sop> {
    return this.sops.updateSop(sopId, input);
  }
  submitSop(sopId: string): Promise<Sop> {
    return this.sops.submitSop(sopId);
  }
  approveSop(sopId: string): Promise<Sop> {
    return this.sops.approveSop(sopId);
  }
  rejectSop(sopId: string, reason: string): Promise<Sop> {
    return this.sops.rejectSop(sopId, reason);
  }
  deleteSop(sopId: string): Promise<void> {
    return this.sops.deleteSop(sopId);
  }

  // Meetings

  createMeeting(input: MeetingInput): Promise<Meeting> {
    return this.meetings.createMeeting(input);
  }
  updateMeeting(meetingId: string, input: MeetingInput): Promise<Meeting> {
    return this.meetings.updateMeeting(meetingId, input);
  }
  deleteMeeting(meetingId: string): Promise<void> {
    return this.meetings.deleteMeeting(meetingId);
  }

  // Requirements

  createRequirement(input: RequirementInput): Promise<Requirement> {
    return this.requirements.createRequirement(input);
  }
  importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]> {
    return this.requirements.importRequirements(projectId, items);
  }
  updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement> {
    return this.requirements.updateRequirement(requirementId, input);
  }
  deleteRequirement(requirementId: string): Promise<void> {
    return this.requirements.deleteRequirement(requirementId);
  }

  // Project delays

  createDelay(input: DelayInput): Promise<ProjectDelay> {
    return this.delays.createDelay(input);
  }
  updateDelay(delayId: string, input: DelayInput): Promise<ProjectDelay> {
    return this.delays.updateDelay(delayId, input);
  }
  deleteDelay(delayId: string): Promise<void> {
    return this.delays.deleteDelay(delayId);
  }

  // Daily updates

  createDailyUpdate(input: DailyUpdateInput): Promise<DailyUpdate> {
    return this.dailyUpdates.createDailyUpdate(input);
  }
  updateDailyUpdate(updateId: string, input: DailyUpdateInput): Promise<DailyUpdate> {
    return this.dailyUpdates.updateDailyUpdate(updateId, input);
  }
  deleteDailyUpdate(updateId: string): Promise<void> {
    return this.dailyUpdates.deleteDailyUpdate(updateId);
  }
}
