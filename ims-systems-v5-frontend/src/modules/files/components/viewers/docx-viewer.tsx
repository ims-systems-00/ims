import { useEffect, useRef, useState } from "react";
import { renderAsync } from "docx-preview";
import { usePreviewBytesQuery } from "../../lib/fetch-preview-bytes";
import { PageLoader } from "@/shared/components/ims-loader";

type DocxViewerProps = {
  url: string;
  fileName: string;
  fill?: boolean;
};

/**
 * In-browser DOCX preview via docx-preview: the fallback when there is no
 * server-made PDF copy (attachments outside Document Management, or
 * OnlyOffice not configured). Nothing leaves the browser.
 */
export function DocxViewer({ url, fileName, fill = false }: DocxViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const bytesQuery = usePreviewBytesQuery(url, fileName);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    const buffer = bytesQuery.data;
    if (!el || !buffer) return;

    let cancelled = false;
    setRenderError(null);
    setRendering(true);
    el.innerHTML = "";

    void renderAsync(buffer, el, undefined, {
      className: "ims-docx-preview",
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
    })
      .then(() => {
        if (!cancelled) setRendering(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setRendering(false);
        setRenderError(
          error instanceof Error ? error.message : "Unable to render this DOCX"
        );
      });

    return () => {
      cancelled = true;
      el.innerHTML = "";
    };
  }, [bytesQuery.data]);

  if (bytesQuery.isError || renderError) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
        {renderError ||
          (bytesQuery.error instanceof Error
            ? bytesQuery.error.message
            : "Preview unavailable for this file.")}
      </div>
    );
  }

  // The render target stays mounted while rendering (the loader sits on
  // top); unmounting it made docx-preview draw into a detached element.
  return (
    <div
      className={
        fill
          ? "relative h-full min-h-0 flex-1 overflow-auto bg-muted/30 p-4"
          : "relative min-h-[32rem] flex-1 overflow-auto bg-muted/30 p-4"
      }
    >
      <div
        ref={containerRef}
        className="mx-auto max-w-[816px] rounded-sm bg-white shadow-sm [&_.ims-docx-preview]:bg-white"
      />
      {bytesQuery.isLoading || rendering ? (
        <PageLoader
          label="Preparing your document…"
          className="absolute inset-0 bg-muted/30"
        />
      ) : null}
    </div>
  );
}
