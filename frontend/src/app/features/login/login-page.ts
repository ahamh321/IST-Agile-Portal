import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { homeUrl } from '../../core/auth-guards';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { BrandMark } from '../../shared/brand-mark';
import { Checks, FormCheck } from '../../shared/form-check';
import { LanguageSwitch } from '../../shared/language-switch';
import { ThemeSwitch } from '../../shared/theme-switch';

/**
 * Email and password sign-in. The page never lists the accounts, not even in the local copy:
 * people get their email and starting password from a Manager.
 */
@Component({
  selector: 'app-login-page',
  imports: [RouterLink, BrandMark, LanguageSwitch, ThemeSwitch],
  templateUrl: './login-page.html',
})
export class LoginPage {
  private readonly router = inject(Router);
  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly showPassword = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly checks = new Checks(this.i18n);
  /**
   * Both fields are needed, and the email must look like one. A wrong email or password is never
   * said to be one or the other: that stays the form's own message.
   */
  protected readonly check = new FormCheck(
    computed(() => ({
      email: this.checks.email(this.email()),
      password: this.checks.required(this.password()),
    })),
  );

  protected async signIn(): Promise<void> {
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const user = await this.store.signIn(this.email(), this.password());
      await this.router.navigateByUrl(homeUrl(user));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
