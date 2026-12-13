import type { SignedFileSource } from "@/modules/files";
import { apiBlobRequest } from "@/shared/lib/http/client";
import { getNodeFileUrl, getSignedCopyUrl } from "../api/document-management";
import type { DocumentSignature, DocumentTreeNode } from "../types";

/** Office formats the server makes PDF copies of (backend onlyoffice-convert). */
const PDF_COPY_EXTENSIONS = new Set([
  "doc", "docx", "odt", "rtf", "ppt", "pptx", "odp", "xls", "xlsx", "ods",
]);

function extensionOf(name: string, fallback?: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name);
  return (match?.[1] ?? fallback ?? "").toLowerCase();
}

/** True when the document is viewed and signed as a server-made PDF copy. */
export function usesPdfCopy(
  node: Pick<DocumentTreeNode, "name" | "documentData"> | null | undefined
): boolean {
  const info = node?.documentData?.storageInfo;
  if (!info) return false;
  return PDF_COPY_EXTENSIONS.has(extensionOf(info.Name || node.name, info.Extension));
}

export function pdfCopyPath(repositoryId: string, nodeId: string): string {
  return `/document-repositories/${repositoryId}/nodes/${nodeId}/rendition`;
}

async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const blob = await apiBlobRequest(path);
  return blob.arrayBuffer();
}

/**
 * Preview/download source for a document's file. Bytes stream from the API
 * (access-checked, same origin) or a short-lived signed URL; the browser
 * never sees the storage bucket or key.
 */
export function documentFileSource(
  repositoryId: string | undefined,
  node: Pick<DocumentTreeNode, "id" | "name" | "documentData"> | null | undefined
): SignedFileSource | null {
  const info = node?.documentData?.storageInfo;
  if (!repositoryId || !node || !info) return null;
  const contentPath = `/document-repositories/${repositoryId}/nodes/${node.id}/content`;
  const rendition = node.documentData?.rendition;
  return {
    Name: info.Name || node.name,
    extension: info.Extension,
    sourceId: `document:${node.id}`,
    getUrl: (disposition) => getNodeFileUrl(repositoryId, node.id, disposition),
    contentPath,
    getBytes: () => fetchBytes(contentPath),
    // Live status (pending/failed) comes from useDocumentFileSource.
    ...(usesPdfCopy(node) && rendition?.status === "ready"
      ? {
          pdfCopy: {
            status: "ready" as const,
            path: pdfCopyPath(repositoryId, node.id),
            pageCount: rendition.pageCount ?? null,
          },
        }
      : {}),
  };
}

/** Preview/download source for a signature request's signed copy. */
export function signedCopySource(
  signature: Pick<
    DocumentSignature,
    "id" | "repositoryId" | "documentNodeId" | "signedCopy"
  > | null | undefined
): SignedFileSource | null {
  const copy = signature?.signedCopy;
  if (!signature || !copy) return null;
  const contentPath = `/document-repositories/${signature.repositoryId}/nodes/${signature.documentNodeId}/signatures/${signature.id}/signed-copy`;
  return {
    Name: copy.Name,
    extension: copy.Extension,
    sourceId: `signed-copy:${signature.id}`,
    getUrl: (disposition) =>
      getSignedCopyUrl(
        signature.repositoryId,
        signature.documentNodeId,
        signature.id,
        disposition
      ),
    contentPath,
    getBytes: () => fetchBytes(contentPath),
  };
}
