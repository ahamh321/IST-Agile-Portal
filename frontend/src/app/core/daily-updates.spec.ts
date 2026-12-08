import {
  byNewestDay,
  canBeUpdateSubject,
  canEditDailyUpdate,
  canSeeDailyUpdate,
  managesDailyUpdates,
} from './daily-updates';
import { DailyUpdate, Role } from './models';
import { defaultRolePermissions } from './permissions';

const matrix = defaultRolePermissions();
const person = (id: string, role: Role, active = true) => ({ id, role, active });

const KARIM = person('u-karim', 'engineer');
const BLAL = person('u-blal', 'tech-support');
const ISLAM = person('u-islam', 'manager');
const OUTSIDER = person('u-adham', 'engineer');

function update(fields: Partial<DailyUpdate>): DailyUpdate {
  return {
    id: 'du-1',
    date: '2026-12-08',
    userId: KARIM.id,
    projectId: null,
    authorId: KARIM.id,
    done: 'Done',
    next: '',
    blockers: '',
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...fields,
  };
}

describe('daily update rules', () => {
  it('lets Managers and the Admin write for the team, by default', () => {
    expect(managesDailyUpdates(ISLAM, matrix)).toBe(true);
    expect(managesDailyUpdates(person('u-admin', 'admin'), matrix)).toBe(true);
    expect(managesDailyUpdates(KARIM, matrix)).toBe(false);
    expect(managesDailyUpdates(BLAL, matrix)).toBe(false);
    expect(managesDailyUpdates({ ...ISLAM, active: false }, matrix)).toBe(false);
    // It follows the matrix, not the role.
    expect(managesDailyUpdates(KARIM, { ...matrix, engineer: ['dailyUpdates.team'] })).toBe(true);
  });

  it('writes updates only for active engineers and Tech Support', () => {
    expect(canBeUpdateSubject(KARIM)).toBe(true);
    expect(canBeUpdateSubject(BLAL)).toBe(true);
    expect(canBeUpdateSubject(ISLAM)).toBe(false);
    expect(canBeUpdateSubject(person('u-admin', 'admin'))).toBe(false);
    expect(canBeUpdateSubject({ ...KARIM, active: false })).toBe(false);
  });

  it('shows a person’s update to them, its author and the Managers only', () => {
    const written = update({ authorId: ISLAM.id });
    expect(canSeeDailyUpdate(written, KARIM, undefined, matrix)).toBe(true);
    expect(canSeeDailyUpdate(written, ISLAM, undefined, matrix)).toBe(true);
    expect(canSeeDailyUpdate(written, BLAL, undefined, matrix)).toBe(false);
    expect(canSeeDailyUpdate(written, { ...KARIM, active: false }, undefined, matrix)).toBe(false);
  });

  it('shows a team update to the project’s team', () => {
    const team = update({ userId: null, projectId: 'p-1', authorId: ISLAM.id });
    const project = { memberIds: [KARIM.id, BLAL.id] };
    expect(canSeeDailyUpdate(team, KARIM, project, matrix)).toBe(true);
    expect(canSeeDailyUpdate(team, BLAL, project, matrix)).toBe(true);
    expect(canSeeDailyUpdate(team, OUTSIDER, project, matrix)).toBe(false);
  });

  it('lets its author or a Manager change it, not the person it’s about', () => {
    const written = update({ authorId: ISLAM.id });
    expect(canEditDailyUpdate(written, ISLAM, matrix)).toBe(true);
    expect(canEditDailyUpdate(written, KARIM, matrix)).toBe(false);
    const own = update({});
    expect(canEditDailyUpdate(own, KARIM, matrix)).toBe(true);
    expect(canEditDailyUpdate(own, ISLAM, matrix)).toBe(true);
    expect(canEditDailyUpdate(own, BLAL, matrix)).toBe(false);
  });

  it('sorts the newest day first, then the latest change', () => {
    const list = [
      update({ id: 'a', date: '2026-12-07' }),
      update({ id: 'b', date: '2026-12-08', updatedAt: '2026-12-08T09:00:00.000Z' }),
      update({ id: 'c', date: '2026-12-08', updatedAt: '2026-12-08T11:00:00.000Z' }),
    ];
    expect(list.sort(byNewestDay).map((item) => item.id)).toEqual(['c', 'b', 'a']);
  });
});
