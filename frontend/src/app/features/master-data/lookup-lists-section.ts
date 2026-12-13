import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { Project, ProjectLookup, ProjectLookupKind } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';

/** The longest entry name the form takes (its maxlength). */
const NAME_LIMIT = 80;

/** The API's refusals that are about the name, shown under it. */
const LOOKUP_FIELDS = {
  'name-required': 'name',
  'lookup-exists': 'name',
  'text-too-long': 'name',
} as const;

/** The three lists, in the order the tab shows them, with their translation keys. */
const KINDS = [
  { kind: 'management-level', key: 'managementLevel' },
  { kind: 'support-level', key: 'supportLevel' },
  { kind: 'programme', key: 'programme' },
] as const satisfies readonly { kind: ProjectLookupKind; key: string }[];

type KindKey = (typeof KINDS)[number]['key'];

interface LookupRow {
  item: ProjectLookup;
  /** The projects that use it, by name. */
  projects: Project[];
}

/**
 * The Project lists tab: the management levels, support levels and programmes a project chooses
 * from. Each entry can be added, renamed, archived (it stays on its projects but can't be chosen
 * anew) and deleted while no project uses it. The API enforces the same rules.
 */
@Component({
  selector: 'app-lookup-lists-section',
  imports: [Modal],
  templateUrl: './lookup-lists-section.html',
})
export class LookupListsSection {
  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  /** One card per list: its entries (active first, then A to Z) and the projects using each. */
  protected readonly lists = computed(() => {
    const projects = [...this.store.projects()].sort((a, b) => a.name.localeCompare(b.name));
    return KINDS.map(({ kind, key }) => ({
      kind,
      key,
      title: this.t(`masterData.lookups.kinds.${key}`),
      add: this.t(`masterData.lookups.addTo.${key}`),
      rows: [...this.store.lookups(kind)]
        .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
        .map<LookupRow>((item) => ({
          item,
          projects: projects.filter((project) => uses(project, item)),
        })),
    }));
  });

  // The add / edit dialog
  /** The list being added to. */
  protected readonly kind = signal<ProjectLookupKind>('management-level');
  private readonly kindKey = computed<KindKey>(
    () => KINDS.find((entry) => entry.kind === this.kind())?.key ?? 'managementLevel',
  );
  /** The entry being edited; null while adding. */
  protected readonly editing = signal<LookupRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the lists. */
  protected readonly message = signal<string | null>(null);
  protected readonly nameLimit = NAME_LIMIT;
  private readonly checks = new Checks(this.i18n);
  /** The name's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({ name: this.checks.text(this.name(), NAME_LIMIT) })),
  );
  /** After "Save & add another": what was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('lookupName');

  /** The dialog's heading: "Add support level", or "Edit entry". */
  protected readonly heading = computed(() =>
    this.editing()
      ? this.t('masterData.lookups.editTitle')
      : this.t(`masterData.lookups.addTo.${this.kindKey()}`),
  );

  /** "3 projects" */
  protected usage(row: LookupRow): string {
    return this.i18n.plural('masterData.projectCount', row.projects.length);
  }

  protected inUse(row: LookupRow): boolean {
    return row.projects.length > 0;
  }

  protected startAdding(kind: ProjectLookupKind): void {
    this.kind.set(kind);
    this.open(null);
  }

  protected startEditing(row: LookupRow): void {
    this.kind.set(row.item.kind);
    this.open(row);
  }

  /** Saves it. `addAnother` (only while adding) keeps the form open, emptied for the next one. */
  protected save(addAnother = false): Promise<void> {
    const row = this.editing();
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    return this.run(async () => {
      if (row) {
        const item = await this.store.updateProjectLookup(row.item.id, {
          name: this.name(),
          active: !this.archived(),
        });
        this.message.set(this.t('masterData.saved', { name: item.name }));
      } else {
        const item = await this.store.createProjectLookup({ kind: this.kind(), name: this.name() });
        this.message.set(this.t('masterData.lookups.added', { name: item.name }));
        if (addAnother) {
          this.name.set('');
          this.check.reset();
          this.addedNext.set(this.t('validation.addedNext', { name: item.name }));
          setTimeout(() => this.nameBox()?.nativeElement.focus());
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
      await this.store.deleteProjectLookup(row.item.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.item.name }));
    });
  }

  private open(row: LookupRow | null): void {
    this.editing.set(row);
    this.name.set(row?.item.name ?? '');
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
      const pinned = this.check.refuseFrom(error, LOOKUP_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}

/** Whether the project chose this entry. */
function uses(project: Project, item: ProjectLookup): boolean {
  return (
    project.managementLevelId === item.id ||
    project.supportLevelId === item.id ||
    project.programmeIds.includes(item.id)
  );
}
