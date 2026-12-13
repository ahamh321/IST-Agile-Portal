import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TranslationKey } from '../../core/i18n/translations-en';
import { Label, LabelColor, TaskDoneBy } from '../../core/models';
import { LABEL_COLORS, LABEL_COLOR_NAMES } from '../../core/task-meta';
import { TaskStore } from '../../core/task-store';
import { isFinal } from '../../core/task-workflow';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';

/** Task types and priorities: labels with an English and an Arabic name, and a color. */
export type LabelListKind = 'type' | 'priority';

interface LabelRow {
  item: Label;
  /** Tasks that use it, in any status: deleting needs none. */
  tasks: number;
  open: number;
  /** The default priority for new tasks (Settings) can't be archived or deleted. */
  isDefault: boolean;
  /** Task types: who does their tasks (only Trip is done by Tech Support, for now). */
  doneBy: TaskDoneBy | null;
}

/** The longest name the form takes, in either language (its maxlength). */
const NAME_LIMIT = 40;

/** The API's refusals that are about the English name, shown under it. */
const LABEL_FIELDS = {
  'name-required': 'name',
  'type-exists': 'name',
  'priority-exists': 'name',
} as const;

const PILL =
  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset';

const TEXT = {
  type: {
    intro: 'masterData.types.intro',
    add: 'masterData.types.add',
    added: 'masterData.types.added',
    addTitle: 'masterData.types.addTitle',
    editTitle: 'masterData.types.editTitle',
    archivedHint: 'masterData.types.archivedHint',
    cantDelete: 'masterData.types.cantDelete',
    empty: 'masterData.types.empty',
  },
  priority: {
    intro: 'masterData.priorities.intro',
    add: 'masterData.priorities.add',
    added: 'masterData.priorities.added',
    addTitle: 'masterData.priorities.addTitle',
    editTitle: 'masterData.priorities.editTitle',
    archivedHint: 'masterData.priorities.archivedHint',
    cantDelete: 'masterData.priorities.cantDelete',
    empty: 'masterData.priorities.empty',
  },
} as const satisfies Record<LabelListKind, Record<string, TranslationKey>>;

/**
 * The task types tab or the priorities tab: add, edit (names in both languages and a color),
 * archive, and delete what no task uses. Each task type shows who does its tasks: engineers, or
 * Tech Support for Trip, the only such type for now (it can't be changed or deleted yet).
 * Priorities are listed most urgent first and can be moved up and down: that order is also how
 * lists sort by priority. The API enforces the rules.
 */
@Component({
  selector: 'app-label-list-section',
  imports: [Modal],
  templateUrl: './label-list-section.html',
})
export class LabelListSection {
  readonly kind = input.required<LabelListKind>();

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly colors = LABEL_COLOR_NAMES;

  protected readonly text = computed(() => TEXT[this.kind()]);
  protected readonly isPriority = computed(() => this.kind() === 'priority');

  /** Types: active ones first, then by name. Priorities: most urgent first. */
  protected readonly rows = computed<LabelRow[]>(() => {
    const priority = this.isPriority();
    const tasks = this.store.tasks();
    const defaultId = this.store.settings().defaultPriorityId;
    const items: readonly (Label & { doneBy?: TaskDoneBy })[] = priority
      ? this.store.priorities()
      : [...this.store.taskTypes()].sort(
          (a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name),
        );
    return items.map((item) => {
      const theirs = tasks.filter((task) => (priority ? task.priority : task.type) === item.id);
      return {
        item,
        tasks: theirs.length,
        open: theirs.filter((task) => !isFinal(task)).length,
        isDefault: priority && item.id === defaultId,
        doneBy: item.doneBy ?? null,
      };
    });
  });

