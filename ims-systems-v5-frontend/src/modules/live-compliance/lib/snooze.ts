/** L30: a snooze has a reason and an end date, at most 90 days ahead. */
export const MAX_SNOOZE_DAYS = 90;

export const SNOOZE_PRESETS = [
  { label: "1 week", days: 7 },
  { label: "2 weeks", days: 14 },
  { label: "1 month", days: 30 },
] as const;

function iso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function snoozeDateIn(days: number, today: Date = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  return iso(d);
}

/** null when valid, otherwise the message to show. */
export function snoozeError(
  input: { reason: string; until: string },
  today: Date = new Date()
): string | null {
  if (input.reason.trim().length < 3) return "Say why you are snoozing this.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.until)) return "Choose when the snooze ends.";
  if (input.until < snoozeDateIn(1, today)) return "The snooze must end after today.";
  if (input.until > snoozeDateIn(MAX_SNOOZE_DAYS, today)) {
    return `A snooze can last at most ${MAX_SNOOZE_DAYS} days.`;
  }
  return null;
}
