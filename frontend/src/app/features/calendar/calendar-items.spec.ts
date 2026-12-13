import { coversDay, isMultiDay, projectMilestones, taskDaySpan } from './calendar-items';

describe('calendar items', () => {
  // Noon, so the local day is the same in every time zone the tests may run in.
  const createdAt = new Date(2026, 10, 3, 12, 0).toISOString();

  it('covers every day from the start date to the due date, both included', () => {
    const span = taskDaySpan({ startDate: '2026-11-08', dueDate: '2026-11-11', createdAt });
    expect(span).toEqual({ start: '2026-11-08', end: '2026-11-11' });
    expect(isMultiDay(span)).toBe(true);
    expect(coversDay(span, '2026-11-07')).toBe(false);
    expect(coversDay(span, '2026-11-08')).toBe(true);
    expect(coversDay(span, '2026-11-10')).toBe(true);
    expect(coversDay(span, '2026-11-11')).toBe(true);
    expect(coversDay(span, '2026-11-12')).toBe(false);
  });

  it('shows a task with only a due date (a trip, say) on that day', () => {
    const span = taskDaySpan({ startDate: null, dueDate: '2026-11-20', createdAt });
    expect(span).toEqual({ start: '2026-11-20', end: '2026-11-20' });
    expect(isMultiDay(span)).toBe(false);
  });

  it('shows a task with only a start date on that day', () => {
    expect(taskDaySpan({ startDate: '2026-11-09', dueDate: null, createdAt })).toEqual({
      start: '2026-11-09',
      end: '2026-11-09',
    });
  });

  it('shows a task with no dates on the local day it was created', () => {
    expect(taskDaySpan({ startDate: null, dueDate: null, createdAt })).toEqual({
      start: '2026-11-03',
      end: '2026-11-03',
    });
  });

  it('shows a start after the due date on the due date only', () => {
    expect(taskDaySpan({ startDate: '2026-11-15', dueDate: '2026-11-10', createdAt })).toEqual({
      start: '2026-11-10',
      end: '2026-11-10',
    });
  });

  it('lists the key dates a project has set, in the order they happen', () => {
    const project = {
      id: 'p-1',
      name: 'FleetEgyco',
      startDate: '2026-01-04',
      targetGoLiveDate: '2026-06-01',
      endDate: null,
    };
    expect(projectMilestones(project)).toEqual([
      { projectId: 'p-1', projectName: 'FleetEgyco', kind: 'start', date: '2026-01-04' },
      { projectId: 'p-1', projectName: 'FleetEgyco', kind: 'go-live', date: '2026-06-01' },
    ]);
    expect(projectMilestones({ ...project, startDate: null, targetGoLiveDate: null })).toEqual([]);
  });
});
