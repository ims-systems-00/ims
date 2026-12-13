/**
 * Date helpers for live compliance rules. All dates are ISO `YYYY-MM-DD`
 * evaluated in UTC so results are deterministic and testable.
 */

const DAY_MS = 86_400_000;

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

export function isoDay(value: Date | string = new Date()): string {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

/** Whole days from `today` until `date` (negative when in the past). */
export function daysUntil(date: string, today: string): number {
  return dayNumber(date) - dayNumber(today);
}

export function addMonthsIso(date: string, months: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return isoDay(d);
}

export function addDaysIso(date: string, days: number): string {
  return isoDay(new Date((dayNumber(date) + days) * DAY_MS));
}

/** "29 Nov 2026" */
export function formatDay(date: string): string {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString(
    "en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
  );
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Move a weekend date to the following Monday. */
export function nextWorkday(date: string): string {
  const weekday = new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
  if (weekday === 6) return addDaysIso(date, 2);
  if (weekday === 0) return addDaysIso(date, 1);
  return date.slice(0, 10);
}

/**
 * A date to suggest for booking something (Action Centre v2): `lead` days
 * before the deadline when that is at least `min` days away, otherwise `min`
 * days from today. Always a weekday.
 */
export function suggestWorkday(
  today: string,
  deadline: string | null,
  lead = 7,
  min = 3
): string {
  const earliest = addDaysIso(today, min);
  const target = deadline ? addDaysIso(deadline, -lead) : addDaysIso(today, min + 4);
  return nextWorkday(target > earliest ? target : earliest);
}
