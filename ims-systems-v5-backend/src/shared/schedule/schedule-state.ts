/**
 * One status rule for scheduled records (audits, management reviews).
 *
 * The sidebar summary, the page stat cards and the list filters all go
 * through this file, so they can never disagree. Records imported without a
 * date are "needs-date": never overdue, never upcoming. (Before this rule,
 * `new Date(null)` became 1970 and such records counted as overdue in the
 * sidebar while the page showed them nowhere.)
 */

export type ScheduleState = "completed" | "overdue" | "upcoming" | "needs-date";

export const SCHEDULE_FILTERS = ["upcoming", "overdue", "needs-date"] as const;
export type ScheduleFilter = (typeof SCHEDULE_FILTERS)[number];

export type ScheduleSummary = {
  completed: number;
  /** Not completed: overdue + upcoming + needsDate. */
  scheduled: number;
  overdue: number;
  upcoming: number;
  needsDate: number;
  /** Earliest upcoming date, if any. */
  next: Date | null;
};

/** Something due today is not overdue yet. */
export function startOfUtcDay(at: Date = new Date()): Date {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
  );
}

function toValidDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function scheduleState(
  record: { completed: boolean; date: unknown },
  today: Date
): ScheduleState {
  if (record.completed) return "completed";
  const date = toValidDate(record.date);
  if (!date) return "needs-date";
  return date < today ? "overdue" : "upcoming";
}

export function summarizeSchedule(
  records: Array<{ completed: boolean; date: unknown }>,
  today: Date
): ScheduleSummary {
  const summary: ScheduleSummary = {
    completed: 0,
    scheduled: 0,
    overdue: 0,
    upcoming: 0,
    needsDate: 0,
    next: null,
  };
  for (const record of records) {
    const state = scheduleState(record, today);
    if (state === "completed") {
      summary.completed += 1;
      continue;
    }
    summary.scheduled += 1;
    if (state === "overdue") summary.overdue += 1;
    else if (state === "needs-date") summary.needsDate += 1;
    else {
      summary.upcoming += 1;
      const date = toValidDate(record.date)!;
      if (!summary.next || date < summary.next) summary.next = date;
    }
  }
  return summary;
}

/**
 * Mongo filter matching one schedule state, same rule as `scheduleState`.
 * `{ field: null }` matches both null and missing; `$lt`/`$gte` on a Date
 * never match null, so the three states do not overlap.
 */
export function scheduleFilter(
  state: ScheduleFilter,
  dateField: string,
  today: Date
): Record<string, unknown> {
  const notCompleted = { "completed.status": { $ne: true } };
  if (state === "needs-date") return { ...notCompleted, [dateField]: null };
  if (state === "overdue") {
    return { ...notCompleted, [dateField]: { $lt: today } };
  }
  return { ...notCompleted, [dateField]: { $gte: today } };
}
