import { Component, inject, input } from '@angular/core';
import { I18n } from '../core/i18n/i18n';
import { Theme } from '../core/theme';

/** Instant Light / Dark mode toggle button. */
@Component({
  selector: 'app-theme-switch',
  template: `
    <button
      type="button"
      class="btn-ghost"
      [class]="compact() ? 'px-2.5' : 'w-full justify-start px-3'"
      [attr.aria-label]="theme.isDark() ? t('theme.switchToLight') : t('theme.switchToDark')"
      [attr.title]="theme.isDark() ? t('theme.switchToLight') : t('theme.switchToDark')"
      (click)="theme.toggle()"
    >
      @if (theme.isDark()) {
        <svg
          class="size-4 shrink-0 text-sky-400"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path
            stroke-linecap="round"
            d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"
          />
        </svg>
      } @else {
        <svg
          class="size-4 shrink-0 text-brand-600"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"
          />
        </svg>
      }
      @if (!compact()) {
        <span>{{ theme.isDark() ? t('theme.light') : t('theme.dark') }}</span>
      }
    </button>
  `,
})
export class ThemeSwitch {
  readonly compact = input(false);
  protected readonly theme = inject(Theme);
  protected readonly t = inject(I18n).t;
}
