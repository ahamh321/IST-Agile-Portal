import { Pipe, PipeTransform, inject } from '@angular/core';
import { I18n } from '../core/i18n/i18n';

/**
 * Relative timestamp ("5 minutes ago", "yesterday", or the date once a week old).
 * Impure so it follows live language switches.
 */
@Pipe({ name: 'timeAgo', pure: false })
export class TimeAgoPipe implements PipeTransform {
  private readonly i18n = inject(I18n);

  transform(value: string | null | undefined): string {
    return value ? this.i18n.timeAgo(value) : '';
  }
}
