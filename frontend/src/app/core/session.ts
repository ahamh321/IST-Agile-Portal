import { Service, computed, signal } from '@angular/core';
import { User } from './models';

/** v2: sessions carry the API's token. Older ones (just a user) count as signed out. */
const SESSION_STORAGE_KEY = 'ist-agile-portal.session.v2';

/** Signed in but idle (no clicks, keys or navigation) this long, the session ends: 8 hours. */
export const IDLE_TIMEOUT_MS = 8 * 60 * 60_000;

/** Activity is written down at most this often, so typing doesn't write to storage each key. */
const TOUCH_EVERY_MS = 60_000;

interface StoredSession {
  user: User;
  /** The API's session token: what proves who the user is (see SignedIn in portal-api.ts). */
  token: string;
  /** When the user was last active (milliseconds). */
  lastActiveAt: number;
}

/**
 * The signed-in user and their session token, remembered in the browser. The session ends after
 * IDLE_TIMEOUT_MS without activity, and signing in or out in one tab does the same in the others.
 *
 * The user is only for showing (the header, the menus). The API takes the acting user from the
 * token alone (see MockDatabase.actor), so editing the stored user gives no rights, and a made-up
 * token belongs to nobody.
 */
@Service()
export class Session {
  private readonly stored = signal<StoredSession | null>(readStoredSession());
  private readonly user = signal<User | null>(this.stored()?.user ?? null);
  private lastTouch = Date.now();

  readonly currentUser = this.user.asReadonly();
  readonly isSignedIn = computed(() => this.user() !== null);
  /** The token the API gave at sign-in; null when signed out. */
  readonly token = computed(() => (this.user() ? (this.stored()?.token ?? null) : null));

  constructor() {
    // Another tab signed in or out: follow it.
    globalThis.addEventListener?.('storage', (event: StorageEvent) => {
      if (event.key !== SESSION_STORAGE_KEY) return;
      const stored = event.newValue ? parseSession(event.newValue) : null;
      this.stored.set(stored);
      this.user.set(stored?.user ?? null);
    });
    // Checked every minute, so an idle session ends even while the page stays open.
    globalThis.setInterval?.(() => this.endIfIdle(), TOUCH_EVERY_MS);
  }

  /** Remembers the session the API opened (see PortalApi.signIn). */
  signIn(user: User, token: string): void {
    this.user.set(user);
    this.write({ user, token, lastActiveAt: Date.now() });
  }

  /** Keeps the signed-in user's details current, e.g. after an Admin edits their own name. */
  refresh(user: User): void {
    const current = this.user();
    if (user.id !== current?.id) return;
    const changed =
      user.name !== current.name ||
      user.email !== current.email ||
      user.role !== current.role ||
      (user.permissions ?? []).join() !== (current.permissions ?? []).join() ||
      user.active !== current.active ||
      user.mustChangePassword !== current.mustChangePassword;
    const token = this.token();
    if (changed && token) this.signIn(user, token);
  }

  /** The user did something: the idle timeout starts again (written at most once a minute). */
  touch(): void {
    const user = this.user();
    const token = this.token();
    const now = Date.now();
    if (!user || !token || now - this.lastTouch < TOUCH_EVERY_MS) return;
    this.lastTouch = now;
    this.write({ user, token, lastActiveAt: now });
  }

  /** Forgets the session here. TaskStore.signOut also ends it on the server. */
  signOut(): void {
    this.user.set(null);
    this.stored.set(null);
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
  }

  /** Ends the session once it has been idle too long (in this tab or any other). */
  private endIfIdle(): void {
    if (!this.user()) return;
    const stored = readStoredSession();
    const lastActiveAt = stored?.lastActiveAt ?? this.lastTouch;
    if (Date.now() - lastActiveAt > IDLE_TIMEOUT_MS) this.signOut();
  }

  private write(session: StoredSession): void {
    this.stored.set(session);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Storage unavailable (e.g. private mode): stay signed in for this visit only.
    }
  }
}

/** The stored session, unless it has been idle too long (it's then removed). */
function readStoredSession(): StoredSession | null {
  try {
    // Sessions from before tokens held the whole user: drop them.
    localStorage.removeItem('ist-agile-portal.session.v1');
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    const session = raw ? parseSession(raw) : null;
    if (session && Date.now() - session.lastActiveAt > IDLE_TIMEOUT_MS) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

/** A stored session; null when it isn't one (an older one without a token counts as none). */
function parseSession(raw: string): StoredSession | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredSession> | null;
    const valid =
      typeof value?.user?.id === 'string' &&
      typeof value.token === 'string' &&
      value.token.length > 0;
    if (!valid) return null;
    return {
      user: value.user!,
      token: value.token!,
      lastActiveAt: Number(value.lastActiveAt) || Date.now(),
    };
  } catch {
    return null;
  }
}
