import { Pipe, PipeTransform, inject } from '@angular/core';
import { DateFormat, I18n } from '../core/i18n/i18n';

/**
 * A date ('yyyy-mm-dd') or timestamp in the current language: "Nov 8, 2026" / «8 نوفمبر 2026».
 * Use this instead of Angular's DatePipe, which only knows English. Impure so it follows
 * language switches.
 */
@Pipe({ name: 'localDate', pure: false })
export class LocalDatePipe implements PipeTransform {
  private readonly i18n = inject(I18n);

  transform(value: string | null | undefined, format: DateFormat = 'date'): string {
    return value ? this.i18n.date(value, format) : '';
  }
}
