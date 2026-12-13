/**
 * Nightly Relyable snapshots (time machine history).
 *
 * Checks hourly; the first check of each UTC day writes one snapshot per
 * enabled organisation. The unique (organizationId, dayKey) index makes this
 * safe across restarts and instances. Each run first aggregates module
 * evidence onto the ledger (as Sync does), then scores it.
 *
 * Every check (the first ~45 s after start, then hourly) also rewrites any
 * stored rating that no longer matches a fresh scoring, so a deploy that
 * changes the scoring model, or evidence lapsing with the date, reaches the
 * stored rating without waiting for someone to save a record.
 */
import type { RelyableService } from "./relyable.service";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 45_000;

export type RelyableNightlyDeps = {
  service: Pick<RelyableService, "recordNightly" | "listEnabledOrganizationIds"> &
    Partial<Pick<RelyableService, "refreshStale">>;
  now?: () => Date;
  /** After a snapshot is written (Activity Log "system" entry, N1). */
  onWritten?: (organizationId: string, at: Date) => void;
  logger?: {
    info(obj: unknown, msg?: string): void;
    error(obj: unknown, msg?: string): void;
  };
};

export function createRelyableNightly(deps: RelyableNightlyDeps) {
  const now = deps.now ?? (() => new Date());
  let interval: ReturnType<typeof setInterval> | null = null;
  let first: ReturnType<typeof setTimeout> | null = null;
  let running = false;

  async function run(): Promise<{
    written: number;
    failed: number;
    refreshed: number;
  }> {
    let written = 0;
    let failed = 0;
    let refreshed = 0;
    for (const organizationId of await deps.service.listEnabledOrganizationIds()) {
      try {
        const at = now();
        if (await deps.service.recordNightly(organizationId, at)) {
          written += 1;
          deps.onWritten?.(organizationId, at);
        } else if (await deps.service.refreshStale?.(organizationId)) {
          refreshed += 1;
        }
      } catch (err) {
        failed += 1;
        deps.logger?.error(
          { err, organizationId },
          "Relyable nightly snapshot failed"
        );
      }
    }
    return { written, failed, refreshed };
  }

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const result = await run();
      if (result.written || result.failed || result.refreshed) {
        deps.logger?.info(result, "Relyable nightly snapshots");
      }
    } catch (err) {
      deps.logger?.error({ err }, "Relyable nightly run failed");
    } finally {
      running = false;
    }
  }

  return {
    run,
    start(): void {
      if (interval) return;
      first = setTimeout(() => void tick(), FIRST_CHECK_DELAY_MS);
      interval = setInterval(() => void tick(), CHECK_INTERVAL_MS);
    },
    stop(): void {
      if (first) clearTimeout(first);
      if (interval) clearInterval(interval);
      first = null;
      interval = null;
    },
  };
}
