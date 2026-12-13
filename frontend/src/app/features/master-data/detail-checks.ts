import { todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { PHONE } from '../../core/profile';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks the Master data forms share besides the usual ones (`Checks` in shared/form-check.ts):
 * phone numbers and days that can't be in the future, each giving a message or null.
 */
export class DetailChecks {
  private readonly t: I18n['t'];

  constructor(i18n: I18n) {
    this.t = i18n.t;
  }

  /** A phone number (digits, spaces, +, - and brackets), the same shape the API accepts. */
  phone(value: string | null | undefined, required = true): string | null {
    const text = (value ?? '').trim();
    if (!text) return required ? this.t('validation.required') : null;
    return PHONE.test(text) ? null : this.t('errors.phone-invalid');
  }

  /** An optional 'yyyy-mm-dd' day that isn't after today (a joining date). */
  pastDay(value: string | null | undefined): string | null {
    if (!value) return null;
    if (!DAY.test(value)) return this.t('validation.date');
    return value > todayKey() ? this.t('validation.dateFuture') : null;
  }
}
