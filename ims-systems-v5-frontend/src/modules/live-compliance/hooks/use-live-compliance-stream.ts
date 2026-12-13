import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { notify } from "@/shared/lib/toast";
import { notificationKeys } from "@/modules/notifications/hooks/use-notifications";
import { complianceKeys } from "@/modules/compliance/hooks/use-compliance";
import { createNavSummaryRefresher, navSummaryKeys } from "@/modules/nav-summary";
import { HEALTH_LABELS } from "../lib/health";
import {
  LiveStreamHttpError,
  connectLiveStream,
  setLiveStreamStatus,
  type LiveStreamEvent,
} from "../lib/live-stream";
import { getActiveOrganisationId } from "@/shared/lib/active-organisation";
import { SCORE_QUERY_ROOTS, invalidateRoots } from "@/shared/lib/query/live-keys";
import { liveComplianceKeys } from "./use-live-compliance";
import { engineKeys } from "@/modules/growth/hooks/use-engine";

const MIN_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/** Toast copy for a clause transition, or null when it is not worth a toast. */
export function transitionToast(
  event: Extract<LiveStreamEvent, { type: "clause.status.changed" }>["data"]
): { kind: "warning" | "error" | "success"; title: string; description: string } | null {
  const name = `ISO ${event.clause} ${event.title}`;
  if (event.to === "lapsed") {
    return { kind: "error", title: `${name} has lapsed`, description: event.detail };
  }
  if (event.to === "risk") {
    return { kind: "warning", title: `${name} is now ${HEALTH_LABELS.risk}`, description: event.detail };
  }
  if (event.to === "sus" && (event.from === "risk" || event.from === "lapsed")) {
    return { kind: "success", title: `${name} is back to ${HEALTH_LABELS.sus}`, description: event.detail };
  }
  return null;
}

/**
 * Keep one live-compliance stream open for the signed-in organisation.
 * Events refresh the matching queries; transitions into At risk / Lapsed
 * (and recoveries) show a toast. Reconnects with exponential backoff.
 *
 * 401/403 are retried too (L5): the shell mounts this before the token and
 * active organisation are ready, and giving up there left the feed
 * "offline" for the whole session. Only 404 (feature not deployed) stops it.
 */
export function useLiveComplianceStream(enabled: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let retryMs = MIN_RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Several transitions arrive together (one per standard): toast once per clause.
    const toasted = new Map<string, number>();

    const sidebar = createNavSummaryRefresher(queryClient);
    let connectedBefore = false;

    const refreshLive = () =>
      void queryClient.invalidateQueries({ queryKey: liveComplianceKeys.all });

    const handle = (event: LiveStreamEvent) => {
      switch (event.type) {
        case "ready":
          retryMs = MIN_RETRY_MS;
          setLiveStreamStatus("live");
          // Catch up on anything missed while disconnected.
          refreshLive();
          // The first connection follows the sidebar's own initial load.
          if (connectedBefore) {
            void queryClient.invalidateQueries({ queryKey: navSummaryKeys.all });
          }
          connectedBefore = true;
          break;
        case "module.summary.changed":
          sidebar.refresh(event.data.modules);
          invalidateRoots(queryClient, SCORE_QUERY_ROOTS);
          // Growth's sidebar items read bids from the tender module.
          if (event.data.modules.includes("tender")) {
            void queryClient.invalidateQueries({ queryKey: engineKeys.nav });
          }
          break;
        case "clause.status.changed": {
          refreshLive();
          void queryClient.invalidateQueries({ queryKey: complianceKeys.all });
          const copy = transitionToast(event.data);
          const key = `${event.data.clause}|${event.data.to}`;
          const last = toasted.get(key) ?? 0;
          if (copy && Date.now() - last > 5_000) {
            toasted.set(key, Date.now());
            const text = `${copy.title}. ${copy.description}`;
            if (copy.kind === "error") notify.error(text);
            else if (copy.kind === "warning") notify.info(text);
            else notify.success(text);
          }
          break;
        }
        case "health.updated":
        case "advice.updated":
        case "activity.created":
          refreshLive();
          break;
        case "notification.created":
          void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
          break;
        case "activity.logged":
          // Literal root: the shared stream must not import the module.
          void queryClient.invalidateQueries({ queryKey: ["activity-log"] });
          break;
        case "relyable.updated":
          invalidateRoots(queryClient, SCORE_QUERY_ROOTS);
          break;
      }
    };

    const retry = () => {
      if (controller.signal.aborted) return;
      setLiveStreamStatus("reconnecting");
      timer = setTimeout(run, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    };

    const run = async () => {
      // No organisation chosen yet (sign-in still settling): wait, don't fail.
      if (!getActiveOrganisationId()) {
        retry();
        return;
      }
      try {
        await connectLiveStream({ signal: controller.signal, onEvent: handle });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof LiveStreamHttpError && error.status === 404) {
          setLiveStreamStatus("off");
          return; // Not deployed here: polling remains.
        }
        // 401/403 and network errors: the token or org may still be settling.
      }
      retry();
    };
    void run();

    return () => {
      controller.abort();
      sidebar.stop();
      if (timer) clearTimeout(timer);
      setLiveStreamStatus("reconnecting");
    };
  }, [enabled, queryClient]);
}
