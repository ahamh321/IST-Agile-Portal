import { Component, computed, input } from '@angular/core';

// Written out in full so Tailwind generates them.
const COLORS = [
  'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300',
  'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300',
  'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300',
  'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-300',
];

/** Initials in a colored circle; the color is stable per name. */
@Component({
  selector: 'app-avatar',
  template: `<span [class]="classes()" aria-hidden="true">{{ initials() }}</span>`,
})
export class Avatar {
  readonly name = input.required<string>();
  readonly size = input<'sm' | 'md' | 'lg'>('md');

  protected readonly initials = computed(() =>
    this.name()
      .split(/\s+/)
      .filter((part) => part.length > 0)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join(''),
  );

  protected readonly classes = computed(() => {
    const size = { sm: 'size-6 text-[10px]', md: 'size-8 text-xs', lg: 'size-10 text-sm' }[
      this.size()
    ];
    const color = COLORS[hash(this.name()) % COLORS.length];
    return `inline-grid shrink-0 place-items-center rounded-full font-semibold ring-1 ring-inset ring-black/5 dark:ring-white/10 ${size} ${color}`;
  });
}

function hash(value: string): number {
  let result = 0;
  for (const char of value) result = (result * 31 + char.charCodeAt(0)) >>> 0;
  return result;
}
