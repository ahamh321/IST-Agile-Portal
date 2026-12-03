import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { homeUrl } from '../../core/auth-guards';
import { DEMO_MODE } from '../../core/demo-mode';
import { I18n } from '../../core/i18n/i18n';
import { User } from '../../core/models';
import { Session } from '../../core/session';
import { ROLES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { Avatar } from '../../shared/avatar';
import { ResetDemoDialog } from './reset-demo-dialog';

/**
 * The signed-in user's button in the header and its menu: sign out, and in the local copy the
 * testing shortcuts ("Switch user", "Reset demo data").
 */
@Component({
  selector: 'app-user-menu',
  imports: [RouterLink, Avatar, ResetDemoDialog],
  templateUrl: './user-menu.html',
  host: {
    class: 'relative',
    '(document:click)': 'closeOnOutsideClick($event)',
    '(document:keydown.escape)': 'menuOpen.set(false)',
  },
})
export class UserMenu {
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly store = inject(TaskStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The local copy: "Switch user" and "Reset demo data". */
  protected readonly demo = inject(DEMO_MODE);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly user = this.session.currentUser;
  protected readonly menuOpen = signal(false);
  protected readonly resetOpen = signal(false);

  /** Deactivated people can't sign in, so they aren't offered here either. */
  protected readonly userGroups = computed(() =>
    ROLES.map((role) => ({
      role,
      label: this.i18n.role(role),
      users: this.store.activeUsers().filter((user) => user.role === role),
    })),
  );

  protected closeOnOutsideClick(event: Event): void {
    if (this.menuOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.menuOpen.set(false);
    }
  }

  /** Testing shortcut: switch account without a password. Goes away with real login. */
  protected async switchTo(user: User): Promise<void> {
    this.menuOpen.set(false);
    this.session.signIn(user);
    await this.router.navigateByUrl(homeUrl(user.role));
    await this.store.load();
  }

  protected askToReset(): void {
    this.menuOpen.set(false);
    this.resetOpen.set(true);
  }

  protected async signOut(): Promise<void> {
    this.menuOpen.set(false);
    this.session.signOut();
    await this.router.navigateByUrl('/login');
    await this.store.load();
  }
}
