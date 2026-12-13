import { TestBed } from '@angular/core/testing';
import { User } from './models';
import { IDLE_TIMEOUT_MS, Session } from './session';
import { defaultRolePermissions, permissionsOf } from './permissions';

const KEY = 'ist-agile-portal.session.v2';
const START = new Date('2026-12-06T09:00:00').getTime();

const user: User = {
  id: 'u-karim',
  name: 'Karim Ehab',
  email: 'karim.ehab@ist.example',
  role: 'engineer',
  active: true,
  mustChangePassword: false,
  phone: null,
  jobTitle: null,
  bio: null,
  avatar: null,
  secondaryEmail: null,
  joinedOn: null,
  permissions: permissionsOf('engineer', defaultRolePermissions()),
};

function stored(): { user: User; token: string; lastActiveAt: number } | null {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : null;
}

describe('Session', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it('starts signed out, then remembers who signed in and when', () => {
    const session = TestBed.inject(Session);
    expect(session.isSignedIn()).toBe(false);

    session.signIn(user, 'token-1');
    expect(session.currentUser()).toEqual(user);
    expect(session.isSignedIn()).toBe(true);
    expect(session.token()).toBe('token-1');
    expect(stored()).toEqual({ user, token: 'token-1', lastActiveAt: START });
  });

  it('signing out forgets the user', () => {
    const session = TestBed.inject(Session);
    session.signIn(user, 'token-1');
    session.signOut();
    expect(session.currentUser()).toBeNull();
    expect(session.token()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('picks up a stored session on start', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ user, token: 'token-1', lastActiveAt: START - 60_000 }),
    );
    const session = TestBed.inject(Session);
    expect(session.currentUser()?.id).toBe('u-karim');
    expect(session.token()).toBe('token-1');
  });

  it('drops a stored session that was idle too long', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ user, token: 't', lastActiveAt: START - IDLE_TIMEOUT_MS - 1 }),
    );
    expect(TestBed.inject(Session).currentUser()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('treats a session without a token as signed out, and drops the old format', () => {
    localStorage.setItem(KEY, JSON.stringify({ user, lastActiveAt: START }));
    localStorage.setItem('ist-agile-portal.session.v1', JSON.stringify(user));
    expect(TestBed.inject(Session).currentUser()).toBeNull();
    expect(localStorage.getItem('ist-agile-portal.session.v1')).toBeNull();
  });

  it('ignores damaged stored data', () => {
    localStorage.setItem(KEY, '{not json');
    expect(TestBed.inject(Session).currentUser()).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ user: { name: 'no id' } }));
    TestBed.resetTestingModule();
    expect(TestBed.inject(Session).currentUser()).toBeNull();
  });

  it('ends the session after 8 hours without activity, even with the page open', () => {
    expect(IDLE_TIMEOUT_MS).toBe(8 * 60 * 60_000);
    const session = TestBed.inject(Session);
    session.signIn(user, 'token-1');

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 60_000);
    expect(session.isSignedIn()).toBe(true);
    vi.advanceTimersByTime(2 * 60_000);
    expect(session.isSignedIn()).toBe(false);
  });

  it('activity keeps it alive, written at most once a minute', () => {
    const session = TestBed.inject(Session);
    session.signIn(user, 'token-1');

    vi.advanceTimersByTime(30_000);
    session.touch(); // too soon after the last write
    expect(stored()?.lastActiveAt).toBe(START);

    vi.advanceTimersByTime(40_000);
    session.touch();
    expect(stored()?.lastActiveAt).toBe(START + 70_000);

    // Keep touching every hour: still signed in long after 8 hours.
    for (let hour = 0; hour < 10; hour++) {
      vi.advanceTimersByTime(60 * 60_000);
      session.touch();
    }
    expect(session.isSignedIn()).toBe(true);
  });

  it('touch does nothing while signed out', () => {
    const session = TestBed.inject(Session);
    vi.advanceTimersByTime(120_000);
    session.touch();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("refresh updates the signed-in user's own details only", () => {
    const session = TestBed.inject(Session);
    session.signIn(user, 'token-1');

    session.refresh({ ...user, id: 'u-other', name: 'Someone else' });
    expect(session.currentUser()?.name).toBe('Karim Ehab');

    session.refresh({ ...user, name: 'Karim E.' });
    expect(session.currentUser()?.name).toBe('Karim E.');
    expect(stored()?.user.name).toBe('Karim E.');
  });

  it('follows another tab signing in and out', () => {
    const session = TestBed.inject(Session);
    const other = { ...user, id: 'u-blal', name: 'Blal Eid' };
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: KEY,
        newValue: JSON.stringify({ user: other, token: 'token-2', lastActiveAt: START }),
      }),
    );
    expect(session.currentUser()?.id).toBe('u-blal');
    expect(session.token()).toBe('token-2');

    window.dispatchEvent(new StorageEvent('storage', { key: 'some.other.key', newValue: 'x' }));
    expect(session.currentUser()?.id).toBe('u-blal');

    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null }));
    expect(session.currentUser()).toBeNull();
  });
});
