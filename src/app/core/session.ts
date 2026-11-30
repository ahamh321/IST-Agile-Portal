import { Service, computed, signal } from '@angular/core';
import { User } from './models';

const SESSION_STORAGE_KEY = 'ist-agile-portal.session.v1';

/**
 * Demo sign-in: no passwords, you pick a user. The signed-in user is remembered in the browser.
 * Replaced by real authentication in the backend phase.
 */
@Service()
export class Session {
  private readonly user = signal<User | null>(readStoredUser());

  readonly currentUser = this.user.asReadonly();
  readonly isSignedIn = computed(() => this.user() !== null);

  signIn(user: User): void {
    this.user.set(user);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(user));
    } catch {
      // Storage unavailable (e.g. private mode): stay signed in for this visit only.
    }
  }

  /** Keeps the signed-in user's details current, e.g. after an Admin edits their own name. */
  refresh(user: User): void {
    const current = this.user();
    if (user.id !== current?.id) return;
    const changed =
      user.name !== current.name ||
      user.email !== current.email ||
      user.role !== current.role ||
      user.active !== current.active;
    if (changed) this.signIn(user);
  }

  signOut(): void {
    this.user.set(null);
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
  }
}

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}
