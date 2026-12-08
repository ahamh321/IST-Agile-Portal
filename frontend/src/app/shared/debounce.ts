import { DestroyRef, inject } from '@angular/core';

/** How long search boxes wait after the last key before they search: 300 ms. */
export const SEARCH_DEBOUNCE_MS = 300;

/** A function that runs only once calls stop for `ms`, with the last value it was given. */
export interface Debounced<T> {
  (value: T): void;
  /** Runs now with the waiting value, if any (e.g. on Enter). */
  flush(): void;
  /** Drops the waiting value. */
  cancel(): void;
}

/**
 * Wraps `run` so it waits until calls stop for `ms` (SEARCH_DEBOUNCE_MS by default): typing in a
 * search box searches once, not on every key. Create it in an injection context; it's cancelled
 * when the component is destroyed.
 */
export function debounced<T>(run: (value: T) => void, ms = SEARCH_DEBOUNCE_MS): Debounced<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: T } | null = null;

  const fire = () => {
    timer = null;
    const pending = waiting;
    waiting = null;
    if (pending) run(pending.value);
  };
  const call = ((value: T) => {
    waiting = { value };
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(fire, ms);
  }) as Debounced<T>;
  call.flush = () => {
    if (timer !== null) clearTimeout(timer);
    fire();
  };
  call.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    waiting = null;
  };
  inject(DestroyRef).onDestroy(() => call.cancel());
  return call;
}
