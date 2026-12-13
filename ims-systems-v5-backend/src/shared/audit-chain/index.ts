/**
 * Hash chains for append-only logs (document audit trail, Activity Log).
 *
 * Each entry's hash covers its content plus the previous entry's hash, and
 * entries are numbered 1, 2, 3… per chain. Editing an entry changes its hash;
 * removing one leaves a gap in the numbers or a broken prevHash link; removing
 * the newest entries leaves the chain head (stored separately) pointing past
 * the end. Any of these makes verifyHashChain report "broken".
 */

import { createHash } from "node:crypto";

export const GENESIS_HASH = "0".repeat(64);

export type ChainHead = { seq: number; hash: string };

export type ChainVerdict =
  | { status: "empty"; checked: 0 }
  | { status: "intact"; checked: number }
  | { status: "broken"; checked: number; brokenAtSeq: number; reason: string };

/** Deterministic JSON: object keys sorted, Dates as ISO strings. */
export function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** How verdicts name an entry: "Event #3 is missing", "Entry #3 …". */
export type ChainNoun = { one: string; lower: string; many: string };

export const EVENT_NOUN: ChainNoun = { one: "Event", lower: "event", many: "event(s)" };

/**
 * Verify a chain. `entries` may arrive in any order; `head` is the separately
 * stored pointer to the newest entry (null when none was ever written).
 */
export function verifyHashChain<E extends { seq: number; prevHash: string; hash: string }>(
  entries: E[],
  head: ChainHead | null,
  hashOf: (entry: E) => string,
  noun: ChainNoun = EVENT_NOUN
): ChainVerdict {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  if (sorted.length === 0) {
    if (head && head.seq > 0) {
      return {
        status: "broken",
        checked: 0,
        brokenAtSeq: 1,
        reason: `All ${head.seq} ${noun.many} are missing`,
      };
    }
    return { status: "empty", checked: 0 };
  }

  let prevHash = GENESIS_HASH;
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    const expectedSeq = i + 1;
    if (entry.seq !== expectedSeq) {
      return {
        status: "broken",
        checked: i,
        brokenAtSeq: expectedSeq,
        reason: `${noun.one} #${expectedSeq} is missing`,
      };
    }
    if (entry.prevHash !== prevHash) {
      return {
        status: "broken",
        checked: i,
        brokenAtSeq: entry.seq,
        reason: `${noun.one} #${entry.seq} does not link to the ${noun.lower} before it`,
      };
    }
    if (hashOf(entry) !== entry.hash) {
      return {
        status: "broken",
        checked: i,
        brokenAtSeq: entry.seq,
        reason: `${noun.one} #${entry.seq} was altered after it was recorded`,
      };
    }
    prevHash = entry.hash;
  }

  const last = sorted[sorted.length - 1]!;
  if (head && (head.seq > last.seq || (head.seq === last.seq && head.hash !== last.hash))) {
    return {
      status: "broken",
      checked: sorted.length,
      brokenAtSeq: last.seq + 1,
      reason:
        head.seq > last.seq
          ? `The latest ${head.seq - last.seq} ${noun.many} are missing`
          : `${noun.one} #${last.seq} does not match the recorded chain head`,
    };
  }
  return { status: "intact", checked: sorted.length };
}

/** True for a Mongo duplicate-key error (a concurrent writer took the seq). */
export function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error && typeof error === "object" && (error as { code?: unknown }).code === 11000
  );
}
