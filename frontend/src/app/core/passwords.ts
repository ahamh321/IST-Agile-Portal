import { ErrorCode } from './i18n/translations-en';

/**
 * Passwords people choose: at least 8 characters, with a letter and a digit. Temporary ones (a
 * new account's, or after an Admin's reset) must be changed at the next sign-in.
 */
export const PASSWORD_RULES = { minLength: 8, maxLength: 128 } as const;

/** Why `password` isn't good enough, or null when it is. */
export function passwordProblem(password: string): ErrorCode | null {
  if (password.length < PASSWORD_RULES.minLength || password.length > PASSWORD_RULES.maxLength) {
    return 'password-weak';
  }
  if (!/[A-Za-z؀-ۿ]/.test(password) || !/\d/.test(password)) return 'password-weak';
  return null;
}

/** OWASP's recommendation for PBKDF2-SHA256 (2023). Older hashes are redone at sign-in. */
export const PASSWORD_ITERATIONS = 600_000;
/** A stored hash asking for more than this is refused rather than computed (it would hang). */
const MAX_ITERATIONS = 5_000_000;
const PREFIX = 'pbkdf2-sha256';

/**
 * A salted PBKDF2 hash, stored instead of the password: `pbkdf2-sha256$<iterations>$<salt>$<hash>`
 * (base64). The backend will do this on the server; the prototype at least never keeps passwords
 * as they were typed.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PASSWORD_ITERATIONS);
  return [PREFIX, PASSWORD_ITERATIONS, toBase64(salt), toBase64(hash)].join('$');
}

/**
 * Whether `password` matches what was stored. Data saved before hashing came in holds the
 * password itself: that still works once, and the caller then stores a hash instead.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!isHashed(stored)) return constantTimeEqual(encode(password), encode(stored));
  const [, iterations, salt, hash] = stored.split('$');
  const rounds = Number(iterations);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_ITERATIONS) return false;
  try {
    const actual = await derive(password, fromBase64(salt), rounds);
    return constantTimeEqual(actual, fromBase64(hash));
  } catch {
    // A damaged hash (not base64) matches nothing.
    return false;
  }
}

/** Whether a stored password should be hashed again: not hashed yet, or with fewer rounds. */
export function needsRehash(stored: string): boolean {
  return !isHashed(stored) || Number(stored.split('$')[1]) < PASSWORD_ITERATIONS;
}

export function isHashed(stored: string): boolean {
  return stored.startsWith(`${PREFIX}$`);
}

/**
 * A temporary password an Admin passes on: 12 characters from an alphabet without look-alikes
 * (no 0/O, 1/l/I), always with a letter and a digit.
 */
export function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = letters + digits;
  const random = crypto.getRandomValues(new Uint32Array(12));
  const chars = [...random].map((value) => all[value % all.length]);
  chars[0] = letters[random[0] % letters.length];
  chars[11] = digits[random[11] % digits.length];
  return chars.join('');
}

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** Compares every byte, so how long it takes says nothing about where they differ. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
