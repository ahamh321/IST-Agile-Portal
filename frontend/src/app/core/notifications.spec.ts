import { ActivityType, Task, TaskActivity, User } from './models';
import { deletionNotifications, notificationsFor } from './notifications';
import { activityExtras, taskExtras } from './data/defaults';
import { defaultRolePermissions, permissionsOf } from './permissions';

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
  secondaryEmail: null,
  joinedOn: null,
  permissions: permissionsOf(role, defaultRolePermissions()),
});
const support = person('ts-1', 'Tess Support', 'tech-support');
const admin = person('ad-1', 'Ada Admin', 'admin');
/** "Every Admin" in the rules is the Managers and the Admin account. */
const manager = person('ad-2', 'Abe Manager', 'manager');
const engineer = person('en-1', 'Eli Engineer', 'engineer');
const otherEngineer = person('en-2', 'Eve Engineer', 'engineer');
const users = [support, admin, manager, engineer, otherEngineer];

function task(overrides: Partial<Task> = {}): Task {
  const sample: Omit<Task, 'confirmedIds'> = {
    id: 'IST-1001',
    title: 'Something is broken',
    description: 'Details',
    type: 'bug',
    priority: 'medium',
    projectId: 'p-1',
    dueDate: null,
    dueTime: null,
    location: null,
    status: 'assigned',
    createdById: support.id,
    assigneeIds: [engineer.id],
    rejectionReason: null,
    followUpOf: null,
    estimateMinutes: 240,
    workedMinutes: 0,
    workStartedAt: null,
    request: null,
    createdAt: '2026-01-05T09:00:00.000Z',
    updatedAt: '2026-01-05T09:00:00.000Z',
    ...taskExtras(),
    ...overrides,
  };
  // Started and done tasks were confirmed by their people, unless a test says otherwise.
  const started = ['in-progress', 'on-hold', 'done'].includes(sample.status);
  return {
    ...sample,
    confirmedIds: overrides.confirmedIds ?? (started ? [...sample.assigneeIds] : []),
  };
}

function entry(type: ActivityType, actor: User, overrides: Partial<TaskActivity> = {}) {
  const value: TaskActivity = {
    id: `e-${type}`,
    taskId: 'IST-1001',
    type,
    actorId: actor.id,
    at: '2026-01-05T10:00:00.000Z',
    text: null,
    assigneeIds: [],
    previousAssigneeIds: [],
    questionId: null,
    relatedTaskId: null,
    changedFields: null,
    ...activityExtras(),
    ...overrides,
  };
  return value;
}

/** Who gets what, as "userId:type", for compact expectations. */
function notified(item: TaskActivity, subject = task(), activity: TaskActivity[] = []): string[] {
  return notificationsFor(item, subject, activity, users, undefined).map(
    (draft) => `${draft.userId}:${draft.type}`,
  );
}

