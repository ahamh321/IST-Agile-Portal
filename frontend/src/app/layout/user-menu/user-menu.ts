import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { homeUrl } from '../../core/auth-guards';
import { DEMO_MODE } from '../../core/demo-mode';
import { I18n } from '../../core/i18n/i18n';
import { User } from '../../core/models';
import { Session } from '../../core/session';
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
  protected readonly store = inject(TaskStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The local copy: "Switch user" and "Reset demo data". */
  protected readonly demo = inject(DEMO_MODE);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly user = this.session.currentUser;
  protected readonly menuOpen = signal(false);
  /** Everyone who can sign in, fetched when the menu opens (the loaded data is only the user's). */
  private readonly accounts = signal<User[]>([]);
  protected readonly resetOpen = signal(false);

  /** Deactivated people can't sign in, so they aren't offered here either. */
  protected readonly userGroups = computed(() =>
    this.store
      .roles()
      .map((role) => ({
        role: role.id,
        label: this.store.roleName(role.id),
        users: this.accounts().filter((user) => user.role === role.id),
      }))
      .filter((group) => group.users.length > 0),
  );

  protected toggleMenu(): void {
    this.menuOpen.set(!this.menuOpen());
    if (this.menuOpen() && this.demo) {
      this.store.demoAccounts().then(
        (users) => this.accounts.set([...users].sort((a, b) => a.name.localeCompare(b.name))),
        () => this.accounts.set([]),
      );
    }
  }

  protected closeOnOutsideClick(event: Event): void {
    if (this.menuOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.menuOpen.set(false);
    }
  }

  /** Testing shortcut: switch account without a password. Goes away with real login. */
  protected async switchTo(user: User): Promise<void> {
    this.menuOpen.set(false);
    await this.store.switchUser(user.id);
    await this.router.navigateByUrl(homeUrl(user));
  }

  protected askToReset(): void {
    this.menuOpen.set(false);
    this.resetOpen.set(true);
  }

  protected async signOut(): Promise<void> {
    this.menuOpen.set(false);
    await this.store.signOut();
    await this.router.navigateByUrl('/login');
  }
}
