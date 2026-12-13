import { toDateKey } from '../dates';
import { isOverdue, openQuestions } from '../task-workflow';
import { createSeedData } from './seed-data';

describe('createSeedData', () => {
  const now = new Date(2026, 10, 8, 8, 30); // early morning, so "today" tasks are close to now
  const data = createSeedData(now);

  it('numbers the tasks in creation order', () => {
    const ids = data.tasks.map((task) => task.id);
    expect(new Set(ids).size).toBe(ids.length);
    const created = data.tasks.map((task) => task.createdAt);
    expect([...created].sort()).toEqual(created);
  });

  it('has no dates in the future, and activity in order', () => {
    for (const task of data.tasks) {
      const times = data.activity
        .filter((entry) => entry.taskId === task.id)
        .map((entry) => new Date(entry.at).getTime());
      expect(times[0]).toBe(new Date(task.createdAt).getTime());
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(Math.max(...times)).toBeLessThanOrEqual(now.getTime());
    }
  });

  it('keeps each status consistent with who has the task', () => {
    for (const task of data.tasks) {
      const people = task.assigneeIds.map((id) => data.users.find((user) => user.id === id));
      const doneBy = data.taskTypes.find((type) => type.id === task.type)?.doneBy;
      if (['pending-approval', 'rejected'].includes(task.status)) {
        expect(task.assigneeIds).toEqual([]);
      }
      // Engineers, or Tech Support for a trip; nobody confirmed until it starts.
      if (['assigned', 'in-progress', 'on-hold', 'done'].includes(task.status)) {
        expect(people.length).toBeGreaterThan(0);
        for (const person of people) expect(person?.role).toBe(doneBy);
      }
      expect(task.confirmedIds.every((id) => task.assigneeIds.includes(id))).toBe(true);
      expect(task.confirmedIds.length > 0).toBe(
        ['in-progress', 'on-hold', 'done'].includes(task.status),
      );
      if (task.status === 'rejected') expect(task.rejectionReason).toBeTruthy();
    }
  });

  it('only refers to users, products, projects and main clients that exist', () => {
    const userIds = new Set(data.users.map((user) => user.id));
    for (const task of data.tasks) {
      expect(userIds.has(task.createdById)).toBe(true);
      expect(data.projects.some((project) => project.id === task.projectId)).toBe(true);
    }
    for (const entry of data.activity) expect(userIds.has(entry.actorId)).toBe(true);
    for (const project of data.projects) {
      expect(data.products.some((product) => product.id === project.productId)).toBe(true);
      if (project.clientId) {
        expect(data.clients.some((client) => client.id === project.clientId)).toBe(true);
      }
    }
  });

  it('names a main client’s projects after the product and the company', () => {
    const linked = data.projects.filter((project) => project.clientId);
    expect(linked.length).toBeGreaterThan(0);
    for (const project of linked) {
      const product = data.products.find((item) => item.id === project.productId)?.name ?? '';
      const client = data.clients.find((item) => item.id === project.clientId)?.name ?? '';
      expect(project.name).toBe(`${product}${client}`.replace(/\s+/g, ''));
    }
    // Every main client links more than one project: a single project needs none.
    for (const client of data.clients) {
      expect(
        data.projects.filter((project) => project.clientId === client.id).length,
      ).toBeGreaterThan(1);
    }
  });

  it('gives every project a team that includes the engineers of its tasks', () => {
    const roleOf = (id: string) => data.users.find((user) => user.id === id)?.role;
    for (const project of data.projects) {
      const roles = project.memberIds.map(roleOf);
      expect(roles.every((role) => role === 'tech-support' || role === 'engineer')).toBe(true);
      expect(roles).toContain('tech-support');
      expect(roles).toContain('engineer');
    }
    for (const task of data.tasks) {
      const project = data.projects.find((item) => item.id === task.projectId);
      for (const id of task.assigneeIds) expect(project?.memberIds).toContain(id);
    }
    // Not everyone is on every team, so the restriction shows in the demo.
    expect(data.projects.some((project) => !project.memberIds.includes('u-marawan'))).toBe(true);
  });

  it('has one Admin account to fall back on, and Islam Tarek as a Manager', () => {
    expect(data.users.filter((user) => user.role === 'admin').map((user) => user.name)).toEqual([
      'Admin',
    ]);
    expect(data.users.find((user) => user.id === 'u-islam')?.role).toBe('manager');
  });

  it('links each follow-up to a Done task that records it', () => {
    const followUps = data.tasks.filter((task) => task.followUpOf);
    expect(followUps).toHaveLength(1);
    for (const followUp of followUps) {
      const original = data.tasks.find((task) => task.id === followUp.followUpOf?.id);
      expect(original?.status).toBe('done');
      expect(
        data.activity.some(
          (entry) =>
            entry.taskId === original?.id &&
            entry.type === 'follow-up' &&
            entry.relatedTaskId === followUp.id,
        ),
      ).toBe(true);
    }
  });

  it('covers every status and leaves some questions open', () => {
    const count = (status: string) => data.tasks.filter((task) => task.status === status).length;
    expect(data.tasks).toHaveLength(37);
    expect([
      count('pending-approval'),
      count('assigned'),
      count('in-progress'),
      count('on-hold'),
      count('done'),
      count('rejected'),
    ]).toEqual([9, 9, 4, 4, 7, 4]);
    // Some tasks are shared: one waiting for both people, one started by one of them, and a trip
    // two people go on together, in progress.
    const shared = data.tasks.filter((task) => task.assigneeIds.length > 1);
    expect(shared.map((task) => task.status).sort()).toEqual([
      'assigned',
      'in-progress',
      'on-hold',
    ]);
    expect(shared.some((task) => task.confirmedIds.length === 1)).toBe(true);
    const withOpenQuestions = data.tasks.filter(
      (task) => openQuestions(data.activity.filter((entry) => entry.taskId === task.id)).length > 0,
    );
    expect(withOpenQuestions).toHaveLength(3);
  });

  it('times every task that reached its assignee, with one task in progress per engineer', () => {
    for (const task of data.tasks) {
      const reachedAssignee = ['assigned', 'in-progress', 'on-hold', 'done'].includes(task.status);
      expect(task.estimateMinutes !== null).toBe(reachedAssignee);
      // The countdown runs exactly while a task is in progress.
      expect(task.workStartedAt !== null).toBe(task.status === 'in-progress');
      if (task.workStartedAt) {
        expect(Date.parse(task.workStartedAt)).toBeLessThanOrEqual(now.getTime());
      }
      if (task.status === 'assigned') expect(task.workedMinutes).toBe(0);
    }
    const inProgress = data.tasks.filter((task) => task.status === 'in-progress');
    // One task in progress per person, counting shared tasks for each of their people.
    const people = inProgress.flatMap((task) => task.assigneeIds);
    expect(new Set(people).size).toBe(people.length);
    const engineers = people.filter(
      (id) => data.users.find((user) => user.id === id)?.role === 'engineer',
    );
    // Every engineer with started work has one task in progress. A new engineer with no demo
    // tasks yet (Adham Hegazy) has none.
    const working = data.users.filter(
      (user) =>
        user.role === 'engineer' &&
        data.tasks.some(
          (task) =>
            task.assigneeIds.includes(user.id) && ['in-progress', 'on-hold'].includes(task.status),
        ),
    );
    expect(engineers).toHaveLength(working.length);
    expect(working.length).toBeGreaterThan(0);
  });

  it('has open requests to put on hold and to resume, on started tasks', () => {
    const requested = data.tasks.filter((task) => task.request);
    expect(requested.map((task) => task.request?.type).sort()).toEqual(['hold', 'resume']);
    for (const task of requested) {
      expect(task.assigneeIds).toContain(task.request?.byId);
      expect(task.status).toBe(task.request?.type === 'hold' ? 'in-progress' : 'on-hold');
    }
  });

  it('has trips: Tech Support’s tasks, on a day and at a time, in several states', () => {
    const tripTypes = data.taskTypes.filter((type) => type.doneBy === 'tech-support');
    expect(tripTypes.map((type) => type.id)).toEqual(['trip']); // the only one, for now
    const trips = data.tasks.filter((task) => task.type === 'trip');
    expect(trips).toHaveLength(8);
    const statuses = new Set(trips.map((task) => task.status));
    for (const status of ['pending-approval', 'assigned', 'done', 'rejected'] as const) {
      expect(statuses.has(status)).toBe(true);
    }
    for (const trip of trips) {
      expect(trip.dueDate).toBeTruthy();
      expect(trip.dueTime).toMatch(/^\d{2}:\d{2}$/);
      expect(data.users.find((user) => user.id === trip.createdById)?.role).toBe('tech-support');
    }
    expect(trips.some((trip) => trip.location)).toBe(true);
    // Engineers' tasks have neither a time nor a place.
    for (const task of data.tasks.filter((item) => item.type !== 'trip')) {
      expect(task.dueTime).toBeNull();
      expect(task.location).toBeNull();
    }
    // One trip's day has passed while it's still to do.
    expect(trips.filter((trip) => isOverdue(trip, toDateKey(now)))).toHaveLength(1);
  });

  it('uses only task types and priorities from the master data', () => {
    const types = new Set(data.taskTypes.map((type) => type.id));
    const priorities = new Set(data.priorities.map((priority) => priority.id));
    for (const task of data.tasks) {
      expect(types.has(task.type)).toBe(true);
      expect(priorities.has(task.priority)).toBe(true);
    }
    expect(priorities.has(data.settings.defaultPriorityId)).toBe(true);
    const levels = data.priorities.map((priority) => priority.level);
    expect(new Set(levels).size).toBe(levels.length);
  });

  it('creates notifications for real people, with the recent ones still unread', () => {
    const userIds = new Set(data.users.map((user) => user.id));
    const subjects = new Set(data.tasks.map((task) => `task:${task.id}`));
    expect(data.notifications.length).toBeGreaterThan(0);
    for (const notification of data.notifications) {
      expect(userIds.has(notification.userId)).toBe(true);
      expect(userIds.has(notification.actorId)).toBe(true);
      expect(notification.userId).not.toBe(notification.actorId);
      expect(subjects.has(`${notification.subject}:${notification.subjectId}`)).toBe(true);
    }
    expect(data.notifications.some((notification) => notification.readAt === null)).toBe(true);
    expect(data.notifications.some((notification) => notification.readAt !== null)).toBe(true);
    // Everyone with demo work, and every Manager, has something new on the bell.
    const involved = data.users.filter(
      (user) =>
        user.role === 'manager' ||
        user.role === 'admin' ||
        data.tasks.some(
          (task) => task.createdById === user.id || task.assigneeIds.includes(user.id),
        ),
    );
    for (const user of involved) {
      const unread = data.notifications.filter(
        (notification) => notification.userId === user.id && notification.readAt === null,
      );
      expect(unread.length).toBeGreaterThanOrEqual(2);
    }
  });
});
