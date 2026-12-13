import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useGrowthNav } from "@/modules/growth/hooks/use-engine";
import { useGrowthCan } from "@/modules/growth/hooks/use-growth-can";
import { fmtD, gbp } from "@/modules/growth/lib/engine-format";
import { useNotificationBadge } from "@/modules/notifications";
import { useRelyableDashboardQuery } from "@/modules/relyable";
import { getActiveOrganisationId } from "@/shared/lib/active-organisation";
import { getNavSummary } from "../api/nav-summary";
import { markChanged } from "../lib/changed-store";
import { statusFromLines } from "../lib/lines";
import { badgeValue, sameStatus } from "../lib/status";
import { navSummaryKeys } from "../lib/refresh";
import type { NavStatus } from "../types";

/** Catches changes no event announces (background jobs, date rollovers). */
const FALLBACK_REFETCH_MS = 5 * 60_000;

export function useNavSummaryQuery() {
  return useQuery({
    queryKey: navSummaryKeys.org(getActiveOrganisationId()),
    queryFn: () => getNavSummary(),
    staleTime: 60_000,
    refetchInterval: FALLBACK_REFETCH_MS,
  });
}

/** Live status by top-level nav id. Items without data are simply absent. */
export function useNavStatuses(): Record<string, NavStatus> {
  const summary = useNavSummaryQuery().data;
  // Same queries as the navbar chip and bell, so the numbers always agree.
  const relyable = useRelyableDashboardQuery().data;
  // Same request as the drawer list (L26).
  const unsent = useNotificationBadge().count;
  const growth = useGrowthNav(useGrowthCan()("growth:read")).data;

  const statuses = useMemo(() => {
    const statuses: Record<string, NavStatus> = {};
    for (const { id, ...status } of summary?.items ?? []) statuses[id] = status;
    if (relyable) {
      const rating = Math.round(relyable.rating);
      statuses.dashboard = {
        sub: `Rating ${rating} · ${relyable.bandName}`,
        health: Math.max(0, Math.min(100, Math.floor(rating / 10))),
      };
    }
    if (unsent > 0) {
      statuses.notifications = {
        sub: `${unsent} new`,
        badge: { kind: "count", value: unsent, tone: "warn" },
      };
    }
    if (growth) {
      const { won, tenders, questionnaires, trust } = growth;
      statuses["growth-won"] = statusFromLines(
        [
          ["renewingSoon", "soon", won.renewingSoon, "contract ending in 90 days", "contracts ending in 90 days"],
          ["wonThisYear", "info", won.count, "won this year"],
        ],
        { calm: won.count ? `${gbp(won.totalValue)} won this year` : "Record the work you’ve won" }
      );
      statuses["growth-tenders"] = statusFromLines(
        [
          ["dueNow", "bad", tenders.dueNow, "tender due today or late", "tenders due today or late"],
          ["dueSoon", "soon", tenders.dueSoon, "tender due in 7 days", "tenders due in 7 days"],
          ["open", "info", tenders.open, "open"],
        ],
        {
          calm: tenders.next
            ? `${tenders.open} open · next due ${fmtD(tenders.next.due)}`
            : tenders.open
              ? `${tenders.open} open`
              : "No open tenders",
        }
      );
      statuses["growth-questionnaires"] = statusFromLines(
        [
          ["dueNow", "bad", questionnaires.dueNow, "due today or late"],
          ["dueSoon", "soon", questionnaires.dueSoon, "due in 7 days"],
          ["waiting", "info", questionnaires.waiting, "waiting"],
        ],
        { calm: questionnaires.waiting ? `${questionnaires.waiting} waiting` : "None waiting" }
      );
      // An older server sends only `attention`: treat it as due soon.
      const trustSoon = trust.soon ?? (trust.late === undefined ? trust.attention : 0);
      statuses["growth-trust"] = statusFromLines(
        [
          ["late", "bad", trust.late, "document expired or past review", "documents expired or past review"],
          ["missingCore", "bad", trust.missingCore, "core document missing", "core documents missing"],
          ["soon", "soon", trustSoon, "document expiring soon", "documents expiring soon"],
        ],
        { calm: `${trust.score}% tender-ready`, health: trust.score }
      );
    }
    return statuses;
  }, [summary, relyable, unsent, growth]);

  useGrowthFlash(statuses);
  return statuses;
}

const GROWTH_IDS = ["growth-won", "growth-tenders", "growth-questionnaires", "growth-trust"];

/**
 * Growth items are built here, not by the server refresher, so flash them
 * here: only when a later read differs from an earlier one, never on load.
 */
function useGrowthFlash(statuses: Record<string, NavStatus>) {
  const before = useRef<Record<string, NavStatus> | null>(null);
  useEffect(() => {
    const now = Object.fromEntries(
      GROWTH_IDS.filter((id) => statuses[id]).map((id) => [id, statuses[id]!])
    );
    const prev = before.current;
    before.current = Object.keys(now).length ? now : prev;
    if (!prev || !Object.keys(now).length) return;
    markChanged(
      GROWTH_IDS.filter((id) => prev[id] && now[id] && !sameStatus(prev[id], now[id])).map(
        (id) => ({ id, move: { from: badgeValue(prev[id]), to: badgeValue(now[id]) } })
      )
    );
  }, [statuses]);
}
