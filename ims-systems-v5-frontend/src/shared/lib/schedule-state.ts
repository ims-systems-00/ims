/**
 * Mirror of the backend rule in shared/schedule/schedule-state.ts, used by
 * audits and management reviews. Stat cards, sidebar and list filters are
 * computed server-side; this copy only labels individual rows the same way.
 */

export type ScheduleState = "completed" | "overdue" | "upcoming" | "needs-date";
export type ScheduleFilter = Exclude<ScheduleState, "completed">;

export type ScheduleStats = {
  total: number;
  scheduled: number;
  completed: number;
  upcoming: number;
  overdue: number;
  needsDate: number;
};

/** Something due today is not overdue yet. */
function startOfUtcDay(at: Date): Date {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
  );
}

export function scheduleState(
  completed: boolean,
  date: string | Date | null | undefined,
  now: Date = new Date()
): ScheduleState {
  if (completed) return "completed";
  if (!date) return "needs-date";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "needs-date";
  return parsed < startOfUtcDay(now) ? "overdue" : "upcoming";
}

export const NEEDS_DATE_LABEL = "Needs a date";
