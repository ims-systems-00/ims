import type { Mutation, QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Query roots that summarise the whole organisation: the ALICE brief and
 * clause health, the sidebar badges, the Relyable rating, the dashboard and
 * stats tiles, notifications and the compliance overview.
 *
 * Any save in any module can move these, so they are refreshed after every
 * successful mutation (L6 / L21, release 4 Dec 2026). Literal keys here, so
 * the shared layer does not import feature modules.
 */
export const LIVE_QUERY_ROOTS: readonly QueryKey[] = [
  ["live-compliance"],
  ["nav-summary"],
  ["relyable"],
  ["dashboard"],
  ["stats"],
  ["notifications"],
  ["compliance"],
];

/** Rating and dashboard roots: moved by the backend's debounced recalculations. */
export const SCORE_QUERY_ROOTS: readonly QueryKey[] = [["relyable"], ["dashboard"], ["stats"]];

/**
 * The backend recalculates clause health after ~2 s and the rating after
 * ~5 s (debounced). Refresh now, then again once those have settled, so a
 * save shows up without waiting for a poll.
 */
export const LIVE_REFRESH_FOLLOW_UP_MS = 6_000;

export type GlobalRefreshMeta = {
  /** Set on a mutation that must not refresh the organisation summaries. */
  skipGlobalRefresh?: boolean;
};

export function shouldRefreshLiveQueries(
  mutation: Pick<Mutation<unknown, unknown, unknown, unknown>, "meta">
): boolean {
  const meta = mutation.meta as GlobalRefreshMeta | undefined;
  return meta?.skipGlobalRefresh !== true;
}

export function invalidateRoots(client: QueryClient, roots: readonly QueryKey[]): void {
  for (const queryKey of roots) {
    void client.invalidateQueries({ queryKey });
  }
}

/**
 * Coalesces bursts of saves (bulk actions fire many mutations) into one
 * refresh now and one follow-up refresh.
 */
export function createLiveRefresher(
  client: () => QueryClient,
  followUpMs: number = LIVE_REFRESH_FOLLOW_UP_MS
) {
  let immediate: ReturnType<typeof setTimeout> | undefined;
  let followUp: ReturnType<typeof setTimeout> | undefined;
  return () => {
    if (!immediate) {
      immediate = setTimeout(() => {
        immediate = undefined;
        invalidateRoots(client(), LIVE_QUERY_ROOTS);
      }, 50);
    }
    if (followUp) clearTimeout(followUp);
    followUp = setTimeout(() => {
      followUp = undefined;
      invalidateRoots(client(), LIVE_QUERY_ROOTS);
    }, followUpMs);
  };
}
