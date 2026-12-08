import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { I18n } from './i18n/i18n';

/** A page with a form that knows whether it has changes nobody saved yet. */
export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

/**
 * Asks before leaving a page with unsaved changes. The page also warns on closing or reloading
 * the tab (see TaskFormPage's beforeunload handler), which this guard can't catch.
 */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (page) => {
  if (!page.hasUnsavedChanges()) return true;
  return window.confirm(inject(I18n).t('common.unsavedChanges'));
};
