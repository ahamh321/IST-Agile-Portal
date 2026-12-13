import { dateKeyOf } from '../../core/dates';
import { Project, Task } from '../../core/models';

/** The days an item covers, 'yyyy-mm-dd', both ends included. */
export interface DaySpan {
  start: string;
  end: string;
}

/**
 * The days a task shows on in the calendar: from its start date to its due date. With only one
 * of them it's that day (a trip has only its day), and with neither the day it was created
 * (local day of `createdAt`).
 */
export function taskDaySpan(task: Pick<Task, 'startDate' | 'dueDate' | 'createdAt'>): DaySpan {
  const end = task.dueDate ?? task.startDate ?? dateKeyOf(task.createdAt);
  const start = task.startDate ?? end;
  // A start after the end (refused by the API, but older data might hold it) shows on the end day.
  return { start: start <= end ? start : end, end };
}

/** Whether a span covers the day `dateKey` ('yyyy-mm-dd' keys compare as strings). */
export function coversDay(span: DaySpan, dateKey: string): boolean {
  return span.start <= dateKey && dateKey <= span.end;
}

/** Whether a span covers more than one day. */
export function isMultiDay(span: DaySpan): boolean {
  return span.start !== span.end;
}

/** A project's key date kinds, in the order they happen. */
export type ProjectMilestoneKind = 'start' | 'go-live' | 'end';

/** One of a project's key dates, shown as a calendar item. */
export interface ProjectMilestone {
  projectId: string;
  projectName: string;
  kind: ProjectMilestoneKind;
  date: string;
}

/** A project's start, target go-live and end dates that are set, as calendar items. */
export function projectMilestones(
  project: Pick<Project, 'id' | 'name' | 'startDate' | 'endDate' | 'targetGoLiveDate'>,
): ProjectMilestone[] {
  const dates: [ProjectMilestoneKind, string | null][] = [
    ['start', project.startDate],
    ['go-live', project.targetGoLiveDate],
    ['end', project.endDate],
  ];
  return dates
    .filter((entry): entry is [ProjectMilestoneKind, string] => !!entry[1])
    .map(([kind, date]) => ({ projectId: project.id, projectName: project.name, kind, date }));
}
