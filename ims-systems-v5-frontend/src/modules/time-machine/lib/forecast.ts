import type { RelyableForecast, RelyableForecastEvent } from "@/modules/relyable";
import type { TimelineEvent } from "../types";

/** Points an event has cost by a given day. */
export function impactBy(event: RelyableForecastEvent, day: string): number {
  return event.steps.reduce((sum, s) => (s.day <= day ? sum + s.points : sum), 0);
}

export type ForecastRow = {
  id: string;
  day: string;
  title: string;
  href: string | null;
  /** Total cost by the end of the forecast; null when not rated. */
  impact: number | null;
  /** Cost by the chosen day; 0 until it is reached. */
  impactNow: number;
  hit: boolean;
};

/**
 * One record can feed two kinds of evidence (a licence is also a competency).
 * To the reader that is one event, so join those and add their points.
 */
export function mergedEvents(forecast: RelyableForecast): RelyableForecastEvent[] {
  const merged = new Map<string, RelyableForecastEvent>();
  for (const event of forecast.events) {
    // Without a link the title may be generic, so keep those apart.
    const key = event.href ? `${event.day}|${event.title}|${event.href}` : event.id;
    const same = merged.get(key);
    merged.set(
      key,
      same ? { ...same, steps: [...same.steps, ...event.steps] } : event
    );
  }
  return [...merged.values()];
}

/** Rated lapses and scheduled dates in one list, by date. */
export function forecastRows(
  forecast: RelyableForecast,
  scheduled: TimelineEvent[],
  day: string
): ForecastRow[] {
  return [
    ...mergedEvents(forecast).map((e) => ({
      id: e.id,
      day: e.day,
      title: e.title,
      href: e.href,
      impact: impactBy(e, forecast.to),
      impactNow: impactBy(e, day),
      hit: e.day <= day,
    })),
    ...scheduled.map((e) => ({
      id: e.id,
      day: e.day,
      title: e.title,
      href: e.href ?? null,
      impact: null,
      impactNow: 0,
      hit: e.day <= day,
    })),
  ].sort((a, b) => a.day.localeCompare(b.day));
}

/** What stops the drop: the costliest first, then the soonest. */
export function preventionSteps(forecast: RelyableForecast): ForecastRow[] {
  return forecastRows(forecast, [], forecast.to)
    .filter((row) => (row.impact ?? 0) > 0)
    .sort((a, b) => b.impact! - a.impact! || a.day.localeCompare(b.day));
}

/** Rated events as timeline markers. */
export function forecastMarkers(forecast: RelyableForecast): TimelineEvent[] {
  return mergedEvents(forecast).map((e) => ({
    id: e.id,
    day: e.day,
    kind: e.kind === "lapse" ? "lapse" : "rating",
    module: "relyable",
    title: e.title,
    ...(e.href ? { href: e.href } : {}),
  }));
}
