import { ErrorCode } from '../../i18n/translations-en';
import { Label } from '../../models';
import { LABEL_COLOR_NAMES } from '../../task-meta';
import { MAX_ESTIMATE_MINUTES } from '../../time-tracking';
import { PHONE, validJobTitle } from '../../profile';
import { NewLabelInput, PortalApiError } from '../portal-api';

// Pure input checks for the mock backend. Each returns the cleaned value or throws a
// PortalApiError with the code the UI translates.

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Master data with a name that can be archived: products, projects, clients, labels. */
export interface NamedItem {
  id: string;
  name: string;
  active: boolean;
}

/** The trimmed text, which mustn't be empty, nor longer than `max` characters when given. */
export function requireText(value: string, code: ErrorCode, max?: number): string {
  const text = value.trim();
  if (!text) throw new PortalApiError(code);
  return limitText(text, max);
}

/** Optional text, trimmed: null when empty. Longer than `max` is refused (`text-too-long`). */
export function optionalText(value: string | null | undefined, max: number): string | null {
  const text = value?.trim() ?? '';
  return text ? limitText(text, max) : null;
}

/** `text`, unless it's longer than `max` characters. */
export function limitText(text: string, max: number | undefined): string {
  if (max !== undefined && text.length > max) {
    throw new PortalApiError('text-too-long', { max: String(max) });
  }
  return text;
}

/** A due date that isn't before today ('yyyy-mm-dd'), or null. Past dates are refused. */
export function futureDueDate(value: string | null, today: string): string | null {
  const date = validDueDate(value);
  if (date && date < today) throw new PortalApiError('due-date-past');
  return date;
}

/** A whole number of minutes, from 1 up to MAX_ESTIMATE_MINUTES. */
export function validEstimate(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_ESTIMATE_MINUTES) {
    throw new PortalApiError('invalid-estimate');
  }
  return Math.round(minutes);
}

/** 'yyyy-mm-dd', or null when left empty. */
export function validDueDate(value: string | null): string | null {
  if (value === null || value === '') return null;
  if (!DATE_KEY.test(value)) throw new PortalApiError('invalid-due-date');
  return value;
}

/** 'HH:mm', or null when left empty. */
export function validTime(value: string | null): string | null {
  if (value === null || value === '') return null;
  if (!TIME.test(value)) throw new PortalApiError('invalid-time');
  return value;
}

/** A valid email nobody else in `users` uses (`ownerId` may keep their own), in lower case. */
export function validEmail(
  users: readonly { id: string; email: string }[],
  value: string,
  ownerId: string | null,
): string {
  const email = value.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new PortalApiError('email-invalid');
  const taken = users.some((user) => user.id !== ownerId && user.email.toLowerCase() === email);
  if (taken) throw new PortalApiError('email-taken');
  return email;
}

export function requireNamed<T extends NamedItem>(
  list: readonly T[],
  id: string,
  missing: ErrorCode,
  /** False when the acting user doesn't see it (their data scope): "not found" as well. */
  visible = true,
): T {
  const item = list.find((candidate) => candidate.id === id);
  if (!item || !visible) throw new PortalApiError(missing);
  return item;
}

/** The trimmed name, unless another item in `list` already has it (ignoring case). */
export function uniqueName(
  list: readonly NamedItem[],
  value: string,
  taken: ErrorCode,
  ownId: string | null,
): string {
  const name = requireText(value, 'name-required');
  const wanted = name.toLowerCase();
  const other = list.find((item) => item.id !== ownId && item.name.toLowerCase() === wanted);
  if (other) throw new PortalApiError(taken, { name: other.name });
  return name;
}

/** A task type's or priority's names and color, checked. */
export function validLabel(
  list: readonly Label[],
  input: NewLabelInput,
  taken: ErrorCode,
  ownId: string | null,
): NewLabelInput {
  const name = uniqueName(list, input.name, taken, ownId);
  if (!LABEL_COLOR_NAMES.includes(input.color)) throw new PortalApiError('color-invalid');
  return { name, nameAr: input.nameAr.trim(), color: input.color };
}

/** An optional job title: empty clears it, otherwise it must read like one (`validJobTitle()`). */
export function optionalJobTitle(value: string | null | undefined): string | null {
  const title = value?.trim() ?? '';
  if (!title) return null;
  if (!validJobTitle(title)) throw new PortalApiError('job-title-invalid');
  return title;
}

/** A real 'yyyy-mm-dd' day (the calendar date exists), or false. */
export function isRealDay(value: string): boolean {
  if (!DATE_KEY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** An optional real day that isn't after `today` (a joining date): null when empty. */
export function optionalPastDay(
  value: string | null | undefined,
  today: string,
  code: ErrorCode = 'joined-on-invalid',
): string | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const day = value.trim();
  if (!isRealDay(day) || day > today) throw new PortalApiError(code);
  return day;
}

/** An optional real day: null when empty, `code` when malformed. */
export function optionalDay(value: string | null | undefined, code: ErrorCode): string | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const day = value.trim();
  if (!isRealDay(day)) throw new PortalApiError(code);
  return day;
}

/** A required email shape, trimmed (and lower-cased unless `keepCase`), else `code`. */
export function emailShape(
  value: string | null | undefined,
  code: ErrorCode,
  keepCase = false,
): string {
  const trimmed = (value ?? '').trim();
  const email = keepCase ? trimmed : trimmed.toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new PortalApiError(code);
  return email;
}

/** A required phone number (the profile's PHONE shape), else `code`. */
export function phoneShape(value: string | null | undefined, code: ErrorCode): string {
  const phone = (value ?? '').trim();
  if (!PHONE.test(phone)) throw new PortalApiError(code);
  return phone;
}
