import { apiBlobRequest, apiRequest } from "@/shared/lib/http";
import type {
  CreateDocumentRepositoryInput,
  CreateFileNodesResult,
  EnsureFolderNodeResult,
  DocumentOverviewCounts,
  DocumentRepository,
  DocumentTreeNode,
  ListRepoNodesParams,
  ListRepositoriesParams,
  PaginatedDocumentNodes,
  PaginatedDocumentRepositories,
  UpdateDocumentRepositoryInput,
  CrossOrgCopySource,
  DocumentApplicableModule,
  DocumentPurpose,
  DocumentSourceModule,
  DocumentFileMeta,
  DocumentSignature,
  InviteSignaturesInput,
  PreservedReviewer,
  PublicSignatureContext,
  ShareDocumentResult,
  SignDocumentInput,
  SignatureStatus,
  DocumentEditorSession,
  DocumentEvidenceCoverage,
  DocumentEvidenceType,
  PaginatedEvidenceSuggestions,
  SuggestEvidenceResult,
  UnapprovedDocumentRow,
  CertificateCategory,
  CertificateDocumentRow,
  BinnedNodeRow,
} from "../types";

function toQuery(
  params: Record<string, string | number | boolean | null | undefined>
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export function getDocumentOverview(): Promise<DocumentOverviewCounts> {
  return apiRequest<DocumentOverviewCounts>("/document-management/overview");
}

/** Backfill operational module uploads into Document Management libraries. */
export async function syncModuleDocuments(): Promise<DocumentOverviewCounts> {
  const result = await apiRequest<{
    overview: DocumentOverviewCounts;
    modules?: Record<string, { registered?: number }>;
  }>("/document-management/module-documents/sync", { method: "POST" });
  return result.overview;
}

export function listDocumentRepositories(
  params: ListRepositoriesParams = {}
): Promise<PaginatedDocumentRepositories> {
  return apiRequest<PaginatedDocumentRepositories>(
    `/document-repositories${toQuery({
      page: params.page,
      pageSize: params.pageSize,
      search: params.search,
      privacy: params.privacy,
      deleted: params.deleted,
      sort: params.sort,
      sortDir: params.sortDir,
    })}`
  );
}

export function getDocumentRepository(
  id: string
): Promise<DocumentRepository> {
  return apiRequest<DocumentRepository>(`/document-repositories/${id}`);
}

export function createDocumentRepository(
  body: CreateDocumentRepositoryInput
): Promise<DocumentRepository> {
  return apiRequest<DocumentRepository>("/document-repositories", {
    method: "POST",
    body,
  });
}

export function updateDocumentRepository(
  id: string,
  body: UpdateDocumentRepositoryInput
): Promise<DocumentRepository> {
  return apiRequest<DocumentRepository>(`/document-repositories/${id}`, {
    method: "PUT",
    body,
  });
}

export function softDeleteDocumentRepository(
  id: string
): Promise<DocumentRepository> {
  return apiRequest<DocumentRepository>(`/document-repositories/${id}/soft`, {
    method: "DELETE",
  });
}

export function restoreDocumentRepository(
  id: string
): Promise<DocumentRepository> {
  return apiRequest<DocumentRepository>(
    `/document-repositories/${id}/restore`,
    { method: "PUT" }
  );
}

export function hardDeleteDocumentRepository(
  id: string
): Promise<{ id: string; deleted: true }> {
  return apiRequest<{ id: string; deleted: true }>(
    `/document-repositories/${id}/hard`,
    { method: "DELETE" }
  );
}

export function listRepoNodes(
  repositoryId: string,
  params: ListRepoNodesParams = {}
): Promise<PaginatedDocumentNodes> {
  return apiRequest<PaginatedDocumentNodes>(
    `/document-repositories/${repositoryId}/nodes${toQuery({
      page: params.page,
      pageSize: params.pageSize,
      parentNodeId:
        params.parentNodeId === null
          ? "null"
          : params.parentNodeId ?? undefined,
      search: params.search,
      deleted: params.deleted,
      type: params.type,
      status: params.status,
      sort: params.sort,
      sortDir: params.sortDir,
    })}`
  );
}

export function getRepoNode(
  repositoryId: string,
  nodeId: string
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}`
  );
}

export function getNodeVersions(
  repositoryId: string,
  nodeId: string
): Promise<DocumentTreeNode[]> {
  return apiRequest<DocumentTreeNode[]>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/versions`
  );
}

