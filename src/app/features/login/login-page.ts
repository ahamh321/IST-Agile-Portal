import {
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { homeUrl } from "../../core/auth-guards";
import { DEMO_MODE } from "../../core/demo-mode";
import { I18n } from "../../core/i18n/i18n";
import { User } from "../../core/models";
import { ROLES } from "../../core/task-meta";
import { TaskStore } from "../../core/task-store";
import { Avatar } from "../../shared/avatar";
import { RoleBadge } from "../../shared/badges";
import { BrandMark } from "../../shared/brand-mark";
import { LanguageSwitch } from "../../shared/language-switch";
import { ThemeSwitch } from "../../shared/theme-switch";

/**
 * Email and password sign-in. Prototype: every account's password is 123456. The local copy also
 * lists the demo accounts next to the form (see DEMO_MODE); the published site only has the form.
 * Real authentication replaces PortalApi.signIn later.
 */
@Component({
  selector: "app-login-page",
  imports: [
    RouterLink,
    Avatar,
    BrandMark,
    LanguageSwitch,
    RoleBadge,
    ThemeSwitch,
  ],
  templateUrl: "./login-page.html",
})
export class LoginPage {
  private readonly router = inject(Router);
  private readonly store = inject(TaskStore);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly passwordInput =
    viewChild<ElementRef<HTMLInputElement>>("passwordInput");
  /** The local copy: the demo accounts are listed, and clicking one fills in its email. */
  protected readonly demo = inject(DEMO_MODE);

  protected readonly email = signal("");
  protected readonly password = signal("");
  protected readonly showPassword = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly groups = computed(() =>
    ROLES.map((role) => ({
      role,
      description: this.t(`roleDescriptions.${role}`),
      users: this.store.activeUsers().filter((user) => user.role === role),
    })),
  );

  /** Clicking a demo account fills in its email; the password still has to be typed. */
  protected pick(user: User): void {
    this.email.set(user.email);
    this.error.set(null);
    this.passwordInput()?.nativeElement.focus();
  }

  protected async signIn(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      const user = await this.store.signIn(this.email(), this.password());
      await this.router.navigateByUrl(homeUrl(user.role));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
