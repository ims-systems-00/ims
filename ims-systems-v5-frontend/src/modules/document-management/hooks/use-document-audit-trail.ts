import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/shared/lib/http";

export type DocumentAuditActor = {
  kind: "user" | "external" | "system";
  id: string | null;
  name: string;
  email: string | null;
};

export type DocumentAuditEvent = {
  id: string;
  seq: number;
  type: string;
  label: string;
  actor: DocumentAuditActor;
  summary: string;
  documentNodeId: string;
  occurredAt: string;
  hash: string;
  prevHash: string;
};

export type DocumentAuditIntegrity =
  | { status: "empty"; checked: 0 }
  | { status: "intact"; checked: number }
  | { status: "broken"; checked: number; brokenAtSeq: number; reason: string };

export type DocumentAuditTrail = {
  chainKey: string;
  /** Newest first. */
  events: DocumentAuditEvent[];
  integrity: DocumentAuditIntegrity;
};

export function getDocumentAuditTrail(
  repositoryId: string,
  nodeId: string
): Promise<DocumentAuditTrail> {
  return apiRequest<DocumentAuditTrail>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/audit-trail`
  );
}

/** Under the module's root key, so existing module-wide invalidations refresh it. */
export function useDocumentAuditTrailQuery(repositoryId: string, nodeId: string) {
  return useQuery({
    queryKey: ["document-management", "audit-trail", repositoryId, nodeId],
    queryFn: () => getDocumentAuditTrail(repositoryId, nodeId),
    enabled: Boolean(repositoryId && nodeId),
  });
}
