/**
 * How long people's text may be. The forms set these as `maxlength`, and the API refuses longer
 * text (`text-too-long`), so nobody can fill the storage or break the layout with huge text.
 */
export const TEXT_LIMITS = {
  title: 120,
  description: 4000,
  comment: 2000,
  /** Reasons, notes, answers and questions. */
  note: 1000,
  location: 120,
  tag: 24,
  checklistItem: 200,
  sprintName: 60,
  sprintGoal: 300,
  fileName: 120,
  search: 100,
  /** Why someone's individual permissions changed. */
  accessReason: 300,
} as const;

/** At most this many tags on a task… */
export const MAX_TAGS = 10;
/** …and this many lines on its checklist. */
export const MAX_CHECKLIST_ITEMS = 30;
/** At most this many subtasks are added in one go. */
export const MAX_SUBTASKS = 10;

/** At most this many people share one task (Task.assigneeIds): `too-many-assignees`. */
export const MAX_ASSIGNEES = 10;
/** The largest story point value (planning poker's 100 is the usual top). */
export const MAX_STORY_POINTS = 100;

/**
 * A task's tags, cleaned: trimmed, inner spaces turned into dashes, empty ones and repeats
 * (ignoring case) dropped. Returns null when one is too long or there are too many.
 */
export function cleanTags(tags: readonly string[]): string[] | null {
  const cleaned: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/\s+/g, '-');
    if (!tag) continue;
    if (tag.length > TEXT_LIMITS.tag) return null;
    if (!cleaned.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      cleaned.push(tag);
    }
  }
  return cleaned.length > MAX_TAGS ? null : cleaned;
}
