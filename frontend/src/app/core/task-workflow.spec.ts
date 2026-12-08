import { Task, TaskActivity, TaskStatus, User } from './models';
import {
  ProjectTeam,
  assignableRoles,
  availableActions,
  canAssign,
  canEdit,
  canManage,
  canSee,
  isOverdue,
  openQuestions,
} from './task-workflow';
import { activityExtras, taskExtras } from './data/defaults';

const person = (id: string, name: string, role: User['role']): User => ({
  id,
  name,
  email: `${id}@x`,
  role,
  active: true,
  mustChangePassword: false,
  phone: null,
  jobTitle: null,
  bio: null,
  avatar: null,
});
const support = person('ts-1', 'Tess Support', 'tech-support');
const otherSupport = person('ts-2', 'Theo Support', 'tech-support');
const admin = person('ad-1', 'Ada Admin', 'admin');
const manager = person('mg-1', 'Mona Manager', 'manager');
const engineer = person('en-1', 'Eli Engineer', 'engineer');
const otherEngineer = person('en-2', 'Eve Engineer', 'engineer');

/** A project nobody is on: what each role sees and does without a team. */
const noTeam: ProjectTeam = { memberIds: [] };

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'IST-1001',
    title: 'Something is broken',
    description: 'Details',
    type: 'bug',
    priority: 'medium',
    projectId: 'p-1',
    dueDate: null,
    dueTime: null,
    location: null,
    status: 'pending-approval',
    createdById: support.id,
    assigneeId: null,
    rejectionReason: null,
    followUpOf: null,
    estimateMinutes: null,
    workedMinutes: 0,
    workStartedAt: null,
    request: null,
    createdAt: '2026-01-05T09:00:00.000Z',
    updatedAt: '2026-01-05T09:00:00.000Z',
    ...taskExtras(),
    ...overrides,
  };
}

function entry(overrides: Partial<TaskActivity>): TaskActivity {
  return {
    id: 'a-1',
    taskId: 'IST-1001',
    type: 'comment',
    actorId: engineer.id,
    at: '2026-01-05T10:00:00.000Z',
    text: null,
    assigneeId: null,
    previousAssigneeId: null,
    questionId: null,
    relatedTaskId: null,
    changedFields: null,
    ...activityExtras(),
    ...overrides,
  };
}

const assigned = (overrides: Partial<Task> = {}) =>
  task({ status: 'assigned', assigneeId: engineer.id, ...overrides });

/** availableActions for a task of `project` (by default one with no team). */
const actions = (
  sample: Task,
  user: User,
  activity: TaskActivity[] = [],
  project: ProjectTeam = noTeam,
) => availableActions(sample, user, activity, project);

