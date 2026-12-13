import { apiBlobRequest, apiRequest } from "@/shared/lib/http/client";
import { filterQuery } from "../lib/format";
import type { ActivityFilter, ActivityPage, ActivitySummary, ActivityVerdict } from "../types";

export function listActivity(filter: ActivityFilter, before?: number, limit = 50): Promise<ActivityPage> {
  const params = filterQuery(filter);
  params.set("limit", String(limit));
  if (before) params.set("before", String(before));
  return apiRequest<ActivityPage>(`/activity-log?${params.toString()}`);
}

export function getActivitySummary(): Promise<ActivitySummary> {
  return apiRequest<ActivitySummary>("/activity-log/summary");
}

export function verifyActivityLog(): Promise<ActivityVerdict> {
  return apiRequest<ActivityVerdict>("/activity-log/verify");
}

/** Downloads the filtered log as CSV (the export is itself logged). */
export async function exportActivityCsv(filter: ActivityFilter): Promise<void> {
  const blob = await apiBlobRequest(`/activity-log/export.csv?${filterQuery(filter).toString()}`, {
    accept: "text/csv",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `activity-log-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
