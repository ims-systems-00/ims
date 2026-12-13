import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registerMetricSource } from "@/shared/lib/metrics";
import type { IncidentStats } from "../types";
import {
  createIncident,
  deleteIncident,
  downloadIncidentsReport,
  escalateIncident,
  getIncident,
  getIncidentStats,
  listIncidents,
  nudgeIncident,
  removeIncidentAttachment,
  resolveIncident,
  setIncidentComplianceLinks,
  startIncidentInvestigation,
  updateIncident,
} from "../api/incidents";
import type {
  CreateIncidentInput,
  ListIncidentsParams,
  UpdateIncidentInput,
} from "../types";

export const incidentKeys = {
  all: ["incidents"] as const,
  lists: () => [...incidentKeys.all, "list"] as const,
  list: (params: ListIncidentsParams) =>
    [...incidentKeys.lists(), params] as const,
  details: () => [...incidentKeys.all, "detail"] as const,
  detail: (id: string) => [...incidentKeys.details(), id] as const,
  stats: () => [...incidentKeys.all, "stats"] as const,
};

// Starts the refetches without waiting (L20): the save resolves as soon as
// the server confirms, so panels close at once.
async function invalidateIncidentQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  id?: string
) {
  void queryClient.invalidateQueries({ queryKey: incidentKeys.lists() });
  void queryClient.invalidateQueries({ queryKey: incidentKeys.stats() });
  // Incidents drive live ISO clause health (9.1 / 10.2 / 6.1.2).
  void queryClient.invalidateQueries({ queryKey: ["live-compliance"] });
  if (id) {
    void queryClient.invalidateQueries({ queryKey: incidentKeys.detail(id) });
  }
}


// N2: the numbers on this module's tiles, for "Open 30 → 31" after an action.
registerMetricSource("incidents", {
  queryKey: incidentKeys.stats(),
  fetch: () => getIncidentStats(),
  read: (data) => {
    const s = data as IncidentStats;
    return { total: s.total, open: s.open, escalated: s.escalated, resolved: s.resolved };
  },
  labels: { total: "Total", open: "Open", escalated: "Escalated", resolved: "Resolved" },
});

export function useIncidentsQuery(
  params: ListIncidentsParams,
  options: { enabled?: boolean } = {}
) {
  return useQuery({
    queryKey: incidentKeys.list(params),
    queryFn: () => listIncidents(params),
    enabled: options.enabled ?? true,
  });
}

export function useIncidentQuery(id: string | undefined) {
  return useQuery({
    queryKey: incidentKeys.detail(id ?? ""),
    queryFn: () => getIncident(id!),
    enabled: Boolean(id),
  });
}

export function useIncidentStatsQuery() {
  return useQuery({
    queryKey: incidentKeys.stats(),
    queryFn: () => getIncidentStats(),
  });
}

export function useCreateIncidentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateIncidentInput) => createIncident(body),
    onSuccess: async () => {
      await invalidateIncidentQueries(queryClient);
    },
  });
}

export function useUpdateIncidentMutation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateIncidentInput) => updateIncident(id, body),
    onSuccess: async (incident) => {
      await invalidateIncidentQueries(queryClient, id);
      queryClient.setQueryData(incidentKeys.detail(id), incident);
    },
  });
}

export function useDeleteIncidentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteIncident(id),
    onSuccess: async (_data, id) => {
      await invalidateIncidentQueries(queryClient);
      queryClient.removeQueries({ queryKey: incidentKeys.detail(id) });
    },
  });
}

function useIncidentLifecycleMutation(
  mutationFn: (id: string) => Promise<import("../types").Incident>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (incident) => {
      await invalidateIncidentQueries(queryClient, incident.id);
      queryClient.setQueryData(incidentKeys.detail(incident.id), incident);
    },
  });
}

export function useEscalateIncidentMutation() {
  return useIncidentLifecycleMutation(escalateIncident);
}

export function useNudgeIncidentMutation() {
  return useIncidentLifecycleMutation(nudgeIncident);
}

export function useResolveIncidentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      resolution,
    }: {
      id: string;
      resolution: string;
    }) => resolveIncident(id, { resolution }),
    onSuccess: async (incident) => {
      await invalidateIncidentQueries(queryClient, incident.id);
      queryClient.setQueryData(incidentKeys.detail(incident.id), incident);
    },
  });
}

export function useRemoveIncidentAttachmentMutation(incidentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) =>
      removeIncidentAttachment(incidentId, attachmentId),
    onSuccess: async (incident) => {
      await invalidateIncidentQueries(queryClient, incidentId);
      queryClient.setQueryData(incidentKeys.detail(incidentId), incident);
    },
  });
}

export function useSetIncidentComplianceLinksMutation(incidentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (links: Array<{ toolkitId: string; clauseIds: string[] }>) =>
      setIncidentComplianceLinks(incidentId, { links }),
    onSuccess: async (incident) => {
      await invalidateIncidentQueries(queryClient, incidentId);
      queryClient.setQueryData(incidentKeys.detail(incidentId), incident);
    },
  });
}

export function useDownloadIncidentsReportMutation() {
  return useMutation({
    mutationFn: () => downloadIncidentsReport(),
  });
}

export function useStartInvestigationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => startIncidentInvestigation(id),
    onSuccess: async (incident) => {
      queryClient.setQueryData(incidentKeys.detail(incident.id), incident);
      await invalidateIncidentQueries(queryClient, incident.id);
    },
  });
}
