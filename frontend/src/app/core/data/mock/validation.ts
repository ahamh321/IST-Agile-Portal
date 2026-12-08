import { ErrorCode } from '../../i18n/translations-en';
import { Label } from '../../models';
import { LABEL_COLOR_NAMES } from '../../task-meta';
import { MAX_ESTIMATE_MINUTES } from '../../time-tracking';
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
): T {
  const item = list.find((candidate) => candidate.id === id);
  if (!item) throw new PortalApiError(missing);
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
