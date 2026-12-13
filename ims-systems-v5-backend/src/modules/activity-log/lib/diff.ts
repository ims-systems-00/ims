import type { ActivityChange } from "../types";

/** Never written to the log: credentials, signatures, tokens. */
const SECRET = /pass|token|secret|signature(image|data)|otp|apikey|credential/i;

/** Housekeeping that changes on every save. */
const IGNORED = new Set([
  "_id",
  "__v",
  "id",
  "organizationId",
  "createdAt",
  "updatedAt",
  "createdOn",
  "updatedOn",
  "updatedBy",
  "activity",
  "history",
  "hash",
  "prevHash",
  "checksum",
]);

const MAX_CHANGES = 12;

function display(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.length === 0 ? null : `${value.length} item${value.length === 1 ? "" : "s"}`;
  if (typeof value === "object") {
    const text = JSON.stringify(value);
    return text.length > 120 ? `${text.slice(0, 117)}…` : text;
  }
  const text = String(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    return new Date(a as Date).getTime() === new Date(b as Date).getTime();
  }
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    // ObjectIds and other class instances are compared whole.
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/** Flatten one level: `currentScore.likelihood`. */
function flatten(record: Record<string, unknown>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [key, value] of Object.entries(record)) {
    if (IGNORED.has(key) || SECRET.test(key)) continue;
    if (isPlainObject(value)) {
      for (const [sub, inner] of Object.entries(value)) {
        if (SECRET.test(sub) || IGNORED.has(sub)) continue;
        out.set(`${key}.${sub}`, inner);
      }
    } else {
      out.set(key, value);
    }
  }
  return out;
}

/** Field-level changes between two versions of a record, secrets left out. */
export function diff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined
): ActivityChange[] {
  if (!before || !after) return [];
  const a = flatten(before);
  const b = flatten(after);
  const keys = new Set([...a.keys(), ...b.keys()]);
  const changes: ActivityChange[] = [];
  for (const key of keys) {
    if (same(a.get(key), b.get(key))) continue;
    changes.push({ field: key, from: display(a.get(key)), to: display(b.get(key)) });
    if (changes.length >= MAX_CHANGES) break;
  }
  return changes;
}
