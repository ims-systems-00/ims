import { BIN_RETENTION_DAYS } from "../types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days left before a binned item can no longer be restored (0 = last day or gone). */
export function daysLeft(restorableUntil: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(restorableUntil).getTime() - now) / DAY_MS));
}

/** "12 days left to restore" for something binned at `deletedAt`. */
export function restoreWindowText(deletedAt: string, now = Date.now()): string {
  const until = new Date(deletedAt).getTime() + BIN_RETENTION_DAYS * DAY_MS;
  if (until <= now) return "No longer restorable";
  const left = daysLeft(new Date(until).toISOString(), now);
  return left <= 1 ? "Last day to restore" : `${left} days left to restore`;
}
