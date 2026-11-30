import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { homeUrl } from '../core/auth-guards';
import { DEMO_MODE } from '../core/demo-mode';
import { I18n } from '../core/i18n/i18n';
import { User } from '../core/models';
import { Session } from '../core/session';
import { ROLES } from '../core/task-meta';
import { TaskStore } from '../core/task-store';
import { canCreateTasks, canManage } from '../core/task-workflow';
import { Avatar } from '../shared/avatar';
import { LanguageSwitch } from '../shared/language-switch';
import { Modal } from '../shared/modal';
import { NotificationBell } from './notification-bell';

/**
 * The signed-in layout: header with "New task", the language switch and the user menu. In the
 * local copy, the menu also switches user and resets the demo data (testing shortcuts, see
 * DEMO_MODE); on the published site it only says who is signed in and signs out.
 */
@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    Avatar,
    LanguageSwitch,
    Modal,
    NotificationBell,
  ],
  templateUrl: './shell.html',
  host: {
    '(document:click)': 'closeMenuOnOutsideClick($event)',
    '(document:keydown.escape)': 'menuOpen.set(false)',
  },
})
export class Shell {
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly store = inject(TaskStore);
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');
  /** The local copy: "Switch user" and "Reset demo data" in the user menu. */
  protected readonly demo = inject(DEMO_MODE);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly user = this.session.currentUser;
  /** The main pages for the signed-in role (Managers and the Admin get the same ones). */
  protected readonly navLinks = computed(() => {
    const user = this.user();
    const managing = user !== null && canManage(user);
    return [
      ...(managing ? [{ url: '/admin', label: this.t('nav.dashboard') }] : []),
      ...(managing || user?.role === 'engineer'
        ? [{ url: '/tracking', label: this.t('nav.tracking') }]
        : []),
      ...(managing ? [{ url: '/projects', label: this.t('nav.projects') }] : []),
      { url: '/tasks', label: this.t('nav.tasks') },
      ...(managing ? [{ url: '/master-data', label: this.t('nav.masterData') }] : []),
    ];
  });
  /**
   * Managers have six page links, which only fit the header on wide screens: below that they
   * stay in the user menu (as everyone's do on phones), and the app name waits for more room.
   */
  protected readonly manyLinks = computed(() => this.navLinks().length > 3);
  protected readonly home = computed(() => {
    const user = this.user();
    return user ? homeUrl(user.role) : '/tasks';
  });
  protected readonly canCreate = computed(() => {
    const user = this.user();
    return user !== null && canCreateTasks(user);
  });
  /** Deactivated people can't sign in, so they aren't offered here either. */
  protected readonly userGroups = computed(() =>
    ROLES.map((role) => ({
      role,
      label: this.i18n.role(role),
      users: this.store.activeUsers().filter((user) => user.role === role),
    })),
  );

  protected readonly menuOpen = signal(false);
  protected readonly resetOpen = signal(false);
  protected readonly resetting = signal(false);

  protected closeMenuOnOutsideClick(event: Event): void {
    const menu = this.menu()?.nativeElement;
    if (this.menuOpen() && menu && !menu.contains(event.target as Node)) this.menuOpen.set(false);
  }

  /** Testing shortcut: switch account without a password. Goes away with real login. */
  protected async switchTo(user: User): Promise<void> {
    this.menuOpen.set(false);
    this.session.signIn(user);
    await this.router.navigateByUrl(homeUrl(user.role));
    // Each user sees different tasks.
    await this.store.load();
  }

  protected askToReset(): void {
    this.menuOpen.set(false);
    this.resetOpen.set(true);
  }

  protected async resetDemoData(): Promise<void> {
    this.resetting.set(true);
    try {
      await this.store.resetDemoData();
      this.resetOpen.set(false);
      await this.router.navigateByUrl(this.home());
    } finally {
      this.resetting.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    this.menuOpen.set(false);
    this.session.signOut();
    await this.router.navigateByUrl('/login');
    await this.store.load();
  }
}
