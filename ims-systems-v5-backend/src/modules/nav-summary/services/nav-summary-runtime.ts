/**
 * Tells open sidebars which items changed. Publishes ids only: counts follow
 * each user's list scope, so every client refetches its own.
 */
import type { EventBus } from "../../../infrastructure/events/event-bus";
import { modulesAffectedBy } from "../lib/affected-modules";
import { NAV_SUMMARY_IDS, type NavSummaryId } from "../types";

export const NAV_SUMMARY_BATCH_MS = 1_000;

export type NavSummaryRuntimeDeps = {
  bus?: EventBus;
  invalidate: (organizationId: string) => void;
  publish?: (organizationId: string, modules: NavSummaryId[]) => void;
};

export type NavSummaryRuntime = ReturnType<typeof createNavSummaryRuntime>;

export function createNavSummaryRuntime(deps: NavSummaryRuntimeDeps) {
  const pending = new Map<
    string,
    { modules: Set<NavSummaryId>; timer: ReturnType<typeof setTimeout> }
  >();
  let detach: (() => void) | null = null;

  function flush(organizationId: string): void {
    const batch = pending.get(organizationId);
    if (!batch) return;
    pending.delete(organizationId);
    deps.publish?.(
      organizationId,
      NAV_SUMMARY_IDS.filter((id) => batch.modules.has(id))
    );
  }

  /** Drop cached items now; tell clients within a second. */
  function announce(organizationId: string, modules: readonly NavSummaryId[]): void {
    deps.invalidate(organizationId);
    if (!modules.length) return;
    const batch = pending.get(organizationId);
    if (batch) {
      for (const id of modules) batch.modules.add(id);
      return; // Not restarted, so constant edits cannot starve it.
    }
    const timer = setTimeout(() => flush(organizationId), NAV_SUMMARY_BATCH_MS);
    timer.unref?.();
    pending.set(organizationId, { modules: new Set(modules), timer });
  }

  return {
    announce,

    attach(): void {
      if (detach || !deps.bus) return;
      detach = deps.bus.on("record.changed", (event) =>
        announce(event.organizationId, modulesAffectedBy(event.module))
      );
    },

    stop(): void {
      detach?.();
      detach = null;
      for (const { timer } of pending.values()) clearTimeout(timer);
      pending.clear();
    },
  };
}
