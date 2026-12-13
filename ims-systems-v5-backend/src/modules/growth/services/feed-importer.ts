/**
 * Imports public notices once for all organisations.
 *
 * Works in day-sized windows. The watermark moves only after a whole window is
 * read, so an interrupted import repeats its window and loses nothing. A lease
 * per source keeps replicas from importing twice.
 */
import { randomUUID } from "node:crypto";
import { normaliseRelease } from "../lib/normalise";
import { FeedBackoffError, type NoticeSource } from "../ports";
import type { NoticeRepository } from "../repositories/notice.repository";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LEASE_MS = 10 * 60_000;
const BACKFILL_DAYS = 45;
/** Covers UK summer time and late edits. */
const OVERLAP_MS = 2 * HOUR;
const MAX_PAGES_PER_WINDOW = 200;
/** Rate limits asking for a short wait are waited out in the same run. */
const MAX_INLINE_WAIT_MS = 5 * 60_000;
const INLINE_RETRIES = 6;

export type FeedImporter = ReturnType<typeof createFeedImporter>;

export function createFeedImporter(deps: {
  sources: NoticeSource[];
  notices: NoticeRepository;
  now?: () => Date;
  pauseMs?: number;
  /** Retries per page after a short rate limit (default 6; 0 = stop at once). */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
  logger?: { error(o: unknown, m?: string): void };
}) {
  const now = deps.now ?? (() => new Date());
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pause = () => sleep(deps.pauseMs ?? 2_000);
  const retries = deps.retries ?? INLINE_RETRIES;

  /** Waits out short rate limits (429 with Retry-After) instead of giving up for an hour. */
  async function fetchPage(
    source: NoticeSource,
    args: Parameters<NoticeSource["fetchPage"]>[0]
  ) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await source.fetchPage(args);
      } catch (e) {
        const short =
          e instanceof FeedBackoffError && e.retryAfterMs <= MAX_INLINE_WAIT_MS;
        if (!short || attempt >= retries) throw e;
        await sleep(e.retryAfterMs);
        if (!(await deps.notices.lease(source.id, owner, now(), LEASE_MS))) throw e;
      }
    }
  }
  const owner = randomUUID();

  async function importSource(source: NoticeSource): Promise<number | null> {
    const feed = await deps.notices.lease(source.id, owner, now(), LEASE_MS);
    if (!feed) return null;
    let changed = 0;
    try {
      if (feed.nextAttemptAt && feed.nextAttemptAt > now().toISOString()) {
        await deps.notices.updateFeed(source.id, owner, {}, true);
        return null;
      }
      const end = now();
      let from = new Date(
        feed.watermark
          ? Date.parse(feed.watermark) - OVERLAP_MS
          : end.getTime() - BACKFILL_DAYS * DAY
      );
      while (from < end) {
        const to = new Date(Math.min(from.getTime() + DAY, end.getTime()));
        let next: string | null = null;
        const seen = new Set<string>();
        for (let page = 0; ; page += 1) {
          if (page >= MAX_PAGES_PER_WINDOW) {
            throw new FeedBackoffError("Too many pages in one day", HOUR);
          }
          const res = await fetchPage(source, { from, to, next });
          for (const raw of res.releases) {
            const update = normaliseRelease(source.id, raw);
            if (update && (await deps.notices.apply(update))) changed += 1;
          }
          if (!(await deps.notices.lease(source.id, owner, now(), LEASE_MS))) {
            return changed; // Another replica took over.
          }
          if (!res.next || !res.releases.length) break;
          if (seen.has(res.next)) {
            throw new FeedBackoffError("Source repeated a page", HOUR);
          }
          seen.add(res.next);
          next = res.next;
          await pause();
        }
        const ok = await deps.notices.updateFeed(source.id, owner, {
          watermark: to.toISOString(),
        });
        if (!ok) return changed;
        from = to;
        if (from < end) await pause();
      }
      await deps.notices.updateFeed(
        source.id,
        owner,
        {
          lastSuccessAt: now().toISOString(),
          lastError: null,
          nextAttemptAt: null,
          imported: changed,
        },
        true
      );
      return changed;
    } catch (e) {
      const wait = e instanceof FeedBackoffError ? e.retryAfterMs : HOUR;
      deps.logger?.error({ err: e, source: source.id }, "Notice import failed");
      await deps.notices.updateFeed(
        source.id,
        owner,
        {
          lastError:
            e instanceof FeedBackoffError ? e.message : "Import failed",
          nextAttemptAt: new Date(now().getTime() + wait).toISOString(),
        },
        true
      );
      // Notices saved before the failure still count, so matching can run on them.
      return changed > 0 ? changed : null;
    }
  }

  return {
    /** One source failing does not stop the other. */
    async run(): Promise<Record<string, number | null>> {
      const out: Record<string, number | null> = {};
      for (const s of deps.sources) out[s.id] = await importSource(s);
      return out;
    },
  };
}
