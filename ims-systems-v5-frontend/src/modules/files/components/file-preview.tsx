import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http";
import { useDownloadFileMutation, useFileViewUrlQuery } from "../hooks/use-files";
import { getFilePreviewKind } from "../lib/file-preview";
import {
  isSignedFileSource,
  previewNameOf,
  type PreviewableFile,
} from "../types";
import { CsvViewer } from "./viewers/csv-viewer";
import { ExcelViewer } from "./viewers/excel-viewer";
import { MediaViewer } from "./viewers/media-viewer";
import { PageLoader } from "@/shared/components/ims-loader";
import { PdfViewer } from "./viewers/pdf-viewer";
import { OfficeOnlineViewer } from "./viewers/office-online-viewer";
import { canUseOfficeOnline } from "../lib/office-online";
import type { PdfSource } from "../lib/pdfjs";

// docx-preview is sizeable and only needed when Office Online can't reach the file.
const DocxViewer = lazy(() =>
  import("./viewers/docx-viewer").then((m) => ({ default: m.DocxViewer }))
);

type FilePreviewProps = {
  file: PreviewableFile;
  /** Stretch preview to fill the parent (full-screen modal). */
  fill?: boolean;
  /**
   * Show the PDF viewer's own download button. Off where the host already
   * has one (preview panel, full-screen modal).
   */
  viewerDownload?: boolean;
};

/**
 * Shared in-app preview body: the app's PDF viewer (PDFs and the PDF copies
 * of other Office files), Word files in Microsoft's Office Online viewer
 * (in-browser DOCX rendering when the file has no public URL), Excel /
 * CSV / media viewers, plain text, or a download fallback.
 * Used by the preview modal and embedded preview panels.
 *
 * Sources that stream from the API (document files) never touch storage
 * URLs in the browser: PDFs open in {@link PdfViewer} with byte ranges and
 * other kinds read their bytes into a local blob: URL.
 */
export function FilePreview({
  file,
  fill = false,
  viewerDownload = true,
}: FilePreviewProps) {
  const downloadMutation = useDownloadFileMutation();
  const viewerDownloadProps = viewerDownload
    ? {
        onDownload: () => downloadMutation.mutate(file),
        downloading: downloadMutation.isPending,
      }
    : {};

  const previewName = previewNameOf(file);
  const keyBase = isSignedFileSource(file)
    ? ""
    : (file.Key || file.key || "").split(/[\\/]/).pop() || "";
  const kindName =
    getFilePreviewKind(previewName) !== "unsupported"
      ? previewName
      : keyBase || previewName;
  const kind = getFilePreviewKind(kindName);

  const pdfSource = sameOriginPdfSource(file);
  const bytesSource =
    isSignedFileSource(file) && file.getBytes ? file : null;
  // Office files show their server-made PDF copy; spreadsheets read better
  // in the sheet viewer than as a PDF of the sheet, and Word files open in
  // Microsoft's Office Online viewer from a signed URL.
  const pdfCopy = isSignedFileSource(file) ? file.pdfCopy : undefined;
  const showPdfCopy =
    Boolean(pdfCopy) &&
    pdfCopy!.status !== "unavailable" &&
    kind !== "pdf" &&
    kind !== "docx" &&
    kind !== "excel" &&
    kind !== "csv";
  const useBlob =
    !showPdfCopy && Boolean(bytesSource) && kind !== "pdf" && kind !== "docx";
  const needsSignedUrl =
    !showPdfCopy && !(kind === "pdf" && pdfSource) && !useBlob;
  const viewQuery = useFileViewUrlQuery(file, needsSignedUrl);
  const blob = useSourceBlobUrl(useBlob ? bytesSource : null);

  if (showPdfCopy && pdfCopy && isSignedFileSource(file)) {
    if (pdfCopy.status === "ready") {
      return (
        <PdfViewer
          source={{ kind: "api", path: pdfCopy.path }}
          sourceKey={`${file.sourceId}:pdf`}
          fileName={file.Name}
          fill={fill}
          {...viewerDownloadProps}
        />
      );
    }
    if (pdfCopy.status === "pending") {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Preparing preview…</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            Making a PDF version of this file. Large documents can take up to
            a minute.
          </p>
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="max-w-sm text-sm text-muted-foreground">
          A preview of this file could not be made
          {pdfCopy.error ? ` (${pdfCopy.error})` : ""}. You can try again or
          download the original.
        </p>
        <div className="flex gap-2">
          {pdfCopy.retry ? (
            <Button type="button" size="sm" variant="outline" onClick={pdfCopy.retry}>
              <RotateCw className="size-3.5" />
              Try again
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={downloadMutation.isPending}
            onClick={() => downloadMutation.mutate(file)}
          >
            <Download className="size-3.5" />
            Download
          </Button>
        </div>
      </div>
    );
  }

  if (kind === "pdf" && pdfSource && isSignedFileSource(file)) {
    return (
      <PdfViewer
        source={pdfSource}
        sourceKey={file.sourceId}
        fileName={file.Name}
        fill={fill}
        {...viewerDownloadProps}
      />
    );
  }

  const url = useBlob ? blob.url : viewQuery.data?.url;
  const urlLoading = useBlob ? blob.loading : viewQuery.isLoading;
  const urlError = useBlob ? blob.error : viewQuery.error;
  const isMemory = url?.startsWith("memory://");
  const frameClass = fill
    ? "h-full min-h-0 w-full flex-1 border-0 bg-white"
    : "min-h-[32rem] w-full flex-1 border-0 bg-white";

  if (urlLoading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {kind === "docx" ? "Preparing your document…" : "Loading preview…"}
      </div>
    );
  }

  if (urlError || !url || isMemory) {
    const ephemeralGone =
      isApiClientError(urlError) &&
      (urlError.code === "FILES_EPHEMERAL_GONE" || urlError.status === 410);
    const apiMessage =
      isApiClientError(urlError) && urlError.message ? urlError.message : null;
    const forbiddenBucket =
      isApiClientError(urlError) &&
      (urlError.status === 403 ||
        /bucket does not belong/i.test(apiMessage ?? ""));
    const previewHint = isMemory
      ? "File storage is in memory mode (no real bytes). Set FILES_ENABLED=true with FILES_PROVIDER=local or s3, restart the API, then re-upload."
      : ephemeralGone
        ? "This file was uploaded with ephemeral in-memory storage and is no longer available. Re-upload the document to preview it."
        : forbiddenBucket
          ? "This file is in a V4 storage bucket that is not readable with the current file settings. Configure AWS_LEGACY_* credentials (or FILES_PROVIDER=s3) for migrated documents, or re-upload the file."
          : apiMessage || "Preview unavailable for this file.";
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="max-w-sm text-sm text-muted-foreground">
          {previewHint}
        </p>
        <Button
          type="button"
          size="sm"
          disabled={downloadMutation.isPending}
          onClick={() => downloadMutation.mutate(file)}
        >
          <Download className="size-3.5" />
          Download
        </Button>
      </div>
    );
  }

  if (kind === "pdf") {
    return (
      <iframe
        title={`Preview of ${file.Name}`}
        src={url}
        className={frameClass}
      />
    );
  }

  if (kind === "docx") {
    if (canUseOfficeOnline(url)) {
      return <OfficeOnlineViewer url={url} fileName={file.Name} fill={fill} />;
    }
    // Local / private storage Microsoft can't fetch: render in the browser.
    return (
      <Suspense fallback={<PageLoader label="Preparing your document…" className="flex-1" />}>
        <DocxViewer url={url} fileName={file.Name} fill={fill} />
      </Suspense>
    );
  }

  if (kind === "excel") {
    return <ExcelViewer url={url} fileName={file.Name} fill={fill} />;
  }

  if (kind === "csv") {
    return <CsvViewer url={url} fileName={file.Name} fill={fill} />;
  }

  if (kind === "image" || kind === "video" || kind === "audio") {
    return (
      <MediaViewer url={url} fileName={file.Name} kind={kind} fill={fill} />
    );
  }

  if (kind === "text") {
    return <TextFilePreview url={url} fileName={file.Name} />;
  }

  return <UnsupportedPreview file={file} />;
}

