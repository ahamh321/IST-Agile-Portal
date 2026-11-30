import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TranslationKey } from '../../core/i18n/translations-en';
import { Client, Product, Project } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Modal } from '../../shared/modal';

/**
 * Products (Forwarding, Shipping, Fleet…) and main clients (companies such as Eagle Trans that
 * use several products) are managed the same way: a name, archived or not.
 */
export type NamedListKind = 'product' | 'client';

interface NamedRow {
  item: Product | Client;
  /** Its projects, by name. */
  projects: Project[];
}

const TEXT = {
  product: {
    intro: 'masterData.products.intro',
    add: 'masterData.products.add',
    added: 'masterData.products.added',
    addTitle: 'masterData.products.addTitle',
    editTitle: 'masterData.products.editTitle',
    name: 'masterData.products.name',
    archivedHint: 'masterData.products.archivedHint',
    cantDelete: 'masterData.products.cantDelete',
    empty: 'masterData.products.empty',
  },
  client: {
    intro: 'masterData.clients.intro',
    add: 'masterData.clients.add',
    added: 'masterData.clients.added',
    addTitle: 'masterData.clients.addTitle',
    editTitle: 'masterData.clients.editTitle',
    name: 'masterData.clients.name',
    archivedHint: 'masterData.clients.archivedHint',
    cantDelete: 'masterData.clients.cantDelete',
    empty: 'masterData.clients.empty',
  },
} as const satisfies Record<NamedListKind, Record<string, TranslationKey>>;

/**
 * The products tab or the main clients tab: add, rename, archive (it stays on its projects but
 * new ones can't use it) and delete what nothing uses. Each row lists its projects; a main
 * client's link opens the projects tab filtered by it. The API enforces the same rules.
 */
@Component({
  selector: 'app-named-list-section',
  imports: [Modal, RouterLink],
  templateUrl: './named-list-section.html',
})
export class NamedListSection {
  readonly kind = input.required<NamedListKind>();

  private readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly text = computed(() => TEXT[this.kind()]);

  /** Active ones first, then by name. */
  protected readonly rows = computed<NamedRow[]>(() => {
    const product = this.kind() === 'product';
    const items = product ? this.store.products() : this.store.clients();
    const projects = [...this.store.projects()].sort((a, b) => a.name.localeCompare(b.name));
    return [...items]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
      .map((item) => ({
        item,
        projects: projects.filter((project) =>
          product
            ? project.productId === item.id || project.systemIds.includes(item.id)
            : project.clientId === item.id,
        ),
      }));
  });

  // The add / edit dialog
  /** The product or main client being edited; null while adding a new one. */
  protected readonly editing = signal<NamedRow | null>(null);
  protected readonly dialogOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly name = signal('');
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);

  /** "3 projects" */
  protected usage(row: NamedRow): string {
    return this.i18n.plural('masterData.projectCount', row.projects.length);
  }

  /** Projects using it keep it from being deleted (archiving is always possible). */
  protected inUse(row: NamedRow): boolean {
    return row.projects.length > 0;
  }

  protected startAdding(): void {
    this.open(null);
  }

  protected startEditing(row: NamedRow): void {
    this.open(row);
  }

  protected save(): Promise<void> {
    const row = this.editing();
    const product = this.kind() === 'product';
    return this.run(async () => {
      if (row) {
        const input = { name: this.name(), active: !this.archived() };
        const item = product
          ? await this.store.updateProduct(row.item.id, input)
          : await this.store.updateClient(row.item.id, input);
        this.message.set(this.t('masterData.saved', { name: item.name }));
      } else {
        const input = { name: this.name() };
        const item = product
          ? await this.store.createProduct(input)
          : await this.store.createClient(input);
        this.message.set(this.t(this.text().added, { name: item.name }));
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
      if (this.kind() === 'product') await this.store.deleteProduct(row.item.id);
      else await this.store.deleteClient(row.item.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.item.name }));
    });
  }

  private open(row: NamedRow | null): void {
    this.editing.set(row);
    this.name.set(row?.item.name ?? '');
    this.archived.set(row ? !row.item.active : false);
    this.error.set(null);
    this.message.set(null);
    this.dialogOpen.set(true);
  }

  private async run(command: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }
}
