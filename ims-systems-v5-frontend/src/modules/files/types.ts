/**
 * File Handler client types (presigned upload/view/delete).
 */

export type FileMetaInfo = {
  Name: string;
  Key: string;
  key: string;
  Bucket: string;
};

export type CreateUploadUrlResult = {
  url: string;
  uploadInformation: FileMetaInfo;
  expiresInSeconds: number;
};

export type CreateViewUrlResult = {
  url: string;
  expiresInSeconds: number;
};

/**
 * A file whose bytes are reached through an authorised endpoint that mints a
 * short-lived signed URL (e.g. a managed document). The browser never holds
 * its storage bucket or key.
 */
export type SignedFileSource = {
  Name: string;
  /** Stable cache id, e.g. "document:<nodeId>". */
  sourceId: string;
  /** Lower-case extension, for preview-kind detection when Name has none. */
  extension?: string;
  getUrl: (
    disposition: "inline" | "attachment"
  ) => Promise<CreateViewUrlResult>;
  /**
   * Fetch the file's bytes from the API's own origin (no storage CORS
   * needed). Preferred over getUrl wherever the browser reads the bytes.
   */
  getBytes?: () => Promise<ArrayBuffer>;
  /**
   * API path (relative to the API base) that streams the bytes with byte
   * ranges; the PDF viewer reads it directly so large files open fast.
   */
  contentPath?: string;
  /** PDF copy of an Office file, viewed and signed in its place. */
  pdfCopy?: PdfCopyState;
};

/** State of a server-made PDF copy ("unavailable": not configured). */
export type PdfCopyState = {
  status: "pending" | "ready" | "failed" | "unavailable";
  /** API path streaming the PDF (byte ranges). */
  path: string;
  pageCount?: number | null;
  error?: string | null;
  /** Ask the server to try again after a failure. */
  retry?: () => void;
};

/** Anything the shared preview/download helpers accept. */
export type PreviewableFile = FileMetaInfo | SignedFileSource;

export function isSignedFileSource(
  file: PreviewableFile | null | undefined
): file is SignedFileSource {
  return Boolean(file && typeof (file as SignedFileSource).getUrl === "function");
}

/** Name carrying an extension, for preview-kind detection. */
export function previewNameOf(file: PreviewableFile): string {
  if (isSignedFileSource(file)) {
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(file.Name);
    return hasExt || !file.extension ? file.Name : `${file.Name}.${file.extension}`;
  }
  return file.Name;
}