describe('notification rules', () => {
  it('sends a task submitted by Tech Support to every Admin', () => {
    const pending = task({ status: 'pending-approval', assigneeIds: [] });
    expect(notified(entry('created', support), pending)).toEqual([
      'ad-1:task-submitted',
      'ad-2:task-submitted',
    ]);
    // An Admin's or a Manager's own task skips approval: nobody needs to approve it.
    expect(notified(entry('created', admin), task({ createdById: admin.id }))).toEqual([]);
    expect(notified(entry('created', manager), task({ createdById: manager.id }))).toEqual([]);
  });

  it('tells the engineer they got a task, and the creator who it went to', () => {
    const approved = notificationsFor(
      entry('approved', admin, { assigneeIds: [engineer.id] }),
      task(),
      [],
      users,
      undefined,
    );
    expect(approved).toEqual([
      { userId: engineer.id, type: 'task-assigned', assigneeId: null, text: null },
      { userId: support.id, type: 'task-approved', assigneeId: engineer.id, text: null },
    ]);
    // When an Admin creates the task, the Admin is the creator and isn't told about their own act.
    expect(
      notified(
        entry('approved', admin, { assigneeIds: [engineer.id] }),
        task({ createdById: admin.id }),
      ),
    ).toEqual(['en-1:task-assigned']);
  });

  it('gives the creator the reason for a rejection', () => {
    const drafts = notificationsFor(
      entry('rejected', admin, { text: 'Out of scope.' }),
      task({ status: 'rejected', assigneeIds: [] }),
      [],
      users,
      undefined,
    );
    expect(drafts).toEqual([
      { userId: support.id, type: 'task-rejected', assigneeId: null, text: 'Out of scope.' },
    ]);
  });

  it('tells both engineers about a reassignment', () => {
    const drafts = notificationsFor(
      entry('reassigned', admin, {
        assigneeIds: [otherEngineer.id],
        previousAssigneeIds: [engineer.id],
      }),
      task({ assigneeIds: [otherEngineer.id] }),
      [],
      users,
      undefined,
    );
    expect(drafts.map((draft) => `${draft.userId}:${draft.type}`)).toEqual([
      'en-2:task-assigned',
      'en-1:task-unassigned',
    ]);
    expect(drafts[1].assigneeId).toBe(otherEngineer.id);
  });

  it('tells the creator when the engineer starts, and the creator and Admins when it is done', () => {
    expect(notified(entry('confirmed', engineer), task({ status: 'in-progress' }))).toEqual([
      'ts-1:task-confirmed',
    ]);
    expect(notified(entry('completed', engineer), task({ status: 'done' }))).toEqual([
      'ts-1:your-task-completed',
      'ad-1:task-completed',
      'ad-2:task-completed',
    ]);
  });

  it('sends questions to whoever can answer them, and the answer to whoever asked', () => {
    const question = entry('question', engineer, { id: 'q-1', text: 'Which browser?' });
    expect(notified(question)).toEqual([
      'ts-1:question-asked',
      'ad-1:question-asked',
      'ad-2:question-asked',
    ]);
    const answer = entry('answer', admin, { questionId: 'q-1', text: 'Chrome.' });
    expect(notified(answer, task(), [question, answer])).toEqual(['en-1:question-answered']);
  });

  it('sends comments to the creator and the engineer, but never to the person who wrote it', () => {
    expect(notified(entry('comment', admin, { text: 'Any news?' }))).toEqual([
      'ts-1:comment-added',
      'en-1:comment-added',
    ]);
    expect(notified(entry('comment', engineer, { text: 'Almost done.' }))).toEqual([
      'ts-1:comment-added',
    ]);
    // The creator commenting on a task nobody has yet: no one to tell.
    const pending = task({ status: 'pending-approval', assigneeIds: [] });
    expect(notified(entry('comment', support), pending)).toEqual([]);
  });

  it('tells the engineer when their task is edited', () => {
    expect(notified(entry('updated', admin, { changedFields: ['dueDate'] }))).toEqual([
      'en-1:task-updated',
    ]);
  });

  it('sends requests to stop or restart work to the Admins, and the answer back', () => {
    const asked = entry('hold-requested', engineer, { text: 'Waiting for the client.' });
    expect(notified(asked)).toEqual(['ad-1:hold-requested', 'ad-2:hold-requested']);
    expect(notified(entry('resume-requested', engineer))).toEqual([
      'ad-1:resume-requested',
      'ad-2:resume-requested',
    ]);
    expect(notified(entry('request-declined', admin, { text: 'Not now.' }))).toEqual([
      'en-1:request-declined',
    ]);
    expect(notified(entry('request-cancelled', engineer))).toEqual([]);
  });

  it('tells the engineer and the creator when work stops or restarts', () => {
    for (const type of ['paused', 'hold-approved'] as const) {
      expect(notified(entry(type, admin), task({ status: 'on-hold' }))).toEqual([
        'en-1:task-on-hold',
        'ts-1:task-on-hold',
      ]);
    }
    for (const type of ['resumed', 'resume-approved'] as const) {
      expect(notified(entry(type, admin), task({ status: 'in-progress' }))).toEqual([
        'en-1:task-resumed',
        'ts-1:task-resumed',
      ]);
    }
    // On hold only because the Admin started another task: nothing extra to tell.
    const forOther = entry('paused', admin, { relatedTaskId: 'IST-1002' });
    expect(notified(forOther, task({ status: 'on-hold' }))).toEqual([]);
  });

  it('tells the creator when work starts, not when a confirmed task waits on hold', () => {
    expect(notified(entry('confirmed', engineer), task({ status: 'on-hold' }))).toEqual([]);
  });

  it('stays quiet about follow-up links', () => {
    expect(notified(entry('follow-up', support))).toEqual([]);
  });

  it('tells the creator and the engineer about a deletion, once each', () => {
    expect(deletionNotifications(task(), admin.id).map((draft) => draft.userId)).toEqual([
      support.id,
      engineer.id,
    ]);
    // Tech Support deleting their own pending task: nobody else is involved yet.
    expect(deletionNotifications(task({ assigneeIds: [] }), support.id)).toEqual([]);
  });

  it('tells Tech Support about a trip they go on, but nobody about what they did themselves', () => {
    // Tess scheduled the trip and goes on it: the creator and the assignee are the same person.
    const trip = task({ type: 'trip', assigneeIds: [support.id], dueTime: '10:00' });
    expect(notified(entry('approved', admin, { assigneeIds: [support.id] }), trip)).toEqual([
      'ts-1:task-assigned',
    ]);
    expect(notified(entry('confirmed', support), { ...trip, status: 'in-progress' })).toEqual([]);
    expect(notified(entry('completed', support, { text: 'It went well.' }), trip)).toEqual([
      'ad-1:task-completed',
      'ad-2:task-completed',
    ]);
  });

  describe('shared tasks', () => {
    const shared = task({
      status: 'in-progress',
      assigneeIds: [engineer.id, otherEngineer.id],
    });

    it('tells everyone on it what a single assignee was told, never the actor', () => {
      expect(notified(entry('comment', engineer, { text: 'Hi' }), shared)).toEqual([
        `${support.id}:comment-added`,
        `${otherEngineer.id}:comment-added`,
      ]);
      expect(notified(entry('paused', admin), shared)).toEqual([
        `${engineer.id}:task-on-hold`,
        `${otherEngineer.id}:task-on-hold`,
        `${support.id}:task-on-hold`,
      ]);
      expect(
        notified(entry('approved', admin, { assigneeIds: [engineer.id, otherEngineer.id] })),
      ).toEqual([
        `${engineer.id}:task-assigned`,
        `${otherEngineer.id}:task-assigned`,
        `${support.id}:task-approved`,
      ]);
      expect(deletionNotifications(shared, admin.id).map((draft) => draft.userId)).toEqual([
        support.id,
        engineer.id,
        otherEngineer.id,
      ]);
    });

    it('tells the people added and the people taken off', () => {
      const changed = entry('assignees-changed', support, {
        assigneeIds: [otherEngineer.id],
        previousAssigneeIds: [engineer.id],
      });
      expect(notified(changed, shared)).toEqual([
        `${otherEngineer.id}:task-assigned`,
        `${engineer.id}:task-removed`,
      ]);
      // Reassigning replaces the set: whoever stays hears nothing.
      const reassigned = entry('reassigned', admin, {
        assigneeIds: [engineer.id, otherEngineer.id],
        previousAssigneeIds: [engineer.id],
      });
      expect(notified(reassigned, shared)).toEqual([`${otherEngineer.id}:task-assigned`]);
    });
  });
});
