import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';

const PRIMARY_LOGO_SRC = '/assets/aistudio/Gemini_Generated_Image_iel5ptiel5ptiel5_fb53bd18.jfif';
const FALLBACK_LOGO_SRC = '/assets/ist-logo-fallback.svg';

/**
 * Official "INFO SYS TECH SOFTWARE SOLUTIONS" / "ist" brand emblem + IST-Agile-Portal wordmark.
 * Renders on a clean high-contrast light backing with generous padding and `object-contain` so the
 * brushed metallic outer ring and orange core remain crisp and unclipped in both Light & Dark modes.
 */
@Component({
  selector: 'app-brand-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (size() === 'lg') {
      <span class="inline-flex flex-col items-center gap-3">
        <span class="inline-flex items-center justify-center rounded-full bg-white p-1.5 shadow-md">
          <img
            [src]="logoSrc()"
            alt="INFO SYS TECH Software Solutions — IST logo"
            width="1024"
            height="1024"
            referrerpolicy="no-referrer"
            (error)="onLogoError()"
            class="h-24 w-24 rounded-full object-contain sm:h-28 sm:w-28"
          />
        </span>
        <span class="flex flex-col items-center gap-1 text-center">
          <span
            class="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100"
            lang="en"
            >IST-Agile-Portal</span
          >
          <span
            class="text-[11px] font-semibold tracking-[0.18em] text-slate-500 uppercase dark:text-slate-400"
            lang="en"
            >INFO SYS TECH · SOFTWARE SOLUTIONS</span
          >
        </span>
      </span>
    } @else {
      <span class="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap">
        <span
          class="inline-flex shrink-0 items-center justify-center rounded-full bg-white p-0.5 shadow-xs"
        >
          <img
            [src]="logoSrc()"
            alt="INFO SYS TECH Software Solutions — IST logo"
            width="1024"
            height="1024"
            referrerpolicy="no-referrer"
            (error)="onLogoError()"
            class="h-9 w-9 rounded-full object-contain sm:h-10 sm:w-10"
          />
        </span>
        <span
          class="flex-col leading-tight"
          [class]="wordmarkOnPhones() ? 'flex' : 'hidden sm:flex'"
        >
          <span
            class="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100"
            lang="en"
            >IST-Agile-Portal</span
          >
          <span
            class="hidden text-[10px] font-medium tracking-wider text-slate-500 uppercase sm:block dark:text-slate-400"
            lang="en"
            >Info Sys Tech</span
          >
        </span>
      </span>
    }
  `,
})
export class BrandMark {
  readonly size = input<'sm' | 'lg'>('sm');
  /** Whether the small mark shows its name on phones too (the header shows only the logo there). */
  readonly wordmarkOnPhones = input(true);
  protected readonly logoSrc = signal(PRIMARY_LOGO_SRC);

  protected onLogoError(): void {
    if (this.logoSrc() !== FALLBACK_LOGO_SRC) {
      this.logoSrc.set(FALLBACK_LOGO_SRC);
    }
  }
}
