import {
  ModuleRows,
  type RelyableDashboard,
  type RelyableHistoryPoint,
} from "@/modules/relyable";
import { formatDay } from "../lib/timeline";

type Props = {
  point: RelyableHistoryPoint | null;
  /** Live rating; shown instead of history when no past day is selected. */
  today: RelyableDashboard | undefined;
  isPast: boolean;
  firstRecordedOn: string | null;
};

export function RatingContributionsStrip({
  point,
  today,
  isPast,
  firstRecordedOn,
}: Props) {
  if (isPast && !point) {
    return (
      <p className="text-[0.8125rem] text-muted-foreground" role="status">
        No rating recorded yet on this date.{" "}
        {firstRecordedOn
          ? `History starts ${formatDay(firstRecordedOn)}.`
          : "History starts with the first recorded rating."}
      </p>
    );
  }

  const score = isPast ? point!.score : today?.rating;
  if (score === undefined) return null;
  const band = isPast ? point!.band : today!.band;
  const modules = isPast ? point!.modules : today!.modules;
  const capReasons = isPast
    ? point!.capped
      ? point!.capReasons
      : []
    : today!.caps.filter((c) => c.limit != null).map((c) => c.reason);
  const change = isPast && today ? Math.round(today.rating - score) : 0;

  return (
    <div className="grid gap-x-6 gap-y-3 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <div>
        <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          Relyable rating
        </p>
        <p className="mt-1 flex items-baseline gap-2">
          <span className="text-3xl font-semibold tabular-nums text-foreground">
            {Math.round(score)}
          </span>
          <span className="text-sm font-semibold text-foreground">Band {band}</span>
        </p>
        <p className="text-[0.75rem] text-muted-foreground">
          {isPast
            ? `Recorded ${formatDay(point!.day)}${
                today
                  ? ` · today ${Math.round(today.rating)} (${change >= 0 ? "+" : ""}${change})`
                  : ""
              }`
            : "Today, live"}
        </p>
        {capReasons.length ? (
          <p className="mt-1 text-[0.75rem] leading-snug text-destructive">
            Capped: {capReasons.join("; ")}
          </p>
        ) : null}
      </div>
      <div>
        <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          Contributions{isPast ? " · change vs today" : ""}
        </p>
        <ModuleRows
          compact
          className="mt-1.5 grid gap-x-5 gap-y-2 sm:grid-cols-2 xl:grid-cols-4"
          modules={modules.map(({ id, points, max }) => ({ id, points, max }))}
          compareTo={isPast ? today?.modules : undefined}
        />
        {isPast && point!.contributionsEstimated ? (
          <p className="mt-1.5 text-[0.75rem] text-muted-foreground">
            Contributions estimated using your current scope.
          </p>
        ) : null}
      </div>
    </div>
  );
}
