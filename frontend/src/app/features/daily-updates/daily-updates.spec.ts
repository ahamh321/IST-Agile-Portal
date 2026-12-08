import { TestBed } from '@angular/core/testing';
import { PortalApi, PortalApiError } from '../../core/data/portal-api';
import { addDays, toDateKey, todayKey } from '../../core/dates';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
  signInAs,
} from '../../testing/demo-data';
import { DailyUpdatesPage } from './daily-updates-page';

const FLEET_EAGLE_TRANS = 'p-fleet-eagle-trans';

function entry(fields: Partial<Parameters<PortalApi['createDailyUpdate']>[0]> = {}) {
  return {
    date: todayKey(),
    userId: null,
    projectId: null,
    done: 'Finished the report',
    next: '',
    blockers: '',
    ...fields,
  };
}

async function refusal(request: Promise<unknown>): Promise<string> {
  const error = await request.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(PortalApiError);
  return (error as PortalApiError).code;
}

describe('Daily updates API', () => {
  let api: PortalApi;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
    api = TestBed.inject(PortalApi);
  });

  it('lets anyone write their own, once a day, for today or earlier', async () => {
    signInAs('u-karim'); // seeded with yesterday's update only
    const mine = await api.createDailyUpdate(entry({ blockers: '  Waiting for the key  ' }));
    expect(mine.userId).toBe('u-karim');
    expect(mine.authorId).toBe('u-karim');
    expect(mine.blockers).toBe('Waiting for the key');

    expect(await refusal(api.createDailyUpdate(entry()))).toBe('daily-update-exists');
    const tomorrow = toDateKey(addDays(new Date(), 1));
    expect(await refusal(api.createDailyUpdate(entry({ date: tomorrow })))).toBe(
      'daily-update-future',
    );
    const lastWeek = toDateKey(addDays(new Date(), -7));
    expect(await refusal(api.createDailyUpdate(entry({ date: lastWeek, done: ' ' })))).toBe(
      'daily-update-done-required',
    );
    expect((await api.createDailyUpdate(entry({ date: lastWeek }))).date).toBe(lastWeek);
  });

  it('keeps writing for others and for teams to the Managers', async () => {
    signInAs('u-karim');
    expect(await refusal(api.createDailyUpdate(entry({ userId: 'u-marawan' })))).toBe(
      'daily-update-not-allowed',
    );
    expect(await refusal(api.createDailyUpdate(entry({ projectId: FLEET_EAGLE_TRANS })))).toBe(
      'daily-update-not-allowed',
    );
  });

  it('lets a Manager write for a team member, who is told and sees it', async () => {
    signInAs('u-islam');
    const update = await api.createDailyUpdate(entry({ userId: 'u-karim' }));
    expect(update.authorId).toBe('u-islam');
    // Not for other Managers or the Admin.
    expect(await refusal(api.createDailyUpdate(entry({ userId: 'u-admin' })))).toBe(
      'daily-update-person-invalid',
    );

    signInAs('u-karim');
    const karim = await api.loadAll();
    expect(karim.dailyUpdates.map((item) => item.id)).toContain(update.id);
    const notice = karim.notifications.find((item) => item.subjectId === update.id);
    expect(notice?.type).toBe('daily-update-for-you');
    expect(notice?.subject).toBe('daily-update');
    expect(notice?.text).toBe('Finished the report');
    // Karim can see it, but not change it: only its author or a Manager can.
    expect(await refusal(api.updateDailyUpdate(update.id, entry({ userId: 'u-karim' })))).toBe(
      'daily-update-not-allowed',
    );

    signInAs('u-marawan');
    expect((await api.loadAll()).dailyUpdates.map((item) => item.id)).not.toContain(update.id);
  });

  it('lets a Manager write a project team’s update, which its team sees', async () => {
    signInAs('u-islam');
    const yesterday = toDateKey(addDays(new Date(), -1));
    const update = await api.createDailyUpdate(
      entry({ projectId: FLEET_EAGLE_TRANS, date: yesterday }),
    );
    expect(update.userId).toBeNull();

    signInAs('u-blal'); // on FleetEagleTrans's team
    const blal = await api.loadAll();
    expect(blal.dailyUpdates.map((item) => item.id)).toContain(update.id);
    expect(blal.notifications.find((item) => item.subjectId === update.id)?.type).toBe(
      'team-daily-update',
    );

    signInAs('u-adham'); // on no team
    expect((await api.loadAll()).dailyUpdates.map((item) => item.id)).not.toContain(update.id);
  });

  it('shows people their own updates and their teams’, and Managers everyone’s', async () => {
    signInAs('u-admin');
    const all = (await api.loadAll()).dailyUpdates;
    expect(all).toHaveLength(5);
    // Newest day first.
    expect(all.map((item) => item.date)).toEqual(
      [...all.map((item) => item.date)].sort().reverse(),
    );

    signInAs('u-karim');
    const karim = (await api.loadAll()).dailyUpdates.map((item) => item.id);
    expect(karim.sort()).toEqual(['du-103', 'du-104']); // his own and FleetEagleTrans's
  });

  it('lets the author edit and delete, and a Manager anyone’s', async () => {
    signInAs('u-karim');
    const changed = await api.updateDailyUpdate(
      'du-104',
      entry({ date: toDateKey(addDays(new Date(), -1)), done: 'Fixed it' }),
    );
    expect(changed.done).toBe('Fixed it');
    expect(changed.userId).toBe('u-karim');
    expect(await refusal(api.deleteDailyUpdate('du-101'))).toBe('daily-update-not-found');

    signInAs('u-islam');
    await api.deleteDailyUpdate('du-104');
    expect((await api.loadAll()).dailyUpdates.some((item) => item.id === 'du-104')).toBe(false);
  });

  it('keeps people with daily updates from being deleted', async () => {
    // Adham has no tasks yet: once he has an update, he is part of the history.
    signInAs('u-adham');
    await api.createDailyUpdate(entry());
    signInAs('u-admin');
    expect(await refusal(api.deleteUser('u-adham'))).toBe('user-in-use');
  });
});

