import { Task } from './models';
import { isTimerRunning, percentUsed, remainingMinutes, workedMinutes } from './time-tracking';
import { taskExtras } from './data/defaults';

const MINUTE = 60_000;
const now = Date.parse('2026-01-05T12:00:00.000Z');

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
    status: 'in-progress',
    createdById: 'ts-1',
    assigneeIds: ['en-1'],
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

describe('time tracking', () => {
  it('adds the current run to the time already worked', () => {
    const paused = task({ workedMinutes: 90 });
    expect(isTimerRunning(paused)).toBe(false);
    expect(workedMinutes(paused, now)).toBe(90);

    const running = task({
      workedMinutes: 90,
      workStartedAt: new Date(now - 30 * MINUTE).toISOString(),
    });
    expect(isTimerRunning(running)).toBe(true);
    expect(workedMinutes(running, now)).toBe(120);
  });

  it('counts down from the estimate and goes negative once it is over', () => {
    expect(remainingMinutes(task({ workedMinutes: 60 }), now)).toBe(180);
    expect(remainingMinutes(task({ workedMinutes: 300 }), now)).toBe(-60);
    expect(remainingMinutes(task({ estimateMinutes: null }), now)).toBeNull();
  });

  it('reports how much of the estimate is used, capped at 100%', () => {
    expect(percentUsed(task({ workedMinutes: 60 }), now)).toBe(25);
    expect(percentUsed(task({ workedMinutes: 480 }), now)).toBe(100);
    expect(percentUsed(task({ estimateMinutes: null }), now)).toBe(0);
  });

  it('never counts a run that starts in the future (a clock skew)', () => {
    const skewed = task({
      workedMinutes: 10,
      workStartedAt: new Date(now + 5 * MINUTE).toISOString(),
    });
    expect(workedMinutes(skewed, now)).toBe(10);
  });
});
