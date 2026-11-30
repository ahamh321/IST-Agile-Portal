import { Service, effect, inject, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRouteSnapshot, RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { I18n } from './i18n';
import { TranslationKey } from './translations-en';

/**
 * Browser tab titles in the current language. Routes name their title with `data.titleKey`
 * (a translation key; `{id}` is filled from the route), and the title updates when the
 * language changes.
 */
@Service({ autoProvided: false })
export class TranslatedTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly i18n = inject(I18n);
  private page: { key: TranslationKey | null; id: string } = { key: null, id: '' };

  private readonly retitleOnLanguageChange = effect(() => {
    this.i18n.lang();
    untracked(() => this.apply());
  });

  override updateTitle(snapshot: RouterStateSnapshot): void {
    let route: ActivatedRouteSnapshot = snapshot.root;
    while (route.firstChild) route = route.firstChild;
    const key = route.data['titleKey'] as TranslationKey | undefined;
    this.page = { key: key ?? null, id: route.paramMap.get('id') ?? '' };
    this.apply();
  }

  private apply(): void {
    const app = this.i18n.t('app.name');
    const { key, id } = this.page;
    this.title.setTitle(key ? `${this.i18n.t(key, { id })} · ${app}` : app);
  }
}
