import { Component, computed, input, model, output, signal } from '@angular/core';
import { User } from '../../core/models';
import { Avatar } from '../../shared/avatar';

/** The @name being typed at the caret: from the @ to the caret. */
const TYPING_MENTION = /(?:^|\s)@([^@\n]{0,30})$/;

/**
 * The people a text mentions: everyone in `candidates` whose "@Full Name" it contains. Mentions
 * are read from the text itself, so deleting "@Name" also drops the mention.
 */
export function mentionedIn(text: string, candidates: readonly User[]): User[] {
  return candidates.filter((user) => text.includes(`@${user.name}`));
}

/**
 * A text box for comments with @mentions: typing "@" and part of a name suggests the people who
 * can see the task (`candidates`); picking one writes "@Full Name".
 */
@Component({
  selector: 'app-comment-composer',
  imports: [Avatar],
  host: { class: 'relative block' },
  template: `
    <textarea
      #box
      dir="auto"
      class="field-input"
      [id]="inputId()"
      [rows]="rows()"
      [attr.maxlength]="maxLength()"
      [placeholder]="placeholder()"
      [value]="value()"
      [attr.aria-required]="required() || null"
      [attr.aria-invalid]="invalid()"
      [attr.aria-autocomplete]="'list'"
      [attr.aria-expanded]="suggestions().length > 0"
      (input)="typed(box)"
      (click)="typed(box)"
      (keydown.escape)="query.set(null)"
      (blur)="blurred.emit()"
    ></textarea>
    @if (suggestions().length > 0) {
      <ul
        class="absolute start-0 z-20 mt-1 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-night-surface"
        role="listbox"
        [attr.aria-label]="label()"
      >
        @for (user of suggestions(); track user.id) {
          <li role="option" aria-selected="false">
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-night-elevated"
              (click)="pick(user, box)"
            >
              <app-avatar [name]="user.name" size="sm" />
              {{ user.name }}
            </button>
          </li>
        }
      </ul>
    }
  `,
})
export class CommentComposer {
  readonly value = model('');
  /** Who can be mentioned: the people who can see the task. */
  readonly candidates = input<readonly User[]>([]);
  readonly inputId = input.required<string>();
  readonly placeholder = input('');
  /** What the suggestion list is called, for screen readers. */
  readonly label = input('');
  readonly rows = input(3);
  readonly maxLength = input<number | null>(null);
  /** Whether the text must be written (`aria-required`). */
  readonly required = input(false);
  /** For `aria-invalid`: true while a problem shows under the box (see FormCheck). */
  readonly invalid = input<true | null>(null);
  /** The box lost focus, so its problem can show (FormCheck.touch). */
  readonly blurred = output<void>();

  /** The part of a name typed after "@", or null when no mention is being typed. */
  protected readonly query = signal<string | null>(null);
  protected readonly suggestions = computed(() => {
    const query = this.query();
    if (query === null) return [];
    const wanted = query.trim().toLowerCase();
    return this.candidates()
      .filter((user) => user.name.toLowerCase().includes(wanted))
      .slice(0, 6);
  });

  protected typed(box: HTMLTextAreaElement): void {
    this.value.set(box.value);
    const before = box.value.slice(0, box.selectionStart ?? box.value.length);
    this.query.set(TYPING_MENTION.exec(before)?.[1] ?? null);
  }

  /** Swaps the "@part" being typed for "@Full Name ". */
  protected pick(user: User, box: HTMLTextAreaElement): void {
    const caret = box.selectionStart ?? box.value.length;
    const before = box.value.slice(0, caret).replace(/@([^@\n]{0,30})$/, `@${user.name} `);
    const text = before + box.value.slice(caret);
    this.value.set(text);
    box.value = text;
    box.focus();
    box.setSelectionRange(before.length, before.length);
    this.query.set(null);
  }
}
