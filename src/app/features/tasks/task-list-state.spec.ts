import { TestBed } from '@angular/core/testing';
import { signInAs } from '../../testing/demo-data';
import { TaskListState } from './task-list-state';

describe('TaskListState', () => {
  beforeEach(() => localStorage.clear());

  it('starts each role on its own work queue', () => {
    signInAs('u-islam');
    const state = TestBed.inject(TaskListState);
    expect(state.queue()).toBe('awaiting-approval');

    signInAs('u-marawan');
    expect(state.queue()).toBe('to-confirm');

    signInAs('u-blal');
    expect(state.queue()).toBe('my-requests');
  });

  it('clears the filters and the sort when the user changes', () => {
    signInAs('u-blal');
    const state = TestBed.inject(TaskListState);
    state.setFilter('status', 'done');
    state.sortBy('priority');
    expect(state.activeFilterCount()).toBe(1);

    signInAs('u-nasser');
    expect(state.filters().status).toBe('');
    expect(state.activeFilterCount()).toBe(0);
    expect(state.sort()).toEqual({ column: 'createdAt', direction: 'desc' });
  });

  it('flips the direction when the same column is clicked again', () => {
    const state = TestBed.inject(TaskListState);
    state.toggleSort('priority');
    expect(state.sort()).toEqual({ column: 'priority', direction: 'desc' });
    state.toggleSort('priority');
    expect(state.sort()).toEqual({ column: 'priority', direction: 'asc' });
    state.toggleSort('dueDate');
    expect(state.sort()).toEqual({ column: 'dueDate', direction: 'asc' });
  });

  it('starts a chosen column in its usual direction, and reverses it on demand', () => {
    const state = TestBed.inject(TaskListState);
    state.sortBy('lastActivity');
    expect(state.sort()).toEqual({ column: 'lastActivity', direction: 'desc' });
    state.reverseSort();
    expect(state.sort()).toEqual({ column: 'lastActivity', direction: 'asc' });
    state.sortBy('project');
    expect(state.sort()).toEqual({ column: 'project', direction: 'asc' });
  });
});
