/** A local calendar date as 'yyyy-mm-dd' (the format `<input type="date">` uses). */
export function toDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The local calendar date of an ISO timestamp, as 'yyyy-mm-dd'. */
export function dateKeyOf(isoTimestamp: string): string {
  return toDateKey(new Date(isoTimestamp));
}

export function todayKey(): string {
  return toDateKey(new Date());
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 'yyyy-mm-dd' is a local calendar day (`new Date('2026-11-08')` would be midnight UTC, which is
 * the previous day west of Greenwich). Anything else is parsed as a timestamp.
 */
export function parseDateValue(value: string): Date {
  const match = DATE_KEY.exec(value);
  return match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
}
