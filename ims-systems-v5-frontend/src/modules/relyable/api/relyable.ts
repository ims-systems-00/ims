import { apiRequest } from "@/shared/lib/http";
import type {
  RelyableDashboard,
  RelyableForecast,
  RelyableHistory,
  RelyableRefreshResult,
  RelyableScopeView,
  RelyableSnapshotAsOf,
  RelyableSyncResult,
  UpdateRelyableScopeInput,
} from "../types";

export function getRelyableScope(): Promise<RelyableScopeView> {
  return apiRequest<RelyableScopeView>("/relyable/scope");
}

/** Saving the scope recalculates required evidence and the rating. */
export function updateRelyableScope(
  body: UpdateRelyableScopeInput
): Promise<unknown> {
  return apiRequest("/relyable/scope", { method: "PUT", body });
}

export function getRelyableDashboard(): Promise<RelyableDashboard> {
  return apiRequest<RelyableDashboard>("/relyable/dashboard");
}

export function syncRelyable(): Promise<RelyableSyncResult> {
  return apiRequest<RelyableSyncResult>("/relyable/sync", { method: "POST" });
}

export function refreshRelyable(): Promise<RelyableRefreshResult> {
  return apiRequest<RelyableRefreshResult>("/relyable/refresh", {
    method: "POST",
  });
}

export function getRelyableHistory(
  from: string,
  to: string
): Promise<RelyableHistory> {
  return apiRequest<RelyableHistory>(
    `/relyable/history?${new URLSearchParams({ from, to })}`
  );
}

export function getRelyableSnapshot(
  asOf: string
): Promise<RelyableSnapshotAsOf | null> {
  return apiRequest<RelyableSnapshotAsOf | null>(
    `/relyable/snapshot?${new URLSearchParams({ asOf })}`
  );
}

export function getRelyableForecast(): Promise<RelyableForecast> {
  return apiRequest<RelyableForecast>("/relyable/forecast");
}
