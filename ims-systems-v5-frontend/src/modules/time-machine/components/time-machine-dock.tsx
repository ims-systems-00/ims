import { useEffect, useMemo, useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import {
  useRelyableDashboardQuery,
  useRelyableForecastQuery,
  useRelyableHistoryQuery,
} from "@/modules/relyable";
import { useTimelineEventsQuery, useUpcomingEventsQuery } from "../hooks/use-time-machine";
import {
  addDays,
  clampDay,
  dayNumber,
  formatDay,
  pointAsOf,
  todayUtc,
} from "../lib/timeline";
import { useTimeMachineStore } from "../store/time-machine-store";
import {
  KIND_COLOR,
  KIND_LABEL,
  TIMELINE_KINDS,
  type TimelineEvent,
} from "../types";
import { forecastMarkers, forecastRows, preventionSteps } from "../lib/forecast";
import { EventList } from "./event-list";
import { ForecastList, PreventList } from "./forecast-list";
import { ForecastStrip } from "./forecast-strip";
import { RatingContributionsStrip } from "./rating-contributions-strip";
import { TimelineSlider } from "./timeline-slider";
import "./time-machine.css";

const RANGE_DAYS = 365;
const FORECAST_DAYS = 90;

/** Bottom window: recorded past on the left, rule-based forecast on the right. */
export default function TimeMachineDock({
  closing = false,
}: {
  closing?: boolean;
}) {
  const storeDay = useTimeMachineStore((s) => s.day ?? s.future);
  // Closing resets the store; hold the date so content does not jump on exit.
  const [committed, setCommitted] = useState(storeDay);
  if (!closing && committed !== storeDay) setCommitted(storeDay);
  const setDay = useTimeMachineStore((s) => s.setDay);
  const setFuture = useTimeMachineStore((s) => s.setFuture);
  const prevent = useTimeMachineStore((s) => s.prevent);
  const preventing = useTimeMachineStore((s) => s.preventing);
  const hiddenKinds = useTimeMachineStore((s) => s.hiddenKinds);
  const toggleKind = useTimeMachineStore((s) => s.toggleKind);
  const close = useTimeMachineStore((s) => s.close);

  // Fixed while open so a drag across midnight cannot move the scale.
  const [to] = useState(todayUtc);
  const from = addDays(to, -RANGE_DAYS);
  const end = addDays(to, FORECAST_DAYS);
  const scale = useMemo(() => ({ from, today: to, to: end }), [from, to, end]);
  // While dragging only this changes; the store (and its fetches) wait.
  const [preview, setPreview] = useState<string | null>(null);

  const history = useRelyableHistoryQuery(from, to);
  const timeline = useTimelineEventsQuery(from, to);
  const forecast = useRelyableForecastQuery();
  const upcoming = useUpcomingEventsQuery();
  const today = useRelyableDashboardQuery().data;

  const day = preview ?? committed ?? to;
  const isPast = day < to;
  const isFuture = day > to;
  const shown = (e: TimelineEvent) => !hiddenKinds.includes(e.kind);
  const events = (timeline.data?.events ?? []).filter(shown);
  const scheduled = (upcoming.data?.events ?? []).filter(shown);
  const rated = forecast.data ? forecastMarkers(forecast.data).filter(shown) : [];
  const point = forecast.data?.points.find((p) => p.day === day);
  const drops =
    point && forecast.data ? point.score < forecast.data.baseline.score : false;
  const partial = [
    ...(isFuture
      ? [...(forecast.data?.unavailable ?? []), ...(upcoming.data?.unavailable ?? [])]
      : (timeline.data?.unavailable ?? [])),
  ];
  const lastAudit = timeline.data?.events
    .filter((e) => e.module === "audits")
    .at(-1)?.day;

  function commit(next: string) {
    setPreview(null);
    const clamped = clampDay(next, from, end);
    if (clamped > to) setFuture(clamped);
    else setDay(clamped === to ? null : clamped);
  }

  useEffect(() => {
    if (closing) return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      // L returns to today, matching the top bar's shortcut for the past.
      if (
        event.key.toLowerCase() === "l" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !target?.closest?.("input, textarea, select, [contenteditable]") &&
        useTimeMachineStore.getState().future
      ) {
        setDay(null);
        return;
      }
      if (event.key !== "Escape") return;
      // Dialogs, sheets and menus on top handle their own Escape.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      close();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close, closing, setDay]);

  const ago = Math.abs(dayNumber(to) - dayNumber(day));
  const daysText = `${ago} ${ago === 1 ? "day" : "days"}`;
  const jumps = [
    { label: "1 month ago", day: addDays(to, -30) },
    { label: "Start of year", day: `${to.slice(0, 4)}-01-01` },
    ...(lastAudit ? [{ label: "Last audit", day: lastAudit }] : []),
    { label: "In 30 days", day: addDays(to, 30) },
    { label: "In 90 days", day: end },
  ];

  return (
    <div
      className="tm-shell"
      data-state={closing ? "closed" : "open"}
      inert={closing}
    >
      <div className="tm-clip">
        <section
          className="tm-dock"
          data-mode={isFuture ? "future" : isPast ? "past" : "live"}
          aria-label="Time machine"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[11rem]" aria-live="polite">
              <p className="text-base font-semibold text-foreground">
                {isFuture ? (
                  <span className="font-medium text-info">Forecast for </span>
                ) : null}
                {formatDay(day)}
              </p>
              <p className="text-[0.75rem] text-muted-foreground">
                {isFuture
                  ? `${daysText} ahead · if nothing changes`
                  : isPast
                    ? `${daysText} ago · read only`
                    : "Today · live"}
              </p>
            </div>
            {jumps.map((jump) => (
              <Button
                key={jump.label}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => commit(jump.day)}
              >
                {jump.label}
              </Button>
            ))}
            <input
              type="date"
              className="ims-field-sm h-8 rounded-md border border-border bg-surface px-2 text-[0.8125rem] text-foreground"
              aria-label="Pick a date"
              min={from}
              max={end}
              value={day}
              onChange={(e) => e.target.value && commit(e.target.value)}
            />
            <div className="ml-auto flex items-center gap-1.5">
              {isFuture && drops ? (
                <Button type="button" variant="outline" size="sm" onClick={prevent}>
                  <ShieldCheck aria-hidden />
                  Prevent this
                </Button>
              ) : null}
              {isPast || isFuture ? (
                <Button type="button" size="sm" onClick={() => commit(to)}>
                  Back to today
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close time machine"
                onClick={close}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Event types">
            {TIMELINE_KINDS.map((kind) => {
              const shown = !hiddenKinds.includes(kind);
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={shown}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[0.75rem] text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !shown && "line-through opacity-50"
                  )}
                  onClick={() => toggleKind(kind)}
                >
                  <span
                    className="tm-diamond"
                    style={{ color: KIND_COLOR[kind] }}
                    aria-hidden
                  />
                  {KIND_LABEL[kind]}
                </button>
              );
            })}
          </div>

          <TimelineSlider
            scale={scale}
            day={day}
            history={history.data}
            forecast={forecast.data}
            events={[...events, ...rated, ...scheduled]}
            onPreview={setPreview}
            onCommit={commit}
          />

          <div className="space-y-3">
            {isFuture ? (
              forecast.isLoading ? (
                <div
                  className="h-16 animate-pulse rounded-md bg-surface-muted"
                  aria-busy="true"
                  aria-label="Loading forecast"
                />
              ) : forecast.isError ? (
                <LoadError
                  text="Unable to load the forecast."
                  onRetry={() => void forecast.refetch()}
                />
              ) : forecast.data && point ? (
                <>
                  <ForecastStrip
                    forecast={forecast.data}
                    point={point}
                    liveRating={today?.rating}
                  />
                  <ForecastList rows={forecastRows(forecast.data, scheduled, day)} />
                </>
              ) : (
                <p className="text-[0.8125rem] text-muted-foreground" role="status">
                  The forecast does not reach this date yet.
                </p>
              )
            ) : (
              <>
                {preventing && !isPast && forecast.data ? (
                  <PreventList
                    steps={preventionSteps(forecast.data)}
                    drop={
                      forecast.data.baseline.score -
                      (forecast.data.points.at(-1)?.score ?? 0)
                    }
                  />
                ) : null}
                {history.isLoading ? (
                  <div
                    className="h-16 animate-pulse rounded-md bg-surface-muted"
                    aria-busy="true"
                    aria-label="Loading rating history"
                  />
                ) : history.isError ? (
                  <LoadError
                    text="Unable to load the rating history."
                    onRetry={() => void history.refetch()}
                  />
                ) : history.data ? (
                  <RatingContributionsStrip
                    point={pointAsOf(history.data, day)}
                    today={today}
                    isPast={isPast}
                    firstRecordedOn={history.data.firstRecordedOn}
                  />
                ) : null}

                {timeline.isError ? (
                  <LoadError
                    text="Unable to load events."
                    onRetry={() => void timeline.refetch()}
                  />
                ) : timeline.data ? (
                  <EventList events={events} day={day} />
                ) : null}
              </>
            )}

            {partial.length ? (
              <p className="text-[0.75rem] text-muted-foreground" role="status">
                Some modules could not be loaded: {[...new Set(partial)].join(", ")}.
              </p>
            ) : null}
            {timeline.data?.truncated ? (
              <p className="text-[0.75rem] text-muted-foreground">
                Showing the 500 most important events.
              </p>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <p className="text-[0.8125rem] text-destructive" role="alert">
      {text}{" "}
      <button type="button" className="underline" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
