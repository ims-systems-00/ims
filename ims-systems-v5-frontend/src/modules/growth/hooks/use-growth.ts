import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getGrowthOverview,
  getGrowthSettings,
  passOpportunity,
  restoreOpportunity,
  startBid,
  updateGrowthSettings,
} from "../api/growth";
import type { PassReason } from "../types";

export const growthKeys = {
  all: ["growth"] as const,
  overview: ["growth", "overview"] as const,
  settings: ["growth", "settings"] as const,
};

export function useGrowthOverviewQuery(enabled = true) {
  return useQuery({
    queryKey: growthKeys.overview,
    queryFn: getGrowthOverview,
    enabled,
    // Follow a running import; otherwise stay quiet.
    refetchInterval: (q) =>
      q.state.data?.opportunities.some((o) => o.bid?.state === "importing")
        ? 2_000
        : false,
  });
}

export function useGrowthSettingsQuery(enabled: boolean) {
  return useQuery({
    queryKey: growthKeys.settings,
    queryFn: getGrowthSettings,
    enabled,
  });
}

function useGrowthMutation<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => client.invalidateQueries({ queryKey: growthKeys.all }),
  });
}

export const useUpdateGrowthSettings = () =>
  useGrowthMutation(updateGrowthSettings);
export const usePassOpportunity = () =>
  useGrowthMutation((v: { id: string; reason: PassReason }) =>
    passOpportunity(v.id, v.reason)
  );
export const useRestoreOpportunity = () => useGrowthMutation(restoreOpportunity);

export function useStartBid() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: startBid,
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: growthKeys.all });
      await client.invalidateQueries({ queryKey: ["tender"] });
    },
  });
}
