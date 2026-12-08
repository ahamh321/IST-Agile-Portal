import { addDays, parseDateValue, toDateKey } from '../../core/dates';
import { Sprint, Task, TaskActivity } from '../../core/models';

/** One day of a burndown: the points still open that evening, and the straight-line target. */
export interface BurndownDay {
  /** 'yyyy-mm-dd' */
  date: string;
  /** Open points at the end of the day; null for days still to come. */
  remaining: number | null;
  /** Where the line from the total down to 0 would be. */
  ideal: number;
}

/** A sprint longer than this is drawn for its first 90 days only. */
const MAX_DAYS = 90;

/**
 * The sprint's burndown: each day from its start to its end, with the story points of its tasks
 * that weren't done yet by the end of that day. A task counts as done on the day it was last
 * marked done (`activity`), so the chart is the same whenever it's drawn.
 */
export function burndown(
  sprint: Pick<Sprint, 'startDate' | 'endDate'>,
  tasks: readonly Task[],
  activityOf: (taskId: string) => readonly TaskActivity[],
  today: string,
): BurndownDay[] {
  const total = tasks.reduce((sum, task) => sum + (task.storyPoints ?? 0), 0);
  const doneOn = new Map<string, string>();
  for (const task of tasks) {
    if (task.status !== 'done') continue;
    const completed = activityOf(task.id).filter((entry) => entry.type === 'completed');
    const at = completed.at(-1)?.at ?? task.updatedAt;
    doneOn.set(task.id, toDateKey(new Date(at)));
  }

  const dates: string[] = [];
  const start = parseDateValue(sprint.startDate);
  for (let day = 0; day < MAX_DAYS; day++) {
    const date = toDateKey(addDays(start, day));
    if (date > sprint.endDate) break;
    dates.push(date);
  }

  const last = Math.max(1, dates.length - 1);
  return dates.map((date, index) => {
    const done = tasks
      .filter((task) => (doneOn.get(task.id) ?? '9999') <= date)
      .reduce((sum, task) => sum + (task.storyPoints ?? 0), 0);
    return {
      date,
      remaining: date <= today ? total - done : null,
      ideal: Math.round(total * (1 - index / last) * 10) / 10,
    };
  });
}