describe('DailyUpdatesPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(userId: string) {
    const store = await signInAndLoad(userId);
    const fixture = TestBed.createComponent(DailyUpdatesPage);
    await fixture.whenStable();
    return { store, fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('lists the updates by day, and reminds people who haven’t posted today', async () => {
    const { fixture, root } = await render('u-karim');
    expect(root.textContent).toContain('You haven’t posted today’s update yet.');
    const headings = [...root.querySelectorAll('h2[id^="du-day-"]')].map((h) =>
      h.textContent?.trim(),
    );
    expect(headings).toEqual(['Today', 'Yesterday']);
    expect(root.textContent).toContain('FleetEagleTrans team');
    expect(root.textContent).toContain('Written by Islam Tarek');
    expect(root.textContent).toContain('Waiting for the client IT to renew the API credentials.');
    // Engineers write only their own: no "For" choice.
    findButton(root, 'Add daily update').click();
    await fixture.whenStable();
    expect(root.querySelector('#du-done')).not.toBeNull();
    expect(root.querySelector('#du-for')).toBeNull();
  });

  it('doesn’t remind someone who already posted today', async () => {
    const { root } = await render('u-marawan');
    expect(root.textContent).not.toContain('You haven’t posted today’s update yet.');
  });

  it('lets a Manager pick a team member or a project team', async () => {
    const { fixture, root } = await render('u-islam');
    findButton(root, 'Add daily update').click();
    await fixture.whenStable();
    const select = root.querySelector<HTMLSelectElement>('#du-for')!;
    const labels = [...select.querySelectorAll('optgroup')].map((group) => group.label);
    expect(labels).toEqual(['Team members', 'Project teams']);
    const options = [...select.options].map((option) => option.textContent?.trim());
    expect(options).toContain('Karim Ehab');
    expect(options).toContain('FleetEagleTrans team');
    expect(options).not.toContain('Admin');
  });

  it('adds an update from the form', async () => {
    const { fixture, root, store } = await render('u-karim');
    findButton(root, 'Add daily update').click();
    await fixture.whenStable();
    const done = root.querySelector<HTMLTextAreaElement>('#du-done')!;
    done.value = 'Switched the sync to the new key';
    done.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    findButton(root, 'Save update').click();
    await vi.waitFor(() =>
      expect(store.dailyUpdates().some((item) => item.done.startsWith('Switched'))).toBe(true),
    );
    await fixture.whenStable();
    expect(root.textContent).toContain('Switched the sync to the new key');
    expect(root.textContent).not.toContain('You haven’t posted today’s update yet.');
  });

  it('filters by whose update it is', async () => {
    const { fixture, root } = await render('u-islam');
    const whose = root.querySelector<HTMLSelectElement>('#du-filter-whose')!;
    whose.value = `p:${FLEET_EAGLE_TRANS}`;
    whose.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(root.querySelectorAll('li.card')).toHaveLength(1);
    expect(root.textContent).toContain('Clear filters');
  });
});
