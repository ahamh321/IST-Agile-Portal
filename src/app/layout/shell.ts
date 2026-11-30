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
import { TaskListState } from '../features/tasks/task-list-state';
import { Avatar } from '../shared/avatar';
import { BrandMark } from '../shared/brand-mark';
import { LanguageSwitch } from '../shared/language-switch';
import { Modal } from '../shared/modal';
import { ThemeSwitch } from '../shared/theme-switch';
import { NotificationBell } from './notification-bell';

type NavIcon =
  | 'dashboard'
  | 'calendar'
  | 'tracking'
  | 'projects'
  | 'tasks'
  | 'sops'
  | 'requirements'
  | 'settings';

/**
 * The signed-in workspace shell: minimal left navigation rail + top bar with global search,
 * notifications, instant Light/Dark theme switch, language switch, and user menu.
 */
@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    Avatar,
    BrandMark,
    LanguageSwitch,
    Modal,
    NotificationBell,
    ThemeSwitch,
  ],
  templateUrl: './shell.html',
  host: {
    '(document:click)': 'closeMenuOnOutsideClick($event)',
    '(document:keydown.escape)': 'closeOverlays()',
  },
})
export class Shell {
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly store = inject(TaskStore);
  protected readonly listState = inject(TaskListState);
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');
  /** The local copy: "Switch user" and "Reset demo data" in the user menu. */
  protected readonly demo = inject(DEMO_MODE);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly user = this.session.currentUser;
  /** The main pages for the signed-in role (Managers and the Admin get the same ones). */
  protected readonly navLinks = computed<{ url: string; label: string; icon: NavIcon }[]>(() => {
    const user = this.user();
    const managing = user !== null && canManage(user);
    return [
      ...(managing ? [{ url: '/admin', label: this.t('nav.dashboard'), icon: 'dashboard' as const }] : []),
      { url: '/calendar', label: this.t('nav.calendar'), icon: 'calendar' as const },
      ...(managing || user?.role === 'engineer'
        ? [{ url: '/tracking', label: this.t('nav.tracking'), icon: 'tracking' as const }]
        : []),
      ...(managing ? [{ url: '/projects', label: this.t('nav.projects'), icon: 'projects' as const }] : []),
      { url: '/tasks', label: this.t('nav.tasks'), icon: 'tasks' as const },
      { url: '/sops', label: this.t('nav.sops'), icon: 'sops' as const },
      { url: '/requirements', label: this.t('nav.requirements'), icon: 'requirements' as const },
      ...(managing ? [{ url: '/master-data', label: this.t('nav.masterData'), icon: 'settings' as const }] : []),
    ];
  });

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
  protected readonly mobileNavOpen = signal(false);
  protected readonly resetOpen = signal(false);
  protected readonly resetting = signal(false);

  protected closeOverlays(): void {
    this.menuOpen.set(false);
    this.mobileNavOpen.set(false);
  }

  protected closeMenuOnOutsideClick(event: Event): void {
    const menu = this.menu()?.nativeElement;
    if (this.menuOpen() && menu && !menu.contains(event.target as Node)) this.menuOpen.set(false);
  }

  protected onGlobalSearch(value: string): void {
    this.listState.setFilter('search', value);
    if (!this.router.url.startsWith('/tasks')) {
      void this.router.navigateByUrl('/tasks');
    }
  }

  /** Testing shortcut: switch account without a password. Goes away with real login. */
  protected async switchTo(user: User): Promise<void> {
    this.menuOpen.set(false);
    this.mobileNavOpen.set(false);
    this.session.signIn(user);
    await this.router.navigateByUrl(homeUrl(user.role));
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
    this.mobileNavOpen.set(false);
    this.session.signOut();
    await this.router.navigateByUrl('/login');
    await this.store.load();
  }
}
