/**
 * Double-save protection (L7, release 4 Dec 2026).
 *
 * Every write gets an `Idempotency-Key`. The same write (method, path and
 * body) repeated within the window reuses the first key, so the server runs
 * it once and replays the first result to the repeat (a double click, or a
 * second Save because nothing seemed to happen). Any other write gets a new
 * key. See ims-systems-v5-backend/src/app/middleware/idempotency.ts.
 */
export const IDEMPOTENCY_WINDOW_MS = 30_000;

type Recent = { body: string; key: string; at: number };

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Stable JSON: object keys sorted, so field order does not matter. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/**
 * A key is reused only when the LAST write to the same URL had the same body
 * and was within the window. So toggling on, off, on sends three keys (three
 * real changes), while Save, Save sends one.
 */
export function createIdempotencyKeys(
  windowMs: number = IDEMPOTENCY_WINDOW_MS,
  now: () => number = Date.now
) {
  const lastWrite = new Map<string, Recent>();
  return (input: { method: string; path: string; body: unknown; orgId: string | null }): string => {
    const at = now();
    for (const [target, entry] of lastWrite) {
      if (at - entry.at < windowMs) break;
      lastWrite.delete(target);
    }
    const target = `${input.orgId ?? ""}|${input.method}|${input.path}`;
    const body = stableStringify(input.body ?? null);
    const previous = lastWrite.get(target);
    if (previous && previous.body === body && at - previous.at < windowMs) return previous.key;
    const key = newKey();
    lastWrite.delete(target); // re-insert to keep the map in time order
    lastWrite.set(target, { body, key, at });
    return key;
  };
}

export const idempotencyKeyFor = createIdempotencyKeys();
