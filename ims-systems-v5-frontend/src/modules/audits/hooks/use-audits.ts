import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registerMetricSource } from "@/shared/lib/metrics";
import type { AuditStats } from "../types";
import {
  addEmbeddedRisk,
  addIdentification,
  addOfi,
  completeAudit,
  createAudit,
  deleteAudit,
  extractAuditReport,
  getAudit,
  getAuditStats,
  listAudits,
  removeAuditAttachment,
  removeEmbeddedRisk,
  removeIdentification,
  setFindingStatus,
  removeOfi,
  setAuditComplianceLinks,
  updateAudit,
  updateEmbeddedRisk,
  updateIdentification,
  updateOfi,
} from "../api/audits";
import type {
  CreateAuditInput,
  CreateEmbeddedRiskInput,
  CreateIdentificationInput,
  CreateOfiInput,
  ExtractReportInput,
  ListAuditsParams,
  UpdateAuditInput,
  UpdateEmbeddedRiskInput,
  UpdateIdentificationInput,
  UpdateOfiInput,
} from "../types";

export const auditKeys = {
  all: ["audits"] as const,
  lists: () => [...auditKeys.all, "list"] as const,
  list: (params: ListAuditsParams) => [...auditKeys.lists(), params] as const,
  details: () => [...auditKeys.all, "detail"] as const,
  detail: (id: string) => [...auditKeys.details(), id] as const,
  stats: (type?: string) => [...auditKeys.all, "stats", type ?? "all"] as const,
};

// Starts the refetches without waiting (L20): the save resolves as soon as
// the server confirms, so panels close at once.
async function invalidateAuditQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  id?: string
) {
  void queryClient.invalidateQueries({ queryKey: auditKeys.lists() });
  void queryClient.invalidateQueries({ queryKey: [...auditKeys.all, "stats"] });
  // Audits and findings drive live ISO clause health (9.2 / 10.2).
  void queryClient.invalidateQueries({ queryKey: ["live-compliance"] });
  if (id) {
    void queryClient.invalidateQueries({ queryKey: auditKeys.detail(id) });
  }
}


// N2: the numbers on this module's tiles, for "Open 30 → 31" after an action.
registerMetricSource("audits", {
  queryKey: auditKeys.stats("Internal"),
  fetch: () => getAuditStats("Internal"),
  read: (data) => {
    const s = data as AuditStats;
    return { total: s.total, scheduled: s.scheduled, upcoming: s.upcoming, overdue: s.overdue, needsDate: s.needsDate, completed: s.completed };
  },
  labels: { total: "Total", scheduled: "Scheduled", upcoming: "Upcoming", overdue: "Overdue", needsDate: "Needs a date", completed: "Completed" },
});

export function useAuditsQuery(params: ListAuditsParams) {
  return useQuery({
    queryKey: auditKeys.list(params),
    queryFn: () => listAudits(params),
  });
}

export function useAuditQuery(id: string | undefined) {
  return useQuery({
    queryKey: auditKeys.detail(id ?? ""),
    queryFn: () => getAudit(id!),
    enabled: Boolean(id),
  });
}

export function useAuditStatsQuery(type?: string) {
  return useQuery({
    queryKey: auditKeys.stats(type),
    queryFn: () => getAuditStats(type),
  });
}

export function useCreateAuditMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAuditInput) => createAudit(body),
    onSuccess: async () => {
      await invalidateAuditQueries(queryClient);
    },
  });
}

export function useUpdateAuditMutation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateAuditInput) => updateAudit(id, body),
    onSuccess: async (audit) => {
      await invalidateAuditQueries(queryClient, id);
      queryClient.setQueryData(auditKeys.detail(id), audit);
    },
  });
}

export function useDeleteAuditMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAudit(id),
    onSuccess: async (_data, id) => {
      await invalidateAuditQueries(queryClient);
      queryClient.removeQueries({ queryKey: auditKeys.detail(id) });
    },
  });
}

