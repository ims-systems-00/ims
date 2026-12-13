/**
 * The numbers an action can move (N2, release 4 Dec 2026): "Open 30 → 31".
 *
 * Each module registers where its tiles' numbers come from (its stats
 * query), so the shared action runner can read them before and after a
 * save without importing feature modules. Metric keys are
 * `<module>.<measure>` and match the tiles' `data-metric` attributes.
 */
import type { QueryClient, QueryKey } from "@tanstack/react-query";

export type MetricSource = {
  queryKey: QueryKey;
  fetch: () => Promise<unknown>;
  /** The tile values in the stats payload. */
  read: (data: unknown) => Record<string, number | undefined>;
  /** Tile labels: "Open", "Mitigated". */
  labels: Record<string, string>;
};

const sources = new Map<string, MetricSource>();

export function registerMetricSource(module: string, source: MetricSource): void {
  sources.set(module, source);
}

/** Whether a rise is good, bad or neither (tile highlight colour). */
export type MetricDirection = "good" | "bad" | "neutral";

const DIRECTION: Record<string, MetricDirection> = {
  "risks.open": "bad",
  "risks.escalated": "bad",
  "risks.mitigated": "good",
  "risks.accepted": "neutral",
  "incidents.open": "bad",
  "incidents.escalated": "bad",
  "incidents.resolved": "good",
  "ofi.implemented": "good",
  "audits.completed": "good",
  "audits.overdue": "bad",
  "audits.needsDate": "bad",
  "reviews.completed": "good",
  "reviews.overdue": "bad",
  "reviews.needsDate": "bad",
};

export function metricDirection(key: string): MetricDirection {
  return DIRECTION[key] ?? "neutral";
}

export type MetricDelta = { key: string; label: string; from: number; to: number };

function split(key: string): [string, string] {
  const i = key.indexOf(".");
  return [key.slice(0, i), key.slice(i + 1)];
}

/**
 * Current values of `keys`. `fresh` refetches (after a save); otherwise the
 * cached stats are used, fetched once if nothing is cached yet.
 * Unknown modules and failed reads are left out.
 */
export async function readMetrics(
  client: QueryClient,
  keys: readonly string[],
  options: { fresh?: boolean } = {}
): Promise<Record<string, number>> {
  const modules = [...new Set(keys.map((k) => split(k)[0]))];
  const out: Record<string, number> = {};
  await Promise.all(
    modules.map(async (module) => {
      const source = sources.get(module);
      if (!source) return;
      try {
        const data = options.fresh
          ? await client.fetchQuery({ queryKey: source.queryKey, queryFn: source.fetch, staleTime: 0 })
          : (client.getQueryData(source.queryKey) ??
            (await client.fetchQuery({ queryKey: source.queryKey, queryFn: source.fetch, staleTime: 30_000 })));
        const values = source.read(data);
        for (const key of keys) {
          const [m, measure] = split(key);
          if (m !== module) continue;
          const value = values[measure];
          if (typeof value === "number") out[key] = value;
        }
      } catch {
        // No numbers is fine: the action still confirms in words.
      }
    })
  );
  return out;
}

export function metricLabel(key: string): string {
  const [module, measure] = split(key);
  return sources.get(module)?.labels[measure] ?? measure;
}

/** The metrics that moved, in the order asked for. */
export function metricDeltas(
  keys: readonly string[],
  before: Record<string, number>,
  after: Record<string, number>
): MetricDelta[] {
  return keys
    .filter((k) => typeof before[k] === "number" && typeof after[k] === "number" && before[k] !== after[k])
    .map((k) => ({ key: k, label: metricLabel(k), from: before[k]!, to: after[k]! }));
}

/** Tone of a change: a rise in a "bad" metric is bad, and so on. */
export function deltaTone(delta: Pick<MetricDelta, "key" | "from" | "to">): MetricDirection {
  const direction = metricDirection(delta.key);
  if (direction === "neutral") return "neutral";
  const up = delta.to > delta.from;
  if (direction === "good") return up ? "good" : "bad";
  return up ? "bad" : "good";
}

/** For tests. */
export function clearMetricSources(): void {
  sources.clear();
}
