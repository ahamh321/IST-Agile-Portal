import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  TitleStrategy,
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
} from '@angular/router';
import { routes } from './app.routes';
import { portalApiProvider } from './core/data/portal-api.provider';
import { I18n } from './core/i18n/i18n';
import { TranslatedTitleStrategy } from './core/i18n/translated-title-strategy';
import { TaskStore } from './core/task-store';
import { Theme } from './core/theme';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }),
    ),
    { provide: TitleStrategy, useClass: TranslatedTitleStrategy },
    // The backend (HttpPortalApi), or everything in this browser for `npm run start:mock`.
    portalApiProvider,
    // Before the first screen: apply theme, set page language/direction, and load data.
    provideAppInitializer(() => {
      inject(Theme);
      inject(I18n);
      return inject(TaskStore).load();
    }),
  ],
};
