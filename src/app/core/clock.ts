import { DestroyRef, Service, inject, signal } from '@angular/core';

/** "Now" as a signal, refreshed every 30 seconds, so countdowns keep moving on screen. */
@Service()
export class Clock {
  private readonly tick = signal(Date.now());
  /** Milliseconds since 1970, like Date.now(). */
  readonly now = this.tick.asReadonly();

  private readonly timer = setInterval(() => this.tick.set(Date.now()), 30_000);
  private readonly stop = inject(DestroyRef).onDestroy(() => clearInterval(this.timer));
}
