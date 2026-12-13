import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDocumentVersion,
  reviewDocument,
  changeNodeRepository,
  copyFolderStructure,
  createDocumentRepository,
  createFileNodes,
  createFolderNode,
  updateFolderNode,
  decideNodeAuthorisation,
  getDocumentOverview,
  getDocumentRepository,
  getNodePath,
  getNodeVersions,
  getRepoNode,
  hardDeleteDocumentRepository,
  hardDeleteNode,
  listCrossOrgCopySources,
  listDocumentRepositories,
  listPublishedDocuments,
  listRepoNodes,
  syncModuleDocuments,
  getPublicSignature,
  inviteSignatures,
  listPreservedReviewers,
  listSignatureRequests,
  listSignatures,
  moveRepoNode,
  removeSignature,
  resendSignature,
  restoreDocumentRepository,
  restoreNode,
  revisePendingDocument,
  shareDocument,
  signDocument,
  signDocumentPublic,
  applyDocumentComplianceClauses,
  clearDocumentComplianceLinks,
  createDocumentEditorSession,
  downloadRepoNodesZip,
  getDocumentTreeNode,
  softDeleteDocumentRepository,
  softDeleteNode,
  updateDocumentNode,
  updateDocumentRepository,
  confirmEvidenceTypes,
  addDocumentAuthoriser,
  listUnapprovedDocuments,
  listCertificates,
  listBinnedNodes,
  getEvidenceCoverage,
  listEvidenceSuggestions,
  suggestEvidenceTypes,
} from "../api/document-management";
import type {
  CreateDocumentRepositoryInput,
  DocumentApplicableModule,
  DocumentEvidenceType,
  DocumentFileMeta,
  DocumentPurpose,
  DocumentSourceModule,
  InviteSignaturesInput,
  ListRepoNodesParams,
  ListRepositoriesParams,
  SignDocumentInput,
  SignatureStatus,
  UpdateDocumentRepositoryInput,
} from "../types";

export const documentManagementKeys = {
  all: ["document-management"] as const,
  overview: () => [...documentManagementKeys.all, "overview"] as const,
  repositories: () => [...documentManagementKeys.all, "repositories"] as const,
  repositoryList: (params: ListRepositoriesParams) =>
    [...documentManagementKeys.repositories(), "list", params] as const,
  repositoryDetail: (id: string) =>
    [...documentManagementKeys.repositories(), "detail", id] as const,
  nodes: (repositoryId: string) =>
    [...documentManagementKeys.all, "nodes", repositoryId] as const,
  nodeList: (repositoryId: string, params: ListRepoNodesParams) =>
    [...documentManagementKeys.nodes(repositoryId), "list", params] as const,
  nodeDetail: (repositoryId: string, nodeId: string) =>
    [...documentManagementKeys.nodes(repositoryId), "detail", nodeId] as const,
  nodePath: (repositoryId: string, nodeId: string) =>
    [...documentManagementKeys.nodes(repositoryId), "path", nodeId] as const,
  nodeVersions: (repositoryId: string, nodeId: string) =>
    [...documentManagementKeys.nodes(repositoryId), "versions", nodeId] as const,
  published: (params: Record<string, unknown>) =>
    [...documentManagementKeys.all, "published", params] as const,
  treeNode: (nodeId: string) =>
    [...documentManagementKeys.all, "tree-node", nodeId] as const,
  signatures: (repositoryId: string, nodeId: string) =>
    [...documentManagementKeys.nodes(repositoryId), "signatures", nodeId] as const,
  signatureRequests: (params: Record<string, unknown>) =>
    [...documentManagementKeys.all, "signature-requests", params] as const,
  publicSignature: (token: string) =>
    [...documentManagementKeys.all, "public-signature", token] as const,
  unapproved: () => [...documentManagementKeys.all, "unapproved"] as const,
  certificates: () => [...documentManagementKeys.all, "certificates"] as const,
  bin: (search: string) =>
    [...documentManagementKeys.all, "bin", search] as const,
  evidenceCoverage: () =>
    [...documentManagementKeys.all, "evidence", "coverage"] as const,
  evidenceSuggestions: (params: Record<string, unknown>) =>
    [...documentManagementKeys.all, "evidence", "suggestions", params] as const,
};

