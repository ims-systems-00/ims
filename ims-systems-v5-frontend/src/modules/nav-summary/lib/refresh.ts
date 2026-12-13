import type { QueryClient } from "@tanstack/react-query";
import { getActiveOrganisationId } from "@/shared/lib/active-organisation";
import { getNavSummary } from "../api/nav-summary";
import type { NavSummary } from "../types";
import { markChanged } from "./changed-store";
import { badgeValue, sameStatus } from "./status";

export const navSummaryKeys = {
  all: ["nav-summary"] as const,
  org: (organizationId: string | null) => ["nav-summary", organizationId] as const,
};

/** Spreads refetches so every open tab does not hit the API at once. */
export const MAX_JITTER_MS = 1_000;

/**
 * Refreshes only the items the server says changed. Bursts are merged, and a
 * slow older response never overwrites a newer one.
 */
export function createNavSummaryRefresher(queryClient: QueryClient) {
  const pending = new Set<string>();
  const latest = new Map<string, number>();
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run(): Promise<void> {
    timer = undefined;
    const ids = [...pending];
    pending.clear();
    const key = navSummaryKeys.org(getActiveOrganisationId());
    const query = queryClient.getQueryState(key);
    // No base to merge into, or a full read started before this change.
    if (!query?.data || query.fetchStatus === "fetching") {
      await queryClient.invalidateQueries({ queryKey: key });
      return;
    }
    const mine = ++sequence;
    for (const id of ids) latest.set(id, mine);
    let fresh: NavSummary;
    try {
      fresh = await getNavSummary(ids);
    } catch {
      return; // The fallback poll catches up.
    }
    const current = new Set(ids.filter((id) => latest.get(id) === mine));
    const old = queryClient.getQueryData<NavSummary>(key);
    if (!old || !current.size) return;

    const incoming = fresh.items.filter((item) => current.has(item.id));
    const before = new Map(old.items.map((item) => [item.id, item]));
    queryClient.setQueryData<NavSummary>(key, {
      generatedAt: fresh.generatedAt,
      items: [...old.items.filter((item) => !current.has(item.id)), ...incoming],
    });
    markChanged(
      incoming
        .filter((item) => !sameStatus(before.get(item.id), item))
        .map((item) => ({
          id: item.id,
          move: { from: badgeValue(before.get(item.id)), to: badgeValue(item) },
        }))
    );
  }

  return {
    refresh(ids: readonly string[]): void {
      for (const id of ids) pending.add(id);
      if (pending.size && !timer) {
        timer = setTimeout(() => void run(), Math.random() * MAX_JITTER_MS);
      }
    },
    stop(): void {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    },
  };
}
