import { Service, inject } from '@angular/core';
import { byName } from '../collections';
import { parseDateValue, toDateKey } from '../dates';
import { saveFile } from '../files';
import { I18n } from '../i18n/i18n';
import type { EN } from '../i18n/translations-en';
import { ActivityType, Task } from '../models';
import { taskNumber } from '../task-filters';
import { TaskStore } from '../task-store';
import { isOverdue, openQuestions } from '../task-workflow';
import { workedMinutes } from '../time-tracking';
import { CellValue, ColumnFormat, Sheet, XLSX_MIME_TYPE, buildXlsx, timeOfDay } from './xlsx';

type Texts = (typeof EN)['dataExport'];
type SheetKey = keyof Texts['sheets'];
type ColumnKey = keyof Texts['columns'];

/** A sheet's column: its header (under dataExport.columns) and its cell for each item. */
interface Column<T> {
  header: ColumnKey;
  format?: ColumnFormat;
  width?: number;
  value: (item: T) => CellValue;
}

/** Long typed text (titles, descriptions, comments) gets a wide column. */
const LONG_TEXT = 50;

/** How "Changed" names the fields an edit changed: like the Tasks sheet's headers. */
const FIELD_COLUMNS: Partial<Record<keyof Task, ColumnKey>> = {
  title: 'title',
  description: 'description',
  type: 'type',
  priority: 'priority',
  projectId: 'project',
  dueDate: 'dueDate',
  dueTime: 'dueTime',
  location: 'location',
};

/**
 * All the data the signed-in user sees (everything, for Managers and the Admin) as one Excel
 * workbook to analyze: a row per task, with its project, product, main client, people, dates
 * and hours; every activity entry; and the master data. It's in the current language (Arabic
 * sheets run right to left), with real dates and numbers, so Excel can filter and pivot them.
 */
@Service()
export class DataExport {
  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  private readonly t = this.i18n.t;

  /** Saves the workbook, named after when it was exported (see exportFileName). */
  download(now = new Date()): void {
    const file = buildXlsx(this.sheets(now), {
      rightToLeft: this.i18n.dir() === 'rtl',
      title: this.t('app.name'),
      author: this.store.currentUser()?.name,
      created: now,
    });
    saveFile(file, exportFileName(now), XLSX_MIME_TYPE);
  }

  /** The workbook's sheets. `now` is when time worked and "Overdue" are measured. */
  sheets(now = new Date()): Sheet[] {
    return [
      this.tasks(now),
      this.activity(),
      this.people(),
      this.projects(),
      this.products(),
      this.clients(),
      this.taskTypes(),
      this.priorities(),
      this.sprints(),
      this.dailyUpdates(),
    ];
  }

