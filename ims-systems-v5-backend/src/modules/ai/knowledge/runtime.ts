/**
 * Background work for ALICE document knowledge:
 * - an in-process queue (dedupe per source, concurrency 2, retries with
 *   backoff); no Redis is needed, and a missed job is caught by the sweep;
 * - debounced reconcile when records in a module change (record.changed);
 * - a nightly sweep of every organisation (catches anything missed).
 */

import type { KnowledgeIndexer, KnowledgeLogger } from "./indexer";
import type { KnowledgeAttachmentModule } from "./types";
import { KNOWLEDGE_ATTACHMENT_MODULES } from "./types";

type Job = { organizationId: string; sourceKey: string; attempt: number };

export type KnowledgeRuntimeOptions = {
  indexer: KnowledgeIndexer;
  listOrganizationIds: () => Promise<string[]>;
  logger?: KnowledgeLogger;
  concurrency?: number;
  reconcileDebounceMs?: number;
  sweepIntervalMs?: number;
  sweepInitialDelayMs?: number;
  /** Retry delays for transient failures (ms). */
  retryDelaysMs?: number[];
};

export type KnowledgeRuntime = ReturnType<typeof createKnowledgeRuntime>;

export function createKnowledgeRuntime(options: KnowledgeRuntimeOptions) {
  const {
    indexer,
    logger,
    concurrency = 2,
    reconcileDebounceMs = 30_000,
    sweepIntervalMs = 24 * 60 * 60 * 1000,
    sweepInitialDelayMs = 60_000,
    retryDelaysMs = [30_000, 120_000, 600_000],
  } = options;

  const queue: Job[] = [];
  const queued = new Set<string>();
  let running = 0;
  let stopped = false;
  const idleWaiters: Array<() => void> = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const pendingReconcile = new Map<
    string,
    { dm: boolean; modules: Set<KnowledgeAttachmentModule>; timer: ReturnType<typeof setTimeout> }
  >();

  const keyOf = (j: { organizationId: string; sourceKey: string }) =>
    `${j.organizationId}|${j.sourceKey}`;

  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    t.unref?.();
    timers.add(t);
  }

  function notifyIdle() {
    if (running === 0 && queue.length === 0) {
      while (idleWaiters.length) idleWaiters.shift()!();
    }
  }

  function pump() {
    while (!stopped && running < concurrency && queue.length) {
      const job = queue.shift()!;
      queued.delete(keyOf(job));
      running += 1;
      void indexer
        .indexSource(job.organizationId, job.sourceKey)
        .then((outcome) => {
          if (outcome.status === "failed" && job.attempt < retryDelaysMs.length) {
            later(
              () => enqueue(job.organizationId, [job.sourceKey], job.attempt + 1),
              retryDelaysMs[job.attempt]!
            );
          }
        })
        .catch((err) => {
          logger?.warn?.(
            { err, organizationId: job.organizationId, sourceKey: job.sourceKey },
            "alice.knowledge.index_failed"
          );
        })
        .finally(() => {
          running -= 1;
          pump();
          notifyIdle();
        });
    }
  }

  function enqueue(organizationId: string, sourceKeys: string[], attempt = 0) {
    if (stopped) return;
    for (const sourceKey of sourceKeys) {
      const job = { organizationId, sourceKey, attempt };
      if (queued.has(keyOf(job))) continue;
      queued.add(keyOf(job));
      queue.push(job);
    }
    pump();
  }

  async function reconcileNow(
    organizationId: string,
    scope?: { dm?: boolean; modules?: readonly KnowledgeAttachmentModule[] }
  ) {
    const result = await indexer.reconcile(organizationId, scope);
    enqueue(organizationId, result.toIndex);
    return result;
  }

  const runtime = {
    enqueue,

    /** A Document Management node changed: sync it now (no debounce). */
    documentChanged(organizationId: string, nodeId: string) {
      void indexer
        .syncDmNode(organizationId, nodeId)
        .then(({ toIndex }) => enqueue(organizationId, toIndex))
        .catch((err) =>
          logger?.warn?.({ err, organizationId, nodeId }, "alice.knowledge.sync_failed")
        );
    },

    /** Records in these modules changed: reconcile them after a quiet period. */
    scheduleReconcile(
      organizationId: string,
      scope: { dm?: boolean; modules?: readonly KnowledgeAttachmentModule[] }
    ) {
      if (stopped) return;
      const existing = pendingReconcile.get(organizationId);
      if (existing) clearTimeout(existing.timer);
      const dm = Boolean(existing?.dm || scope.dm);
      const modules = new Set([...(existing?.modules ?? []), ...(scope.modules ?? [])]);
      const timer = setTimeout(() => {
        pendingReconcile.delete(organizationId);
        void reconcileNow(organizationId, { dm, modules: [...modules] }).catch((err) =>
          logger?.warn?.({ err, organizationId }, "alice.knowledge.reconcile_failed")
        );
      }, reconcileDebounceMs);
      timer.unref?.();
      pendingReconcile.set(organizationId, { dm, modules, timer });
    },

    reconcileNow,

    /** Every organisation, everything. Used nightly and by the backfill. */
    async sweep() {
      const orgs = await options.listOrganizationIds();
      let toIndex = 0;
      for (const organizationId of orgs) {
        if (stopped) break;
        try {
          const r = await reconcileNow(organizationId, {
            dm: true,
            modules: KNOWLEDGE_ATTACHMENT_MODULES,
          });
          toIndex += r.toIndex.length;
        } catch (err) {
          logger?.warn?.({ err, organizationId }, "alice.knowledge.sweep_org_failed");
        }
      }
      logger?.info?.({ orgs: orgs.length, toIndex }, "alice.knowledge.sweep");
      return { orgs: orgs.length, toIndex };
    },

    /** Resolves when the queue is empty (scripts and tests). */
    whenIdle(): Promise<void> {
      if (running === 0 && queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },

    start() {
      stopped = false;
      later(function tick() {
        if (stopped) return;
        void (async () => {
          try {
            await runtime.sweep();
          } finally {
            later(tick, sweepIntervalMs);
          }
        })();
      }, sweepInitialDelayMs);
    },

    stop() {
      stopped = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const p of pendingReconcile.values()) clearTimeout(p.timer);
      pendingReconcile.clear();
      queue.length = 0;
      queued.clear();
    },

    stats() {
      return { queued: queue.length, running };
    },
  };
  return runtime;
}
