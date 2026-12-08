import { Component, inject } from '@angular/core';
import { DEMO_MODE } from '../../core/demo-mode';
import { I18n } from '../../core/i18n/i18n';
import { LanguageSwitch } from '../../shared/language-switch';
import { ThemeSwitch } from '../../shared/theme-switch';

/** The bottom of the sidebar: the theme and language switches, and which copy this is. */
@Component({
  selector: 'app-sidebar-footer',
  imports: [LanguageSwitch, ThemeSwitch],
  host: { class: 'block space-y-1 border-t border-slate-200/80 p-3 dark:border-slate-800/80' },
  template: `
    <app-theme-switch />
    <app-language-switch [fullWidth]="true" />
    <p class="px-3 pt-2 text-[11px] text-slate-400 dark:text-slate-500">
      {{ demo ? t('app.prototype') : t('app.prototypePublished') }}
    </p>
  `,
})
export class SidebarFooter {
  protected readonly t = inject(I18n).t;
  protected readonly demo = inject(DEMO_MODE);
}
