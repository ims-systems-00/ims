import { cn } from "@/shared/lib/utils";
import { formatDate } from "@/shared/lib/format-date";
import { NEEDS_DATE_LABEL, scheduleState } from "@/shared/lib/schedule-state";

/** List-row date for audits and reviews, labelled with the shared rule. */
export function ScheduleDateCell({
  completed,
  date,
}: {
  completed: boolean;
  date: string | null | undefined;
}) {
  const state = scheduleState(completed, date);
  if (state === "needs-date") {
    return (
      <span className="font-medium text-warning-foreground">{NEEDS_DATE_LABEL}</span>
    );
  }
  return (
    <span
      className={cn(state === "overdue" && "font-medium text-destructive")}
      title={state === "overdue" ? "Overdue" : undefined}
    >
      {formatDate(date)}
    </span>
  );
}
