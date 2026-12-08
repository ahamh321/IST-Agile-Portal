import { Task, TaskActivity } from '../../core/models';
import { burndown } from './burndown';

/** Just the fields the burndown reads. */
function task(id: string, points: number | null, status: Task['status'] = 'in-progress'): Task {
  return {
    id,
    storyPoints: points,
    status,
    updatedAt: '2026-12-01T10:00:00',
  } as unknown as Task;
}

function completed(taskId: string, at: string): TaskActivity {
  return { id: `a-${taskId}-${at}`, taskId, type: 'completed', at } as unknown as TaskActivity;
}

const SPRINT = { startDate: '2026-12-01', endDate: '2026-12-05' };

describe('burndown', () => {
  it('has one day per sprint day, the ideal line falling from the total to 0', () => {
    const days = burndown(SPRINT, [task('a', 5), task('b', 3)], () => [], '2026-12-05');
    expect(days.map((day) => day.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(days.map((day) => day.ideal)).toEqual([8, 6, 4, 2, 0]);
    expect(days.every((day) => day.remaining === 8)).toBe(true);
  });

  it('counts a done task off on the day it was last completed', () => {
    const activity: Record<string, TaskActivity[]> = {
      a: [completed('a', '2026-12-02T15:00:00')],
      // Completed, then a repeat completion later: the last one counts.
      b: [completed('b', '2026-12-02T09:00:00'), completed('b', '2026-12-04T09:00:00')],
    };
    const days = burndown(
      SPRINT,
      [task('a', 5, 'done'), task('b', 3, 'done'), task('c', 2)],
      (id) => activity[id] ?? [],
      '2026-12-05',
    );
    expect(days.map((day) => day.remaining)).toEqual([10, 5, 5, 2, 2]);
  });

  it('uses the last update when a done task has no completion entry', () => {
    const days = burndown(SPRINT, [task('a', 4, 'done')], () => [], '2026-12-05');
    expect(days.map((day) => day.remaining)).toEqual([0, 0, 0, 0, 0]);
  });

  it('leaves the days still to come empty', () => {
    const days = burndown(SPRINT, [task('a', 5)], () => [], '2026-12-03');
    expect(days.map((day) => day.remaining)).toEqual([5, 5, 5, null, null]);
  });

  it('treats tasks without points as 0, and an empty sprint as flat at 0', () => {
    expect(burndown(SPRINT, [task('a', null)], () => [], '2026-12-05')[0]).toEqual({
      date: '2026-12-01',
      remaining: 0,
      ideal: 0,
    });
  });

  it('handles a one-day sprint without dividing by zero', () => {
    const days = burndown(
      { startDate: '2026-12-01', endDate: '2026-12-01' },
      [task('a', 3)],
      () => [],
      '2026-12-01',
    );
    expect(days).toEqual([{ date: '2026-12-01', remaining: 3, ideal: 3 }]);
  });

  it('draws at most the first 90 days of a long sprint', () => {
    const days = burndown(
      { startDate: '2026-01-01', endDate: '2026-12-31' },
      [task('a', 1)],
      () => [],
      '2026-01-01',
    );
    expect(days).toHaveLength(90);
    expect(days[0].date).toBe('2026-01-01');
  });

  it('rounds the ideal line to one decimal', () => {
    const days = burndown(
      { startDate: '2026-12-01', endDate: '2026-12-04' },
      [task('a', 10)],
      () => [],
      '2026-12-04',
    );
    expect(days.map((day) => day.ideal)).toEqual([10, 6.7, 3.3, 0]);
  });
});
