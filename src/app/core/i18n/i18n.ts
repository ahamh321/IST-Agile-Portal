import { Service, computed, signal } from '@angular/core';
import { PortalApiError } from '../data/portal-api';
import { parseDateValue } from '../dates';
import { Role, TaskStatus } from '../models';
import { AR } from './translations-ar';
import { EN, PluralForms, PluralKey, TranslationKey, Translations } from './translations-en';

export type Lang = 'en' | 'ar';
export type DateFormat = 'date' | 'weekday' | 'dateTime';
type Params = Readonly<Record<string, string | number>>;

const LANG_STORAGE_KEY = 'ist-agile-portal.lang.v1';
const DICTIONARIES: Record<Lang, Translations> = { en: EN, ar: AR };

/** Gregorian calendar and Western digits (123) in both languages, matching IDs like IST-1004. */
const LOCALES: Record<Lang, string> = { en: 'en-US', ar: 'ar-u-ca-gregory-nu-latn' };

const DATE_FORMATS: Record<DateFormat, Intl.DateTimeFormatOptions> = {
  date: { year: 'numeric', month: 'short', day: 'numeric' },
  weekday: { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' },
  dateTime: { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
};

/**
 * The UI language. Screens read all text through `t()`, so switching the language re-renders
 * everything at once. Arabic also turns the whole page right-to-left (`<html dir="rtl">`).
 */
@Service()
export class I18n {
  private readonly current = signal<Lang>(initialLang());

  readonly lang = this.current.asReadonly();
  readonly dir = computed(() => (this.current() === 'ar' ? 'rtl' : 'ltr'));
  readonly locale = computed(() => LOCALES[this.current()]);

  private readonly formats = computed(() => {
    const locale = this.locale();
    return {
      plural: new Intl.PluralRules(locale),
      list: new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }),
      relative: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }),
      date: {
        date: new Intl.DateTimeFormat(locale, DATE_FORMATS.date),
        weekday: new Intl.DateTimeFormat(locale, DATE_FORMATS.weekday),
        dateTime: new Intl.DateTimeFormat(locale, DATE_FORMATS.dateTime),
      },
      time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
    };
  });

  constructor() {
    applyToDocument(this.current());
  }

  setLang(lang: Lang): void {
    this.current.set(lang);
    applyToDocument(lang);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Storage unavailable: the choice lasts for this visit only.
    }
  }

  toggle(): void {
    this.setLang(this.current() === 'ar' ? 'en' : 'ar');
  }

  /** The text for `key`, with `{name}` placeholders filled in from `params`. */
  readonly t = (key: TranslationKey, params?: Params): string => {
    const text = lookup(DICTIONARIES[this.current()], key);
    return fill(typeof text === 'string' ? text : key, params);
  };

  /** Text that depends on a number (Arabic has six plural forms). Fills in `{count}`. */
  readonly plural = (key: PluralKey, count: number, params?: Params): string => {
    const forms = lookup(DICTIONARIES[this.current()], key) as PluralForms;
    const form = forms[this.formats().plural.select(count)] ?? forms.other;
    return fill(form, { count, ...params });
  };

  // Task types and priorities are master data with their own names: see TaskStore.labelName().
  readonly status = (value: TaskStatus): string => this.t(`statuses.${value}`);
  readonly role = (value: Role): string => this.t(`roles.${value}`);

  /** "a, b and c" in the current language. */
  readonly list = (items: readonly string[]): string => this.formats().list.format(items);

  /** A date ('yyyy-mm-dd') or a timestamp, formatted for the current language. */
  readonly date = (value: string, format: DateFormat = 'date'): string =>
    this.formats().date[format].format(parseDateValue(value));

  /** A time of day ('HH:mm') for the current language: "10:30 AM" / «10:30 ص». */
  readonly time = (value: string): string =>
    this.formats().time.format(new Date(`2000-01-01T${value}`));

  /** A day, and its time if it has one: "Tue, 10 Nov 2026 · 10:30 AM" (a trip's day and time). */
  /** A day of the week by number, 0 (Sunday) to 6 (Saturday): "Sunday", «الأحد». */
  readonly weekday = (day: number): string =>
    new Intl.DateTimeFormat(this.locale(), { weekday: 'long' }).format(new Date(2024, 0, 7 + day));

  readonly when = (date: string, time: string | null): string =>
    time ? `${this.date(date, 'weekday')} · ${this.time(time)}` : this.date(date, 'weekday');

  /** "now", "5 minutes ago", "yesterday"… and the date once it's a week old. */
  readonly timeAgo = (isoTimestamp: string, now: Date = new Date()): string => {
    const { relative } = this.formats();
    const seconds = (new Date(isoTimestamp).getTime() - now.getTime()) / 1000;
    const minutes = Math.trunc(seconds / 60);
    const hours = Math.trunc(seconds / 3600);
    const days = Math.trunc(seconds / 86_400);
    if (Math.abs(seconds) < 60) return relative.format(0, 'second');
    if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
    if (Math.abs(hours) < 24) return relative.format(hours, 'hour');
    if (Math.abs(days) < 7) return relative.format(days, 'day');
    return this.date(isoTimestamp);
  };

  /** A length of time: "3h 15m" / «3 س 15 د». The sign is ignored (use timer.over for that). */
  readonly duration = (minutes: number): string => {
    const total = Math.round(Math.abs(minutes));
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return this.t('time.minutes', { m });
    if (m === 0) return this.t('time.hours', { h });
    return this.t('time.hoursMinutes', { h, m });
  };

  /**
   * The text for `key` split around its `{actor}` placeholder, so the person's name can be shown
   * in bold. Arabic puts the name at the end of passive sentences («… بواسطة {actor}»).
   */
  readonly parts = (
    key: TranslationKey,
    params: Params = {},
  ): { before: string; after: string } => {
    const marker = '\u0000';
    const [before = '', after = ''] = this.t(key, { ...params, actor: marker }).split(marker);
    return { before, after };
  };

  /** A message for an error from PortalApi (or anything else that went wrong). */
  readonly error = (error: unknown): string =>
    error instanceof PortalApiError
      ? this.t(`errors.${error.code}`, error.params)
      : this.t('errors.unknown');
}

function initialLang(): Lang {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    if (stored === 'en' || stored === 'ar') return stored;
  } catch {
    // Fall back to the browser's language.
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ar')
    ? 'ar'
    : 'en';
}

function applyToDocument(lang: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

function lookup(dictionary: Translations, key: string): unknown {
  let node: unknown = dictionary;
  for (const part of key.split('.')) {
    node =
      typeof node === 'object' && node !== null
        ? (node as Record<string, unknown>)[part]
        : undefined;
  }
  return node;
}

function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