export function getNodePath(
  repositoryId: string,
  nodeId: string
): Promise<Array<{ nodeId: string; name: string }>> {
  return apiRequest<Array<{ nodeId: string; name: string }>>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/path`
  );
}

export function createFolderNode(
  repositoryId: string,
  body: {
    name: string;
    parentNodeId?: string | null;
    reviewDate?: string | null;
  }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/folder-nodes`,
    {
      method: "POST",
      body: {
        name: body.name,
        parentNode: body.parentNodeId ?? null,
        ...(body.reviewDate !== undefined
          ? { reviewDate: body.reviewDate }
          : {}),
      },
    }
  );
}

/** Get-or-create folder by sibling name (nested folder import merge). */
export function ensureFolderNode(
  repositoryId: string,
  body: {
    name: string;
    parentNodeId?: string | null;
  }
): Promise<EnsureFolderNodeResult> {
  return apiRequest<EnsureFolderNodeResult>(
    `/document-repositories/${repositoryId}/folder-nodes/ensure`,
    {
      method: "POST",
      body: {
        name: body.name,
        parentNode: body.parentNodeId ?? null,
      },
    }
  );
}

export function updateFolderNode(
  repositoryId: string,
  nodeId: string,
  body: { name?: string; reviewDate?: string | null }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/folder-nodes/${nodeId}`,
    {
      method: "PUT",
      body,
    }
  );
}

export function createFileNodes(
  repositoryId: string,
  body: {
    parentNodeId?: string | null;
    data: Array<{
      storageInfo: DocumentFileMeta;
      purpose?: DocumentPurpose;
      applicableModules?: DocumentApplicableModule[];
      complianceTools?: string[];
      authorisation?: string[];
      owners?: string[];
      reviewDate?: string | null;
      evidenceType?: DocumentEvidenceType | null;
    }>;
  }
): Promise<CreateFileNodesResult> {
  return apiRequest<CreateFileNodesResult>(
    `/document-repositories/${repositoryId}/file-nodes`,
    {
      method: "POST",
      body: {
        parentNode: body.parentNodeId ?? null,
        data: body.data,
      },
    }
  );
}

export function updateDocumentNode(
  repositoryId: string,
  nodeId: string,
  body: {
    purpose?: DocumentPurpose;
    owners?: string[];
    applicableModules?: DocumentApplicableModule[];
    reviewDate?: string | null;
    evidenceType?: DocumentEvidenceType | null;
  }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/file-nodes/${nodeId}`,
    {
      method: "PUT",
      body,
    }
  );
}

export function softDeleteNode(
  repositoryId: string,
  nodeId: string
): Promise<{ id: string; movedToBin: true }> {
  return apiRequest<{ id: string; movedToBin: true }>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/soft`,
    { method: "DELETE" }
  );
}

export function restoreNode(
  repositoryId: string,
  nodeId: string
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/restore`,
    { method: "PUT" }
  );
}

export function hardDeleteNode(
  repositoryId: string,
  nodeId: string
): Promise<{ id: string; deleted: true }> {
  return apiRequest<{ id: string; deleted: true }>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/hard`,
    { method: "DELETE" }
  );
}

export function addDocumentVersion(
  repositoryId: string,
  nodeId: string,
  body: {
    parentNodeId?: string | null;
    storageInfo: DocumentFileMeta;
    owners?: string[];
    authorisation?: string[];
    changeNote: string;
  }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/new-version`,
    {
      method: "POST",
      body: {
        parentNodeId: body.parentNodeId ?? null,
        data: {
          storageInfo: body.storageInfo,
          owners: body.owners,
          authorisation: body.authorisation,
          changeNote: body.changeNote,
        },
      },
    }
  );
}

export function revisePendingDocument(
  repositoryId: string,
  nodeId: string,
  storageInfo: DocumentFileMeta
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/revision`,
    {
      method: "PUT",
      body: { storageInfo },
    }
  );
}

/** Select+implement clause/section and attach this document as evidence. */
export function applyDocumentComplianceClauses(
  repositoryId: string,
  nodeId: string,
  body: { toolkitId: string; clauseIds: string[] }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/file-nodes/${nodeId}/compliance-apply`,
    { method: "POST", body }
  );
}

export function clearDocumentComplianceLinks(
  repositoryId: string,
  nodeId: string
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/file-nodes/${nodeId}/compliance-links`,
    { method: "DELETE" }
  );
}

export function moveRepoNode(
  repositoryId: string,
  nodeId: string,
  parentNodeId: string | null
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/move-node`,
    {
      method: "PUT",
      body: { parentNodeId },
    }
  );
}

