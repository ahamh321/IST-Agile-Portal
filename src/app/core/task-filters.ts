import { dateKeyOf } from './dates';
import { Project, Role, Task, TaskStatus, User } from './models';
import { STATUSES } from './task-meta';

/** Filter values; '' means "any". Dates are 'yyyy-mm-dd' and inclusive. */
export interface TaskFilters {
  search: string;
  status: TaskStatus | '';
  /** A Priority id. */
  priority: string;
  /** A TaskType id. */
  type: string;
  /** Through the task's project: its product… */
  productId: string;
  /** …and its main client. */
  clientId: string;
  projectId: string;
  assigneeId: string;
  createdById: string;
  createdFrom: string;
  createdTo: string;
  /** 'yes' to list Done tasks too (they're hidden by default). */
  showDone: '' | 'yes';
}

export const EMPTY_FILTERS: TaskFilters = {
  search: '',
  status: '',
  priority: '',
  type: '',
  productId: '',
  clientId: '',
  projectId: '',
  assigneeId: '',
  createdById: '',
  createdFrom: '',
  createdTo: '',
  showDone: '',
};

export function countActiveFilters(filters: TaskFilters): number {
  return Object.values(filters).filter((value) => value.trim() !== '').length;
}

/** Done tasks stay out of the lists unless asked for: "Show done tasks", or the Done status. */
export function isListed(task: Task, filters: TaskFilters): boolean {
  return task.status !== 'done' || filters.showDone === 'yes' || filters.status === 'done';
}

/** `projects`: every project by id, for the product and main client filters. */
export function applyFilters(
  tasks: readonly Task[],
  filters: TaskFilters,
  projects: ReadonlyMap<string, Project>,
): Task[] {
  const search = filters.search.trim().toLowerCase();
  return tasks.filter(
    (task) =>
      isListed(task, filters) &&
      (search === '' ||
        task.id.toLowerCase().includes(search) ||
        task.title.toLowerCase().includes(search)) &&
      (filters.status === '' || task.status === filters.status) &&
      (filters.priority === '' || task.priority === filters.priority) &&
      (filters.type === '' || task.type === filters.type) &&
      (filters.productId === '' ||
        projects.get(task.projectId)?.productId === filters.productId ||
        (projects.get(task.projectId)?.systemIds.includes(filters.productId) ?? false)) &&
      (filters.clientId === '' || projects.get(task.projectId)?.clientId === filters.clientId) &&
      (filters.projectId === '' || task.projectId === filters.projectId) &&
      (filters.assigneeId === '' || task.assigneeId === filters.assigneeId) &&
      (filters.createdById === '' || task.createdById === filters.createdById) &&
      (filters.createdFrom === '' || dateKeyOf(task.createdAt) >= filters.createdFrom) &&
      (filters.createdTo === '' || dateKeyOf(task.createdAt) <= filters.createdTo),
  );
}

// Queues: the tabs at the top of the tasks list. Each role starts on its own work queue.
// Lists only ever contain tasks the user can see (see canSee in task-workflow.ts).

export type QueueId =
  | 'awaiting-approval'
  | 'requests'
  | 'open-questions'
  | 'my-requests'
  | 'needs-my-answer'
  | 'to-confirm'
  | 'my-in-progress'
  | 'my-on-hold'
  | 'my-tasks'
  | 'assigned-to-me'
  | 'my-projects'
  | 'all';

export interface QueueContext {
  user: User;
  /** Ids of tasks that have at least one unanswered question. */
  openQuestionTaskIds: ReadonlySet<string>;
  /** Ids of the projects whose team the user is on. */
  myProjectIds: ReadonlySet<string>;
}

/** Which tasks belong in a queue. Labels and empty-state texts are translations (`queues.<id>`). */
export interface QueueDefinition {
  matches(task: Task, context: QueueContext): boolean;
}

export const QUEUES: Record<QueueId, QueueDefinition> = {
  'awaiting-approval': {
    matches: (task) => task.status === 'pending-approval',
  },
  /** Engineers asking to put a task on hold or resume it: an Admin decides. */
  requests: {
    matches: (task) => task.request !== null,
  },
  'open-questions': {
    matches: (task, { openQuestionTaskIds }) => openQuestionTaskIds.has(task.id),
  },
  'my-requests': {
    matches: (task, { user }) => task.createdById === user.id,
  },
  'needs-my-answer': {
    matches: (task, { user, openQuestionTaskIds }) =>
      task.createdById === user.id && openQuestionTaskIds.has(task.id),
  },
  'to-confirm': {
    matches: (task, { user }) => task.assigneeId === user.id && task.status === 'assigned',
  },
  'my-in-progress': {
    matches: (task, { user }) => task.assigneeId === user.id && task.status === 'in-progress',
  },
  'my-on-hold': {
    matches: (task, { user }) => task.assigneeId === user.id && task.status === 'on-hold',
  },
  'my-tasks': {
    matches: (task, { user }) => task.assigneeId === user.id,
  },
  /** Tech Support: the tasks they do themselves, such as the trips they go on. */
  'assigned-to-me': {
    matches: (task, { user }) => task.assigneeId === user.id,
  },
  /** Every task of the projects whose team the user is on, whoever created or works on it. */
  'my-projects': {
    matches: (task, { myProjectIds }) => myProjectIds.has(task.projectId),
  },
  all: {
    matches: () => true,
  },
};

