import { LocationStrategy } from '@angular/common';
import { Directive, ElementRef, Service, computed, inject, input, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

/** What the popup can show: a task, or a person, project, main client or product. */
export type PeekKind = 'task' | 'person' | 'project' | 'client' | 'product';

/** One page in the popup. */
export interface PeekItem {
  kind: PeekKind;
  id: string;
}

/** Each kind's full page, for "Open full page", new tabs and shared links. */
export const PEEK_ROUTES: Record<PeekKind, string> = {
  task: '/tasks',
  person: '/people',
  project: '/projects',
  client: '/clients',
  product: '/products',
};

/**
 * Opening a task, person, project, main client or product in a popup over the current page,
 * instead of leaving it (see TaskPeekDialog, placed once in the shell). Opening another one from
 * inside the popup (a subtask, a team member, a project) shows it there, and Back returns to the
 * one before. Going to another page closes it. The full pages (`/tasks/:id`, `/people/:id`…)
 * stay for links opened in a new tab, shared links and reloads.
 */
@Service()
export class TaskPeek {
  private readonly stack = signal<PeekItem[]>([]);

  /** What the popup shows, or null when it's closed. */
  readonly current = computed(() => this.stack().at(-1) ?? null);
  /** The task shown, or null when the popup is closed or shows something else. */
  readonly openId = computed(() => {
    const item = this.current();
    return item?.kind === 'task' ? item.id : null;
  });
  /** Whether Back has something to return to. */
  readonly canGoBack = computed(() => this.stack().length > 1);

  constructor() {
    // Edit, delete, or any other page: the popup closes, as the page under it changes.
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) this.close();
    });
  }

  /** Opens a task. */
  open(taskId: string): void {
    this.show('task', taskId);
  }

  /** Opens a task, person, project, main client or product. */
  show(kind: PeekKind, id: string): void {
    this.stack.update((stack) => {
      const top = stack.at(-1);
      return top?.kind === kind && top.id === id ? stack : [...stack, { kind, id }];
    });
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

/** Elements inside a card that do something of their own, so a click on them isn't the card's. */
const INNER_CONTROLS =
  'a, button, input, select, textarea, label, summary, dialog, [role="button"], [role="link"]';

/**
 * A card or row that represents a person, project, main client or product: a click anywhere on it
 * opens that item in the popup (TaskPeek), and Ctrl/⌘/Shift-click or a middle click opens its full
 * page in a new tab. Clicks on the buttons, links and fields inside it keep their own behaviour, and
 * selecting text doesn't open it. It's focusable, and Enter or Space opens it. `.peek-card` (in
 * styles.css) gives the hover highlight.
 *
 *   <li appPeekCard="person" [peekId]="user.id">…</li>
 */
@Directive({
  selector: '[appPeekCard]',
  host: {
    class: 'peek-card',
    tabindex: '0',
    // A table row stays a row for screen readers.
    '[attr.role]': 'isRow ? null : "link"',
    '(click)': 'onClick($event)',
    '(auxclick)': 'onAuxClick($event)',
    '(keydown.enter)': 'onKey($event)',
    '(keydown.space)': 'onKey($event)',
  },
})
export class PeekCard {
  readonly appPeekCard = input.required<Exclude<PeekKind, 'task'>>();
  readonly peekId = input.required<string>();

  private readonly peek = inject(TaskPeek);
  private readonly router = inject(Router);
  private readonly location = inject(LocationStrategy);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly isRow = this.host.tagName === 'TR';

  /** Its full page, for new tabs. */
  readonly href = computed(() =>
    this.location.prepareExternalUrl(
      this.router.serializeUrl(
        this.router.createUrlTree([PEEK_ROUTES[this.appPeekCard()], this.peekId()]),
      ),
    ),
  );

  protected onClick(event: MouseEvent): void {
    if (this.fromInside(event) || this.selecting()) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      this.openInNewTab();
      return;
    }
    // A card inside a clickable row or card opens its own page, not the outer one's.
    event.stopPropagation();
    this.peek.show(this.appPeekCard(), this.peekId());
  }

  protected onAuxClick(event: MouseEvent): void {
    if (event.button !== 1 || this.fromInside(event)) return;
    event.preventDefault();
    this.openInNewTab();
  }

  protected onKey(event: Event): void {
    // Enter on a button or link inside it is that control's.
    if (event.target !== this.host) return;
    event.preventDefault();
    event.stopPropagation();
    this.peek.show(this.appPeekCard(), this.peekId());
  }

  private openInNewTab(): void {
    window.open(this.href(), '_blank', 'noopener');
  }

  /** Whether the click came from a control inside the card (or from a card inside it). */
  private fromInside(event: Event): boolean {
    const target = event.target;
    if (!(target instanceof Element)) return false;
    const control = target.closest(`${INNER_CONTROLS}, [tabindex]`);
    return control !== null && control !== this.host && this.host.contains(control);
  }

  /** Whether text in the card is selected: the click ended a selection, not a choice. */
  private selecting(): boolean {
    const selection = window.getSelection?.();
    return (
      !!selection &&
      !selection.isCollapsed &&
      selection.toString().trim() !== '' &&
      this.host.contains(selection.anchorNode)
    );
  }
}
