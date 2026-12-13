/**
 * Keeps the Relyable rating current from module saves.
 *
 * A successful write under any mount prefix that feeds the rating emits
 * `evidence.added`; each one schedules an aggregate for that organisation,
 * debounced so a burst of saves costs one recompute. When it finishes,
 * `relyable.updated` is emitted so open screens refresh the rating (L6).
 */
import type { EventBus } from "../../../infrastructure/events/event-bus";
import type { RelyableService } from "./relyable.service";

/** Mount prefixes of the modules listed in MODULES (relyable-rules.ts). */
export const RELYABLE_SOURCE_MODULES: readonly string[] = [
  "document-management",
  "document-repositories",
  "document-trees",
  "training",
  "inventory",
  "assets",
  "supplier",
  "suppliers",
  "incidents",
  "audits",
  "management-reviews",
  "tender",
  // Release 4 Dec 2026 (L2): these change clause evidence too.
  "risks",
  "legal-register",
  "compliance",
  "ofi",
];

const DEBOUNCE_MS = 5_000;

export function subscribeRelyableEvidence(deps: {
  bus: EventBus;
  service: Pick<RelyableService, "aggregate">;
  logger?: { error(obj: unknown, msg?: string): void };
}): () => void {
  const sources = new Set(RELYABLE_SOURCE_MODULES);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const offChanged = deps.bus.on("record.changed", (e) => {
    if (!sources.has(e.module)) return;
    deps.bus.emit("evidence.added", {
      organizationId: e.organizationId,
      module: e.module,
      at: e.at,
    });
  });

  const offAdded = deps.bus.on("evidence.added", ({ organizationId }) => {
    clearTimeout(timers.get(organizationId));
    timers.set(
      organizationId,
      setTimeout(() => {
        timers.delete(organizationId);
        deps.service
          .aggregate(organizationId, "evidence-added")
          .then(() =>
            deps.bus.emit("relyable.updated", { organizationId, at: new Date() })
          )
          .catch((err) =>
            deps.logger?.error(
              { err, organizationId },
              "Relyable aggregate failed"
            )
          );
      }, DEBOUNCE_MS)
    );
  });

  return () => {
    offChanged();
    offAdded();
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  };
}
