import type {
  RelyableForecast,
  RelyableHistory,
  RelyableHistoryPoint,
} from "@/modules/relyable";
import type { TimelineEvent } from "../types";

const DAY_MS = 86_400_000;

/** UTC days throughout, matching how the server records history. */
export function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

export function dayFromNumber(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return dayFromNumber(dayNumber(day) + days);
}

export function clampDay(day: string, from: string, to: string): string {
  return day < from ? from : day > to ? to : day;
}

export function formatDay(day: string, style: "long" | "short" = "long"): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: style,
    ...(style === "long" ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** Position of a day along the range, 0 to 1. */
export function fractionOf(day: string, from: string, to: string): number {
  const total = dayNumber(to) - dayNumber(from);
  return total > 0 ? (dayNumber(day) - dayNumber(from)) / total : 0;
}

export function dayAtFraction(fraction: number, from: string, to: string): string {
  const total = dayNumber(to) - dayNumber(from);
  const f = Math.max(0, Math.min(1, fraction));
  return dayFromNumber(dayNumber(from) + Math.round(f * total));
}

export function monthTicks(
  from: string,
  to: string
): Array<{ day: string; label: string }> {
  const ticks: Array<{ day: string; label: string }> = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  for (;;) {
    const day = cursor.toISOString().slice(0, 10);
    if (day > to) return ticks;
    if (day >= from) {
      ticks.push({
        day,
        label: cursor.toLocaleDateString("en-GB", {
          month: "short",
          ...(cursor.getUTCMonth() === 0 ? { year: "2-digit" } : {}),
          timeZone: "UTC",
        }),
      });
    }
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
}

/** Last rating recorded on or before the day. Never interpolated. */
export function pointAsOf(
  history: RelyableHistory,
  day: string
): RelyableHistoryPoint | null {
  let found = history.baseline;
  for (const point of history.points) {
    if (point.day > day) break;
    found = point;
  }
  return found;
}

/**
 * One slider for both directions. The past and the forecast have separate
 * scales, so 90 days ahead stay readable next to a year of history.
 */
export type Scale = { from: string; today: string; to: string };

/** Where today sits along the slider. */
export const TODAY_AT = 2 / 3;

export function positionOf(day: string, scale: Scale): number {
  return day <= scale.today
    ? fractionOf(day, scale.from, scale.today) * TODAY_AT
    : TODAY_AT + fractionOf(day, scale.today, scale.to) * (1 - TODAY_AT);
}

export function dayAtPosition(position: number, scale: Scale): string {
  return position <= TODAY_AT
    ? dayAtFraction(position / TODAY_AT, scale.from, scale.today)
    : dayAtFraction(
        (position - TODAY_AT) / (1 - TODAY_AT),
        scale.today,
        scale.to
      );
}

/** Stepped SVG path in a 1000 x 100 box; empty before the first record. */
export function ratingPath(history: RelyableHistory): string {
  const x = (day: string) =>
    Math.round(fractionOf(day, history.from, history.to) * 1000);
  const y = (score: number) => Math.round(100 - score / 10);
  let path = history.baseline ? `M0 ${y(history.baseline.score)}` : "";
  for (const p of history.points) {
    path += path
      ? ` H${x(p.day)} V${y(p.score)}`
      : `M${x(p.day)} ${y(p.score)}`;
  }
  return path ? `${path} H1000` : "";
}

/** Same box and height scale as `ratingPath`, from today forward. */
export function forecastPath(forecast: RelyableForecast): string {
  return ratingPath({
    from: forecast.from,
    to: forecast.to,
    firstRecordedOn: null,
    baseline: forecast.baseline,
    points: forecast.points,
  });
}

export function groupByDay(
  events: TimelineEvent[]
): Array<{ day: string; events: TimelineEvent[] }> {
  const groups = new Map<string, TimelineEvent[]>();
  for (const event of events) {
    const group = groups.get(event.day);
    if (group) group.push(event);
    else groups.set(event.day, [event]);
  }
  return [...groups]
    .map(([day, list]) => ({ day, events: list }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** Events within `days` either side of a day, nearest first. */
export function eventsAround(
  events: TimelineEvent[],
  day: string,
  days = 45
): TimelineEvent[] {
  const distance = (e: TimelineEvent) => Math.abs(dayNumber(e.day) - dayNumber(day));
  return events
    .filter((e) => distance(e) <= days)
    .sort((a, b) => distance(a) - distance(b));
}
