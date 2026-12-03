import { Service, computed, signal } from '@angular/core';
import { User } from './models';

const SESSION_STORAGE_KEY = 'ist-agile-portal.session.v1';

/** Signed in but idle (no clicks, keys or navigation) this long, the session ends: 8 hours. */
export const IDLE_TIMEOUT_MS = 8 * 60 * 60_000;

/** Activity is written down at most this often, so typing doesn't write to storage each key. */
const TOUCH_EVERY_MS = 60_000;

interface StoredSession {
  user: User;
  /** When the user was last active (milliseconds). */
  lastActiveAt: number;
}

/**
 * The signed-in user, remembered in the browser. The session ends after IDLE_TIMEOUT_MS without
 * activity, and signing in or out in one tab does the same in the others. The API still checks
 * every request against the stored account (see MockDatabase.actor), so editing what's stored
 * here can't give anyone more rights. Replaced by a login token in the backend phase.
 */
@Service()
export class Session {
  private readonly user = signal<User | null>(readStoredSession()?.user ?? null);
  private lastTouch = Date.now();

  readonly currentUser = this.user.asReadonly();
  readonly isSignedIn = computed(() => this.user() !== null);

  constructor() {
    // Another tab signed in or out: follow it.
    globalThis.addEventListener?.('storage', (event: StorageEvent) => {
      if (event.key !== SESSION_STORAGE_KEY) return;
      const stored = event.newValue ? parseSession(event.newValue) : null;
      this.user.set(stored?.user ?? null);
    });
    // Checked every minute, so an idle session ends even while the page stays open.
    globalThis.setInterval?.(() => this.endIfIdle(), TOUCH_EVERY_MS);
  }

  signIn(user: User): void {
    this.user.set(user);
    this.write({ user, lastActiveAt: Date.now() });
  }

  /** Keeps the signed-in user's details current, e.g. after an Admin edits their own name. */
  refresh(user: User): void {
    const current = this.user();
    if (user.id !== current?.id) return;
    const changed =
      user.name !== current.name ||
      user.email !== current.email ||
      user.role !== current.role ||
      user.active !== current.active ||
      user.mustChangePassword !== current.mustChangePassword;
    if (changed) this.signIn(user);
  }

  /** The user did something: the idle timeout starts again (written at most once a minute). */
  touch(): void {
    const user = this.user();
    const now = Date.now();
    if (!user || now - this.lastTouch < TOUCH_EVERY_MS) return;
    this.lastTouch = now;
    this.write({ user, lastActiveAt: now });
  }

  signOut(): void {
    this.user.set(null);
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

/**
 * A stored session. Sessions saved before the timeout existed hold just the user: they count as
 * active now.
 */
function parseSession(raw: string): StoredSession | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredSession> & Partial<User>;
    if (value.user && typeof value.user.id === 'string') {
      return { user: value.user, lastActiveAt: Number(value.lastActiveAt) || Date.now() };
    }
    if (typeof value.id === 'string') return { user: value as User, lastActiveAt: Date.now() };
    return null;
  } catch {
    return null;
  }
}
