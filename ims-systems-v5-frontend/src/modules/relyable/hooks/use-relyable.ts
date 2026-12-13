import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  getRelyableDashboard,
  getRelyableForecast,
  getRelyableHistory,
  getRelyableScope,
  getRelyableSnapshot,
  refreshRelyable,
  syncRelyable,
  updateRelyableScope,
} from "../api/relyable";
import type { UpdateRelyableScopeInput } from "../types";

export const relyableKeys = {
  all: ["relyable"] as const,
  dashboard: () => [...relyableKeys.all, "dashboard"] as const,
  history: (from: string, to: string) =>
    [...relyableKeys.all, "history", from, to] as const,
  forecast: () => [...relyableKeys.all, "forecast"] as const,
  scope: () => [...relyableKeys.all, "scope"] as const,
  snapshot: (asOf: string | null) =>
    [...relyableKeys.all, "snapshot", asOf] as const,
};

export function useRelyableDashboardQuery() {
  return useQuery({
    queryKey: relyableKeys.dashboard(),
    queryFn: () => getRelyableDashboard(),
    staleTime: 60_000,
  });
}

export function useRelyableHistoryQuery(
  from: string,
  to: string,
  enabled = true
) {
  return useQuery({
    queryKey: relyableKeys.history(from, to),
    queryFn: () => getRelyableHistory(from, to),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useRelyableForecastQuery(enabled = true) {
  return useQuery({
    queryKey: relyableKeys.forecast(),
    queryFn: () => getRelyableForecast(),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useRelyableSnapshotQuery(asOf: string | null) {
  return useQuery({
    queryKey: relyableKeys.snapshot(asOf),
    queryFn: () => getRelyableSnapshot(asOf!),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    enabled: asOf !== null,
  });
}

export function useSyncRelyableMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => syncRelyable(),
    onSuccess: (result) => {
      queryClient.setQueryData(relyableKeys.dashboard(), result.dashboard);
      void queryClient.invalidateQueries({ queryKey: relyableKeys.forecast() });
      void queryClient.invalidateQueries({
        queryKey: [...relyableKeys.all, "history"],
      });
      void queryClient.invalidateQueries({
        queryKey: [...relyableKeys.all, "snapshot"],
      });
    },
  });
}

/** Recompute the rating after a certificate changes. Does not refetch the dashboard. */
export function useRefreshRelyableMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => refreshRelyable(),
    onSuccess: () => {
      for (const key of ["forecast", "history", "snapshot"]) {
        void queryClient.invalidateQueries({
          queryKey: [...relyableKeys.all, key],
        });
      }
    },
  });
}

export function useRelyableScopeQuery(enabled = true) {
  return useQuery({
    queryKey: relyableKeys.scope(),
    queryFn: () => getRelyableScope(),
    staleTime: 60_000,
    enabled,
  });
}

/** Confirm or change the scope; every rating view is recalculated after. */
export function useUpdateRelyableScopeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateRelyableScopeInput) => updateRelyableScope(body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: relyableKeys.all });
    },
  });
}
