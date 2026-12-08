import { LocationStrategy } from '@angular/common';
import { Directive, Service, computed, inject, input, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

/**
 * Opening a task in a popup over the current page, instead of leaving it (see TaskPeekDialog,
 * placed once in the shell). Opening another task from inside the popup (a subtask, a linked
 * task) shows it there, and Back returns to the one before. Going to another page closes it.
 * The full page (`/tasks/:id`) stays for links opened in a new tab, shared links and reloads.
 */
@Service()
export class TaskPeek {
  private readonly stack = signal<string[]>([]);

  /** The task shown, or null when the popup is closed. */
  readonly openId = computed(() => this.stack().at(-1) ?? null);
  /** Whether Back has a task to return to. */
  readonly canGoBack = computed(() => this.stack().length > 1);

  constructor() {
    // Edit, delete, or any other page: the popup closes, as the page under it changes.
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) this.close();
    });
  }

  open(taskId: string): void {
    this.stack.update((stack) => (stack.at(-1) === taskId ? stack : [...stack, taskId]));
  }

  back(): void {
    this.stack.update((stack) => stack.slice(0, -1));
  }

  close(): void {
    if (this.stack().length > 0) this.stack.set([]);
  }
}

/**
 * A link to a task that opens it in the popup (TaskPeek). It's a real link to `/tasks/:id`, so
 * Ctrl/⌘-click, a middle click or "Open in new tab" open the full page as before.
 *
 *   <a [appTaskLink]="task.id">…</a>
 */
@Directive({
  selector: 'a[appTaskLink]',
  host: {
    '[attr.href]': 'href()',
    '(click)': 'onClick($event)',
  },
})
export class TaskLink {
  readonly appTaskLink = input.required<string>();

  private readonly peek = inject(TaskPeek);
  private readonly router = inject(Router);
  private readonly location = inject(LocationStrategy);

  protected readonly href = computed(() =>
    this.location.prepareExternalUrl(
      this.router.serializeUrl(this.router.createUrlTree(['/tasks', this.appTaskLink()])),
    ),
  );

  protected onClick(event: MouseEvent): void {
    // Modified or middle clicks keep the browser's own behaviour (a new tab or window).
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    this.peek.open(this.appTaskLink());
  }
}
