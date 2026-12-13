/**
 * Background work: one import a day, then matching. Also re-matches an
 * organisation shortly after its tender or training records change.
 */
import type { EventBus } from "../../../infrastructure/events/event-bus";
import type { NoticeRepository } from "../repositories/notice.repository";
import type { OpportunityRepository } from "../repositories/opportunity.repository";
import type { FeedImporter } from "./feed-importer";
import type { GrowthService } from "./growth.service";

const CHECK_MS = 60 * 60 * 1000;
const FIRST_MS = 60_000;
const DEBOUNCE_MS = 30_000;
const IMPORT_HOUR_UTC = 4;
const RETAIN_DAYS = 180;
const WATCHED = new Set(["tender", "training"]);

export function createGrowthRuntime(deps: {
  importer: FeedImporter;
  notices: NoticeRepository;
  opportunities: OpportunityRepository;
  service: Pick<GrowthService, "matchOrganization">;
  bus?: EventBus;
  feedEnabled: boolean;
  sourceCount: number;
  now?: () => Date;
  debounceMs?: number;
  logger?: {
    info(o: unknown, m?: string): void;
    error(o: unknown, m?: string): void;
  };
}) {
  const now = deps.now ?? (() => new Date());
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let interval: ReturnType<typeof setInterval> | null = null;
  let first: ReturnType<typeof setTimeout> | null = null;
  let detach: (() => void) | null = null;
  let running = false;

  async function matchAll(useAlice: boolean): Promise<void> {
    for (const org of await deps.opportunities.enabledOrganizations()) {
      try {
        await deps.service.matchOrganization(org, { useAlice });
      } catch (err) {
        deps.logger?.error({ err, organizationId: org }, "Growth match failed");
      }
    }
  }

  async function due(): Promise<boolean> {
    const start = new Date(now());
    start.setUTCHours(IMPORT_HOUR_UTC, 0, 0, 0);
    if (start > now()) start.setUTCDate(start.getUTCDate() - 1);
    const feeds = await deps.notices.feeds();
    return (
      feeds.length < deps.sourceCount ||
      feeds.some(
        (f) => !f.lastSuccessAt || f.lastSuccessAt < start.toISOString()
      )
    );
  }

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      if (!(await due())) return;
      const result = await deps.importer.run();
      // Another replica has the lease, or both sources failed.
      if (Object.values(result).every((v) => v === null)) return;
      await matchAll(true);
      const cutoff = new Date(now().getTime() - RETAIN_DAYS * 86_400_000);
      await deps.notices.prune(
        cutoff,
        await deps.opportunities.noticeIdsInUse()
      );
      deps.logger?.info(result, "Growth notices imported");
    } catch (err) {
      deps.logger?.error({ err }, "Growth run failed");
    } finally {
      running = false;
    }
  }

  function schedule(organizationId: string): void {
    clearTimeout(timers.get(organizationId));
    const t = setTimeout(() => {
      timers.delete(organizationId);
      deps.service
        .matchOrganization(organizationId)
        .catch((err) =>
          deps.logger?.error({ err, organizationId }, "Growth match failed")
        );
    }, deps.debounceMs ?? DEBOUNCE_MS);
    t.unref?.();
    timers.set(organizationId, t);
  }

  return {
    tick,
    start(): void {
      if (interval || !deps.feedEnabled) return;
      first = setTimeout(() => void tick(), FIRST_MS);
      interval = setInterval(() => void tick(), CHECK_MS);
      detach =
        deps.bus?.on("record.changed", (e) => {
          if (WATCHED.has(e.module)) schedule(e.organizationId);
        }) ?? null;
    },
    stop(): void {
      if (first) clearTimeout(first);
      if (interval) clearInterval(interval);
      detach?.();
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      first = interval = detach = null;
    },
  };
}
