import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registerMetricSource } from "@/shared/lib/metrics";
import type { RiskStats } from "../types";
import {
  acceptRisk,
  createRisk,
  deleteRisk,
  downloadRisksReport,
  escalateRisk,
  getRisk,
  getRiskStats,
  listRisks,
  markRiskReviewed,
  mitigateRisk,
  nudgeRisk,
  removeRiskAttachment,
  setRiskComplianceLinks,
  updateRisk,
} from "../api/risks";
import type {
  CreateRiskInput,
  ListRisksParams,
  SetComplianceLinksInput,
  UpdateRiskInput,
} from "../types";

export const riskKeys = {
  all: ["risks"] as const,
  lists: () => [...riskKeys.all, "list"] as const,
  list: (params: ListRisksParams) => [...riskKeys.lists(), params] as const,
  details: () => [...riskKeys.all, "detail"] as const,
  detail: (id: string) => [...riskKeys.details(), id] as const,
  stats: () => [...riskKeys.all, "stats"] as const,
};

// Starts the refetches without waiting (L20): the save resolves as soon as
// the server confirms, so panels close at once.
async function invalidateRiskQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  id?: string
) {
  void queryClient.invalidateQueries({ queryKey: riskKeys.lists() });
  void queryClient.invalidateQueries({ queryKey: riskKeys.stats() });
  // Risk reviews drive live ISO clause health (6.1 / 6.1.2).
  void queryClient.invalidateQueries({ queryKey: ["live-compliance"] });
  if (id) {
    void queryClient.invalidateQueries({ queryKey: riskKeys.detail(id) });
  }
}


// N2: the numbers on this module's tiles, for "Open 30 → 31" after an action.
registerMetricSource("risks", {
  queryKey: riskKeys.stats(),
  fetch: () => getRiskStats(),
  read: (data) => {
    const s = data as RiskStats;
    return { total: s.total, open: s.open, escalated: s.escalated, mitigated: s.mitigated, accepted: s.accepted };
  },
  labels: { total: "Total", open: "Open", escalated: "Escalated", mitigated: "Mitigated", accepted: "Accepted" },
});

export function useRisksQuery(
  params: ListRisksParams,
  options: { enabled?: boolean } = {}
) {
  return useQuery({
    queryKey: riskKeys.list(params),
    queryFn: () => listRisks(params),
    enabled: options.enabled ?? true,
  });
}

export function useRiskQuery(id: string | undefined) {
  return useQuery({
    queryKey: riskKeys.detail(id ?? ""),
    queryFn: () => getRisk(id!),
    enabled: Boolean(id),
  });
}

export function useRiskStatsQuery() {
  return useQuery({
    queryKey: riskKeys.stats(),
    queryFn: () => getRiskStats(),
  });
}

export function useCreateRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRiskInput) => createRisk(body),
    onSuccess: async () => {
      await invalidateRiskQueries(queryClient);
    },
  });
}

export function useUpdateRiskMutation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateRiskInput) => updateRisk(id, body),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, id);
      queryClient.setQueryData(riskKeys.detail(id), risk);
    },
  });
}

export function useDeleteRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRisk(id),
    onSuccess: async (_data, id) => {
      await invalidateRiskQueries(queryClient);
      queryClient.removeQueries({ queryKey: riskKeys.detail(id) });
    },
  });
}

export function useEscalateRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => escalateRisk(id),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, risk.id);
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
    },
  });
}

export function useNudgeRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => nudgeRisk(id),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, risk.id);
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
    },
  });
}

export function useMarkRiskReviewedMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => markRiskReviewed(id),
    onSuccess: async (risk) => {
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
      await invalidateRiskQueries(queryClient, risk.id);
    },
  });
}

export function useMitigateRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      mitigationText,
    }: {
      id: string;
      mitigationText: string;
    }) => mitigateRisk(id, { mitigationText }),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, risk.id);
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
    },
  });
}

export function useAcceptRiskMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      acceptanceRationale,
      decisionMaker,
    }: {
      id: string;
      acceptanceRationale: string;
      decisionMaker?: string;
    }) => acceptRisk(id, { acceptanceRationale, decisionMaker }),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, risk.id);
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
    },
  });
}

export function useRemoveRiskAttachmentMutation(riskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) =>
      removeRiskAttachment(riskId, attachmentId),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, riskId);
      queryClient.setQueryData(riskKeys.detail(riskId), risk);
    },
  });
}

export function useDownloadRisksReportMutation() {
  return useMutation({
    mutationFn: () => downloadRisksReport(),
  });
}

export function useSetRiskComplianceLinksMutation(riskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetComplianceLinksInput) =>
      setRiskComplianceLinks(riskId, body),
    onSuccess: async (risk) => {
      await invalidateRiskQueries(queryClient, riskId);
      queryClient.setQueryData(riskKeys.detail(riskId), risk);
    },
  });
}
