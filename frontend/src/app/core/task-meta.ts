import { LabelColor, RoleId, TaskStatus } from './models';

/**
 * Colors for statuses and roles (their labels are translations, see I18n), and the palette task
 * types and priorities pick from (they're master data, with their own names).
 * Tailwind classes are written out in full on purpose: Tailwind only generates classes it finds
 * verbatim in the source, so never build them with string templates.
 */
export interface BadgeColors {
  classes: string;
}

export const STATUS_META: Record<TaskStatus, BadgeColors & { dot: string }> = {
  'pending-approval': {
    classes:
      'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25',
    dot: 'bg-amber-500 dark:bg-amber-400',
  },
  assigned: {
    classes:
      'bg-sky-50 text-sky-800 ring-sky-600/25 dark:bg-sky-500/12 dark:text-sky-300 dark:ring-sky-400/25',
    dot: 'bg-sky-500 dark:bg-sky-400',
  },
  'in-progress': {
    classes:
      'bg-blue-50 text-blue-800 ring-blue-600/25 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/30',
    dot: 'bg-blue-500 dark:bg-sky-400',
  },
  'on-hold': {
    classes:
      'bg-slate-100 text-slate-700 ring-slate-500/30 dark:bg-slate-700/35 dark:text-slate-300 dark:ring-slate-500/35',
    dot: 'bg-slate-500 dark:bg-slate-400',
  },
  done: {
    classes:
      'bg-emerald-50 text-emerald-800 ring-emerald-600/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/25',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
  },
  rejected: {
    classes:
      'bg-rose-50 text-rose-800 ring-rose-600/25 dark:bg-rose-500/12 dark:text-rose-300 dark:ring-rose-400/25',
    dot: 'bg-rose-500 dark:bg-rose-400',
  },
};

/**
 * Per color: `outline` for task type badges, `soft` for priority badges, and the `swatch` an
 * Admin picks the color by.
 */
export const LABEL_COLORS: Record<LabelColor, { outline: string; soft: string; swatch: string }> = {
  red: {
    outline:
      'bg-white text-red-700 ring-red-200 dark:bg-red-950/35 dark:text-red-300 dark:ring-red-500/30',
    soft: 'bg-red-50 text-red-800 ring-red-600/30 dark:bg-red-500/12 dark:text-red-300 dark:ring-red-400/25',
    swatch: 'bg-red-500',
  },
  orange: {
    outline:
      'bg-white text-orange-700 ring-orange-200 dark:bg-orange-950/35 dark:text-orange-300 dark:ring-orange-500/30',
    soft: 'bg-orange-50 text-orange-800 ring-orange-600/30 dark:bg-orange-500/12 dark:text-orange-300 dark:ring-orange-400/25',
    swatch: 'bg-orange-500',
  },
  amber: {
    outline:
      'bg-white text-amber-700 ring-amber-300 dark:bg-amber-950/35 dark:text-amber-300 dark:ring-amber-500/30',
    soft: 'bg-amber-50 text-amber-800 ring-amber-600/30 dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25',
    swatch: 'bg-amber-500',
  },
  emerald: {
    outline:
      'bg-white text-emerald-700 ring-emerald-200 dark:bg-emerald-950/35 dark:text-emerald-300 dark:ring-emerald-500/30',
    soft: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/25',
    swatch: 'bg-emerald-500',
  },
  teal: {
    outline:
      'bg-white text-teal-700 ring-teal-200 dark:bg-teal-950/35 dark:text-teal-300 dark:ring-teal-500/30',
    soft: 'bg-teal-50 text-teal-800 ring-teal-600/25 dark:bg-teal-500/12 dark:text-teal-300 dark:ring-teal-400/25',
    swatch: 'bg-teal-500',
  },
  sky: {
    outline:
      'bg-white text-sky-700 ring-sky-200 dark:bg-sky-950/35 dark:text-sky-300 dark:ring-sky-500/30',
    soft: 'bg-sky-50 text-sky-800 ring-sky-600/25 dark:bg-sky-500/12 dark:text-sky-300 dark:ring-sky-400/25',
    swatch: 'bg-sky-500',
  },
  blue: {
    outline:
      'bg-white text-blue-700 ring-blue-200 dark:bg-blue-950/35 dark:text-blue-300 dark:ring-blue-500/30',
    soft: 'bg-blue-50 text-blue-700 ring-blue-600/25 dark:bg-blue-500/12 dark:text-blue-300 dark:ring-blue-400/25',
    swatch: 'bg-blue-500',
  },
  violet: {
    outline:
      'bg-white text-violet-700 ring-violet-200 dark:bg-violet-950/35 dark:text-violet-300 dark:ring-violet-500/30',
    soft: 'bg-violet-50 text-violet-800 ring-violet-600/25 dark:bg-violet-500/12 dark:text-violet-300 dark:ring-violet-400/25',
    swatch: 'bg-violet-500',
  },
  pink: {
    outline:
      'bg-white text-pink-700 ring-pink-200 dark:bg-pink-950/35 dark:text-pink-300 dark:ring-pink-500/30',
    soft: 'bg-pink-50 text-pink-800 ring-pink-600/25 dark:bg-pink-500/12 dark:text-pink-300 dark:ring-pink-400/25',
    swatch: 'bg-pink-500',
  },
  slate: {
    outline:
      'bg-white text-slate-700 ring-slate-300 dark:bg-slate-800/60 dark:text-slate-300 dark:ring-slate-600/40',
    soft: 'bg-slate-50 text-slate-600 ring-slate-500/25 dark:bg-slate-700/40 dark:text-slate-300 dark:ring-slate-500/35',
    swatch: 'bg-slate-500',
  },
};

