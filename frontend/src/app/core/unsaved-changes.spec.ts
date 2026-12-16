import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { I18n } from './i18n/i18n';
import { HasUnsavedChanges, unsavedChangesGuard } from './unsaved-changes';

function leave(page: HasUnsavedChanges): unknown {
  return TestBed.runInInjectionContext(() =>
    unsavedChangesGuard(
      page,
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot,
      {} as RouterStateSnapshot,
    ),
  );
}

describe('unsavedChangesGuard', () => {
  // The question is in the current language: another spec may have left Arabic saved.
  beforeEach(() => TestBed.inject(I18n).setLang('en'));
  afterEach(() => vi.restoreAllMocks());

  it('lets people leave a page with nothing unsaved, without asking', () => {
    const confirm = vi.spyOn(window, 'confirm');
    expect(leave({ hasUnsavedChanges: () => false })).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before leaving unsaved changes, and follows the answer', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(leave({ hasUnsavedChanges: () => true })).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
    expect(String(confirm.mock.calls[0][0])).toMatch(/unsaved|changes/i);

    confirm.mockReturnValue(true);
    expect(leave({ hasUnsavedChanges: () => true })).toBe(true);
  });
});
