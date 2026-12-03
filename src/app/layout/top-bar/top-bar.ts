import { Component, computed, inject, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { canCreateTasks } from '../../core/task-workflow';
import { BrandMark } from '../../shared/brand-mark';
import { ThemeSwitch } from '../../shared/theme-switch';
import { NotificationBell } from '../notification-bell/notification-bell';
import { homeFor } from '../sidebar/nav-links';
import { UserMenu } from '../user-menu/user-menu';
import { GlobalSearch } from './global-search';

/**
 * The header above every signed-in page: the menu button and brand mark (below `lg`), search,
 * the theme switch, notifications, "New task" and the user menu. Use it on a `<header>`.
 */
@Component({
  selector: 'header[app-top-bar]',
  imports: [RouterLink, BrandMark, GlobalSearch, NotificationBell, ThemeSwitch, UserMenu],
  templateUrl: './top-bar.html',
  host: {
    class:
      'sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-night-canvas/85',
  },
})
export class TopBar {
  protected readonly t = inject(I18n).t;
  protected readonly user = inject(Session).currentUser;

  /** The menu button was pressed: open the sidebar (below `lg`). */
  readonly openNav = output();

  protected readonly home = computed(() => homeFor(this.user()));
  protected readonly canCreate = computed(() => {
    const user = this.user();
    return user !== null && canCreateTasks(user);
  });
}
