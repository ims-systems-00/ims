import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SignedFileSource } from "@/modules/files";
import {
  ensureDocumentPdfCopy,
  type DocumentPdfCopyState,
} from "../api/document-management";
import {
  documentFileSource,
  pdfCopyPath,
  usesPdfCopy,
} from "../lib/document-files";
import type { DocumentTreeNode } from "../types";

/** Poll while the server is making the copy. */
const PENDING_POLL_MS = 3000;

/**
 * A document's file source with the live state of its PDF copy (Office
 * files): asks the server to make it when missing, follows it while
 * pending, and lets the user retry a failure.
 */
export function useDocumentFileSource(
  repositoryId: string | undefined,
  node:
    | Pick<DocumentTreeNode, "id" | "name" | "documentData" | "updatedAt">
    | null
    | undefined
): SignedFileSource | null {
  const queryClient = useQueryClient();
  const office = usesPdfCopy(node);
  const nodeId = node?.id;
  // A revision replaces the file of the same node: key on its update time.
  const queryKey = [
    "document-management",
    "pdf-copy",
    repositoryId,
    nodeId,
    node?.updatedAt ?? null,
  ] as const;

  const stateQuery = useQuery({
    queryKey,
    queryFn: () => ensureDocumentPdfCopy(repositoryId!, nodeId!),
    enabled: office && Boolean(repositoryId && nodeId),
    refetchInterval: (query) =>
      query.state.data?.status === "pending" ? PENDING_POLL_MS : false,
    staleTime: 30_000,
  });

  const retryMutation = useMutation({
    mutationFn: () =>
      ensureDocumentPdfCopy(repositoryId!, nodeId!, { retry: true }),
    onSuccess: (state) => {
      queryClient.setQueryData<DocumentPdfCopyState>(queryKey, state);
    },
  });

  const state = stateQuery.data;
  const retry = retryMutation.mutate;
  return useMemo(() => {
    const base = documentFileSource(repositoryId, node);
    if (!base || !office || !repositoryId || !nodeId) return base;
    const path = pdfCopyPath(repositoryId, nodeId);
    // Status unknown (request failed): behave as before, original file.
    if (!state && stateQuery.isError) return base;
    if (!state) {
      // Until the server answers: a known-ready copy, else "preparing".
      return base.pdfCopy ? base : { ...base, pdfCopy: { status: "pending", path } };
    }
    if (state.status === "not-needed") return base;
    return {
      ...base,
      pdfCopy: {
        status: state.status,
        path,
        pageCount: state.pageCount,
        error: state.error,
        retry: () => retry(),
      },
    };
    // `node` identity changes every render; its id/version/name are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryId, nodeId, node?.updatedAt, node?.name, office, state, stateQuery.isError, retry]);
}
