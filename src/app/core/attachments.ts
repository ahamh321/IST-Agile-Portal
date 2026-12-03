import { TEXT_LIMITS } from './limits';

/**
 * The files a task can carry, by MIME type. Only types that can't run code when opened: no HTML,
 * SVG or scripts. Images can be previewed; the rest are downloaded.
 */
export const ATTACHMENT_TYPES: Readonly<Record<string, { preview: boolean }>> = {
  'image/png': { preview: true },
  'image/jpeg': { preview: true },
  'image/gif': { preview: true },
  'image/webp': { preview: true },
  'application/pdf': { preview: false },
  'text/plain': { preview: false },
  'text/csv': { preview: false },
  'application/zip': { preview: false },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { preview: false },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { preview: false },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { preview: false },
};

/** What the file picker offers (`accept`). */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES).join(',');

/**
 * The largest file: 1 MB. The prototype keeps files in the browser's storage, which holds about
 * 5 MB in all; the backend will allow more.
 */
export const MAX_ATTACHMENT_BYTES = 1024 * 1024;

/** At most this many files on one task. */
export const MAX_ATTACHMENTS_PER_TASK = 5;

export function isAllowedAttachmentType(type: string): boolean {
  return Object.hasOwn(ATTACHMENT_TYPES, type);
}

export function canPreview(type: string): boolean {
  return ATTACHMENT_TYPES[type]?.preview ?? false;
}

/**
 * A file name that is safe to show and to save: no folders, no control or reserved characters,
 * and not too long (the extension is kept).
 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // Control characters, and the characters Windows refuses in file names.
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim() || 'file';
  if (cleaned.length <= TEXT_LIMITS.fileName) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 ? cleaned.slice(dot).slice(0, 10) : '';
  return cleaned.slice(0, TEXT_LIMITS.fileName - extension.length) + extension;
}

/**
 * The size in bytes of a `data:<type>;base64,…` URL, or null when it isn't one of `type`. The
 * declared type must match, so a file can't claim to be an image and hold something else.
 */
export function dataUrlBytes(dataUrl: string, type: string): number | null {
  const prefix = `data:${type};base64,`;
  if (!dataUrl.startsWith(prefix)) return null;
  const base64 = dataUrl.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return null;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

/** "1.2 MB", "340 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