describe('task workflow', () => {
  it('shows each role only its own tasks, and an Admin everything', () => {
    expect(canSee(assigned(), support, noTeam)).toBe(true);
    expect(canSee(assigned(), otherSupport, noTeam)).toBe(false);
    expect(canSee(assigned(), engineer, noTeam)).toBe(true);
    expect(canSee(assigned(), otherEngineer, noTeam)).toBe(false);
    expect(canSee(task(), engineer, noTeam)).toBe(false);
    expect(canSee(task(), admin, noTeam)).toBe(true);
    expect(actions(assigned(), otherSupport)).toEqual([]);
  });

  it('shows Tech Support and engineers every task of the projects they are on', () => {
    const team: ProjectTeam = { memberIds: [otherSupport.id, otherEngineer.id] };
    expect(canSee(assigned(), otherSupport, team)).toBe(true);
    expect(canSee(assigned(), otherEngineer, team)).toBe(true);
    // Pending ones too, before any engineer has them.
    expect(canSee(task(), otherEngineer, team)).toBe(true);
    expect(canSee(task(), otherEngineer, undefined)).toBe(false);
  });

  it('gives people who see a task through its team only comments and follow-ups', () => {
    const team: ProjectTeam = { memberIds: [otherSupport.id, otherEngineer.id] };
    const question = entry({ id: 'q-1', type: 'question', text: 'Which browser?' });
    // Duplicating starts a new task, so Tech Support may copy any task they see.
    expect(actions(task(), otherSupport, [], team)).toEqual(['comment', 'duplicate']);
    expect(actions(assigned(), otherEngineer, [question], team)).toEqual(['comment']);
    expect(actions(assigned({ status: 'in-progress' }), otherEngineer, [], team)).toEqual([
      'comment',
    ]);
    const done = task({ status: 'done', assigneeId: engineer.id });
    expect(actions(done, otherSupport, [], team)).toEqual(['follow-up', 'comment', 'duplicate']);
  });

  it('gives a task only to an engineer on its project’s team, unless the Admin assigns it', () => {
    const team: ProjectTeam = { memberIds: [support.id, engineer.id] };
    const bug = { doneBy: 'engineer' as const, project: team, createdById: support.id };
    expect(canAssign(engineer, bug, manager)).toBe(true);
    expect(canAssign(otherEngineer, bug, manager)).toBe(false);
    expect(canAssign(engineer, { ...bug, project: undefined }, manager)).toBe(false);
    // The Admin account can bypass the team…
    expect(canAssign(otherEngineer, bug, admin)).toBe(true);
    expect(canAssign(otherEngineer, { ...bug, project: noTeam }, admin)).toBe(true);
    // …but still only to active people of the role the type is done by.
    expect(canAssign(support, bug, admin)).toBe(false);
    expect(canAssign({ ...engineer, active: false }, bug, admin)).toBe(false);
    expect(canAssign({ ...engineer, active: false }, bug, manager)).toBe(false);
  });

  it('gives a trip to Tech Support on the team, or to whoever created it', () => {
    const team: ProjectTeam = { memberIds: [support.id, engineer.id] };
    const trip = { doneBy: 'tech-support' as const, project: team, createdById: otherSupport.id };
    expect(canAssign(support, trip, manager)).toBe(true);
    expect(canAssign(engineer, trip, manager)).toBe(false);
    // Theo isn't on the team, but created the trip: they can always go on it.
    expect(canAssign(otherSupport, trip, manager)).toBe(true);
    expect(canAssign(otherSupport, { ...trip, createdById: support.id }, manager)).toBe(false);
    expect(canAssign(otherSupport, { ...trip, createdById: support.id }, admin)).toBe(true);
  });

  it('lets Tech Support see and do the trips they go on', () => {
    const trip = task({ type: 'trip', status: 'assigned', assigneeId: otherSupport.id });
    expect(canSee(trip, otherSupport, noTeam)).toBe(true);
    expect(actions(trip, otherSupport)).toEqual(expect.arrayContaining(['confirm', 'ask']));
    const going = { ...trip, status: 'in-progress' as const };
    expect(actions(going, otherSupport)).toEqual(
      expect.arrayContaining(['complete', 'request-hold']),
    );
  });

  it('gives Managers the same workflow as the Admin', () => {
    expect([manager, admin].map(canManage)).toEqual([true, true]);
    expect([support, engineer].map(canManage)).toEqual([false, false]);
    expect(canSee(task(), manager, noTeam)).toBe(true);
    for (const status of [
      'pending-approval',
      'assigned',
      'in-progress',
      'on-hold',
      'done',
    ] as const) {
      const sample = task({
        status,
        assigneeId: status === 'pending-approval' ? null : engineer.id,
      });
      expect(actions(sample, manager)).toEqual(actions(sample, admin));
    }
  });

  it('lets only the Admin give the Manager role, and nobody the Admin role', () => {
    expect(assignableRoles(admin)).toEqual(['tech-support', 'manager', 'engineer']);
    expect(assignableRoles(manager)).toEqual(['tech-support', 'engineer']);
    expect(assignableRoles(support)).toEqual([]);
    expect(assignableRoles(engineer)).toEqual([]);
  });

  it('lets only an Admin approve or reject, and only while pending', () => {
    expect(actions(task(), admin)).toEqual(expect.arrayContaining(['approve', 'reject']));
    expect(actions(task(), support)).not.toContain('approve');
    expect(actions(task(), support)).not.toContain('reject');
    expect(actions(assigned(), admin)).not.toContain('approve');
  });

  it('lets only the assigned engineer confirm, then mark it done', () => {
    expect(actions(assigned(), engineer)).toContain('confirm');
    expect(actions(assigned(), engineer)).not.toContain('complete');

    const inProgress = assigned({ status: 'in-progress' });
    expect(actions(inProgress, engineer)).toContain('complete');
    expect(actions(inProgress, engineer)).not.toContain('confirm');
    expect(actions(inProgress, otherEngineer)).not.toContain('complete');
  });

  it('lets only an Admin put a task on hold or back in progress', () => {
    const inProgress = assigned({ status: 'in-progress' });
    const onHold = assigned({ status: 'on-hold' });
    expect(actions(inProgress, admin)).toContain('hold');
    expect(actions(onHold, admin)).toContain('resume');
    for (const user of [engineer, support]) {
      expect(actions(inProgress, user)).not.toContain('hold');
      expect(actions(onHold, user)).not.toContain('resume');
    }
    // A task on hold is still active: it can be reassigned and questioned, not completed.
    expect(actions(onHold, admin)).toContain('reassign');
    expect(actions(onHold, engineer)).toContain('ask');
    expect(actions(onHold, engineer)).not.toContain('complete');
  });

  it('lets the engineer ask to stop or restart work, and an Admin decide', () => {
    expect(actions(assigned({ status: 'in-progress' }), engineer)).toContain('request-hold');
    expect(actions(assigned({ status: 'on-hold' }), engineer)).toContain('request-resume');
    expect(actions(assigned(), engineer)).not.toContain('request-hold');

    const asked = assigned({
      status: 'in-progress',
      request: { type: 'hold', byId: engineer.id, at: '2026-01-05T11:00:00.000Z', reason: 'Why' },
    });
    expect(actions(asked, engineer)).toContain('cancel-request');
    expect(actions(asked, engineer)).not.toContain('request-hold');
    // The Admin decides on the request instead of acting directly.
    const adminActions = actions(asked, admin);
    expect(adminActions).toEqual(expect.arrayContaining(['approve-request', 'decline-request']));
    expect(adminActions).not.toContain('hold');
    expect(actions(asked, support)).not.toContain('approve-request');
  });

  it('never gives an engineer a way to reject or delete', () => {
    const statuses: TaskStatus[] = ['pending-approval', 'assigned', 'in-progress', 'done'];
    for (const status of statuses) {
      const found = actions(task({ status, assigneeId: engineer.id }), engineer);
      expect(found).not.toContain('reject');
      expect(found).not.toContain('delete');
    }
  });

  it('lets the assigned engineer ask questions while the task is active', () => {
    expect(actions(assigned(), engineer)).toContain('ask');
    expect(actions(assigned({ status: 'in-progress' }), engineer)).toContain('ask');
    expect(actions(assigned({ status: 'done' }), engineer)).not.toContain('ask');
  });

  it('lets the creator or an Admin answer open questions', () => {
    const question = entry({ id: 'q-1', type: 'question', text: 'Which browser?' });
    expect(actions(assigned(), support, [question])).toContain('answer');
    expect(actions(assigned(), admin, [question])).toContain('answer');
    expect(actions(assigned(), engineer, [question])).not.toContain('answer');

    const answer = entry({ id: 'a-2', type: 'answer', actorId: support.id, questionId: 'q-1' });
    expect(actions(assigned(), support, [question, answer])).not.toContain('answer');
  });

  it('lets the creator edit only while pending, and an Admin until it is final', () => {
    expect(canEdit(task(), support)).toBe(true);
    expect(canEdit(task(), otherSupport)).toBe(false);
    expect(canEdit(assigned(), support)).toBe(false);
    expect(canEdit(assigned({ status: 'in-progress' }), admin)).toBe(true);
    expect(canEdit(task({ status: 'done' }), admin)).toBe(false);
    expect(canEdit(task({ status: 'rejected' }), admin)).toBe(false);
    expect(canEdit(assigned(), engineer)).toBe(false);
  });

  it('lets an Admin delete any task, and Tech Support their own while pending', () => {
    for (const status of ['pending-approval', 'in-progress', 'done', 'rejected'] as const) {
      expect(actions(task({ status }), admin)).toContain('delete');
    }
    expect(actions(task(), support)).toContain('delete');
    expect(actions(assigned(), support)).not.toContain('delete');
  });

  it('offers a follow-up on Done tasks to Tech Support and Admins', () => {
    const done = task({ status: 'done', assigneeId: engineer.id });
    expect(actions(done, support)).toContain('follow-up');
    expect(actions(done, admin)).toContain('follow-up');
    expect(actions(done, engineer)).not.toContain('follow-up');
    expect(actions(assigned(), support)).not.toContain('follow-up');
  });

  it('lets an Admin reassign active tasks only', () => {
    expect(actions(assigned(), admin)).toContain('reassign');
    expect(actions(assigned({ status: 'in-progress' }), admin)).toContain('reassign');
    expect(actions(task(), admin)).not.toContain('reassign');
    expect(actions(assigned({ status: 'done' }), admin)).not.toContain('reassign');
  });

  it('keeps final tasks read-only apart from comments, follow-ups and deleting', () => {
    const done = task({ status: 'done', assigneeId: engineer.id });
    const rejected = task({ status: 'rejected' });
    expect(actions(done, engineer)).toEqual(['comment']);
    expect(actions(done, support)).toEqual(['follow-up', 'comment', 'duplicate']);
    expect(actions(done, admin)).toEqual(['delete', 'follow-up', 'comment', 'duplicate']);
    expect(actions(rejected, support)).toEqual(['comment', 'duplicate']);
    expect(actions(rejected, admin)).toEqual(['delete', 'comment', 'duplicate']);
  });

  it('finds the questions that have no answer yet', () => {
    const first = entry({ id: 'q-1', type: 'question' });
    const second = entry({ id: 'q-2', type: 'question' });
    const answer = entry({ id: 'a-1', type: 'answer', questionId: 'q-1' });
    expect(openQuestions([first, second, answer]).map((question) => question.id)).toEqual(['q-2']);
  });

  it('flags tasks past their due date unless they are finished', () => {
    expect(isOverdue(task({ dueDate: '2026-01-04' }), '2026-01-05')).toBe(true);
    expect(isOverdue(task({ dueDate: '2026-01-05' }), '2026-01-05')).toBe(false);
    expect(isOverdue(task({ dueDate: null }), '2026-01-05')).toBe(false);
    expect(isOverdue(task({ dueDate: '2026-01-04', status: 'done' }), '2026-01-05')).toBe(false);
  });
});