export function changeNodeRepository(
  repositoryId: string,
  nodeId: string,
  body: { repositoryId: string; parentNodeId?: string | null }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/change-repository`,
    {
      method: "PUT",
      body: {
        repositoryId: body.repositoryId,
        parentNodeId: body.parentNodeId ?? null,
      },
    }
  );
}

export function copyFolderStructure(
  repositoryId: string,
  sourceRepoId: string,
  sourceOrgId?: string
): Promise<{ copied: true }> {
  return apiRequest<{ copied: true }>(
    `/document-repositories/${repositoryId}/copy-folder-structure`,
    {
      method: "POST",
      body: { sourceRepoId, sourceOrgId },
    }
  );
}

/** Zip download for selected documents/folders (folders expand recursively). */
export function downloadRepoNodesZip(
  repositoryId: string,
  nodeIds: string[]
): Promise<Blob> {
  return apiBlobRequest(`/document-repositories/${repositoryId}/download-zip`, {
    method: "POST",
    body: { nodeIds },
    accept: "application/zip",
  });
}

export function listCrossOrgCopySources(): Promise<CrossOrgCopySource[]> {
  return apiRequest<CrossOrgCopySource[]>(
    "/document-repositories/cross-org-copy-sources"
  );
}

export function decideNodeAuthorisation(
  repositoryId: string,
  nodeId: string,
  authorisationId: string,
  body: {
    status: "Approved" | "Rejected";
    message?: string;
    evidenceType?: DocumentEvidenceType;
  }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/authorisation/${authorisationId}`,
    {
      method: "PUT",
      body,
    }
  );
}

export function shareDocument(
  repositoryId: string,
  nodeId: string,
  body: { emails: string[]; message?: string }
): Promise<ShareDocumentResult> {
  return apiRequest<ShareDocumentResult>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/share`,
    { method: "POST", body }
  );
}

export function inviteSignatures(
  repositoryId: string,
  nodeId: string,
  body: InviteSignaturesInput
): Promise<DocumentSignature[]> {
  return apiRequest<DocumentSignature[]>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures`,
    { method: "POST", body }
  );
}

export function listSignatures(
  repositoryId: string,
  nodeId: string
): Promise<DocumentSignature[]> {
  return apiRequest<DocumentSignature[]>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures`
  );
}

export function resendSignature(
  repositoryId: string,
  nodeId: string,
  signatureId: string
): Promise<DocumentSignature> {
  return apiRequest<DocumentSignature>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures/${signatureId}/resend`,
    { method: "POST" }
  );
}

export function removeSignature(
  repositoryId: string,
  nodeId: string,
  signatureId: string
): Promise<{ id: string; deleted: true }> {
  return apiRequest<{ id: string; deleted: true }>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures/${signatureId}`,
    { method: "DELETE" }
  );
}

export function listPreservedReviewers(
  repositoryId: string,
  nodeId: string
): Promise<PreservedReviewer[]> {
  return apiRequest<PreservedReviewer[]>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/preserved-reviewers`
  );
}

export function signDocument(
  repositoryId: string,
  nodeId: string,
  signatureId: string,
  body: SignDocumentInput
): Promise<DocumentSignature> {
  return apiRequest<DocumentSignature>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures/${signatureId}/sign`,
    { method: "PUT", body }
  );
}

export function listSignatureRequests(params: {
  mine?: boolean;
  status?: SignatureStatus;
}): Promise<DocumentSignature[]> {
  return apiRequest<DocumentSignature[]>(
    `/document-signatures/requests${toQuery(params)}`
  );
}

export function getPublicSignature(
  token: string
): Promise<PublicSignatureContext> {
  return apiRequest<PublicSignatureContext>(
    `/document-signatures/public/${token}`
  );
}

export function signDocumentPublic(
  token: string,
  body: SignDocumentInput
): Promise<DocumentSignature> {
  return apiRequest<DocumentSignature>(
    `/document-signatures/public/${token}/sign`,
    { method: "PUT", body }
  );
}

export function listPublishedDocuments(params: {
  page?: number;
  pageSize?: number;
  search?: string;
  purpose?: DocumentPurpose;
  applicableModule?: DocumentApplicableModule;
  sourceModule?: DocumentSourceModule;
  /** Matches Compliance Settings links (e.g. "ISO 9001"). */
  complianceToolkitId?: string;
  clauseId?: string;
}): Promise<PaginatedDocumentNodes> {
  return apiRequest<PaginatedDocumentNodes>(
    `/document-trees${toQuery(params)}`
  );
}

/** Resolve a document node by id (for cross-module deep links). */
export function getDocumentTreeNode(nodeId: string): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(`/document-trees/${nodeId}`);
}

/** Mint OnlyOffice editor session for a published Office document. */
export function createDocumentEditorSession(
  repositoryId: string,
  nodeId: string
): Promise<DocumentEditorSession> {
  return apiRequest<DocumentEditorSession>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/editor-session`,
    { method: "POST" }
  );
}

