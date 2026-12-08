import { TEXT_LIMITS } from '../../limits';
import { Sprint, SprintStatus } from '../../models';
import { isFinal } from '../../task-workflow';
import { PortalApiError, SprintApi, SprintInput } from '../portal-api';
import { MockDatabase } from './mock-database';
import { optionalText, requireText, validDueDate } from './validation';

const STATUSES: readonly SprintStatus[] = ['planned', 'active', 'completed'];

/**
 * Sprints, run by the Managers and the Admin. Only one sprint is active at a time. Completing a
 * sprint (or deleting it) sends its unfinished tasks back to the backlog; done tasks stay in the
 * sprint they were finished in, so its burndown keeps its history.
 */
export class MockSprints implements SprintApi {
  constructor(private readonly db: MockDatabase) {}

  async createSprint(input: SprintInput): Promise<Sprint> {
    await this.db.delay();
    this.db.requirePermission('sprints.manage', 'admin-only');
    const fields = this.validSprint(input, null);
    const now = new Date().toISOString();
    const sprint: Sprint = { id: this.db.newId('sp'), ...fields, createdAt: now, updatedAt: now };
    this.db.data.sprints.push(sprint);
    return this.db.saved(sprint);
  }

  async updateSprint(sprintId: string, input: SprintInput): Promise<Sprint> {
    await this.db.delay();
    this.db.requirePermission('sprints.manage', 'admin-only');
    const sprint = this.requireSprint(sprintId);
    Object.assign(sprint, this.validSprint(input, sprint.id), {
      updatedAt: new Date().toISOString(),
    });
    if (sprint.status === 'completed') this.toBacklog(sprint.id, false);
    return this.db.saved(sprint);
  }

  async deleteSprint(sprintId: string): Promise<void> {
    await this.db.delay();
    this.db.requirePermission('sprints.manage', 'admin-only');
    this.requireSprint(sprintId);
    this.toBacklog(sprintId, true);
    this.db.data.sprints = this.db.data.sprints.filter((item) => item.id !== sprintId);
    this.db.persist();
  }

  private requireSprint(sprintId: string): Sprint {
    const sprint = this.db.data.sprints.find((item) => item.id === sprintId);
    if (!sprint) throw new PortalApiError('sprint-not-found');
    return sprint;
  }

  /** Back to the backlog: the sprint's unfinished tasks, or (`all`) every one of them. */
  private toBacklog(sprintId: string, all: boolean): void {
    for (const task of this.db.data.tasks) {
      if (task.sprintId === sprintId && (all || !isFinal(task))) task.sprintId = null;
    }
  }

  /**
   * A sprint's fields, checked: a unique name, dates in order, and at most one active sprint
   * (`ownId` is the sprint being edited).
   */
  private validSprint(
    input: SprintInput,
    ownId: string | null,
  ): Omit<Sprint, 'id' | 'createdAt' | 'updatedAt'> {
    const name = requireText(input.name, 'name-required', TEXT_LIMITS.sprintName);
    const taken = this.db.data.sprints.some(
      (item) => item.id !== ownId && item.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw new PortalApiError('sprint-exists', { name });
    const startDate = validDueDate(input.startDate);
    const endDate = validDueDate(input.endDate);
    if (!startDate || !endDate || endDate < startDate) throw new PortalApiError('sprint-dates');
    if (!STATUSES.includes(input.status)) throw new PortalApiError('sprint-dates');
    const otherActive = this.db.data.sprints.some(
      (item) => item.id !== ownId && item.status === 'active',
    );
    if (input.status === 'active' && otherActive) throw new PortalApiError('sprint-active');
    return {
      name,
      goal: optionalText(input.goal, TEXT_LIMITS.sprintGoal) ?? '',
      startDate,
      endDate,
      status: input.status,
    };
  }
}
