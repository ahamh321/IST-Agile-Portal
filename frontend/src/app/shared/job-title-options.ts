import { Component, computed, inject, input } from '@angular/core';
import { I18n } from '../core/i18n/i18n';
import { JOB_TITLES } from '../core/job-titles';

/**
 * The suggested job titles, in the current language, as a `<datalist>`: a text box with
 * `list="<listId>"` then offers them as you type, and still accepts any other title.
 */
@Component({
  selector: 'app-job-title-options',
  template: `
    <datalist [id]="listId()">
      @for (title of titles(); track title) {
        <option [value]="title"></option>
      }
    </datalist>
  `,
})
export class JobTitleOptions {
  private readonly t = inject(I18n).t;
  /** The id the text box's `list` attribute names. */
  readonly listId = input.required<string>();
  protected readonly titles = computed(() => JOB_TITLES.map((key) => this.t(`jobTitles.${key}`)));
}
