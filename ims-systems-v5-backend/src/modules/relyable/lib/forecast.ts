/**
 * Forecast: the rating on each coming day if nothing changes. Pure, no IO.
 *
 * Same scoring engine as today, never a trend or a guess:
 * - Evidence with an end date lapses on that date.
 * - Periodic evidence nobody renews decays by its half-life.
 * - Evidence read from modules keeps its current age (those records go on being
 *   read), but loses the items that fall due. A renewal already booked is
 *   filtered out before it gets here.
 *
 * Every point lost is attributed to one event, by applying changes one at a
 * time. So for any day: baseline score - that day's score = sum of steps so far.
 */
import type {
  RelyableCapFacts,
  RelyableForecastEvent,
  RelyableForecastPoint,
  RelyableScope,
  UpcomingLapse,
} from "../types";
import {
  TYPES,
  compute,
  contributions,
  evidenceLabel,
  type ScoreEvidenceItem,
  type ScoreResult,
} from "./relyable-rules";

const DAY_MS = 86_400_000;

export type ForecastItem = ScoreEvidenceItem & { source: string };

export function isModuleItem(item: ForecastItem): boolean {
  return item.source.startsWith("module:");
}

/** Public-register facts are re-read daily, so time alone never ages them. */
function staysCurrent(item: ForecastItem): boolean {
  return isModuleItem(item) || item.source === "ingest:registers";
}

function shift(value: string, days: number): string {
  const time = new Date(value).getTime();
  return Number.isNaN(time)
    ? value
    : new Date(time - days * DAY_MS).toISOString();
}

/**
 * The item as it will look `days` from now, expressed relative to today, so
 * items at different days can be scored together with a single clock.
 */
function aged(item: ForecastItem, days: number): ForecastItem {
  return {
    ...item,
    observedAt: staysCurrent(item)
      ? item.observedAt
      : shift(item.observedAt, days),
    validUntil: item.validUntil ? shift(item.validUntil, days) : item.validUntil,
  };
}

/** A module aggregate after `lost` held items lapse and `added` gaps appear. */
function withLapses(
  item: ForecastItem,
  lost: number,
  added: number
): ForecastItem {
  const total = item.payload?.total ?? 0;
  if (total <= 0) return item;
  // A fully valid aggregate may omit its count.
  const held = item.payload?.ok ?? (item.status === "valid" ? total : 0);
  const ok = Math.max(0, held - lost);
  const nextTotal = total + added;
  return {
    ...item,
    status:
      item.status === "valid" || item.status === "partial"
        ? ok >= nextTotal
          ? "valid"
          : "partial"
        : item.status,
    payload: { ...item.payload, ok, total: nextTotal },
  };
}

export function buildForecast(args: {
  scope: RelyableScope;
  facts: RelyableCapFacts;
  items: ForecastItem[];
  lapses: UpcomingLapse[];
  now: Date;
  days: number;
}): {
  baseline: RelyableForecastPoint;
  points: RelyableForecastPoint[];
  events: RelyableForecastEvent[];
} {
  const { scope, facts, now } = args;
  const todayDay = now.toISOString().slice(0, 10);
  const dayAt = (offset: number) =>
    new Date(Date.parse(`${todayDay}T00:00:00Z`) + offset * DAY_MS)
      .toISOString()
      .slice(0, 10);

  const original = new Map<string, ForecastItem[]>();
  for (const item of args.items) {
    original.set(item.type, [...(original.get(item.type) ?? []), item]);
  }
  const state = new Map(original);
  const lost = new Map<string, number>();
  const added = new Map<string, number>();

  const score = (): ScoreResult =>
    compute({ scope, facts, items: [...state.values()].flat(), now });
  const rowScore = (result: ScoreResult, type: string) =>
    result.explain.find((row) => row.type === type)?.score ?? 0;
  const project = (type: string, offset: number) =>
    (original.get(type) ?? []).map((item) => {
      const next = aged(item, offset);
      return isModuleItem(item)
        ? withLapses(next, lost.get(type) ?? 0, added.get(type) ?? 0)
        : next;
    });
  const toPoint = (day: string, result: ScoreResult): RelyableForecastPoint => ({
    day,
    score: result.score,
    band: result.band,
    bandName: result.bandName,
    tier: result.tier,
    verifiedRatio: result.verifiedRatio,
    capped: result.score < result.raw,
    capReasons: result.caps
      .filter((c) => c.limit != null)
      .map((c) => c.reason),
    modules: contributions(result, scope).modules.map(
      ({ id, name, points, max }) => ({ id, name, points, max })
    ),
    contributionsEstimated: false,
  });

  let current = score();
  const baseline = toPoint(todayDay, current);
  const points: RelyableForecastPoint[] = [];
  const events = new Map<string, RelyableForecastEvent>();

  const timed = [...original.keys()].filter((type) => {
    const list = original.get(type)!;
    return list.some(
      (item) =>
        item.validUntil ||
        (TYPES[type]?.kind === "periodic" && !staysCurrent(item))
    );
  });

  for (let offset = 1; offset <= args.days; offset += 1) {
    const day = dayAt(offset);

    for (const lapse of args.lapses.filter((l) => l.day === day)) {
      const counter = lapse.effect === "added" ? added : lost;
      counter.set(lapse.type, (counter.get(lapse.type) ?? 0) + lapse.count);
      state.set(lapse.type, project(lapse.type, offset));
      const next = score();
      const points = current.score - next.score;
      events.set(lapse.id, {
        id: lapse.id,
        day,
        kind: "lapse",
        type: lapse.type,
        title: lapse.title,
        resource: lapse.resource,
        href: lapse.href,
        steps: points !== 0 ? [{ day, points }] : [],
      });
      current = next;
    }

    for (const type of timed) {
      const before = rowScore(current, type);
      state.set(type, project(type, offset));
      const next = score();
      const after = rowScore(next, type);
      const points = current.score - next.score;
      current = next;
      const lapsed = before > 0 && after === 0;
      if (points === 0 && after >= before) continue;

      const ending = original.get(type)!.some((item) => item.validUntil);
      const kind = ending && lapsed ? "lapse" : "decay";
      const id = kind === "lapse" ? `lapse:${type}` : `decay:${type}`;
      const event = events.get(id) ?? {
        id,
        day,
        kind,
        type,
        title:
          kind === "lapse"
            ? `${evidenceLabel(type)} lapses`
            : `${evidenceLabel(type)}: evidence goes out of date`,
        resource: null,
        href: null,
        steps: [],
      };
      if (points !== 0) event.steps.push({ day, points });
      events.set(id, event);
    }

    points.push(toPoint(day, current));
  }

  return {
    baseline,
    points,
    events: [...events.values()].sort(
      (a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id)
    ),
  };
}