  /** One row per task, oldest first. Names are written out, so no lookups are needed. */
  private tasks(now: Date): Sheet {
    const store = this.store;
    const today = toDateKey(now);
    const tasks = [...store.tasks()].sort((a, b) => taskNumber(a.id) - taskNumber(b.id));
    const firstTime = (task: Task, type: ActivityType): Date | null => {
      const entry = store.activityFor(task.id).find((candidate) => candidate.type === type);
      return entry ? new Date(entry.at) : null;
    };
    return this.sheet('tasks', tasks, [
      { header: 'id', value: (task) => task.id },
      { header: 'title', width: LONG_TEXT, value: (task) => task.title },
      { header: 'status', value: (task) => this.i18n.status(task.status) },
      { header: 'type', value: (task) => store.typeName(task.type) },
      {
        header: 'priority',
        value: (task) => store.priorityName(task.priority),
      },
      { header: 'project', value: (task) => store.projectName(task.projectId) },
      {
        header: 'product',
        value: (task) => store.productName(store.project(task.projectId)?.productId ?? null),
      },
      {
        header: 'mainClient',
        value: (task) => store.projectClient(task.projectId)?.name ?? null,
      },
      {
        header: 'createdBy',
        value: (task) => store.userName(task.createdById),
      },
      { header: 'assignee', value: (task) => this.person(task.assigneeId) },
      {
        header: 'createdOn',
        format: 'dateTime',
        value: (task) => new Date(task.createdAt),
      },
      // A task a Manager creates is approved as it's created.
      {
        header: 'approvedOn',
        format: 'dateTime',
        value: (task) => firstTime(task, 'approved'),
      },
      {
        header: 'confirmedOn',
        format: 'dateTime',
        value: (task) => firstTime(task, 'confirmed'),
      },
      {
        header: 'doneOn',
        format: 'dateTime',
        value: (task) =>
          task.status === 'done'
            ? (firstTime(task, 'completed') ?? new Date(task.updatedAt))
            : null,
      },
      {
        header: 'dueDate',
        format: 'date',
        value: (task) => (task.dueDate ? parseDateValue(task.dueDate) : null),
      },
      {
        header: 'dueTime',
        format: 'time',
        value: (task) => (task.dueTime ? timeOfDay(task.dueTime) : null),
      },
      { header: 'location', value: (task) => task.location },
      {
        header: 'overdue',
        value: (task) => this.yesNo(isOverdue(task, today)),
      },
      {
        header: 'estimate',
        format: 'decimal',
        value: (task) => (task.estimateMinutes === null ? null : hours(task.estimateMinutes)),
      },
      // Including the run in progress; empty until the work starts.
      {
        header: 'worked',
        format: 'decimal',
        value: (task) =>
          hours(workedMinutes(task, now.getTime(), store.settings().workSchedule)) || null,
      },
      {
        header: 'request',
        value: (task) =>
          task.request &&
          this.t(task.request.type === 'hold' ? 'common.holdRequested' : 'common.resumeRequested'),
      },
      {
        header: 'openQuestions',
        format: 'number',
        value: (task) => openQuestions(store.activityFor(task.id)).length,
      },
      { header: 'followUpOf', value: (task) => task.followUpOf?.id ?? null },
      { header: 'parent', value: (task) => task.parentId },
      {
        header: 'rejectionReason',
        width: LONG_TEXT,
        value: (task) => task.rejectionReason,
      },
      {
        header: 'lastActivity',
        format: 'dateTime',
        value: (task) => {
          const latest = store.lastActivityAt().get(task.id);
          return new Date(latest && latest > task.updatedAt ? latest : task.updatedAt);
        },
      },
      { header: 'tags', value: (task) => task.tags.join(', ') || null },
      {
        header: 'sprint',
        value: (task) =>
          store.sprints().find((sprint) => sprint.id === task.sprintId)?.name ?? null,
      },
      { header: 'storyPoints', format: 'number', value: (task) => task.storyPoints },
      {
        header: 'checklist',
        value: (task) =>
          task.checklist.length === 0
            ? null
            : `${task.checklist.filter((item) => item.done).length}/${task.checklist.length}`,
      },
      {
        header: 'attachments',
        format: 'number',
        value: (task) => task.attachments.length || null,
      },
      {
        header: 'recurrence',
        value: (task) =>
          task.recurrence === 'none' ? null : this.t(`recurrence.${task.recurrence}`),
      },
      {
        header: 'requirement',
        value: (task) =>
          store.requirements().find((item) => item.id === task.requirementId)?.code ?? null,
      },
      {
        header: 'watchers',
        value: (task) => this.names(task.watcherIds.map((id) => ({ name: store.userName(id) }))),
      },
      {
        header: 'description',
        width: LONG_TEXT,
        value: (task) => task.description,
      },
    ]);
  }

