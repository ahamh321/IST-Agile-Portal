import { TEXT_LIMITS } from './limits';

/** What each allowed type is: whether it previews, and the extensions its files may have. */
interface AttachmentType {
  preview: boolean;
  /** The first is used when a file's name doesn't end in one of them. */
  extensions: readonly string[];
}

/**
 * The files a task can carry, by MIME type. Only types that can't run code when opened: no HTML,
 * SVG or scripts. Images can be previewed; the rest are downloaded.
 */
export const ATTACHMENT_TYPES: Readonly<Record<string, AttachmentType>> = {
  'image/png': { preview: true, extensions: ['.png'] },
  'image/jpeg': { preview: true, extensions: ['.jpg', '.jpeg'] },
  'image/gif': { preview: true, extensions: ['.gif'] },
  'image/webp': { preview: true, extensions: ['.webp'] },
  'application/pdf': { preview: false, extensions: ['.pdf'] },
  'text/plain': { preview: false, extensions: ['.txt', '.log'] },
  'text/csv': { preview: false, extensions: ['.csv'] },
  'application/zip': { preview: false, extensions: ['.zip'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    preview: false,
    extensions: ['.docx'],
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    preview: false,
    extensions: ['.xlsx'],
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    preview: false,
    extensions: ['.pptx'],
  },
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
  return isAllowedAttachmentType(type) && ATTACHMENT_TYPES[type].preview;
}

/**
 * The name a file of `type` is saved under: safe (see safeFileName), and ending in one of the
 * type's extensions. "invoice.html" sent as text/plain is saved as "invoice.html.txt", so nobody
 * who downloads it opens it as a web page (or "tool.exe" sent as a zip as a program).
 */
export function attachmentName(name: string, type: string): string {
  const safe = safeFileName(name);
  if (!isAllowedAttachmentType(type)) return safe;
  const { extensions } = ATTACHMENT_TYPES[type];
  if (extensions.some((extension) => safe.toLowerCase().endsWith(extension))) return safe;
  return safeFileName(safe + extensions[0]);
}

/**
 * A file name that is safe to show and to save: no folders, no control or reserved characters,
 * no direction marks, and not too long (the extension is kept).
 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned =
    base
      // Control characters, and the characters Windows refuses in file names.
      .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
      // Direction marks and overrides: "invoice‮fdp.exe" would show as "invoiceexe.pdf".
      .replace(/[‎‏‪-‮⁦-⁩]/g, '')
      // Windows drops trailing dots and spaces, which would change the extension.
      .replace(/[. ]+$/, '')
      .trim() || 'file';
  if (cleaned.length <= TEXT_LIMITS.fileName) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 ? cleaned.slice(dot).slice(0, 10) : '';
  return cleaned.slice(0, TEXT_LIMITS.fileName - extension.length) + extension;
}

/**
 * The size in bytes of a `data:<type>;base64,…` URL, or null when it isn't one of `type`. This
 * checks the declared type only; contentMatchesType checks the content.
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

/** The first bytes of each binary type (its "magic number"); text types have none. */
const SIGNATURES: Readonly<Record<string, readonly (readonly (number | null)[])[]>> = {
  'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  // GIF87a, GIF89a
  'image/gif': [
    [0x47, 0x49, 0x46, 0x38, 0x37, 0x61],
    [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  ],
  // RIFF....WEBP (null: any byte)
  'image/webp': [[0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50]],
  // %PDF-
  'application/pdf': [[0x25, 0x50, 0x44, 0x46, 0x2d]],
};

/** Zip files, Word, Excel and PowerPoint files (which are zips): PK, or PK empty. */
const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
];

/**
 * Whether a `data:<type>;base64,…` URL's content really is `type`: binary files must start with
 * their type's signature, and text files can't hold binary data (NUL bytes). A file renamed to
 * look like an image, or a program sent as a PDF, is refused.
 */
export function contentMatchesType(dataUrl: string, type: string): boolean {
  let bytes: Uint8Array;
  try {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return false;
  }
  if (type === 'text/plain' || type === 'text/csv') return !bytes.includes(0);
  const signatures =
    type.startsWith('application/vnd.openxmlformats') || type === 'application/zip'
      ? ZIP_SIGNATURES
      : SIGNATURES[type];
  if (!signatures) return false;
  return signatures.some(
    (signature) =>
      bytes.length >= signature.length &&
      signature.every((byte, index) => byte === null || bytes[index] === byte),
  );
}
