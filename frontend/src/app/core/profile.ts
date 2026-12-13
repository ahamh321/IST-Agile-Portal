import { TEXT_LIMITS } from './limits';

/** Profile pictures: small images only. */
export const PROFILE_PICTURE_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

/**
 * The largest stored picture: 150 KB. Everyone's pictures load with the data, so they're kept
 * small; the page shrinks a picture to PROFILE_PICTURE_SIZE before saving it.
 */
export const PROFILE_PICTURE_MAX_BYTES = 150 * 1024;

/** Pictures are shrunk to fit this many pixels square. */
export const PROFILE_PICTURE_SIZE = 256;

/** A phone number as people write it: digits, spaces, +, -, ( and ). */
export const PHONE = /^[+0-9 ()-]{5,30}$/;

/** The longest profile texts. */
export const PROFILE_LIMITS = {
  name: 80,
  jobTitle: 80,
  bio: TEXT_LIMITS.note / 2,
} as const;

/**
 * A job title reads like one: 2 to 80 characters with at least one letter, in any language, so
 * "123" or "???" are refused (`job-title-invalid`). The API checks the same.
 */
export function validJobTitle(title: string): boolean {
  return title.length >= 2 && title.length <= PROFILE_LIMITS.jobTitle && /\p{L}/u.test(title);
}
