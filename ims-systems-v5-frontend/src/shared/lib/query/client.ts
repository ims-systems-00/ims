import { MutationCache, QueryClient } from "@tanstack/react-query";
import { createLiveRefresher, shouldRefreshLiveQueries } from "./live-keys";
import { isRetryableError } from "../http/errors";

/** Retries for a failed read: only errors that may clear (R12). */
export const MAX_QUERY_RETRIES = 3;

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_QUERY_RETRIES && isRetryableError(error);
}

/** 1 s, 2 s, 4 s, capped at 8 s. */
export function queryRetryDelay(attemptIndex: number): number {
  return Math.min(1000 * 2 ** attemptIndex, 8000);
}

export function createQueryClient(): QueryClient {
  // Every successful save refreshes the brief, sidebar, rating, dashboard and
  // notifications, not just the module's own lists (L6 / L21).
  const holder: { client?: QueryClient } = {};
  const refreshLive = createLiveRefresher(() => holder.client!);
  const client = new QueryClient({
    mutationCache: new MutationCache({
      onSuccess: (_data, _variables, _context, mutation) => {
        if (shouldRefreshLiveQueries(mutation)) refreshLive();
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
        retryDelay: queryRetryDelay,
      },
    },
  });
  holder.client = client;
  return client;
}

export const queryKeys = {
  health: ["platform", "health"] as const,
};
