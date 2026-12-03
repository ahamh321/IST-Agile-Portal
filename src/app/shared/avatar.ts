import { Component, computed, inject, input } from '@angular/core';
import { TaskStore } from '../core/task-store';

// Written out in full so Tailwind generates them.
const COLORS = [
  'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300',
  'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300',
  'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300',
  'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-300',
];

const SIZES = {
  sm: 'size-6 text-[10px]',
  md: 'size-8 text-xs',
  lg: 'size-10 text-sm',
  xl: 'size-24 text-2xl',
} as const;

/**
 * A person's profile picture, or their initials in a colored circle (the color is stable per
 * name). The picture is found by `userId` when given, otherwise by the name, as long as only one
 * person has it.
 */
@Component({
  selector: 'app-avatar',
  template: `
    @if (photo(); as src) {
      <img
        [src]="src"
        alt=""
        aria-hidden="true"
        [class]="
          sizeClass() + ' shrink-0 rounded-full object-cover ring-1 ring-black/5 dark:ring-white/10'
        "
      />
    } @else {
      <span [class]="classes()" aria-hidden="true">{{ initials() }}</span>
    }
  `,
})
export class Avatar {
  readonly name = input.required<string>();
  readonly size = input<keyof typeof SIZES>('md');
  /** The person, when known: finds their picture even if someone else has the same name. */
  readonly userId = input<string | null>(null);

  private readonly store = inject(TaskStore);

  protected readonly photo = computed(() => {
    const id = this.userId();
    if (id) return this.store.user(id)?.avatar ?? null;
    const named = this.store.users().filter((user) => user.name === this.name());
    return named.length === 1 ? named[0].avatar : null;
  });

  protected readonly initials = computed(() =>
    this.name()
      .split(/\s+/)
      .filter((part) => part.length > 0)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join(''),
  );

  protected readonly sizeClass = computed(() => SIZES[this.size()]);

  protected readonly classes = computed(() => {
    const color = COLORS[hash(this.name()) % COLORS.length];
    return `inline-grid shrink-0 place-items-center rounded-full font-semibold ring-1 ring-inset ring-black/5 dark:ring-white/10 ${this.sizeClass()} ${color}`;
  });
}

function hash(value: string): number {
  let result = 0;
  for (const char of value) result = (result * 31 + char.charCodeAt(0)) >>> 0;
  return result;
}
