/** How close a project's target go-live date is. */
export type GoLiveUrgency = 'none' | 'past' | 'upcoming' | 'scheduled';

/** Within this many days, a go-live counts as upcoming. */
const UPCOMING_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/**
 * Classifies a target go-live date ('yyyy-mm-dd', or null when none is set) against `today`
 * ('yyyy-mm-dd'), with the number of days left (negative once it has passed).
 */
export function classifyGoLive(
  dateKey: string | null,
  today: string,
): { urgency: GoLiveUrgency; days: number | null } {
  if (!dateKey) return { urgency: 'none', days: null };
  const targetMs = new Date(`${dateKey}T00:00:00`).getTime();
  const todayMs = new Date(`${today}T00:00:00`).getTime();
  const days = Math.round((targetMs - todayMs) / MS_PER_DAY);
  if (days < 0) return { urgency: 'past', days };
  if (days <= UPCOMING_DAYS) return { urgency: 'upcoming', days };
  return { urgency: 'scheduled', days };
}