/**
 * Tech Support sees their own requests, the trips they go on and their projects' tasks, so
 * between them "My requests", "Assigned to me" and "My projects" hold everything they see. The
 * same goes for an engineer's "All my tasks" and "My projects".
 */
export const ROLE_QUEUES: Record<Role, QueueId[]> = {
  'tech-support': ['my-requests', 'assigned-to-me', 'needs-my-answer', 'my-projects'],
  manager: ['awaiting-approval', 'requests', 'open-questions', 'all'],
  admin: ['awaiting-approval', 'requests', 'open-questions', 'all'],
  engineer: ['to-confirm', 'my-in-progress', 'my-on-hold', 'my-tasks', 'my-projects'],
};

// Sorting: the "Sort by" control and the table's column headers.

export type SortColumn =
  | 'createdAt'
  | 'lastActivity'
  | 'dueDate'
  | 'priority'
  | 'status'
  | 'project'
  | 'assignee'
  | 'createdBy'
  | 'type'
  | 'title'
  | 'id';

/** What "Sort by" offers, in this order. Names are translations (`sort.columns.<column>`). */
export const SORT_COLUMNS: readonly SortColumn[] = [
  'createdAt',
  'lastActivity',
  'dueDate',
  'priority',
  'status',
  'project',
  'assignee',
  'createdBy',
  'type',
  'title',
  'id',
];

export interface TaskSort {
  column: SortColumn;
  direction: 'asc' | 'desc';
}

export const DEFAULT_SORT: TaskSort = { column: 'createdAt', direction: 'desc' };

/** The direction a column starts with, when it's chosen or its header is first clicked. */
export const FIRST_SORT_DIRECTION: Record<SortColumn, TaskSort['direction']> = {
  createdAt: 'desc',
  lastActivity: 'desc',
  dueDate: 'asc',
  priority: 'desc',
  status: 'asc',
  project: 'asc',
  assignee: 'asc',
  createdBy: 'asc',
  type: 'asc',
  title: 'asc',
  id: 'desc',
};

/** What sorting looks up outside the tasks. TaskStore provides all of it. */
export interface SortContext {
  /** Each Priority's level (master data): the list sorts by level, not by name. */
  priorityLevels(): ReadonlyMap<string, number>;
  /** When each task's latest activity happened (a change, a comment, a question…). */
  lastActivityAt(): ReadonlyMap<string, string>;
  /** The names the list shows, in the current language. */
  typeName(id: string): string;
  projectName(id: string): string;
  userName(id: string): string;
}

/** A value to sort by; null means there's none (no due date, nobody assigned yet). */
type SortValue = string | number | null;

const collator = new Intl.Collator(undefined, { numeric: true });

/**
 * Ties, and tasks with nothing to sort by, go newest first. Tasks with nothing to sort by go
 * last in both directions.
 */
export function sortTasks(tasks: readonly Task[], sort: TaskSort, context: SortContext): Task[] {
  const factor = sort.direction === 'asc' ? 1 : -1;
  return tasks
    .map((task) => ({ task, value: sortValue(task, sort.column, context) }))
    .sort((a, b) => {
      if (a.value !== null && b.value !== null) {
        const order = compareValues(a.value, b.value) * factor;
        if (order !== 0) return order;
      } else if (a.value !== b.value) {
        return a.value === null ? 1 : -1;
      }
      return taskNumber(b.task.id) - taskNumber(a.task.id);
    })
    .map(({ task }) => task);
}

function sortValue(task: Task, column: SortColumn, context: SortContext): SortValue {
  switch (column) {
    case 'createdAt':
      return task.createdAt;
    case 'lastActivity': {
      const at = context.lastActivityAt().get(task.id);
      return at && at > task.updatedAt ? at : task.updatedAt;
    }
    case 'dueDate':
      // A trip's time orders the trips of the same day.
      return task.dueDate && task.dueTime ? `${task.dueDate} ${task.dueTime}` : task.dueDate;
    case 'priority':
      return context.priorityLevels().get(task.priority) ?? 0;
    case 'status':
      return STATUSES.indexOf(task.status);
    case 'project':
      return context.projectName(task.projectId);
    case 'assignee':
      return task.assigneeId ? context.userName(task.assigneeId) : null;
    case 'createdBy':
      return context.userName(task.createdById);
    case 'type':
      return context.typeName(task.type);
    case 'title':
      return task.title;
    case 'id':
      return taskNumber(task.id);
  }
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/** 'IST-1024' → 1024 */
export function taskNumber(id: string): number {
  return Number(id.replace(/\D/g, '')) || 0;
}