  /** Sprints, newest first, with how many tasks and points each holds and has done. */
  private sprints(): Sheet {
    const store = this.store;
    const points = (tasks: readonly Task[]) =>
      tasks.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0);
    return this.sheet('sprints', store.sprints(), [
      { header: 'name', value: (sprint) => sprint.name },
      { header: 'status', value: (sprint) => this.t(`sprints.status.${sprint.status}`) },
      {
        header: 'startDate',
        format: 'date',
        value: (sprint) => parseDateValue(sprint.startDate),
      },
      {
        header: 'endDate',
        format: 'date',
        value: (sprint) => parseDateValue(sprint.endDate),
      },
      { header: 'goal', width: LONG_TEXT, value: (sprint) => sprint.goal || null },
      {
        header: 'taskCount',
        format: 'number',
        value: (sprint) => store.sprintTasks(sprint.id).length,
      },
      {
        header: 'points',
        format: 'number',
        value: (sprint) => points(store.sprintTasks(sprint.id)),
      },
      {
        header: 'pointsDone',
        format: 'number',
        value: (sprint) =>
          points(store.sprintTasks(sprint.id).filter((task) => task.status === 'done')),
      },
    ]);
  }

  /** Every activity entry (comments, questions and answers too), oldest first. */
  private activity(): Sheet {
    const store = this.store;
    const entries = [...store.activity()].sort((a, b) => a.at.localeCompare(b.at));
    return this.sheet('activity', entries, [
      {
        header: 'at',
        format: 'dateTime',
        value: (entry) => new Date(entry.at),
      },
      { header: 'task', value: (entry) => entry.taskId },
      {
        header: 'taskTitle',
        width: LONG_TEXT,
        value: (entry) => store.task(entry.taskId)?.title ?? null,
      },
      {
        header: 'project',
        value: (entry) => {
          const task = store.task(entry.taskId);
          return task ? store.projectName(task.projectId) : null;
        },
      },
      {
        header: 'event',
        value: (entry) => this.t(`dataExport.events.${entry.type}`),
      },
      { header: 'by', value: (entry) => store.userName(entry.actorId) },
      { header: 'assignee', value: (entry) => this.person(entry.assigneeId) },
      {
        header: 'changed',
        value: (entry) => entry.changedFields && this.fieldNames(entry.changedFields),
      },
      { header: 'relatedTask', value: (entry) => entry.relatedTaskId },
      { header: 'text', width: LONG_TEXT, value: (entry) => entry.text },
    ]);
  }

  /** Everyone, deactivated people included (never their passwords: the store has none). */
  private people(): Sheet {
    const store = this.store;
    return this.sheet('people', byName(store.users()), [
      { header: 'name', value: (user) => user.name },
      { header: 'email', value: (user) => user.email },
      { header: 'role', value: (user) => this.i18n.role(user.role) },
      { header: 'jobTitle', value: (user) => user.jobTitle },
      { header: 'active', value: (user) => this.yesNo(user.active) },
      {
        header: 'projects',
        value: (user) => this.names(store.projectsOf(user.id)),
      },
    ]);
  }

  private projects(): Sheet {
    const store = this.store;
    return this.sheet('projects', byName(store.projects()), [
      { header: 'name', value: (project) => project.name },
      {
        header: 'product',
        value: (project) => store.productName(project.productId),
      },
      {
        header: 'mainClient',
        value: (project) => store.projectClient(project.id)?.name ?? null,
      },
      { header: 'active', value: (project) => this.yesNo(project.active) },
      {
        header: 'techSupport',
        value: (project) => this.names(store.projectTeam(project.id).techSupport),
      },
      {
        header: 'engineers',
        value: (project) => this.names(store.projectTeam(project.id).engineers),
      },
    ]);
  }

  private products(): Sheet {
    const projects = byName(this.store.projects());
    return this.sheet('products', byName(this.store.products()), [
      { header: 'name', value: (product) => product.name },
      { header: 'active', value: (product) => this.yesNo(product.active) },
      {
        header: 'projects',
        value: (product) =>
          this.names(projects.filter((project) => project.productId === product.id)),
      },
    ]);
  }

  private clients(): Sheet {
    const projects = byName(this.store.projects());
    return this.sheet('clients', byName(this.store.clients()), [
      { header: 'name', value: (client) => client.name },
      { header: 'active', value: (client) => this.yesNo(client.active) },
      {
        header: 'projects',
        value: (client) => this.names(projects.filter((project) => project.clientId === client.id)),
      },
    ]);
  }

  private taskTypes(): Sheet {
    return this.sheet('types', byName(this.store.taskTypes()), [
      { header: 'nameEn', value: (type) => type.name },
      { header: 'nameAr', value: (type) => type.nameAr || null },
      {
        header: 'doneBy',
        value: (type) =>
          this.t(
            type.doneBy === 'tech-support'
              ? 'masterData.types.doneByTechSupport'
              : 'masterData.types.doneByEngineer',
          ),
      },
      { header: 'active', value: (type) => this.yesNo(type.active) },
    ]);
  }

  /** Daily updates, oldest day first: whose (a person or a project's team), who wrote it, and what. */
  private dailyUpdates(): Sheet {
    const store = this.store;
    const updates = [...store.dailyUpdates()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
    );
    return this.sheet('dailyUpdates', updates, [
      { header: 'day', format: 'date', value: (update) => parseDateValue(update.date) },
      {
        header: 'updateFor',
        value: (update) =>
          update.projectId
            ? this.t('dailyUpdates.teamOf', {
                project: store.project(update.projectId)?.name ?? '',
              })
            : this.person(update.userId),
      },
      { header: 'project', value: (update) => store.project(update.projectId)?.name ?? null },
      { header: 'writtenBy', value: (update) => this.person(update.authorId) },
      { header: 'updateDone', width: LONG_TEXT, value: (update) => update.done },
      { header: 'updateNext', width: LONG_TEXT, value: (update) => update.next || null },
      { header: 'blockers', width: LONG_TEXT, value: (update) => update.blockers || null },
    ]);
  }

  /** Most urgent first, as the portal lists them. */
  private priorities(): Sheet {
    const defaultId = this.store.settings().defaultPriorityId;
    return this.sheet('priorities', this.store.priorities(), [
      {
        header: 'level',
        format: 'number',
        value: (priority) => priority.level,
      },
      { header: 'nameEn', value: (priority) => priority.name },
      { header: 'nameAr', value: (priority) => priority.nameAr || null },
      { header: 'active', value: (priority) => this.yesNo(priority.active) },
      {
        header: 'isDefault',
        value: (priority) => this.yesNo(priority.id === defaultId),
      },
    ]);
  }

  private sheet<T>(name: SheetKey, items: readonly T[], columns: readonly Column<T>[]): Sheet {
    return {
      name: this.t(`dataExport.sheets.${name}`),
      columns: columns.map(({ header, format, width }) => ({
        header: this.t(`dataExport.columns.${header}`),
        format,
        width,
      })),
      rows: items.map((item) => columns.map((column) => column.value(item))),
    };
  }

  private person(id: string | null): string | null {
    return id ? this.store.userName(id) : null;
  }

  private yesNo(value: boolean): string {
    return this.t(value ? 'dataExport.yes' : 'dataExport.no');
  }

  /** Several names in one cell: "Blal Eid, Karim Ehab". None: an empty cell. */
  private names(items: readonly { name: string }[]): string | null {
    if (items.length === 0) return null;
    return items.map((item) => item.name).join(this.t('dataExport.separator'));
  }

  private fieldNames(fields: readonly (keyof Task)[]): string {
    return fields
      .map((field) => {
        const column = FIELD_COLUMNS[field];
        return column ? this.t(`dataExport.columns.${column}`) : field;
      })
      .join(this.t('dataExport.separator'));
  }
}

/** "IST-Agile-Portal-2026-11-09-1430.xlsx": the local date and time of the export. */
export function exportFileName(now: Date): string {
  const time = [now.getHours(), now.getMinutes()]
    .map((part) => String(part).padStart(2, '0'))
    .join('');
  return `IST-Agile-Portal-${toDateKey(now)}-${time}.xlsx`;
}

/** Minutes as hours, to the minute: 95 → 1.5833… (Excel shows 1.58). */
function hours(minutes: number): number {
  return Math.round(minutes) / 60;
}