async function invalidateDocumentQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  repositoryId?: string
) {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: documentManagementKeys.overview(),
    }),
    queryClient.invalidateQueries({
      queryKey: documentManagementKeys.repositories(),
    }),
    queryClient.invalidateQueries({
      queryKey: documentManagementKeys.all,
    }),
    ...(repositoryId
      ? [
          queryClient.invalidateQueries({
            queryKey: documentManagementKeys.nodes(repositoryId),
          }),
        ]
      : []),
  ]);
}

export function useDocumentOverviewQuery() {
  return useQuery({
    queryKey: documentManagementKeys.overview(),
    queryFn: async () => {
      // Module uploads register themselves on upload; the backfill sync is a
      // safety net, so page views trigger it at most once an hour.
      const key = "dm:module-sync-at";
      const last = Number(localStorage.getItem(key) ?? 0);
      if (Date.now() - last < 60 * 60 * 1000) return getDocumentOverview();
      try {
        const overview = await syncModuleDocuments();
        localStorage.setItem(key, String(Date.now()));
        return overview;
      } catch {
        return getDocumentOverview();
      }
    },
  });
}

export function useDocumentRepositoriesQuery(params: ListRepositoriesParams) {
  return useQuery({
    queryKey: documentManagementKeys.repositoryList(params),
    queryFn: () => listDocumentRepositories(params),
  });
}

export function useDocumentRepositoryQuery(id: string | undefined) {
  return useQuery({
    queryKey: documentManagementKeys.repositoryDetail(id ?? ""),
    queryFn: () => getDocumentRepository(id!),
    enabled: Boolean(id),
  });
}

export function useRepoNodesQuery(
  repositoryId: string | undefined,
  params: ListRepoNodesParams
) {
  return useQuery({
    queryKey: documentManagementKeys.nodeList(repositoryId ?? "", params),
    queryFn: () => listRepoNodes(repositoryId!, params),
    enabled: Boolean(repositoryId),
  });
}

export function useRepoNodeQuery(
  repositoryId: string | undefined,
  nodeId: string | undefined
) {
  return useQuery({
    queryKey: documentManagementKeys.nodeDetail(
      repositoryId ?? "",
      nodeId ?? ""
    ),
    queryFn: () => getRepoNode(repositoryId!, nodeId!),
    enabled: Boolean(repositoryId && nodeId),
  });
}

export function useNodeVersionsQuery(
  repositoryId: string | undefined,
  nodeId: string | undefined,
  enabled = true
) {
  return useQuery({
    queryKey: documentManagementKeys.nodeVersions(
      repositoryId ?? "",
      nodeId ?? ""
    ),
    queryFn: () => getNodeVersions(repositoryId!, nodeId!),
    enabled: enabled && Boolean(repositoryId && nodeId),
  });
}

export function useNodePathQuery(
  repositoryId: string | undefined,
  nodeId: string | null | undefined
) {
  return useQuery({
    queryKey: documentManagementKeys.nodePath(
      repositoryId ?? "",
      nodeId ?? "root"
    ),
    queryFn: () => getNodePath(repositoryId!, nodeId!),
    enabled: Boolean(repositoryId && nodeId),
  });
}

export function usePublishedDocumentsQuery(params: {
  page?: number;
  pageSize?: number;
  purpose?: DocumentPurpose;
  applicableModule?: DocumentApplicableModule;
  sourceModule?: DocumentSourceModule;
  search?: string;
  complianceToolkitId?: string;
  clauseId?: string;
  enabled?: boolean;
}) {
  const { enabled = true, ...queryParams } = params;
  return useQuery({
    queryKey: documentManagementKeys.published(queryParams),
    queryFn: () => listPublishedDocuments(queryParams),
    enabled,
  });
}

export function useDocumentTreeNodeQuery(nodeId: string | undefined) {
  return useQuery({
    queryKey: documentManagementKeys.treeNode(nodeId ?? ""),
    queryFn: () => getDocumentTreeNode(nodeId!),
    enabled: Boolean(nodeId),
    retry: false,
  });
}

export function useCreateDocumentRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDocumentRepositoryInput) =>
      createDocumentRepository(body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useUpdateDocumentRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: UpdateDocumentRepositoryInput;
    }) => updateDocumentRepository(id, body),
    onSuccess: async (repo) => {
      await invalidateDocumentQueries(queryClient, repo.id);
    },
  });
}

export function useSoftDeleteDocumentRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => softDeleteDocumentRepository(id),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useRestoreDocumentRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => restoreDocumentRepository(id),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useHardDeleteDocumentRepositoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => hardDeleteDocumentRepository(id),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useCreateFolderNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name: string;
      parentNodeId?: string | null;
      reviewDate?: string | null;
    }) => createFolderNode(repositoryId, body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useUpdateFolderNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      nodeId,
      body,
    }: {
      nodeId: string;
      body: { name?: string; reviewDate?: string | null };
    }) => updateFolderNode(repositoryId, nodeId, body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useCreateFileNodesMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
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
    }) => createFileNodes(repositoryId, body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useUpdateDocumentNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      nodeId,
      body,
    }: {
      nodeId: string;
      body: {
        purpose?: DocumentPurpose;
        owners?: string[];
        applicableModules?: DocumentApplicableModule[];
        reviewDate?: string | null;
        evidenceType?: DocumentEvidenceType | null;
      };
    }) => updateDocumentNode(repositoryId, nodeId, body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useSoftDeleteNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) => softDeleteNode(repositoryId, nodeId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useRestoreNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) => restoreNode(repositoryId, nodeId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useHardDeleteNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) => hardDeleteNode(repositoryId, nodeId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useAddDocumentVersionMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      parentNodeId?: string | null;
      storageInfo: DocumentFileMeta;
      owners?: string[];
      authorisation?: string[];
      changeNote: string;
    }) =>
      addDocumentVersion(repositoryId, input.nodeId, {
        parentNodeId: input.parentNodeId,
        storageInfo: input.storageInfo,
        owners: input.owners,
        authorisation: input.authorisation,
        changeNote: input.changeNote,
      }),
    // Don't hold the sheet open for the refetch (L20).
    onSuccess: () => {
      void invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useCreateDocumentEditorSessionMutation(repositoryId: string) {
  return useMutation({
    mutationFn: (nodeId: string) =>
      createDocumentEditorSession(repositoryId, nodeId),
  });
}

export function useInvalidateDocumentQueries(repositoryId?: string) {
  const queryClient = useQueryClient();
  return useCallback(() => {
    return invalidateDocumentQueries(queryClient, repositoryId);
  }, [queryClient, repositoryId]);
}

export function useRevisePendingDocumentMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; storageInfo: DocumentFileMeta }) =>
      revisePendingDocument(repositoryId, input.nodeId, input.storageInfo),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useMoveRepoNodeMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; parentNodeId: string | null }) =>
      moveRepoNode(repositoryId, input.nodeId, input.parentNodeId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useChangeNodeRepositoryMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      targetRepositoryId: string;
      parentNodeId?: string | null;
    }) =>
      changeNodeRepository(repositoryId, input.nodeId, {
        repositoryId: input.targetRepositoryId,
        parentNodeId: input.parentNodeId,
      }),
    onSuccess: async (_node, variables) => {
      await invalidateDocumentQueries(queryClient, repositoryId);
      await invalidateDocumentQueries(
        queryClient,
        variables.targetRepositoryId
      );
    },
  });
}

export function useCopyFolderStructureMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { sourceRepoId: string; sourceOrgId?: string }) =>
      copyFolderStructure(repositoryId, input.sourceRepoId, input.sourceOrgId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useDownloadRepoNodesZipMutation(repositoryId: string) {
  return useMutation({
    mutationFn: (nodeIds: string[]) =>
      downloadRepoNodesZip(repositoryId, nodeIds),
  });
}

/** Cross-org copy sources — 403s for non-Super-Admins, so stay silent. */
export function useCrossOrgCopySourcesQuery(enabled: boolean) {
  return useQuery({
    queryKey: [...documentManagementKeys.all, "cross-org-copy-sources"],
    queryFn: listCrossOrgCopySources,
    enabled,
    retry: false,
  });
}

export function useShareDocumentMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      emails: string[];
      message?: string;
    }) =>
      shareDocument(repositoryId, input.nodeId, {
        emails: input.emails,
        message: input.message,
      }),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useSignaturesQuery(
  repositoryId: string | undefined,
  nodeId: string | undefined
) {
  return useQuery({
    queryKey: documentManagementKeys.signatures(
      repositoryId ?? "",
      nodeId ?? ""
    ),
    queryFn: () => listSignatures(repositoryId!, nodeId!),
    enabled: Boolean(repositoryId && nodeId),
  });
}

