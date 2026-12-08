import { Service, computed, signal } from '@angular/core';

export type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'ist-agile-portal.theme.v1';

/**
 * First-class dual theme controller (Dark & Light modes). Persists the user's preference and
 * synchronizes the `.dark` class and `data-theme` attribute on `<html>` immediately.
 */
@Service()
export class Theme {
  private readonly current = signal<ThemeMode>(initialTheme());

  readonly mode = this.current.asReadonly();
  readonly isDark = computed(() => this.current() === 'dark');

  constructor() {
    applyTheme(this.current());
  }

  setMode(mode: ThemeMode): void {
    this.current.set(mode);
    applyTheme(mode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Storage unavailable: keep the choice for this session only.
    }
  }

  toggle(): void {
    this.setMode(this.current() === 'dark' ? 'light' : 'dark');
  }
}

function initialTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Fall through to default.
  }
  return 'dark';
}

function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', mode === 'dark');
  root.dataset['theme'] = mode;
  root.style.colorScheme = mode;
}
