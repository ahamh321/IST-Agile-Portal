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
import { MockPortalApi } from './core/data/mock-portal-api';
import { PortalApi } from './core/data/portal-api';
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
    // Phase 1: demo data in the browser. The backend phase swaps in an HTTP implementation here.
    { provide: PortalApi, useClass: MockPortalApi },
    // Before the first screen: apply theme, set page language/direction, and load data.
    provideAppInitializer(() => {
      inject(Theme);
      inject(I18n);
      return inject(TaskStore).load();
    }),
  ],
};
