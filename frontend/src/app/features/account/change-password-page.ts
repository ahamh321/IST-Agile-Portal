import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { homeUrl } from '../../core/auth-guards';
import { I18n } from '../../core/i18n/i18n';
import { PASSWORD_RULES, passwordProblem } from '../../core/passwords';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { Checks, FormCheck } from '../../shared/form-check';
import { Toaster } from '../../shared/toaster';

/** The API's refusals that are about one field of the form, shown under it. */
const PASSWORD_FIELDS = {
  'password-wrong': 'current',
  'password-weak': 'next',
  'password-same': 'next',
} as const;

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

      <form class="card mt-6 space-y-5 p-5" novalidate (submit)="$event.preventDefault(); save()">
        <div>
          <label for="password-current" class="field-label required">{{
            t('account.current')
          }}</label>
          <input
            #currentBox
            id="password-current"
            type="password"
            aria-required="true"
            class="field-input"
            autocomplete="current-password"
            [attr.maxlength]="rules.maxLength"
            [attr.aria-invalid]="check.invalid('current')"
            (input)="current.set(currentBox.value); check.edited('current')"
            (blur)="check.touch('current')"
          />
          @if (check.message('current'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          }
        </div>
        <div>
          <label for="password-new" class="field-label required">{{ t('account.new') }}</label>
          <input
            #nextBox
            id="password-new"
            type="password"
            aria-required="true"
            class="field-input"
            autocomplete="new-password"
            [attr.maxlength]="rules.maxLength"
            [attr.aria-invalid]="check.invalid('next')"
            (input)="next.set(nextBox.value); check.edited('next')"
            (blur)="check.touch('next')"
          />
          @if (check.message('next'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          }
          <p class="field-hint">{{ t('account.rules') }}</p>
        </div>
        <div>
          <label for="password-confirm" class="field-label required">{{
            t('account.confirm')
          }}</label>
          <input
            #confirmBox
            id="password-confirm"
            type="password"
            aria-required="true"
            class="field-input"
            autocomplete="new-password"
            [attr.maxlength]="rules.maxLength"
            [attr.aria-invalid]="check.invalid('confirmation')"
            (input)="confirmation.set(confirmBox.value); check.edited('confirmation')"
            (blur)="check.touch('confirmation')"
          />
          @if (check.message('confirmation'); as problem) {
            <p class="field-error" role="alert">{{ problem }}</p>
          } @else if (mismatch()) {
            <p class="field-error" role="alert">{{ t('validation.passwordsDiffer') }}</p>
          }
        </div>
        @if (error()) {
          <p class="error-text" role="alert">{{ error() }}</p>
        }
        <div class="form-actions">
          <button type="submit" class="btn-primary" [disabled]="saving()">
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
  /** Shown as soon as both new passwords are typed and differ, before leaving the field. */
  protected readonly mismatch = computed(
    () => this.confirmation() !== '' && this.confirmation() !== this.next(),
  );

  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => {
      const weak = this.next() ? passwordProblem(this.next()) : null;
      return {
        current: this.checks.required(this.current()),
        next: this.checks.first(
          this.checks.required(this.next()),
          weak ? this.t(`errors.${weak}`) : null,
        ),
        confirmation: this.checks.first(
          this.checks.required(this.confirmation()),
          this.confirmation() !== this.next() ? this.t('validation.passwordsDiffer') : null,
        ),
      };
    }),
  );

  protected async save(): Promise<void> {
    // Checked here too, so the rules show before anything is sent.
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const user = await this.store.changePassword(this.current(), this.next());
      this.toaster.show(this.t('account.saved'));
      await this.router.navigateByUrl(homeUrl(user));
    } catch (error) {
      const message = this.i18n.error(error);
      this.error.set(this.check.refuseFrom(error, PASSWORD_FIELDS, message) ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}
