export const DAY_MS = 86_400_000;

/** Something due today is not overdue yet. */
export function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/** Last millisecond of the day `days` after `at`. */
export function endOfUtcDay(at: Date, days = 0): Date {
  return new Date(startOfUtcDay(at).getTime() + (days + 1) * DAY_MS - 1);
}
