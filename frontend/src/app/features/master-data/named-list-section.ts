import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TranslationKey } from '../../core/i18n/translations-en';
import { Client, Product, Project } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { DetailChecks } from './detail-checks';
import { PeekCard } from '../tasks/task-peek';
import { editFromLink } from './edit-from-link';

/**
 * Products (Forwarding, Shipping, Fleet…) and main clients (companies such as Eagle Trans that
 * use several products) are managed the same way: a name, archived or not.
 */
export type NamedListKind = 'product' | 'client';

/** The longest name the form takes (its maxlength). */
const NAME_LIMIT = 80;

/** The longest address and contact name the client form takes. */
const ADDRESS_LIMIT = 300;
const CONTACT_NAME_LIMIT = 80;

/** The API's refusals that are about one field, shown under it. */
const NAME_FIELDS = {
  'name-required': 'name',
  'product-exists': 'name',
  'client-exists': 'name',
  'text-too-long': 'name',
  'client-email-invalid': 'email',
  'client-phone-invalid': 'phone',
  'client-address-required': 'address',
  'contact-name-required': 'contactName',
  'contact-phone-invalid': 'contactPhone',
  'contact-email-invalid': 'contactEmail',
  'joined-on-invalid': 'joinedOn',
} as const;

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
  imports: [Modal, PeekCard, RouterLink],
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
  // A main client's contact details (products have only a name).
  protected readonly email = signal('');
  protected readonly phone = signal('');
  protected readonly address = signal('');
  protected readonly contactName = signal('');
  protected readonly contactPhone = signal('');
  protected readonly contactEmail = signal('');
  protected readonly joinedOn = signal('');
  protected readonly addressLimit = ADDRESS_LIMIT;
  protected readonly contactNameLimit = CONTACT_NAME_LIMIT;
  protected readonly isClient = computed(() => this.kind() === 'client');
  protected readonly archived = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the last change did, shown above the list. */
  protected readonly message = signal<string | null>(null);
  protected readonly nameLimit = NAME_LIMIT;
  private readonly checks = new Checks(this.i18n);
  private readonly details = new DetailChecks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => {
      const client = this.isClient();
      return {
        name: this.checks.text(this.name(), NAME_LIMIT),
        email: client ? this.checks.email(this.email()) : null,
        phone: client ? this.details.phone(this.phone()) : null,
        address: client ? this.checks.text(this.address(), ADDRESS_LIMIT) : null,
        contactName: client ? this.checks.text(this.contactName(), CONTACT_NAME_LIMIT) : null,
        contactPhone: client ? this.details.phone(this.contactPhone()) : null,
        contactEmail: client ? this.checks.email(this.contactEmail()) : null,
        joinedOn: client ? this.details.pastDay(this.joinedOn()) : null,
      };
    }),
  );
  /** After "Save & add another": what was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('itemName');

  /** "3 projects" */
  protected usage(row: NamedRow): string {
    return this.i18n.plural('masterData.projectCount', row.projects.length);
  }

  /** A main client's person in charge, for its row. */
  protected contact(item: Product | Client): Client | null {
    return 'contactName' in item && item.contactName ? item : null;
  }

  /** Projects using it keep it from being deleted (archiving is always possible). */
  protected inUse(row: NamedRow): boolean {
    return row.projects.length > 0;
  }

  protected startAdding(): void {
    this.open(null);
  }

  /** The Edit button on an item's own page opens its form here (`?edit=<id>`). */
  private readonly linkedEdit = editFromLink(
    () => this.rows(),
    (row) => row.item.id,
    (row) => this.startEditing(row),
  );

  protected startEditing(row: NamedRow): void {
    this.open(row);
  }

  /** Saves it. `addAnother` (only while adding) keeps the form open, emptied for the next one. */
  protected save(addAnother = false): Promise<void> {
    const row = this.editing();
    const product = this.kind() === 'product';
    this.addedNext.set(null);
    if (!this.check.submit()) return Promise.resolve();
    return this.run(async () => {
      if (row) {
        const input = { name: this.name(), active: !this.archived() };
        const item = product
          ? await this.store.updateProduct(row.item.id, input)
          : await this.store.updateClient(row.item.id, { ...this.clientDetails(), ...input });
        this.message.set(this.t('masterData.saved', { name: item.name }));
      } else {
        const input = { name: this.name() };
        const item = product
          ? await this.store.createProduct(input)
          : await this.store.createClient({ ...this.clientDetails(), ...input });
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
      if (this.kind() === 'product') await this.store.deleteProduct(row.item.id);
      else await this.store.deleteClient(row.item.id);
      this.deleteOpen.set(false);
      this.message.set(this.t('masterData.deleted', { name: row.item.name }));
    });
  }

  /** The client form's contact details, as the API takes them. */
  private clientDetails() {
    return {
      email: this.email().trim(),
      phone: this.phone().trim(),
      address: this.address().trim(),
      contactName: this.contactName().trim(),
      contactPhone: this.contactPhone().trim(),
      contactEmail: this.contactEmail().trim(),
      joinedOn: this.joinedOn() || null,
    };
  }

  /** Puts a main client's details (or blanks) into the form. */
  private fillDetails(client: Client | null): void {
    this.email.set(client?.email ?? '');
    this.phone.set(client?.phone ?? '');
    this.address.set(client?.address ?? '');
    this.contactName.set(client?.contactName ?? '');
    this.contactPhone.set(client?.contactPhone ?? '');
    this.contactEmail.set(client?.contactEmail ?? '');
    this.joinedOn.set(client?.joinedOn ?? '');
  }

  /** Empties the form for the next one and puts the cursor in the name. */
  private startNext(addedName: string): void {
    this.fillDetails(null);
    this.name.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: addedName }));
    setTimeout(() => this.nameBox()?.nativeElement.focus());
  }

  private open(row: NamedRow | null): void {
    this.editing.set(row);
    this.name.set(row?.item.name ?? '');
    const client = row ? this.store.clients().find((item) => item.id === row.item.id) : undefined;
    this.fillDetails(client ?? null);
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
      const pinned = this.check.refuseFrom(error, NAME_FIELDS, message);
      this.error.set(pinned ? null : message);
    } finally {
      this.saving.set(false);
    }
  }
}
