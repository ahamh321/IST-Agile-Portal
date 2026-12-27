import { Project, Task, User } from './models';
import {
  EMPTY_FILTERS,
  QUEUES,
  QueueContext,
  SortContext,
  applyFilters,
  countActiveFilters,
  sortTasks,
  queuesFor,
} from './task-filters';
import { taskExtras } from './data/defaults';
import { defaultRolePermissions, permissionsOf } from './permissions';

function task(overrides: Partial<Task>): Task {
  const sample: Omit<Task, 'confirmedIds'> = {
    id: 'IST-1001',
    title: 'Task',
    description: '',
    type: 'bug',
    priority: 'medium',
    projectId: 'p-1',
    dueDate: null,
    dueTime: null,
    location: null,
    status: 'pending-approval',
    createdById: 'ts-1',
    assigneeIds: [],
    rejectionReason: null,
    followUpOf: null,
    estimateMinutes: null,
    workedMinutes: 0,
    workStartedAt: null,
    request: null,
    createdAt: '2026-03-10T10:00:00',
    updatedAt: '2026-03-10T10:00:00',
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

const tasks: Task[] = [
  task({
    id: 'IST-1001',
    title: 'Login page typo',
    priority: 'low',
    createdAt: '2026-03-01T10:00:00',
  }),
  task({
    id: 'IST-1002',
    title: 'Invoice export',
    type: 'feature',
    priority: 'critical',
    status: 'assigned',
    assigneeIds: ['en-1'],
    projectId: 'p-2',
    dueDate: '2026-03-20',
    createdAt: '2026-03-05T10:00:00',
  }),
  task({
    id: 'IST-1010',
    title: 'Map is blank',
    priority: 'high',
    status: 'in-progress',
    assigneeIds: ['en-2'],
    dueDate: '2026-03-15',
    createdById: 'ts-2',
    createdAt: '2026-03-09T10:00:00',
  }),
  task({
    id: 'IST-1011',
    title: 'Old report fix',
    status: 'done',
    assigneeIds: ['en-1'],
    createdAt: '2026-03-02T10:00:00',
  }),
];

const ids = (list: Task[]) => list.map((item) => item.id);

/** p-1 is Fleet for a company with no main client; p-2 is Forwarding for main client c-1. */
const projects: ReadonlyMap<string, Project> = new Map([
  [
    'p-1',
    {
      id: 'p-1',
      name: 'FleetNautic',
      productId: 'pr-fleet',
      systemIds: ['pr-fleet'],
      clientId: null,
      memberIds: [],
      phase: null,
      targetGoLiveDate: null,
      description: '',
      startDate: null,
      endDate: null,
      phases: [],
      managementLevelId: null,
      supportLevelId: null,
      programmeIds: [],
      parentId: null,
      memberJoinedOn: {},
      active: true,
      completedAt: null,
      completedById: null,
      relatedIds: [],
      createdFromId: null,
    },
  ],
  [
    'p-2',
    {
      id: 'p-2',
      name: 'ForwardingEagle',
      productId: 'pr-forwarding',
      systemIds: ['pr-forwarding'],
      clientId: 'c-1',
      memberIds: [],
      phase: null,
      targetGoLiveDate: null,
      description: '',
      startDate: null,
      endDate: null,
      phases: [],
      managementLevelId: null,
      supportLevelId: null,
      programmeIds: [],
      parentId: null,
      memberJoinedOn: {},
      active: true,
      completedAt: null,
      completedById: null,
      relatedIds: [],
      createdFromId: null,
    },
  ],
]);

describe('applyFilters', () => {
  it('hides Done tasks by default', () => {
    expect(ids(applyFilters(tasks, EMPTY_FILTERS, projects))).toEqual([
      'IST-1001',
      'IST-1002',
      'IST-1010',
    ]);
    expect(countActiveFilters(EMPTY_FILTERS)).toBe(0);
  });

  it('shows Done tasks when asked for, or when filtering by the Done status', () => {
    expect(applyFilters(tasks, { ...EMPTY_FILTERS, showDone: 'yes' }, projects)).toHaveLength(4);
    expect(ids(applyFilters(tasks, { ...EMPTY_FILTERS, status: 'done' }, projects))).toEqual([
      'IST-1011',
    ]);
    expect(countActiveFilters({ ...EMPTY_FILTERS, showDone: 'yes' })).toBe(1);
  });

  it('searches the ID and the title, ignoring case', () => {
    expect(ids(applyFilters(tasks, { ...EMPTY_FILTERS, search: 'ist-1010' }, projects))).toEqual([
      'IST-1010',
    ]);
    expect(ids(applyFilters(tasks, { ...EMPTY_FILTERS, search: 'INVOICE' }, projects))).toEqual([
      'IST-1002',
    ]);
  });

  it('combines filters', () => {
    const filters = { ...EMPTY_FILTERS, projectId: 'p-1', assigneeId: 'en-2' };
    expect(ids(applyFilters(tasks, filters, projects))).toEqual(['IST-1010']);
    expect(countActiveFilters(filters)).toBe(2);
  });

  it('filters by product and main client through the task’s project', () => {
    const byProduct = { ...EMPTY_FILTERS, productId: 'pr-fleet' };
    expect(ids(applyFilters(tasks, byProduct, projects))).toEqual(['IST-1001', 'IST-1010']);
    const byClient = { ...EMPTY_FILTERS, clientId: 'c-1' };
    expect(ids(applyFilters(tasks, byClient, projects))).toEqual(['IST-1002']);
    const none = { ...EMPTY_FILTERS, productId: 'pr-fleet', clientId: 'c-1' };
    expect(applyFilters(tasks, none, projects)).toEqual([]);
  });

  it('includes both ends of the created-date range', () => {
    const filters = { ...EMPTY_FILTERS, createdFrom: '2026-03-05', createdTo: '2026-03-09' };
    expect(ids(applyFilters(tasks, filters, projects))).toEqual(['IST-1002', 'IST-1010']);
  });
});

describe('shared tasks in the lists', () => {
  const shared = task({
    id: 'IST-1020',
    status: 'in-progress',
    assigneeIds: ['en-1', 'en-2'],
    confirmedIds: ['en-1'],
  });
  const person = { id: 'en-2', permissions: permissionsOf('engineer', defaultRolePermissions()) };
  const context = {
    user: person,
    openQuestionTaskIds: new Set<string>(),
    myProjectIds: new Set<string>(),
  } as unknown as QueueContext;

  it('matches the "Assigned to" filter for any of its people', () => {
    for (const id of ['en-1', 'en-2']) {
      expect(ids(applyFilters([shared], { ...EMPTY_FILTERS, assigneeId: id }, projects))).toEqual([
        'IST-1020',
      ]);
    }
    expect(applyFilters([shared], { ...EMPTY_FILTERS, assigneeId: 'en-3' }, projects)).toEqual([]);
  });

  it('waits in "To confirm" for whoever hasn’t confirmed it yet, even once it started', () => {
    expect(QUEUES['to-confirm'].matches(shared, context)).toBe(true);
    expect(QUEUES['my-in-progress'].matches(shared, context)).toBe(true);
    const confirmedBoth = { ...shared, confirmedIds: ['en-1', 'en-2'] };
    expect(QUEUES['to-confirm'].matches(confirmedBoth, context)).toBe(false);
  });
});

describe('queues', () => {
  const engineer: User = {
    id: 'en-1',
    name: 'Eli',
    email: 'e@x',
    role: 'engineer',
    active: true,
    mustChangePassword: false,
    phone: null,
    jobTitle: null,
    bio: null,
    avatar: null,
    secondaryEmail: null,
    joinedOn: null,
    permissions: permissionsOf('engineer', defaultRolePermissions()),
  };
  const support: User = {
    id: 'ts-2',
    name: 'Theo',
    email: 't@x',
    role: 'tech-support',
    active: true,
    mustChangePassword: false,
    phone: null,
    jobTitle: null,
    bio: null,
    avatar: null,
    secondaryEmail: null,
    joinedOn: null,
    permissions: permissionsOf('tech-support', defaultRolePermissions()),
  };
  /** Both are on p-2's team. */
  const context = (user: User): QueueContext => ({
    user,
    openQuestionTaskIds: new Set(['IST-1010']),
    myProjectIds: new Set(['p-2']),
  });
  const queue = (id: keyof typeof QUEUES, user: User) =>
    ids(tasks.filter((item) => QUEUES[id].matches(item, context(user))));

  it('gives the Admin the pending tasks and the ones with open questions', () => {
    expect(queue('awaiting-approval', support)).toEqual(['IST-1001']);
    expect(queue('open-questions', support)).toEqual(['IST-1010']);
  });

  it('gives Tech Support their own requests and their own unanswered questions', () => {
    expect(queue('my-requests', support)).toEqual(['IST-1010']);
    expect(queue('needs-my-answer', support)).toEqual(['IST-1010']);
  });

  it('gives an engineer only their own tasks', () => {
    expect(queue('to-confirm', engineer)).toEqual(['IST-1002']);
    expect(queue('my-in-progress', engineer)).toEqual([]);
    expect(queue('my-tasks', engineer)).toEqual(['IST-1002', 'IST-1011']);
  });

  it('gives everyone on a project’s team all of its tasks, whoever has them', () => {
    expect(queue('my-projects', engineer)).toEqual(['IST-1002']);
    expect(queue('my-projects', support)).toEqual(['IST-1002']);
  });
});

describe('queuesFor', () => {
  const of = (role: string) =>
    queuesFor({ permissions: permissionsOf(role, defaultRolePermissions()) });

  it('builds the tabs from the workflow permissions, not the role', () => {
    expect(of('manager')).toEqual(['awaiting-approval', 'requests', 'open-questions', 'all']);
    expect(of('tech-support')).toEqual([
      'my-requests',
      'assigned-to-me',
      'needs-my-answer',
      'my-projects',
    ]);
    expect(of('engineer')).toEqual([
      'to-confirm',
      'my-in-progress',
      'my-on-hold',
      'my-tasks',
      'my-projects',
    ]);
    // A role the Admin added: creating tasks gives "My requests", managing them the approvals.
    expect(queuesFor({ permissions: ['tasks.create'] })).toContain('my-requests');
    expect(queuesFor({ permissions: ['tasks.manage'] })[0]).toBe('awaiting-approval');
    // With none of the four, they see only their projects' tasks: anyone can be on a team.
    expect(queuesFor({ permissions: ['calendar.view'] })).toEqual(['my-projects']);
  });
});

describe('sortTasks', () => {
  const open = tasks.slice(0, 3);

  /** No master data: every name is its id. */
  function context(overrides: Partial<SortContext> = {}): SortContext {
    return {
      priorityLevels: () => new Map(),
      lastActivityAt: () => new Map(),
      typeName: (id) => id,
      projectName: (id) => id,
      userName: (id) => id,
      ...overrides,
    };
  }

  it('sorts IDs by number, not as text', () => {
    expect(ids(sortTasks(open, { column: 'id', direction: 'desc' }, context()))).toEqual([
      'IST-1010',
      'IST-1002',
      'IST-1001',
    ]);
  });

  it('sorts priorities by their level (master data), not by name', () => {
    const levels = new Map([
      ['low', 1],
      ['medium', 2],
      ['high', 3],
      ['critical', 4],
    ]);
    const byLevel = context({ priorityLevels: () => levels });
    expect(ids(sortTasks(open, { column: 'priority', direction: 'desc' }, byLevel))).toEqual([
      'IST-1002',
      'IST-1010',
      'IST-1001',
    ]);
    // An Admin reordered them: Low is now the most urgent.
    levels.set('low', 9);
    expect(ids(sortTasks(open, { column: 'priority', direction: 'desc' }, byLevel))[0]).toBe(
      'IST-1001',
    );
  });

  it('keeps tasks without a due date last in both directions', () => {
    expect(ids(sortTasks(open, { column: 'dueDate', direction: 'asc' }, context()))).toEqual([
      'IST-1010',
      'IST-1002',
      'IST-1001',
    ]);
    expect(ids(sortTasks(open, { column: 'dueDate', direction: 'desc' }, context()))).toEqual([
      'IST-1002',
      'IST-1010',
      'IST-1001',
    ]);
  });

  it('orders the trips of the same day by their time', () => {
    const day = [
      task({ id: 'IST-2001', dueDate: '2026-04-01', dueTime: '14:00' }),
      task({ id: 'IST-2002', dueDate: '2026-04-01', dueTime: '09:30' }),
      task({ id: 'IST-2003', dueDate: '2026-03-31' }),
    ];
    expect(ids(sortTasks(day, { column: 'dueDate', direction: 'asc' }, context()))).toEqual([
      'IST-2003',
      'IST-2002',
      'IST-2001',
    ]);
  });

  it('sorts by the names the list shows, not by ids', () => {
    const people: Record<string, string> = {
      'en-1': 'Zeinab',
      'en-2': 'Adam',
      'ts-1': 'Sara',
      'ts-2': 'Omar',
    };
    const names = context({
      projectName: (id) => (id === 'p-2' ? 'Alpha' : 'Zulu'),
      typeName: (id) => (id === 'bug' ? 'Bug' : 'Feature'),
      userName: (id) => people[id] ?? id,
    });
    const sorted = (column: 'project' | 'type' | 'assignee' | 'createdBy') =>
      ids(sortTasks(open, { column, direction: 'asc' }, names));

    // Ties keep the newest first.
    expect(sorted('project')).toEqual(['IST-1002', 'IST-1010', 'IST-1001']);
    expect(sorted('type')).toEqual(['IST-1010', 'IST-1001', 'IST-1002']);
    expect(sorted('assignee')).toEqual(['IST-1010', 'IST-1002', 'IST-1001']); // unassigned last
    expect(sorted('createdBy')).toEqual(['IST-1010', 'IST-1002', 'IST-1001']);
    expect(ids(sortTasks(open, { column: 'assignee', direction: 'desc' }, names))).toEqual([
      'IST-1002',
      'IST-1010',
      'IST-1001',
    ]);
  });

  it('sorts by the latest activity, such as a comment, or else by the last change', () => {
    const recent = context({
      lastActivityAt: () =>
        new Map([
          ['IST-1001', '2026-03-12T08:00:00'], // a comment, after the last change
          ['IST-1002', '2026-03-04T10:00:00'], // older than its last change (below)
        ]),
    });
    const list = [
      open[0],
      { ...open[1], updatedAt: '2026-03-11T10:00:00' },
      { ...open[2], updatedAt: '2026-03-10T09:00:00' },
    ];
    expect(ids(sortTasks(list, { column: 'lastActivity', direction: 'desc' }, recent))).toEqual([
      'IST-1001',
      'IST-1002',
      'IST-1010',
    ]);
  });
});
