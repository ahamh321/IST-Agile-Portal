import { TestBed } from '@angular/core/testing';
import { PROJECT_DETAILS, signInAs } from '../../testing/demo-data';
import { addDays, toDateKey } from '../dates';
import { DEMO_DATA } from '../demo-mode';
import { MOCK_LATENCY_MS, MockPortalApi } from './mock-portal-api';
import { RESTORE_WINDOW_MS } from './mock/mock-tasks';
import { NewTaskInput } from './portal-api';
import { createSeedData } from './seed-data';

/** The edge cases and features added on top of the original workflow. */
describe('MockPortalApi: edge cases and newer features', () => {
  let api: MockPortalApi;
  const inDays = (days: number) => toDateKey(addDays(new Date(), days));

  /** An Admin's task skips approval: assigned to `assigneeId` straight away. */
  const adminTask = (overrides: Partial<NewTaskInput> = {}): NewTaskInput => ({
    title: 'Fix the invoice totals',
    description: 'The totals are off by 3%.',
    type: 'bug',
    priority: 'medium',
    projectId: 'p-fleet-eagle-trans',
    dueDate: null,
    dueTime: null,
    location: null,
    assigneeIds: ['u-karim'],
    estimateMinutes: 120,
    followUpOf: null,
    ...overrides,
  });

  /** Puts the task in progress for its assignee (an Admin starts it if they were busy). */
  async function startWork(taskId: string, assigneeId: string): Promise<void> {
    signInAs(assigneeId);
    const { task } = await api.confirm(taskId);
    if (task.status === 'on-hold') {
      signInAs('u-islam');
      await api.resume(taskId);
    }
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        MockPortalApi,
        { provide: MOCK_LATENCY_MS, useValue: 0 },
        { provide: DEMO_DATA, useValue: createSeedData },
      ],
    });
    api = TestBed.inject(MockPortalApi);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('bug fixes', () => {
    it('never gives a deleted task’s number to a new task', async () => {
      signInAs('u-islam');
      const { task: first } = await api.createTask(adminTask());
      await api.deleteTask(first.id);
      const { task: second } = await api.createTask(adminTask());
      expect(second.id).not.toBe(first.id);
    });

    it('makes the calendar’s quick status follow the workflow', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      signInAs('u-karim');
      // Assigned: it can't be marked done before it's confirmed.
      await expect(api.setTrackerTaskStatus(task.id, 'completed')).rejects.toMatchObject({
        code: 'not-allowed',
      });
      const confirmed = await api.setTrackerTaskStatus(task.id, 'in-progress');
      expect(['in-progress', 'on-hold']).toContain(confirmed.task.status);
      if (confirmed.task.status === 'on-hold') {
        // The assignee can't resume work on their own; they ask a Manager.
        await expect(api.setTrackerTaskStatus(task.id, 'in-progress')).rejects.toMatchObject({
          code: 'not-allowed',
        });
      }
    });

    it('keeps people with SOPs, meetings, requirements or delays from being deleted', async () => {
      signInAs('u-admin');
      const person = await api.createUser({
        phone: '+20 100 000 0000',
        name: 'New Engineer',
        email: 'new.engineer@ist.example',
        role: 'engineer',
      });
      signInAs(person.id);
      await api.createMeeting({
        title: 'Kick-off',
        description: '',
        date: inDays(2),
        time: '10:00',
        projectId: null,
        assigneeIds: [person.id],
        location: null,
      });
      signInAs('u-admin');
      await expect(api.deleteUser(person.id)).rejects.toMatchObject({ code: 'user-in-use' });
    });

    it('keeps projects with requirements or delays from being deleted', async () => {
      signInAs('u-islam');
      const project = await api.createProject({
        ...PROJECT_DETAILS,
        name: 'FleetNewClient',
      });
      await api.createRequirement({
        projectId: project.id,
        code: '',
        title: 'Driver app login',
        description: '',
        module: 'Mobile',
        priority: 'high',
        status: 'draft',
      });
      await expect(api.deleteProject(project.id)).rejects.toMatchObject({
        code: 'project-has-records',
      });
    });

    it('says so when the storage is full, and keeps the last saved data', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('No room left', 'QuotaExceededError');
      });
      await expect(api.comment(task.id, 'Will this be saved?')).rejects.toMatchObject({
        code: 'storage-full',
      });
      vi.restoreAllMocks();
      const data = await api.loadAll();
      const comments = data.activity.filter(
        (entry) => entry.taskId === task.id && entry.type === 'comment',
      );
      expect(comments).toEqual([]);
    });

    it('refuses text that is too long and due dates in the past', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      await expect(api.comment(task.id, 'x'.repeat(2001))).rejects.toMatchObject({
        code: 'text-too-long',
      });
      await expect(api.createTask(adminTask({ dueDate: inDays(-1) }))).rejects.toMatchObject({
        code: 'due-date-past',
      });
    });
  });

  describe('deleting with undo', () => {
    it('lets the person who deleted a task put it back for a few minutes', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      await api.deleteTask(task.id);

      signInAs('u-karim');
      await expect(api.restoreTask(task.id)).rejects.toMatchObject({ code: 'restore-expired' });

      signInAs('u-islam');
      const restored = await api.restoreTask(task.id);
      expect(restored.task.id).toBe(task.id);
      const data = await api.loadAll();
      expect(data.tasks.some((item) => item.id === task.id)).toBe(true);
      expect(data.activity.filter((entry) => entry.taskId === task.id).at(-1)?.type).toBe(
        'restored',
      );
    });

    it('can’t restore once the window has passed', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      await api.deleteTask(task.id);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(Date.now() + RESTORE_WINDOW_MS + 60_000);
        await expect(api.restoreTask(task.id)).rejects.toMatchObject({ code: 'restore-expired' });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('passwords and signing in', () => {
    it('locks an email for a while after five wrong passwords', async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await expect(api.signIn('karim.ehab@ist.example', 'wrong')).rejects.toMatchObject({
          code: 'invalid-credentials',
        });
      }
      await expect(api.signIn('karim.ehab@ist.example', '123456')).rejects.toMatchObject({
        code: 'too-many-attempts',
      });
      // Other accounts aren't affected.
      expect((await api.signIn('islam.tarek@ist.example', '123456')).user.id).toBe('u-islam');
    });

    it('lets people change their password, with rules', async () => {
      signInAs('u-karim');
      await expect(api.changePassword('123456', 'short1')).rejects.toMatchObject({
        code: 'password-weak',
      });
      await expect(api.changePassword('nope', 'Better-pass-9')).rejects.toMatchObject({
        code: 'password-wrong',
      });
      await api.changePassword('123456', 'Better-pass-9');
      expect((await api.signIn('karim.ehab@ist.example', 'Better-pass-9')).user.id).toBe('u-karim');
      await expect(api.signIn('karim.ehab@ist.example', '123456')).rejects.toMatchObject({
        code: 'invalid-credentials',
      });
    });

    it('gives a temporary password on reset, which must then be changed', async () => {
      signInAs('u-islam');
      const temporary = await api.resetPassword('u-karim');
      expect(temporary).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12}$/);
      const { user: karim } = await api.signIn('karim.ehab@ist.example', temporary);
      expect(karim.mustChangePassword).toBe(true);
      await expect(api.resetPassword('u-islam')).rejects.toMatchObject({ code: 'own-account' });
    });
  });

  describe('comments', () => {
    it('notifies the people a comment mentions, if they can see the task', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(
        adminTask({ projectId: 'p-tokyo-marine', assigneeIds: ['u-karim'] }),
      );
      // Marawan isn't on TokyoMarine's team, so he can't see it or be mentioned.
      await expect(api.comment(task.id, '@Marawan Ali look', ['u-marawan'])).rejects.toMatchObject({
        code: 'mention-invalid',
      });
      await api.comment(task.id, '@Ahmed El-Gabry can you help?', ['u-elgabry']);
      signInAs('u-elgabry');
      const data = await api.loadAll();
      expect(
        data.notifications.some((item) => item.type === 'mentioned' && item.subjectId === task.id),
      ).toBe(true);
    });

    it('lets the author edit a comment, and the author or a Manager delete it', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      signInAs('u-karim');
      const { added } = await api.comment(task.id, 'First try');
      const commentId = added[0].id;

      signInAs('u-islam');
      await expect(api.editEntry(task.id, commentId, 'Changed')).rejects.toMatchObject({
        code: 'entry-not-allowed',
      });

      signInAs('u-karim');
      const edited = await api.editEntry(task.id, commentId, 'Second try');
      expect(edited.added[0]).toMatchObject({ text: 'Second try' });
      expect(edited.added[0].editedAt).not.toBeNull();

      signInAs('u-islam');
      const deleted = await api.deleteEntry(task.id, commentId);
      expect(deleted.added[0]).toMatchObject({ text: null });
      expect(deleted.added[0].deletedAt).not.toBeNull();
    });
  });

  describe('working on a task', () => {
    it('keeps a checklist for the people involved', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      await api.setChecklist(task.id, [
        { text: 'Reproduce', done: false },
        { text: 'Fix', done: false },
      ]);
      signInAs('u-karim');
      const before = (await api.loadAll()).tasks.find((item) => item.id === task.id);
      const [first, second] = before?.checklist ?? [];
      const { task: ticked } = await api.setChecklist(task.id, [{ ...first, done: true }, second]);
      expect(ticked.checklist.map((item) => item.done)).toEqual([true, false]);
      expect(ticked.checklist[0].id).toBe(first.id);

      // Marawan sees it through the team only: comments, no changes.
      signInAs('u-marawan');
      await expect(api.setChecklist(task.id, [])).rejects.toMatchObject({ code: 'not-allowed' });
    });

    it('links tasks, and removes a link from either side', async () => {
      signInAs('u-islam');
      const { task: a } = await api.createTask(adminTask({ title: 'Upgrade the database' }));
      const { task: b } = await api.createTask(adminTask({ title: 'Release the reports' }));
      await api.addLink(a.id, 'blocks', b.id);
      await expect(api.addLink(a.id, 'blocks', b.id)).rejects.toMatchObject({
        code: 'link-exists',
      });
      const removed = await api.removeLink(b.id, 'blocks', a.id);
      expect(removed.others[0].links).toEqual([]);
    });

    it('tells watchers about comments', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      signInAs('u-marawan');
      await api.setWatching(task.id, true);
      signInAs('u-karim');
      await api.comment(task.id, 'Started on it');
      signInAs('u-marawan');
      const data = await api.loadAll();
      expect(
        data.notifications.some(
          (item) => item.type === 'comment-added' && item.subjectId === task.id,
        ),
      ).toBe(true);
    });

    it('accepts safe files only, within the size limit', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      const png = 'data:image/png;base64,iVBORw0KGgo=';
      await expect(
        api.addAttachment(task.id, {
          name: 'x.svg',
          type: 'image/svg+xml',
          dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
        }),
      ).rejects.toMatchObject({ code: 'attachment-type' });
      // The declared type has to match the content.
      await expect(
        api.addAttachment(task.id, {
          name: 'x.png',
          type: 'image/png',
          dataUrl: 'data:text/html;base64,PGI+',
        }),
      ).rejects.toMatchObject({ code: 'attachment-type' });
      const big = `data:application/pdf;base64,${'A'.repeat(1_500_000)}`;
      await expect(
        api.addAttachment(task.id, { name: 'big.pdf', type: 'application/pdf', dataUrl: big }),
      ).rejects.toMatchObject({ code: 'attachment-too-large' });

      const { task: withFile } = await api.addAttachment(task.id, {
        name: '..\\..\\screen<1>.png',
        type: 'image/png',
        dataUrl: png,
      });
      const file = withFile.attachments[0];
      expect(file.name).toBe('screen1.png');
      expect((await api.downloadAttachment(task.id, file.id)).dataUrl).toBe(png);
    });

    it('creates the next occurrence when a repeating task is done', async () => {
      signInAs('u-islam');
      const due = inDays(3);
      const { task } = await api.createTask(adminTask({ dueDate: due, recurrence: 'weekly' }));
      await startWork(task.id, 'u-karim');
      signInAs('u-karim');
      const done = await api.complete(task.id, null);
      const next = done.others[0];
      expect(next).toMatchObject({
        status: 'assigned',
        assigneeIds: ['u-karim'],
        dueDate: toDateKey(addDays(new Date(`${due}T00:00:00`), 7)),
        recurrence: 'weekly',
      });
    });

    it('adds logged time to the time worked', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask());
      await startWork(task.id, 'u-karim');
      signInAs('u-karim');
      const before = (await api.loadAll()).tasks.find((item) => item.id === task.id);
      const { task: logged } = await api.logTime(task.id, 45, 'Call with the client');
      expect(logged.workedMinutes).toBe((before?.workedMinutes ?? 0) + 45);
      await expect(api.logTime(task.id, 0, null)).rejects.toMatchObject({
        code: 'log-time-invalid',
      });
    });
  });

  describe('sprints', () => {
    it('plans tasks into sprints, one active at a time', async () => {
      signInAs('u-karim');
      await expect(
        api.createSprint({
          name: 'Nope',
          goal: '',
          startDate: inDays(1),
          endDate: inDays(10),
          status: 'planned',
        }),
      ).rejects.toMatchObject({ code: 'admin-only' });

      signInAs('u-islam');
      // The demo already has an active sprint.
      await expect(
        api.createSprint({
          name: 'Sprint 9',
          goal: '',
          startDate: inDays(1),
          endDate: inDays(10),
          status: 'active',
        }),
      ).rejects.toMatchObject({ code: 'sprint-active' });
      const sprint = await api.createSprint({
        name: 'Sprint 9',
        goal: 'Ship it',
        startDate: inDays(1),
        endDate: inDays(10),
        status: 'planned',
      });
      const { task } = await api.createTask(adminTask());
      const planned = await api.planTask(task.id, { sprintId: sprint.id, storyPoints: 5 });
      expect(planned.task).toMatchObject({ sprintId: sprint.id, storyPoints: 5 });

      // Completing a sprint sends its unfinished tasks back to the backlog.
      await api.updateSprint(sprint.id, {
        name: sprint.name,
        goal: sprint.goal,
        startDate: sprint.startDate,
        endDate: sprint.endDate,
        status: 'completed',
      });
      const after = (await api.loadAll()).tasks.find((item) => item.id === task.id);
      expect(after?.sprintId).toBeNull();
    });
  });

  describe('notifications beyond tasks', () => {
    it('tells people about meetings and SOPs', async () => {
      signInAs('u-islam');
      await api.createMeeting({
        title: 'Weekly sync',
        description: '',
        date: inDays(1),
        time: '11:00',
        projectId: null,
        assigneeIds: ['u-islam', 'u-karim'],
        location: null,
      });
      signInAs('u-blal');
      await api.createSop({
        title: 'Restart the GPS gateway',
        description: '',
        projectId: null,
        steps: [{ title: 'Stop the service', description: '', note: '', completed: false }],
        status: 'pending-approval',
      });

      // Loading also sends due-date reminders, so look for the notification among the rest.
      const types = async (userId: string) => {
        signInAs(userId);
        return (await api.loadAll()).notifications.map((item) => item.type);
      };
      expect(await types('u-karim')).toContain('meeting-invited');
      expect(await types('u-islam')).toContain('sop-submitted');
    });

    it('reminds the assignee of a task due soon, once', async () => {
      signInAs('u-islam');
      const { task } = await api.createTask(adminTask({ dueDate: inDays(1) }));
      signInAs('u-karim');
      const reminders = async () =>
        (await api.loadAll()).notifications.filter(
          (item) => item.type === 'task-due-soon' && item.subjectId === task.id,
        );
      expect(await reminders()).toHaveLength(1);
      expect(await reminders()).toHaveLength(1);
    });
  });

  describe('subtasks', () => {
    const subtask = (title: string, assigneeId: string) => ({
      title,
      description: '',
      assigneeIds: [assigneeId],
      estimateMinutes: 60,
      dueDate: null,
    });

    it('lets a Manager split a task into assigned subtasks', async () => {
      signInAs('u-islam');
      const { task: parent } = await api.createTask(adminTask({ assigneeIds: ['u-karim'] }));
      const split = await api.addSubtasks(parent.id, [
        subtask('Backend part', 'u-karim'),
        subtask('Reports part', 'u-marawan'),
      ]);
      expect(split.others.map((item) => [item.parentId, item.status, item.assigneeIds])).toEqual([
        [parent.id, 'assigned', ['u-karim']],
        [parent.id, 'assigned', ['u-marawan']],
      ]);
      expect(split.others[0]).toMatchObject({ projectId: parent.projectId, type: parent.type });
      expect(split.added.filter((entry) => entry.type === 'subtask-added')).toHaveLength(2);

      // Engineers don't split tasks, and a subtask isn't split again.
      signInAs('u-karim');
      await expect(api.addSubtasks(parent.id, [subtask('More', 'u-karim')])).rejects.toMatchObject({
        code: 'not-allowed',
      });
      signInAs('u-islam');
      await expect(
        api.addSubtasks(split.others[0].id, [subtask('Deeper', 'u-karim')]),
      ).rejects.toMatchObject({ code: 'not-allowed' });
    });

    it('only gives subtasks to people the parent could go to', async () => {
      signInAs('u-islam');
      const { task: parent } = await api.createTask(
        adminTask({ projectId: 'p-tokyo-marine', assigneeIds: ['u-karim'] }),
      );
      // Marawan isn't on TokyoMarine's team; nothing is added when one row is wrong.
      await expect(
        api.addSubtasks(parent.id, [subtask('Ok', 'u-karim'), subtask('No', 'u-marawan')]),
      ).rejects.toMatchObject({ code: 'assignee-not-on-team' });
      const data = await api.loadAll();
      expect(data.tasks.filter((item) => item.parentId === parent.id)).toEqual([]);
    });

    it('waits for every subtask before the parent can be done', async () => {
      signInAs('u-islam');
      const { task: parent } = await api.createTask(adminTask({ assigneeIds: ['u-karim'] }));
      const { others } = await api.addSubtasks(parent.id, [subtask('Part one', 'u-elgabry')]);
      const child = others[0];

      await startWork(parent.id, 'u-karim');
      signInAs('u-karim');
      await expect(api.complete(parent.id, null)).rejects.toMatchObject({
        code: 'subtasks-open',
      });

      await startWork(child.id, 'u-elgabry');
      signInAs('u-elgabry');
      const finished = await api.complete(child.id, null);
      expect(finished.added.map((entry) => [entry.taskId, entry.type])).toContainEqual([
        parent.id,
        'subtask-completed',
      ]);

      signInAs('u-karim');
      expect((await api.complete(parent.id, null)).task.status).toBe('done');
      const notified = (await api.loadAll()).notifications.some(
        (item) => item.type === 'subtask-completed' && item.subjectId === parent.id,
      );
      expect(notified).toBe(true);
    });

    it('keeps a task with subtasks from being deleted', async () => {
      signInAs('u-islam');
      const { task: parent } = await api.createTask(adminTask());
      await api.addSubtasks(parent.id, [subtask('Part', 'u-karim')]);
      await expect(api.deleteTask(parent.id)).rejects.toMatchObject({
        code: 'task-has-subtasks',
      });
    });
  });
});
