import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createViewUrl,
  deleteStoredFile,
  downloadFile,
  uploadFileViaHandler,
} from "../api/files";
import {
  isSignedFileSource,
  type FileMetaInfo,
  type PreviewableFile,
} from "../types";

export const fileKeys = {
  all: ["files"] as const,
  view: (bucket: string, key: string) =>
    [...fileKeys.all, "view", bucket, key] as const,
  signedView: (sourceId: string) =>
    [...fileKeys.all, "signed-view", sourceId] as const,
};

/**
 * Signed view/download URL for a stored file.
 * Disabled when metadata is incomplete or storage is the memory fake
 * (handled by callers checking the `memory://` prefix).
 */
function safeViewFileName(
  meta: Pick<FileMetaInfo, "Key" | "key" | "Name"> | null | undefined
): string | undefined {
  const key = meta?.Key || meta?.key || "";
  const keyBase = key.split(/[\\/]/).pop() || key;
  const name = meta?.Name?.trim() || "";
  const nameExt =
    name && name.includes(".")
      ? name.slice(name.lastIndexOf(".") + 1)
      : "";
  const keyExt =
    keyBase && keyBase.includes(".")
      ? keyBase.slice(keyBase.lastIndexOf(".") + 1)
      : "";
  // Avoid sending display labels (no extension / em-dash titles) as the
  // Content-Disposition filename — that breaks PDF iframe preview.
  if (nameExt && !/ — /.test(name)) return name;
  if (keyExt) return keyBase;
  return name || undefined;
}

export function useFileViewUrlQuery(
  meta:
    | Pick<FileMetaInfo, "Bucket" | "Key" | "key" | "Name">
    | PreviewableFile
    | null
    | undefined,
  enabled = true
) {
  const signed = isSignedFileSource(meta as PreviewableFile) ? (meta as Extract<PreviewableFile, { getUrl: unknown }>) : null;
  const plain = signed ? null : (meta as Pick<FileMetaInfo, "Bucket" | "Key" | "key" | "Name"> | null | undefined);
  const bucket = plain?.Bucket ?? "";
  const key = plain?.Key || plain?.key || "";
  return useQuery({
    queryKey: signed
      ? fileKeys.signedView(signed.sourceId)
      : fileKeys.view(bucket, key),
    queryFn: () =>
      signed
        ? signed.getUrl("inline")
        : createViewUrl({
            bucket,
            key,
            fileName: safeViewFileName(plain),
          }),
    // An empty bucket means the organisation's private bucket (server default).
    enabled: enabled && (signed ? true : Boolean(key)),
    // A signed URL lives 5 minutes; reuse it within 4. No interval refetch:
    // that reloaded open previews (and reset placement to page 1).
    staleTime: 4 * 60 * 1000,
  });
}

export function useUploadFileMutation() {
  return useMutation({
    mutationFn: (input: {
      file: File;
      path?: string;
      publicBucket?: string;
      onProgress?: (percent: number) => void;
    }) =>
      uploadFileViaHandler(input.file, input.path ?? "general", {
        publicBucket: input.publicBucket,
        onProgress: input.onProgress,
      }),
  });
}

export function useDeleteStoredFileMutation() {
  return useMutation({
    mutationFn: (input: { key: string; bucket?: string }) =>
      deleteStoredFile(input),
  });
}

export function useDownloadFileMutation() {
  return useMutation({
    mutationFn: (meta: PreviewableFile) => downloadFile(meta),
  });
}