export function usePreservedReviewersQuery(
  repositoryId: string | undefined,
  nodeId: string | undefined,
  enabled = true
) {
  return useQuery({
    queryKey: [
      ...documentManagementKeys.signatures(repositoryId ?? "", nodeId ?? ""),
      "preserved-reviewers",
    ] as const,
    queryFn: () => listPreservedReviewers(repositoryId!, nodeId!),
    enabled: enabled && Boolean(repositoryId && nodeId),
  });
}

export function useInviteSignaturesMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; body: InviteSignaturesInput }) =>
      inviteSignatures(repositoryId, input.nodeId, input.body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useResendSignatureMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; signatureId: string }) =>
      resendSignature(repositoryId, input.nodeId, input.signatureId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useRemoveSignatureMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; signatureId: string }) =>
      removeSignature(repositoryId, input.nodeId, input.signatureId),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useSignDocumentMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      signatureId: string;
      body: SignDocumentInput;
    }) => signDocument(repositoryId, input.nodeId, input.signatureId, input.body),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useSignatureRequestsQuery(params: {
  mine?: boolean;
  status?: SignatureStatus;
}) {
  return useQuery({
    queryKey: documentManagementKeys.signatureRequests(params),
    queryFn: () => listSignatureRequests(params),
  });
}

export function usePublicSignatureQuery(token: string | undefined) {
  return useQuery({
    queryKey: documentManagementKeys.publicSignature(token ?? ""),
    queryFn: () => getPublicSignature(token!),
    enabled: Boolean(token),
    retry: false,
  });
}

export function useSignDocumentPublicMutation() {
  return useMutation({
    mutationFn: (input: { token: string; body: SignDocumentInput }) =>
      signDocumentPublic(input.token, input.body),
  });
}

export function useDecideAuthorisationMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      authorisationId: string;
      status: "Approved" | "Rejected";
      message?: string;
      evidenceType?: DocumentEvidenceType;
    }) =>
      decideNodeAuthorisation(
        repositoryId,
        input.nodeId,
        input.authorisationId,
        {
          status: input.status,
          message: input.message,
          evidenceType: input.evidenceType,
        }
      ),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}

export function useApplyDocumentComplianceMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      nodeId: string;
      toolkitId: string;
      clauseIds: string[];
    }) =>
      applyDocumentComplianceClauses(repositoryId, input.nodeId, {
        toolkitId: input.toolkitId,
        clauseIds: input.clauseIds,
      }),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        invalidateDocumentQueries(queryClient, repositoryId),
        queryClient.invalidateQueries({ queryKey: ["compliance"] }),
        queryClient.invalidateQueries({
          queryKey: ["compliance", "overview", variables.toolkitId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["compliance", "controls", variables.toolkitId],
        }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
      ]);
    },
  });
}

export function useClearDocumentComplianceMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nodeId: string) =>
      clearDocumentComplianceLinks(repositoryId, nodeId),
    onSuccess: async () => {
      await Promise.all([
        invalidateDocumentQueries(queryClient, repositoryId),
        queryClient.invalidateQueries({ queryKey: ["compliance"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
      ]);
    },
  });
}

export function useEvidenceCoverageQuery() {
  return useQuery({
    queryKey: documentManagementKeys.evidenceCoverage(),
    queryFn: getEvidenceCoverage,
  });
}

export function useEvidenceSuggestionsQuery(
  params: { page?: number; pageSize?: number; kind?: "evidence" | "none" },
  enabled = true
) {
  return useQuery({
    queryKey: documentManagementKeys.evidenceSuggestions(params),
    queryFn: () => listEvidenceSuggestions(params),
    enabled,
  });
}

/**
 * Runs ALICE over every unclassified document, a batch at a time, until
 * nothing is left. Reports progress after each batch.
 */
