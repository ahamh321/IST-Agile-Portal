import { Component, computed, inject, input } from '@angular/core';
import { I18n } from '../core/i18n/i18n';

/** Shows the other language's name ("العربية" / "English"); clicking switches to it. */
@Component({
  selector: 'app-language-switch',
  template: `
    <button
      type="button"
      class="btn-ghost"
      [class]="fullWidth() ? 'w-full justify-start px-3' : 'px-2.5'"
      [attr.title]="i18n.t('language.switchLabel')"
      (click)="i18n.toggle()"
    >
      <svg
        class="size-4 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path
          d="M3 12h18M12 3c2.5 2.7 3.75 5.7 3.75 9S14.5 18.3 12 21c-2.5-2.7-3.75-5.7-3.75-9S9.5 5.7 12 3Z"
        />
      </svg>
      <!-- Phones show only the globe; the name stays readable for screen readers. -->
      <span
        [class]="fullWidth() ? '' : 'sr-only sm:not-sr-only'"
        [attr.lang]="otherLang()"
        >{{ i18n.t('language.otherName') }}</span
      >
    </button>
  `,
})
export class LanguageSwitch {
  readonly fullWidth = input(false);
  protected readonly i18n = inject(I18n);
  protected readonly otherLang = computed(() => (this.i18n.lang() === 'ar' ? 'en' : 'ar'));
}
