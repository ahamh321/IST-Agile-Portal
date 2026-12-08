import {
  MAX_ATTACHMENTS_PER_TASK,
  MAX_ATTACHMENT_BYTES,
  attachmentName,
  contentMatchesType,
  dataUrlBytes,
  isAllowedAttachmentType,
} from '../../attachments';
import { Attachment } from '../../models';
import { canRemoveAttachment } from '../../task-workflow';
import {
  AttachmentContent,
  AttachmentUpload,
  PortalApiError,
  TaskApi,
  TaskChange,
} from '../portal-api';
import { MockDatabase } from './mock-database';
import { TaskAccess } from './task-access';
import { TaskJournal } from './task-journal';

/**
 * Files on tasks. Each is checked here, not just in the file picker: an allowed type (no HTML,
 * SVG or scripts), content that really is that type's data URL, the size, and how many a task has.
 * Contents are stored apart from the task, so loading the tasks stays light.
 */
export class MockAttachments implements Pick<
  TaskApi,
  'addAttachment' | 'removeAttachment' | 'downloadAttachment'
> {
  constructor(
    private readonly db: MockDatabase,
    private readonly journal: TaskJournal,
    private readonly access: TaskAccess,
  ) {}

  async addAttachment(taskId: string, file: AttachmentUpload): Promise<TaskChange> {
    await this.db.delay();
    const { actor, task } = this.access.authorize('attach', taskId);
    if (task.attachments.length >= MAX_ATTACHMENTS_PER_TASK) {
      throw new PortalApiError('attachment-limit', { max: String(MAX_ATTACHMENTS_PER_TASK) });
    }
    if (!isAllowedAttachmentType(file.type)) throw new PortalApiError('attachment-type');
    const size = dataUrlBytes(file.dataUrl, file.type);
    if (size === null) throw new PortalApiError('attachment-type');
    if (size > MAX_ATTACHMENT_BYTES) throw new PortalApiError('attachment-too-large');
    // The content must really be the declared type (by its first bytes), not just say so.
    if (!contentMatchesType(file.dataUrl, file.type)) throw new PortalApiError('attachment-type');
    const attachment: Attachment = {
      id: this.db.newId('att'),
      // Saved with an extension of its type: "invoice.html" as text is "invoice.html.txt".
      name: attachmentName(file.name, file.type),
      type: file.type,
      size,
      uploadedById: actor.id,
      at: new Date().toISOString(),
    };
    task.attachments.push(attachment);
    this.db.data.files[attachment.id] = file.dataUrl;
    task.updatedAt = attachment.at;
    return this.journal.commit(task, [
      this.journal.entry(task, 'attachment-added', actor, { text: attachment.name }),
    ]);
  }

  async removeAttachment(taskId: string, attachmentId: string): Promise<TaskChange> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    const attachment = task.attachments.find((item) => item.id === attachmentId);
    if (!attachment) throw new PortalApiError('attachment-not-found');
    if (!canRemoveAttachment(attachment.uploadedById, actor)) {
      throw new PortalApiError('not-allowed');
    }
    task.attachments = task.attachments.filter((item) => item.id !== attachmentId);
    delete this.db.data.files[attachmentId];
    task.updatedAt = new Date().toISOString();
    return this.journal.commit(task, [
      this.journal.entry(task, 'attachment-removed', actor, { text: attachment.name }),
    ]);
  }

  async downloadAttachment(taskId: string, attachmentId: string): Promise<AttachmentContent> {
    await this.db.delay();
    const actor = this.db.actor();
    const task = this.access.requireTask(taskId, actor);
    const attachment = task.attachments.find((item) => item.id === attachmentId);
    const dataUrl = this.db.data.files[attachmentId];
    if (!attachment || !dataUrl) throw new PortalApiError('attachment-not-found');
    return { name: attachment.name, type: attachment.type, dataUrl };
  }
}