export function useSuggestEvidenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      onProgress?: (done: number, remaining: number) => void
    ) => {
      let done = 0;
      let source: "alice" | "rules" = "rules";
      for (let round = 0; round < 50; round += 1) {
        const result = await suggestEvidenceTypes(100);
        if (result.scanned === 0) break;
        done += result.suggested;
        if (result.source === "alice") source = "alice";
        onProgress?.(done, result.remaining);
        if (result.remaining === 0) break;
      }
      return { suggested: done, source };
    },
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useConfirmEvidenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      items: Array<{ nodeId: string; evidenceType: DocumentEvidenceType }>
    ) => confirmEvidenceTypes(items),
    onSuccess: async () => {
      await invalidateDocumentQueries(queryClient);
    },
  });
}

export function useBinnedNodesQuery(search = "") {
  return useQuery({
    queryKey: documentManagementKeys.bin(search),
    queryFn: () => listBinnedNodes({ search: search || undefined }),
  });
}

/** Restore / permanently delete from the org-wide bin (any repository). */
export function useBinnedNodeActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      action: "restore" | "delete";
      repositoryId: string;
      nodeId: string;
    }): Promise<unknown> =>
      input.action === "restore"
        ? restoreNode(input.repositoryId, input.nodeId)
        : hardDeleteNode(input.repositoryId, input.nodeId),
    onSuccess: async (_data, input) => {
      await invalidateDocumentQueries(queryClient, input.repositoryId);
    },
  });
}

export function useUnapprovedDocumentsQuery() {
  return useQuery({
    queryKey: documentManagementKeys.unapproved(),
    queryFn: listUnapprovedDocuments,
  });
}

export function useCertificatesQuery() {
  return useQuery({
    queryKey: documentManagementKeys.certificates(),
    queryFn: listCertificates,
  });
}

export function useRequestApprovalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      repositoryId: string;
      nodeId: string;
      userId: string;
    }) => addDocumentAuthoriser(input.repositoryId, input.nodeId, input.userId),
    onSuccess: async (_data, input) => {
      await invalidateDocumentQueries(queryClient, input.repositoryId);
    },
  });
}

/** One document in a multi-document "reviewed, no change" (ALICE proposal). */
export type ReviewManyDocument = {
  documentId: string;
  repositoryId: string;
  reference: string | null;
  title: string;
};

export type ReviewManyResult = {
  nextReviewDate: string;
  reviewed: ReviewManyDocument[];
  failed: Array<ReviewManyDocument & { reason: string }>;
};

/**
 * Marks exactly these documents "reviewed, no change", one at a time, then
 * reads each back and counts it only when the server shows the new review
 * date. The server checks the user's rights for each document. Throws when
 * none was reviewed.
 */
export function useReviewDocumentsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      documents: ReviewManyDocument[];
      nextReviewDate: string;
      note?: string;
    }): Promise<ReviewManyResult> => {
      const reviewed: ReviewManyDocument[] = [];
      const failed: ReviewManyResult["failed"] = [];
      for (const doc of input.documents) {
        try {
          await reviewDocument(doc.repositoryId, doc.documentId, {
            outcome: "no-change",
            nextReviewDate: input.nextReviewDate,
            note: input.note,
          });
          const after = await getDocumentTreeNode(doc.documentId);
          const saved = after.documentData?.reviewDate?.slice(0, 10) ?? null;
          if (saved === input.nextReviewDate) reviewed.push(doc);
          else failed.push({ ...doc, reason: "the new review date did not save" });
        } catch (error) {
          failed.push({
            ...doc,
            reason: error instanceof Error && error.message ? error.message : "it could not be updated",
          });
        }
      }
      await invalidateDocumentQueries(queryClient);
      if (!reviewed.length) {
        throw new Error(
          failed.length === 1
            ? `${failed[0]!.reference ?? failed[0]!.title} was not marked reviewed: ${failed[0]!.reason}`
            : `None of the ${failed.length} documents was marked reviewed. ${failed
                .map((f) => `${f.reference ?? f.title}: ${f.reason}`)
                .join("; ")}`
        );
      }
      return { nextReviewDate: input.nextReviewDate, reviewed, failed };
    },
  });
}

export function useReviewDocumentMutation(repositoryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; nextReviewDate: string; note?: string }) =>
      reviewDocument(repositoryId, input.nodeId, {
        outcome: "no-change",
        nextReviewDate: input.nextReviewDate,
        note: input.note,
      }),
    onSuccess: () => {
      void invalidateDocumentQueries(queryClient, repositoryId);
    },
  });
}
