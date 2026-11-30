import { LabelColor, Role, TaskStatus } from './models';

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
    classes: 'bg-amber-50 text-amber-800 ring-amber-600/25',
    dot: 'bg-amber-500',
  },
  assigned: { classes: 'bg-sky-50 text-sky-800 ring-sky-600/25', dot: 'bg-sky-500' },
  'in-progress': {
    classes: 'bg-indigo-50 text-indigo-800 ring-indigo-600/25',
    dot: 'bg-indigo-500',
  },
  'on-hold': { classes: 'bg-slate-100 text-slate-700 ring-slate-500/30', dot: 'bg-slate-500' },
  done: { classes: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25', dot: 'bg-emerald-500' },
  rejected: { classes: 'bg-rose-50 text-rose-800 ring-rose-600/25', dot: 'bg-rose-500' },
};

/**
 * Per color: `outline` for task type badges, `soft` for priority badges, and the `swatch` an
 * Admin picks the color by.
 */
export const LABEL_COLORS: Record<LabelColor, { outline: string; soft: string; swatch: string }> = {
  red: {
    outline: 'bg-white text-red-700 ring-red-200',
    soft: 'bg-red-50 text-red-800 ring-red-600/30',
    swatch: 'bg-red-500',
  },
  orange: {
    outline: 'bg-white text-orange-700 ring-orange-200',
    soft: 'bg-orange-50 text-orange-800 ring-orange-600/30',
    swatch: 'bg-orange-500',
  },
  amber: {
    outline: 'bg-white text-amber-700 ring-amber-300',
    soft: 'bg-amber-50 text-amber-800 ring-amber-600/30',
    swatch: 'bg-amber-500',
  },
  emerald: {
    outline: 'bg-white text-emerald-700 ring-emerald-200',
    soft: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
    swatch: 'bg-emerald-500',
  },
  teal: {
    outline: 'bg-white text-teal-700 ring-teal-200',
    soft: 'bg-teal-50 text-teal-800 ring-teal-600/25',
    swatch: 'bg-teal-500',
  },
  sky: {
    outline: 'bg-white text-sky-700 ring-sky-200',
    soft: 'bg-sky-50 text-sky-800 ring-sky-600/25',
    swatch: 'bg-sky-500',
  },
  blue: {
    outline: 'bg-white text-blue-700 ring-blue-200',
    soft: 'bg-blue-50 text-blue-700 ring-blue-600/25',
    swatch: 'bg-blue-500',
  },
  violet: {
    outline: 'bg-white text-violet-700 ring-violet-200',
    soft: 'bg-violet-50 text-violet-800 ring-violet-600/25',
    swatch: 'bg-violet-500',
  },
  pink: {
    outline: 'bg-white text-pink-700 ring-pink-200',
    soft: 'bg-pink-50 text-pink-800 ring-pink-600/25',
    swatch: 'bg-pink-500',
  },
  slate: {
    outline: 'bg-white text-slate-700 ring-slate-300',
    soft: 'bg-slate-50 text-slate-600 ring-slate-500/25',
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

export const ROLE_META: Record<Role, BadgeColors> = {
  'tech-support': { classes: 'bg-sky-50 text-sky-800 ring-sky-600/25' },
  manager: { classes: 'bg-amber-50 text-amber-800 ring-amber-600/25' },
  engineer: { classes: 'bg-indigo-50 text-indigo-800 ring-indigo-600/25' },
  admin: { classes: 'bg-slate-100 text-slate-800 ring-slate-600/25' },
};

/** Workflow order. */
export const STATUSES: TaskStatus[] = [
  'pending-approval',
  'assigned',
  'in-progress',
  'on-hold',
  'done',
  'rejected',
];
/** Workflow order: who creates, who approves, who does the work; then the fallback Admin. */
export const ROLES: Role[] = ['tech-support', 'manager', 'engineer', 'admin'];
