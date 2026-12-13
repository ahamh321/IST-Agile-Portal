import { Signal, computed, signal } from '@angular/core';
import { PortalApiError } from '../core/data/portal-api';
import { I18n } from '../core/i18n/i18n';
import { ErrorCode } from '../core/i18n/translations-en';
import { PROFILE_LIMITS, validJobTitle } from '../core/profile';

/** Each field's problem, or null when it's fine. */
export type FieldProblems<F extends string> = Readonly<Record<F, string | null>>;

/**
 * A form's checks, shown in red under each field (`.field-error`). A field's problem shows once
 * the person has left it, or after they try to send the form; a refusal from the API can also be
 * pinned to the field it's about, until that field is edited again.
 *
 * ```ts
 * protected readonly check = new FormCheck(computed(() => ({
 *   name: this.checks.required(this.name()),
 *   email: this.checks.email(this.email()),
 * })));
 * ```
 * In the template: `(blur)="check.touch('name')"`, `[attr.aria-invalid]="check.invalid('name')"`,
 * and `@if (check.message('name'); as problem) { <p class="field-error">{{ problem }}</p> }`.
 */
export class FormCheck<F extends string> {
  private readonly touched = signal<ReadonlySet<F>>(new Set());
  private readonly submitted = signal(false);
  private readonly refused = signal<Partial<Record<F, string>>>({});

  constructor(private readonly problems: Signal<FieldProblems<F>>) {}

  /** True while any field has a problem (shown or not yet). */
  readonly hasProblems = computed(() => Object.values(this.problems()).some(Boolean));

  /** What to show under the field, or null. */
  message(field: F): string | null {
    const refused = this.refused()[field];
    if (refused) return refused;
    if (!this.submitted() && !this.touched().has(field)) return null;
    return this.problems()[field] ?? null;
  }

  /** For `aria-invalid`: true while a message shows, otherwise null (no attribute). */
  invalid(field: F): true | null {
    return this.message(field) ? true : null;
  }

  /** The person left the field: show its problem from now on. */
  touch(field: F): void {
    if (this.touched().has(field)) return;
    this.touched.update((fields) => new Set(fields).add(field));
  }

  /** The field was edited: an earlier refusal about it no longer applies. */
  edited(field: F): void {
    if (!this.refused()[field]) return;
    this.refused.update((all) => {
      const rest = { ...all };
      delete rest[field];
      return rest;
    });
  }

  /** Shows every problem; true when the form can be sent. */
  submit(): boolean {
    this.submitted.set(true);
    return !this.hasProblems();
  }

  /** Pins a refusal from the API to a field. */
  refuse(field: F, message: string): void {
    this.refused.update((all) => ({ ...all, [field]: message }));
  }

  /**
   * Pins an API refusal under its field when `fields` names one for its code (`email-taken` →
   * `email`); false when it isn't about a field, so the form shows it as a whole.
   */
  refuseFrom(error: unknown, fields: Partial<Record<ErrorCode, F>>, message: string): boolean {
    const field = error instanceof PortalApiError ? fields[error.code] : undefined;
    if (!field) return false;
    this.refuse(field, message);
    return true;
  }

  /** A fresh form: nothing touched, nothing shown. */
  reset(): void {
    this.touched.set(new Set());
    this.submitted.set(false);
    this.refused.set({});
  }
}

/** The usual checks, each giving its message in the current language or null. */
export class Checks {
  private readonly t: I18n['t'];

  constructor(i18n: I18n) {
    this.t = i18n.t;
  }

  /** Something other than spaces was typed or chosen. */
  required(value: string | null | undefined): string | null {
    return (value ?? '').trim() ? null : this.t('validation.required');
  }

  /** At most `max` characters (after trimming). */
  maxLength(value: string | null | undefined, max: number): string | null {
    return (value ?? '').trim().length > max
      ? this.t('validation.tooLong', { max: String(max) })
      : null;
  }

  /** Required, and no longer than `max`. */
  text(value: string | null | undefined, max: number): string | null {
    return this.required(value) ?? this.maxLength(value, max);
  }

  /** Optional, but no longer than `max`. */
  optionalText(value: string | null | undefined, max: number): string | null {
    return this.maxLength(value, max);
  }

  /** Required, and shaped like an email address (name@company.com). */
  email(value: string | null | undefined): string | null {
    const text = (value ?? '').trim();
    if (!text) return this.t('validation.required');
    return EMAIL.test(text) && text.length <= 254 ? null : this.t('validation.email');
  }

  /** A person's job title: optional, but if given it must read like one (`validJobTitle()`). */
  jobTitle(value: string | null | undefined): string | null {
    const text = (value ?? '').trim();
    if (!text) return null;
    return validJobTitle(text)
      ? null
      : this.t('validation.jobTitle', { max: String(PROFILE_LIMITS.jobTitle) });
  }

  /** A whole number or decimal from `min` to `max`; empty is fine unless `required`. */
  number(
    value: string | number | null | undefined,
    min: number,
    max: number,
    required = false,
  ): string | null {
    const text = String(value ?? '').trim();
    if (!text) return required ? this.t('validation.required') : null;
    const number = Number(text);
    return Number.isFinite(number) && number >= min && number <= max
      ? null
      : this.t('validation.numberRange', { min: String(min), max: String(max) });
  }

  /** A 'yyyy-mm-dd' day that is not before `today`; empty is fine unless `required`. */
  dateFrom(value: string | null | undefined, today: string, required = false): string | null {
    if (!value) return required ? this.t('validation.required') : null;
    if (!DAY.test(value)) return this.t('validation.date');
    return value < today ? this.t('validation.datePast') : null;
  }

  /** `end` is on or after `start` (both 'yyyy-mm-dd'); null when either is missing. */
  dateOrder(start: string | null | undefined, end: string | null | undefined): string | null {
    return start && end && end < start ? this.t('validation.endBeforeStart') : null;
  }

  /** Runs checks in order and gives the first problem. */
  first(...problems: (string | null)[]): string | null {
    return problems.find((problem) => problem !== null) ?? null;
  }
}

/** name@domain.tld, with no spaces: the same shape the API accepts. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
