import { Task } from './models';

/** A task's estimate when the Admin doesn't change it: 4 hours. */
export const DEFAULT_ESTIMATE_MINUTES = 240;

/** Longest estimate allowed: 200 hours. */
export const MAX_ESTIMATE_MINUTES = 200 * 60;

/** The timer runs from "Confirm & start working" (or "Resume") until "Pause" or "Mark as done". */
export function isTimerRunning(task: Task): boolean {
  return task.workStartedAt !== null;
}

/** Minutes worked so far, including the current run. `now` is in milliseconds. */
export function workedMinutes(task: Task, now: number): number {
  const running = task.workStartedAt
    ? Math.max(0, (now - Date.parse(task.workStartedAt)) / 60_000)
    : 0;
  return task.workedMinutes + running;
}

/** Minutes left of the estimate; negative once it's over. Null without an estimate. */
export function remainingMinutes(task: Task, now: number): number | null {
  return task.estimateMinutes === null ? null : task.estimateMinutes - workedMinutes(task, now);
}

/** How much of the estimate is used, 0–100 (capped). */
export function percentUsed(task: Task, now: number): number {
  if (!task.estimateMinutes) return 0;
  return Math.min(100, Math.round((workedMinutes(task, now) / task.estimateMinutes) * 100));
}
