import { Component, inject, input, signal } from '@angular/core';
import {
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS_PER_TASK,
  MAX_ATTACHMENT_BYTES,
  canPreview,
  formatBytes,
  isAllowedAttachmentType,
} from '../../../core/attachments';
import { dataUrlBytes, readAsDataUrl, saveFile } from '../../../core/files';
import { I18n } from '../../../core/i18n/i18n';
import { Attachment, Task } from '../../../core/models';
import { Session } from '../../../core/session';
import { TaskStore } from '../../../core/task-store';
import { canRemoveAttachment } from '../../../core/task-workflow';
import { Modal } from '../../../shared/modal';
import { TimeAgoPipe } from '../../../shared/time-ago-pipe';

/**
 * A task's files: screenshots, PDFs and documents. Images open in a preview; other files download.
 * The file picker only offers allowed types, and the API checks the type, size and count again.
 */
@Component({
  selector: 'app-task-attachments',
  imports: [Modal, TimeAgoPipe],
  template: `
    <section class="card p-6">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {{ t('attachments.title') }}
        </h2>
        @if (canAttach() && task().attachments.length < maxFiles) {
          <label class="btn-secondary cursor-pointer px-3 py-1.5 text-xs">
            {{ saving() ? t('attachments.uploading') : t('attachments.add') }}
            <input
              #picker
              type="file"
              class="sr-only"
              [accept]="accept"
              [disabled]="saving()"
              (change)="upload(picker)"
            />
          </label>
        }
      </div>
      <p class="field-hint">
        {{ t('attachments.hint', { max: maxFiles }) }}
      </p>

      @if (task().attachments.length > 0) {
        <ul class="mt-4 divide-y divide-slate-100 dark:divide-slate-800/80">
          @for (file of task().attachments; track file.id) {
            <li class="flex items-center gap-3 py-2.5">
              <span
                class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[10px] font-semibold text-slate-600 uppercase dark:bg-slate-800 dark:text-slate-300"
                aria-hidden="true"
                >{{ extension(file.name) }}</span
              >
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate text-sm font-medium text-slate-900 dark:text-slate-100"
                  >{{ file.name }}</span
                >
                <span class="block text-xs text-slate-500 dark:text-slate-400"
                  >{{ size(file.size) }} ·
                  {{ store.userName(file.uploadedById) }}
                  · {{ file.at | timeAgo }}</span
                >
              </span>
              <button
                type="button"
                class="btn-ghost px-2 py-1 text-xs"
                [disabled]="opening() === file.id"
                (click)="open(file)"
              >
                {{ preview(file) ? t('attachments.view') : t('attachments.download') }}
              </button>
              @if (canRemove(file)) {
                <button
                  type="button"
                  class="btn-ghost px-2 py-1 text-xs text-rose-700 dark:text-rose-400"
                  [disabled]="saving()"
                  [attr.aria-label]="t('attachments.remove', { name: file.name })"
                  (click)="remove(file)"
                >
                  ✕
                </button>
              }
            </li>
          }
        </ul>
      } @else {
        <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">{{ t('attachments.empty') }}</p>
      }
      @if (error()) {
        <p class="error-text mt-2" role="alert">{{ error() }}</p>
      }
    </section>

    <app-modal
      [heading]="previewing()?.name ?? ''"
      [open]="previewing() !== null"
      (openChange)="!$event && previewing.set(null)"
    >
      @if (previewing(); as shown) {
        <img
          class="mx-auto max-h-[70vh] rounded-lg object-contain"
          [src]="shown.dataUrl"
          [alt]="shown.name"
        />
        <div class="mt-4 flex justify-end gap-3">
          <button type="button" class="btn-secondary" (click)="previewing.set(null)">
            {{ t('common.close') }}
          </button>
          <button type="button" class="btn-primary" (click)="save(shown)">
            {{ t('attachments.download') }}
          </button>
        </div>
      }
    </app-modal>
  `,
})
export class TaskAttachments {
  readonly task = input.required<Task>();
  /** Whether the user may add files (the 'attach' action). */
  readonly canAttach = input(false);

  protected readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly accept = ATTACHMENT_ACCEPT;
  protected readonly maxFiles = MAX_ATTACHMENTS_PER_TASK;

  protected readonly saving = signal(false);
  protected readonly opening = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly previewing = signal<{ name: string; type: string; dataUrl: string } | null>(
    null,
  );

  protected readonly size = formatBytes;

  protected extension(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1, dot + 5) : '·';
  }

  protected preview(file: Attachment): boolean {
    return canPreview(file.type);
  }

  protected canRemove(file: Attachment): boolean {
    const user = this.user();
    return user !== null && canRemoveAttachment(file.uploadedById, user);
  }

  /** Checks the file here first (type and size), so a wrong one is refused before it's read. */
  protected async upload(picker: HTMLInputElement): Promise<void> {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    this.error.set(null);
    if (!isAllowedAttachmentType(file.type)) {
      this.error.set(this.t('errors.attachment-type'));
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      this.error.set(this.t('errors.attachment-too-large'));
      return;
    }
    this.saving.set(true);
    try {
      const dataUrl = await readAsDataUrl(file);
      await this.store.addAttachment(this.task().id, { name: file.name, type: file.type, dataUrl });
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(file: Attachment): Promise<void> {
    if (!window.confirm(this.t('attachments.confirmRemove', { name: file.name }))) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.removeAttachment(this.task().id, file.id);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }

  /** Images open in a preview; other files are saved. */
  protected async open(file: Attachment): Promise<void> {
    this.opening.set(file.id);
    this.error.set(null);
    try {
      const content = await this.store.downloadAttachment(this.task().id, file.id);
      if (canPreview(content.type)) this.previewing.set(content);
      else this.save(content);
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.opening.set(null);
    }
  }

  protected save(content: { name: string; type: string; dataUrl: string }): void {
    saveFile(dataUrlBytes(content.dataUrl), content.name, content.type);
  }
}