/** "Documents X of N count as evidence". */
export function getEvidenceCoverage(): Promise<DocumentEvidenceCoverage> {
  return apiRequest<DocumentEvidenceCoverage>(
    "/document-management/evidence/coverage"
  );
}

/** ALICE suggests types for up to `limit` unclassified documents. */
export function suggestEvidenceTypes(
  limit = 100
): Promise<SuggestEvidenceResult> {
  return apiRequest<SuggestEvidenceResult>(
    "/document-management/evidence/suggest",
    { method: "POST", body: { limit } }
  );
}

export function listEvidenceSuggestions(params: {
  page?: number;
  pageSize?: number;
  kind?: "evidence" | "none";
}): Promise<PaginatedEvidenceSuggestions> {
  return apiRequest<PaginatedEvidenceSuggestions>(
    `/document-management/evidence/suggestions${toQuery({
      page: params.page,
      pageSize: params.pageSize,
      kind: params.kind,
    })}`
  );
}

export function confirmEvidenceTypes(
  items: Array<{ nodeId: string; evidenceType: DocumentEvidenceType }>
): Promise<{ confirmed: number; evidence: number }> {
  return apiRequest<{ confirmed: number; evidence: number }>(
    "/document-management/evidence/confirm",
    { method: "POST", body: { items } }
  );
}

/** Live policies / procedures / processes / legal documents never approved. */
/** Documents and folders in the recycle bin (last 30 days), with who binned them. */
export function listBinnedNodes(params: { search?: string } = {}): Promise<{
  items: BinnedNodeRow[];
  retentionDays: number;
}> {
  return apiRequest(`/document-management/bin${toQuery(params)}`);
}

export function listUnapprovedDocuments(): Promise<{
  items: UnapprovedDocumentRow[];
  total: number;
}> {
  return apiRequest("/document-management/unapproved");
}

/** Every certificate uploaded so far, across Tender, Training and Inventory. */
export function listCertificates(): Promise<{
  items: CertificateDocumentRow[];
  counts: Record<CertificateCategory, number>;
}> {
  return apiRequest("/document-management/certificates");
}

/** Ask someone to approve a document (pending, or a live unapproved one). */
export function addDocumentAuthoriser(
  repositoryId: string,
  nodeId: string,
  userId: string
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/authorisation`,
    { method: "POST", body: { user: userId } }
  );
}

/** Short-lived signed URL for a document's file (preview or download). */
export function getNodeFileUrl(
  repositoryId: string,
  nodeId: string,
  disposition: "inline" | "attachment" = "inline"
): Promise<{ url: string; fileName: string; expiresInSeconds: number }> {
  return apiRequest(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/file-url?disposition=${disposition}`
  );
}

/** Short-lived signed URL for a signature request's signed copy. */
export function getSignedCopyUrl(
  repositoryId: string,
  nodeId: string,
  signatureId: string,
  disposition: "inline" | "attachment" = "inline"
): Promise<{ url: string; fileName: string; expiresInSeconds: number }> {
  return apiRequest(
    `/document-repositories/${repositoryId}/nodes/${nodeId}/signatures/${signatureId}/signed-copy-url?disposition=${disposition}`
  );
}

export type DocumentPdfCopyState = {
  status: "pending" | "ready" | "failed" | "not-needed" | "unavailable";
  pageCount: number | null;
  error: string | null;
};

/**
 * State of a document's PDF copy; the server queues it when missing.
 * `retry` restarts a failed one. Idempotent.
 */
export function ensureDocumentPdfCopy(
  repositoryId: string,
  nodeId: string,
  options: { retry?: boolean } = {}
): Promise<DocumentPdfCopyState> {
  return apiRequest(`/document-repositories/${repositoryId}/nodes/${nodeId}/rendition`, {
    method: "PUT",
    body: options,
  });
}

/** R8: "Reviewed, no change needed": moves the review date on. */
export function reviewDocument(
  repositoryId: string,
  nodeId: string,
  body: { outcome: "no-change"; nextReviewDate: string; note?: string }
): Promise<DocumentTreeNode> {
  return apiRequest<DocumentTreeNode>(
    `/document-repositories/${repositoryId}/file-nodes/${nodeId}/review`,
    { method: "POST", body }
  );
}