  // The add / edit dialog
  /** The type or priority being edited; null while adding a new one. */
  protected readonly editing = signal<LabelRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly nameAr = signal('');
  protected readonly color = signal<LabelColor>('blue');
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);
  protected readonly nameLimit = NAME_LIMIT;
  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      name: this.checks.text(this.name(), NAME_LIMIT),
      nameAr: this.checks.optionalText(this.nameAr(), NAME_LIMIT),
    })),
  );
  /** After "Save & add another": what was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('labelName');

  /** The badge as it will look, in the current language. */
  protected readonly preview = computed(() => {
    const name = this.i18n.lang() === 'ar' && this.nameAr().trim() ? this.nameAr() : this.name();
    return name.trim() || '…';
  });

  /** Why the item can't be deleted, or '' if it can. */
  protected readonly deleteBlocked = computed(() => {
    const row = this.editing();
    if (row?.isDefault) return this.t('masterData.priorities.defaultLocked');
    if (row && row.tasks > 0) return this.t(this.text().cantDelete);
    if (row?.doneBy === 'tech-support') return this.t('masterData.types.techSupportKept');
    return '';
  });

  /** Task types: who does the edited one's tasks (a new type: engineers). */
  protected readonly doneByLabel = computed(() =>
    this.editing()?.doneBy === 'tech-support'
      ? this.t('masterData.types.doneByTechSupport')
      : this.t('masterData.types.doneByEngineer'),
  );

  protected badge(color: LabelColor): string {
    const colors = LABEL_COLORS[color];
    return `${PILL} ${this.isPriority() ? colors.soft : colors.outline}`;
  }

  protected swatch(color: LabelColor): string {
    return LABEL_COLORS[color].swatch;
  }

  protected colorName(color: LabelColor): string {
    return this.t(`masterData.colors.${color}`);
  }

  /** The name in the other language, when it has one. */
  protected otherName(item: Label): string {
    if (!item.nameAr) return '';
    return this.i18n.lang() === 'ar' ? item.name : item.nameAr;
  }

  /** "12 tasks · 5 open", or "0 tasks". */
  protected usage(row: LabelRow): string {
    const count = this.i18n.plural('masterData.taskCount', row.tasks);
    return row.tasks > 0
      ? `${count} · ${this.t('masterData.openCount', { count: row.open })}`
      : count;
  }

  protected startAdding(): void {
    this.open(null);
  }

  protected startEditing(row: LabelRow): void {
    this.open(row);
  }

  /** Priorities only: one step more urgent (-1) or less urgent (+1). */
  protected move(row: LabelRow, step: -1 | 1): Promise<void> {
    const ids = this.store.priorities().map((priority) => priority.id);
    const from = ids.indexOf(row.item.id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= ids.length) return Promise.resolve();
    [ids[from], ids[to]] = [ids[to], ids[from]];
    this.message.set(null);
    return this.run(() => this.store.reorderPriorities(ids));
  }

  /**
   * Saves it. `addAnother` (only while adding) keeps the form open, emptied for the next one,
   * keeping the color chosen.
   */
  protected save(addAnother = false): Promise<void> {
    const row = this.editing();
    const priority = this.isPriority();
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    return this.run(async () => {
      const fields = { name: this.name(), nameAr: this.nameAr(), color: this.color() };
      if (row) {
        const input = { ...fields, active: !this.archived() };
        const item = priority
          ? await this.store.updatePriority(row.item.id, input)
          : await this.store.updateTaskType(row.item.id, input);
        this.message.set(this.t('masterData.saved', { name: item.name }));
      } else {
        const item = priority
          ? await this.store.createPriority(fields)
          : await this.store.createTaskType(fields);
        this.message.set(this.t(this.text().added, { name: item.name }));
        if (addAnother) {
          this.startNext(item.name);
          return;
        }
      }
      this.dialogOpen.set(false);
    });
  }

  protected askToDelete(): void {
    this.error.set(null);
    this.dialogOpen.set(false);
    this.deleteOpen.set(true);
  }

  protected confirmDelete(): Promise<void> {
    const row = this.editing();
    if (!row) return Promise.resolve();
    return this.run(async () => {
      if (this.isPriority()) await this.store.deletePriority(row.item.id);
      else await this.store.deleteTaskType(row.item.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.item.name }));
    });
  }

  /** Empties the names for the next one, keeping the color, and puts the cursor in the name. */
  private startNext(addedName: string): void {
    this.name.set('');
    this.nameAr.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: addedName }));
    setTimeout(() => this.nameBox()?.nativeElement.focus());
  }

  private open(row: LabelRow | null): void {
    this.editing.set(row);
    this.name.set(row?.item.name ?? '');
    this.nameAr.set(row?.item.nameAr ?? '');
    this.color.set(row?.item.color ?? 'blue');
    this.archived.set(row ? !row.item.active : false);
    this.error.set(null);
    this.message.set(null);
    this.addedNext.set(null);
    this.check.reset();
    this.dialogOpen.set(true);
  }

  private async run(command: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
    } catch (error) {
      const message = this.i18n.error(error);
      const pinned = this.check.refuseFrom(error, LABEL_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}
