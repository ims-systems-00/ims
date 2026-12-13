import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/engine";

export const engineKeys = {
  all: ["growth"] as const,
  nav: ["growth", "nav"] as const,
  trust: ["growth", "trust"] as const,
  activity: ["growth", "trust", "activity"] as const,
  passport: ["growth", "passport"] as const,
  won: ["growth", "won"] as const,
  value: ["growth", "value"] as const,
  shares: ["growth", "value", "shares"] as const,
  bids: ["growth", "bids"] as const,
  review: (id: string) => ["growth", "review", id] as const,
  setup: ["growth", "setup"] as const,
  inbox: ["growth", "inbox"] as const,
};

export const useGrowthNav = (enabled = true) =>
  useQuery({ queryKey: engineKeys.nav, queryFn: api.getGrowthNav, enabled, retry: false, staleTime: 30_000 });
/** Server features: screens hide what would not work. */
export const useGrowthSetup = () => useQuery({ queryKey: engineKeys.setup, queryFn: api.getGrowthSetup, staleTime: 60_000 });
export const useGrowthInbox = (enabled = true) => useQuery({ queryKey: engineKeys.inbox, queryFn: api.getGrowthInbox, enabled, staleTime: 5 * 60_000 });
export const useTrust = () => useQuery({ queryKey: engineKeys.trust, queryFn: api.getTrust });
export const useTrustActivity = () => useQuery({ queryKey: engineKeys.activity, queryFn: api.getTrustActivity });
export const usePassport = () => useQuery({ queryKey: engineKeys.passport, queryFn: api.getPassport });
export const useWon = () => useQuery({ queryKey: engineKeys.won, queryFn: api.getWon });
export const useValue = () => useQuery({ queryKey: engineKeys.value, queryFn: api.getValue });
export const useShares = () => useQuery({ queryKey: engineKeys.shares, queryFn: api.listShares });
export const useBids = () => useQuery({ queryKey: engineKeys.bids, queryFn: api.listBids });
export const useReview = (id: string | undefined) =>
  useQuery({ queryKey: engineKeys.review(id ?? ""), queryFn: () => api.getReview(id!), enabled: !!id });

/** Any Growth change can move numbers on other Growth screens and the sidebar. */
export function useEngineMutation<T, R>(fn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: engineKeys.all });
    },
  });
}

export function useReviewAction(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { action: string; ref?: string; text?: string }) => api.reviewAction(id, body),
    onSuccess: (data) => {
      client.setQueryData(engineKeys.review(id), data);
      void client.invalidateQueries({ queryKey: engineKeys.bids });
      void client.invalidateQueries({ queryKey: engineKeys.nav });
      void client.invalidateQueries({ queryKey: ["tender"] });
    },
  });
}
