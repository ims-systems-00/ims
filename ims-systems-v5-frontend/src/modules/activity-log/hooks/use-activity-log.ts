import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { loadPublicEnv } from "@/shared/lib/env";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { exportActivityCsv, getActivitySummary, listActivity, verifyActivityLog } from "../api/activity-log";
import type { ActivityFilter } from "../types";

export const activityLogKeys = {
  all: ["activity-log"] as const,
  list: (filter: ActivityFilter) => ["activity-log", "list", filter] as const,
  recent: (limit: number) => ["activity-log", "recent", limit] as const,
  summary: () => ["activity-log", "summary"] as const,
  verify: () => ["activity-log", "verify"] as const,
};

/** Admins only (Super Admin, Auditor): the server decides via capabilities. */
export function useCanViewActivityLog(): { allowed: boolean; canExport: boolean; isLoading: boolean } {
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  const caps = useSecurityCapabilitiesQuery();
  const permissions = caps.data?.permissions;
  return {
    allowed: permissionAllowed("activity-log:read", permissions, provider),
    canExport: permissionAllowed("activity-log:export", permissions, provider),
    isLoading: provider === "auth0-openfga" && caps.isLoading,
  };
}

export function useActivityLogQuery(filter: ActivityFilter, enabled = true) {
  return useInfiniteQuery({
    queryKey: activityLogKeys.list(filter),
    queryFn: ({ pageParam }) => listActivity(filter, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled,
  });
}

export function useRecentActivityQuery(limit: number, enabled = true) {
  return useQuery({
    queryKey: activityLogKeys.recent(limit),
    queryFn: () => listActivity({}, undefined, limit),
    enabled,
  });
}

export function useActivitySummaryQuery(enabled = true) {
  return useQuery({ queryKey: activityLogKeys.summary(), queryFn: getActivitySummary, enabled });
}

export function useActivityVerifyQuery(enabled = true) {
  return useQuery({ queryKey: activityLogKeys.verify(), queryFn: verifyActivityLog, enabled, staleTime: 60_000 });
}

export function useExportActivityMutation() {
  return useMutation({
    mutationFn: (filter: ActivityFilter) => exportActivityCsv(filter),
    // A download changes nothing on screen except the log itself.
    meta: { skipGlobalRefresh: true },
  });
}