export const LABEL_COLOR_NAMES: LabelColor[] = [
  'red',
  'orange',
  'amber',
  'emerald',
  'teal',
  'sky',
  'blue',
  'violet',
  'pink',
  'slate',
];

/**
 * Role badge colors. The built-in roles keep theirs; any other role gets one of ROLE_PALETTE,
 * picked from its id (see roleColors), so a role always has the same color.
 */
export const ROLE_META: Record<string, BadgeColors> = {
  'tech-support': {
    classes:
      'bg-sky-50 text-sky-800 ring-sky-600/25 dark:bg-sky-500/12 dark:text-sky-300 dark:ring-sky-400/25',
  },
  manager: {
    classes:
      'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-500/12 dark:text-amber-300 dark:ring-amber-400/25',
  },
  engineer: {
    classes:
      'bg-blue-50 text-blue-800 ring-blue-600/25 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/25',
  },
  admin: {
    classes:
      'bg-slate-100 text-slate-800 ring-slate-600/25 dark:bg-slate-700/45 dark:text-slate-200 dark:ring-slate-500/35',
  },
};

/** Colors for roles the Admin adds. Full class strings, so Tailwind generates them. */
const ROLE_PALETTE: readonly BadgeColors[] = [
  {
    classes:
      'bg-emerald-50 text-emerald-800 ring-emerald-600/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:ring-emerald-400/25',
  },
  {
    classes:
      'bg-violet-50 text-violet-800 ring-violet-600/25 dark:bg-violet-500/12 dark:text-violet-300 dark:ring-violet-400/25',
  },
  {
    classes:
      'bg-rose-50 text-rose-800 ring-rose-600/25 dark:bg-rose-500/12 dark:text-rose-300 dark:ring-rose-400/25',
  },
  {
    classes:
      'bg-teal-50 text-teal-800 ring-teal-600/25 dark:bg-teal-500/12 dark:text-teal-300 dark:ring-teal-400/25',
  },
  {
    classes:
      'bg-orange-50 text-orange-800 ring-orange-600/25 dark:bg-orange-500/12 dark:text-orange-300 dark:ring-orange-400/25',
  },
];

/** A role's badge colors: a built-in role's own, or one from the palette by its id. */
export function roleColors(roleId: RoleId): BadgeColors {
  const own = ROLE_META[roleId];
  if (own) return own;
  let hash = 0;
  for (const char of roleId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ROLE_PALETTE[hash % ROLE_PALETTE.length];
}

/** Workflow order. */
export const STATUSES: TaskStatus[] = [
  'pending-approval',
  'assigned',
  'in-progress',
  'on-hold',
  'done',
  'rejected',
];