/** PDF source that streams from the API origin, when the file offers one. */
function sameOriginPdfSource(file: PreviewableFile): PdfSource | null {
  if (!isSignedFileSource(file)) return null;
  if (file.contentPath) return { kind: "api", path: file.contentPath };
  if (file.getBytes) return { kind: "bytes", load: file.getBytes };
  return null;
}

/** Read a source's bytes into a blob: URL (revoked when no longer used). */
function useSourceBlobUrl(source: {
  sourceId: string;
  getBytes?: () => Promise<ArrayBuffer>;
} | null): { url?: string; loading: boolean; error: unknown } {
  const query = useQuery({
    queryKey: ["files", "source-bytes", source?.sourceId],
    queryFn: () => source!.getBytes!(),
    enabled: Boolean(source?.getBytes),
    staleTime: 5 * 60 * 1000,
  });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!query.data) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(new Blob([query.data]));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return {
    url,
    loading: query.isLoading || (Boolean(query.data) && !url),
    error: query.error,
  };
}

const MAX_TEXT_PREVIEW_CHARS = 100_000;

/** Inline preview for plain-text-like files (txt/md/log/json/…). */
function TextFilePreview({ url, fileName }: { url: string; fileName: string }) {
  const textQuery = useQuery({
    queryKey: ["files", "text-preview", url],
    queryFn: async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Unable to load ${fileName} (${response.status})`);
      }
      return response.text();
    },
    staleTime: 5 * 60 * 1000,
  });

  if (textQuery.isLoading) {
    return (
      <PageLoader label="Loading preview…" className="flex-1" />
    );
  }

  if (textQuery.isError || textQuery.data === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
        Preview unavailable for this file.
      </div>
    );
  }

  const truncated = textQuery.data.length > MAX_TEXT_PREVIEW_CHARS;
  const text = truncated
    ? textQuery.data.slice(0, MAX_TEXT_PREVIEW_CHARS)
    : textQuery.data;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[0.75rem] leading-relaxed text-foreground">
        {text}
      </pre>
      {truncated ? (
        <p className="border-t border-border-subtle px-4 py-2 text-[0.6875rem] text-muted-foreground">
          Preview truncated — download the file to see the full content.
        </p>
      ) : null}
    </div>
  );
}

function UnsupportedPreview({
  file,
}: {
  file: PreviewableFile;
}) {
  const downloadMutation = useDownloadFileMutation();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="max-w-sm text-sm text-muted-foreground">
        Preview unavailable for this file type.
      </p>
      <Button
        type="button"
        size="sm"
        disabled={downloadMutation.isPending}
        onClick={() => downloadMutation.mutate(file)}
      >
        <Download className="size-3.5" />
        Download
      </Button>
    </div>
  );
}
