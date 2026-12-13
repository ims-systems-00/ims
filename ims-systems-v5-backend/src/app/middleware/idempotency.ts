/**
 * Double-save guard (L7, release 4 Dec 2026: an MOT recorded three times,
 * planned maintenance twice).
 *
 * Opt-in: only writes that carry an `Idempotency-Key` header are guarded. The
 * web client sends the same key when the same write is repeated within the
 * window (double click, a second Save after no feedback), and a new key
 * otherwise (shared/lib/http/client.ts). Scripts and integrations that send no
 * key are untouched.
 *
 * Within the window, the same key from the same user in the same
 * organisation to the same URL is not run again: the client gets the first
 * response (waiting for it if it is still running). Only successful JSON
 * responses are replayed, and a failure frees the key so the user can retry.
 *
 * Skipped: anonymous requests and the paths in SKIP_PREFIXES.
 *
 * In memory, so per API instance. Back it with Redis when the API runs on
 * more than one instance.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

/** Writes that are not records: replaying them would be wrong or pointless. */
const SKIP_PREFIXES = ["/auth", "/ai", "/webhooks", "/live-compliance/stream", "/security"];

export const IDEMPOTENCY_WINDOW_MS = 30_000;
const MAX_ENTRIES = 5_000;

type Stored = { status: number; body: unknown };
type Entry = {
  at: number;
  done: Promise<Stored | null>;
};

export type IdempotencyOptions = {
  windowMs?: number;
  now?: () => number;
};

export function requestSignature(req: Request): string | null {
  const identity = req.identity;
  const organizationId = identity?.organizationId ?? "";
  const subjectId = identity?.subjectId ?? "";
  if (!subjectId) return null;
  const key = req.get("Idempotency-Key")?.trim();
  if (!key || key.length > 200) return null;
  return `${organizationId}|${subjectId}|${req.method}|${req.originalUrl}|${key}`;
}

export function idempotencyMiddleware(options: IdempotencyOptions = {}): RequestHandler {
  const windowMs = options.windowMs ?? IDEMPOTENCY_WINDOW_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();

  function prune(at: number) {
    for (const [key, entry] of entries) {
      if (at - entry.at < windowMs && entries.size <= MAX_ENTRIES) break;
      entries.delete(key);
    }
  }

  return (req: Request, res: Response, next: NextFunction) => {
    if (!WRITE_METHODS.has(req.method)) return next();
    if (SKIP_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return next();
    const signature = requestSignature(req);
    if (!signature) return next();

    const at = now();
    prune(at);
    const existing = entries.get(signature);
    if (existing && at - existing.at < windowMs) {
      void existing.done.then((stored) => {
        if (res.headersSent) return;
        if (!stored) {
          // The first attempt failed or was not replayable: run this one.
          next();
          return;
        }
        res.setHeader("Idempotent-Replay", "true");
        res.status(stored.status).json(stored.body);
      });
      return;
    }

    let settle!: (value: Stored | null) => void;
    const entry: Entry = { at, done: new Promise((resolve) => (settle = resolve)) };
    entries.set(signature, entry);

    let captured: Stored | null = null;
    const json = res.json.bind(res);
    res.json = (body?: unknown) => {
      captured = { status: res.statusCode, body };
      return json(body);
    };
    const finish = () => {
      const ok = captured !== null && res.statusCode >= 200 && res.statusCode < 300;
      if (!ok && entries.get(signature) === entry) entries.delete(signature);
      settle(ok ? captured : null);
    };
    res.on("finish", finish);
    res.on("close", () => {
      if (!res.writableFinished) finish();
    });
    next();
  };
}