export function useCompleteAuditMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => completeAudit(id),
    onSuccess: async (audit) => {
      await invalidateAuditQueries(queryClient, audit.id);
      queryClient.setQueryData(auditKeys.detail(audit.id), audit);
      // Promoted incidents/risks may appear — invalidate related lists.
      await queryClient.invalidateQueries({ queryKey: ["incidents"] });
      await queryClient.invalidateQueries({ queryKey: ["risks"] });
    },
  });
}

export function useIdentificationMutations(auditId: string) {
  const queryClient = useQueryClient();
  const invalidate = async (audit: import("../types").Audit) => {
    await invalidateAuditQueries(queryClient, auditId);
    queryClient.setQueryData(auditKeys.detail(auditId), audit);
  };

  return {
    add: useMutation({
      mutationFn: (body: CreateIdentificationInput) =>
        addIdentification(auditId, body),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({
        identificationId,
        body,
      }: {
        identificationId: string;
        body: UpdateIdentificationInput;
      }) => updateIdentification(auditId, identificationId, body),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (identificationId: string) =>
        removeIdentification(auditId, identificationId),
      onSuccess: invalidate,
    }),
    /** Close a finding with the corrective action / evidence note. */
    close: useMutation({
      mutationFn: ({ identificationId, closureNote }: { identificationId: string; closureNote: string }) =>
        setFindingStatus(auditId, identificationId, { status: "closed", closureNote }),
      onSuccess: invalidate,
    }),
    /** Reopen a closed finding (the closure note is kept). */
    reopen: useMutation({
      mutationFn: (identificationId: string) =>
        setFindingStatus(auditId, identificationId, { status: "open" }),
      onSuccess: invalidate,
    }),
  };
}

export function useEmbeddedRiskMutations(auditId: string) {
  const queryClient = useQueryClient();
  const invalidate = async (audit: import("../types").Audit) => {
    await invalidateAuditQueries(queryClient, auditId);
    queryClient.setQueryData(auditKeys.detail(auditId), audit);
  };

  return {
    add: useMutation({
      mutationFn: (body: CreateEmbeddedRiskInput) =>
        addEmbeddedRisk(auditId, body),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({
        riskId,
        body,
      }: {
        riskId: string;
        body: UpdateEmbeddedRiskInput;
      }) => updateEmbeddedRisk(auditId, riskId, body),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (riskId: string) => removeEmbeddedRisk(auditId, riskId),
      onSuccess: invalidate,
    }),
  };
}

export function useOfiMutations(auditId: string) {
  const queryClient = useQueryClient();
  const invalidate = async (audit: import("../types").Audit) => {
    await invalidateAuditQueries(queryClient, auditId);
    queryClient.setQueryData(auditKeys.detail(auditId), audit);
  };

  return {
    add: useMutation({
      mutationFn: (body: CreateOfiInput) => addOfi(auditId, body),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({
        ofiId,
        body,
      }: {
        ofiId: string;
        body: UpdateOfiInput;
      }) => updateOfi(auditId, ofiId, body),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (ofiId: string) => removeOfi(auditId, ofiId),
      onSuccess: invalidate,
    }),
  };
}

export function useAddAuditAttachmentsMutation(auditId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachments: import("../types").AuditAttachmentInput[]) =>
      updateAudit(auditId, { attachments }),
    onSuccess: async (audit) => {
      await invalidateAuditQueries(queryClient, auditId);
      queryClient.setQueryData(auditKeys.detail(auditId), audit);
    },
  });
}

export function useRemoveAuditAttachmentMutation(auditId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) =>
      removeAuditAttachment(auditId, attachmentId),
    onSuccess: async (audit) => {
      await invalidateAuditQueries(queryClient, auditId);
      queryClient.setQueryData(auditKeys.detail(auditId), audit);
    },
  });
}

export function useSetAuditComplianceLinksMutation(auditId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (links: Array<{ toolkitId: string; clauseIds: string[] }>) =>
      setAuditComplianceLinks(auditId, { links }),
    onSuccess: async (audit) => {
      await invalidateAuditQueries(queryClient, auditId);
      queryClient.setQueryData(auditKeys.detail(auditId), audit);
    },
  });
}

export function useExtractAuditReportMutation(auditId: string) {
  return useMutation({
    mutationFn: (body: ExtractReportInput) =>
      extractAuditReport(auditId, body),
  });
}
