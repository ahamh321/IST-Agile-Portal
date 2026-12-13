import {
  byNewestDay,
  canBeUpdateSubject,
  canEditDailyUpdate,
  canSeeDailyUpdate,
  managesDailyUpdates,
} from './daily-updates';
import { DailyUpdate, RoleId } from './models';
import { RolePermissions, defaultRolePermissions, permissionsOf } from './permissions';

const matrix = defaultRolePermissions();
const person = (id: string, role: RoleId, active = true, roles: RolePermissions = matrix) => ({
  id,
  role,
  active,
  permissions: permissionsOf(role, roles),
});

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
    expect(managesDailyUpdates(ISLAM)).toBe(true);
    expect(managesDailyUpdates(person('u-admin', 'admin'))).toBe(true);
    expect(managesDailyUpdates(KARIM)).toBe(false);
    expect(managesDailyUpdates(BLAL)).toBe(false);
    expect(managesDailyUpdates({ ...ISLAM, active: false })).toBe(false);
    // It follows the matrix, not the role.
    expect(
      managesDailyUpdates(person('u-karim', 'engineer', true, { engineer: ['dailyUpdates.team'] })),
    ).toBe(true);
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
    expect(canSeeDailyUpdate(written, KARIM, undefined)).toBe(true);
    expect(canSeeDailyUpdate(written, ISLAM, undefined)).toBe(true);
    expect(canSeeDailyUpdate(written, BLAL, undefined)).toBe(false);
    expect(canSeeDailyUpdate(written, { ...KARIM, active: false }, undefined)).toBe(false);
  });

  it('shows a team update to the project’s team', () => {
    const team = update({ userId: null, projectId: 'p-1', authorId: ISLAM.id });
    const project = { memberIds: [KARIM.id, BLAL.id] };
    expect(canSeeDailyUpdate(team, KARIM, project)).toBe(true);
    expect(canSeeDailyUpdate(team, BLAL, project)).toBe(true);
    expect(canSeeDailyUpdate(team, OUTSIDER, project)).toBe(false);
  });

  it('lets its author or a Manager change it, not the person it’s about', () => {
    const written = update({ authorId: ISLAM.id });
    expect(canEditDailyUpdate(written, ISLAM)).toBe(true);
    expect(canEditDailyUpdate(written, KARIM)).toBe(false);
    const own = update({});
    expect(canEditDailyUpdate(own, KARIM)).toBe(true);
    expect(canEditDailyUpdate(own, ISLAM)).toBe(true);
    expect(canEditDailyUpdate(own, BLAL)).toBe(false);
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
