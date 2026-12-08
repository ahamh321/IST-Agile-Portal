import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { homeUrl } from '../../core/auth-guards';
import { I18n } from '../../core/i18n/i18n';
import { PASSWORD_RULES, passwordProblem } from '../../core/passwords';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { Toaster } from '../../shared/toaster';

/**
 * The signed-in user chooses a new password. People with a temporary one are sent here first
 * (see passwordChosenGuard) and can't leave until they've chosen their own.
 */
@Component({
  selector: 'app-change-password-page',
  template: `
    <div class="mx-auto max-w-md">
      <h1 class="page-title">{{ t('account.title') }}</h1>
      <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
        {{ mustChange() ? t('account.mustChange') : t('account.intro') }}
      </p>

      <form class="card mt-6 space-y-5 p-5" (submit)="$event.preventDefault(); save()">
        <div>
          <label for="password-current" class="field-label">{{ t('account.current') }}</label>
          <input
            #currentBox
            id="password-current"
            type="password"
            class="field-input"
            autocomplete="current-password"
            [attr.maxlength]="rules.maxLength"
            (input)="current.set(currentBox.value)"
          />
        </div>
        <div>
          <label for="password-new" class="field-label">{{ t('account.new') }}</label>
          <input
            #nextBox
            id="password-new"
            type="password"
            class="field-input"
            autocomplete="new-password"
            [attr.maxlength]="rules.maxLength"
            (input)="next.set(nextBox.value)"
          />
          <p class="field-hint">{{ t('account.rules') }}</p>
        </div>
        <div>
          <label for="password-confirm" class="field-label">{{ t('account.confirm') }}</label>
          <input
            #confirmBox
            id="password-confirm"
            type="password"
            class="field-input"
            autocomplete="new-password"
            [attr.maxlength]="rules.maxLength"
            (input)="confirmation.set(confirmBox.value)"
          />
          @if (mismatch()) {
            <p class="field-error">{{ t('account.mismatch') }}</p>
          }
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button
            type="submit"
            class="btn-primary"
            [disabled]="saving() || !current() || !next() || mismatch()"
          >
            {{ saving() ? t('account.saving') : t('account.save') }}
          </button>
        </div>
      </form>
    </div>
  `,
})
export class ChangePasswordPage {
  private readonly store = inject(TaskStore);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly toaster = inject(Toaster);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly rules = PASSWORD_RULES;

  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly confirmation = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly mustChange = computed(
    () => this.session.currentUser()?.mustChangePassword ?? false,
  );
  protected readonly mismatch = computed(
    () => this.confirmation() !== '' && this.confirmation() !== this.next(),
  );

  protected async save(): Promise<void> {
    // Checked here too, so the rules show before anything is sent.
    const problem = passwordProblem(this.next());
    if (problem) {
      this.error.set(this.t(`errors.${problem}`));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const user = await this.store.changePassword(this.current(), this.next());
      this.toaster.show(this.t('account.saved'));
      await this.router.navigateByUrl(homeUrl(user.role));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
