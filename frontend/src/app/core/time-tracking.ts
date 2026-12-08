import { Task, WorkSchedule } from './models';

/** A task's estimate when the Admin doesn't change it: 4 hours. */
export const DEFAULT_ESTIMATE_MINUTES = 240;

/** Longest estimate allowed: 200 hours. */
export const MAX_ESTIMATE_MINUTES = 200 * 60;

/** Longest single time log: a full day. */
export const MAX_LOG_MINUTES = 24 * 60;

/** IST's working week: Sunday to Thursday, 09:00 to 17:00. */
export const DEFAULT_WORK_SCHEDULE: WorkSchedule = {
  days: [0, 1, 2, 3, 4],
  start: '09:00',
  end: '17:00',
};

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** The timer runs from "Confirm & start working" (or "Resume") until "Pause" or "Mark as done". */
export function isTimerRunning(task: Task): boolean {
  return task.workStartedAt !== null;
}

/**
 * Minutes worked so far, including the current run. `now` is in milliseconds. With a `schedule`,
 * the current run counts only its working hours, so nights and weekends don't use up the estimate.
 */
export function workedMinutes(task: Task, now: number, schedule?: WorkSchedule): number {
  if (!task.workStartedAt) return task.workedMinutes;
  const start = Date.parse(task.workStartedAt);
  const running = schedule
    ? workingMinutesBetween(start, now, schedule)
    : Math.max(0, (now - start) / MS_PER_MINUTE);
  return task.workedMinutes + running;
}

/** Minutes left of the estimate; negative once it's over. Null without an estimate. */
export function remainingMinutes(task: Task, now: number, schedule?: WorkSchedule): number | null {
  return task.estimateMinutes === null
    ? null
    : task.estimateMinutes - workedMinutes(task, now, schedule);
}

/** How much of the estimate is used, 0–100 (capped). */
export function percentUsed(task: Task, now: number, schedule?: WorkSchedule): number {
  if (!task.estimateMinutes) return 0;
  const used = workedMinutes(task, now, schedule) / task.estimateMinutes;
  return Math.min(100, Math.round(used * 100));
}

/** Whether `now` (milliseconds) falls in working hours. */
export function isWorkingTime(now: number, schedule: WorkSchedule): boolean {
  return workingMinutesBetween(now, now + MS_PER_MINUTE, schedule) > 0;
}

/**
 * The working minutes between two instants (milliseconds, local time): the parts of each working
 * day's hours that fall between them.
 */
export function workingMinutesBetween(from: number, to: number, schedule: WorkSchedule): number {
  if (to <= from) return 0;
  const startOffset = clockMinutes(schedule.start) * MS_PER_MINUTE;
  const endOffset = clockMinutes(schedule.end) * MS_PER_MINUTE;
  if (endOffset <= startOffset || schedule.days.length === 0) return 0;
  let total = 0;
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  // Walk day by day; each step re-reads midnight, so daylight-saving changes don't drift it.
  while (day.getTime() < to) {
    const midnight = day.getTime();
    if (schedule.days.includes(day.getDay())) {
      const open = Math.max(from, midnight + startOffset);
      const close = Math.min(to, midnight + endOffset);
      if (close > open) total += close - open;
    }
    day.setTime(midnight + MS_PER_DAY + 3_600_000); // past the next midnight, even across DST
    day.setHours(0, 0, 0, 0);
  }
  return total / MS_PER_MINUTE;
}

/** 'HH:mm' as minutes after midnight. */
function clockMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
