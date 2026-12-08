import { homeUrl } from '../../core/auth-guards';
import { TranslationKey } from '../../core/i18n/translations-en';
import { User } from '../../core/models';
import { Permission } from '../../core/permissions';

export type NavIcon =
  | 'dashboard'
  | 'calendar'
  | 'tracking'
  | 'projects'
  | 'tasks'
  | 'updates'
  | 'sops'
  | 'requirements'
  | 'sprints'
  | 'settings';

export interface NavLink {
  url: string;
  label: TranslationKey;
  icon: NavIcon;
  /** Who sees the link: the permission its page needs (none: everyone signed in). */
  permission?: Permission;
}

/** Every main page, in menu order. */
const LINKS: readonly NavLink[] = [
  { url: '/admin', label: 'nav.dashboard', icon: 'dashboard', permission: 'dashboard.view' },
  { url: '/calendar', label: 'nav.calendar', icon: 'calendar', permission: 'calendar.view' },
  { url: '/tracking', label: 'nav.tracking', icon: 'tracking', permission: 'tracking.view' },
  { url: '/projects', label: 'nav.projects', icon: 'projects', permission: 'projects.view' },
  { url: '/tasks', label: 'nav.tasks', icon: 'tasks' },
  { url: '/daily-updates', label: 'nav.dailyUpdates', icon: 'updates' },
  { url: '/sprints', label: 'nav.sprints', icon: 'sprints', permission: 'sprints.view' },
  { url: '/sops', label: 'nav.sops', icon: 'sops', permission: 'sops.view' },
  {
    url: '/requirements',
    label: 'nav.requirements',
    icon: 'requirements',
    permission: 'requirements.view',
  },
  {
    url: '/master-data',
    label: 'nav.masterData',
    icon: 'settings',
    permission: 'masterData.manage',
  },
];

/**
 * The main pages the signed-in user may open: `can` says whether they have a permission (see
 * TaskStore.can), the same check the routes' permissionGuard makes.
 */
export function navLinksFor(can: (permission: Permission) => boolean): NavLink[] {
  return LINKS.filter((link) => !link.permission || can(link.permission));
}

/** Where the brand mark leads: the signed-in role's start page. */
export function homeFor(user: User | null): string {
  return user ? homeUrl(user.role) : '/tasks';
}
