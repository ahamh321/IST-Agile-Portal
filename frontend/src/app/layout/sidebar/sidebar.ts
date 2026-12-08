import { Component, computed, inject, model } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { BrandMark } from '../../shared/brand-mark';
import { NavIcon } from './nav-icon';
import { homeFor, navLinksFor } from './nav-links';
import { SidebarFooter } from './sidebar-footer';

/**
 * The navigation rail: the brand mark, the signed-in role's page links and the sidebar footer.
 * Always shown from `lg` up; below that it slides in while `open` is true. Use it on an
 * `<aside>`, so the page layout keeps one element for it.
 */
@Component({
  selector: 'aside[app-sidebar]',
  imports: [RouterLink, RouterLinkActive, BrandMark, NavIcon, SidebarFooter],
  templateUrl: './sidebar.html',
  host: {
    class:
      'fixed inset-y-0 start-0 z-50 flex w-64 shrink-0 flex-col border-e border-slate-200 bg-white transition-transform duration-200 lg:sticky lg:top-0 lg:z-20 lg:h-dvh lg:translate-x-0 dark:border-slate-800/80 dark:bg-night-surface',
    '[class]':
      "open() ? 'translate-x-0' : '-translate-x-full rtl:translate-x-full lg:translate-x-0 rtl:lg:translate-x-0'",
  },
})
export class Sidebar {
  private readonly user = inject(Session).currentUser;
  private readonly store = inject(TaskStore);
  protected readonly t = inject(I18n).t;

  /** Whether it's slid in, below `lg`. */
  readonly open = model(false);

  protected readonly links = computed(() =>
    navLinksFor((permission) => this.store.can(permission)),
  );
  protected readonly home = computed(() => homeFor(this.user()));
}
