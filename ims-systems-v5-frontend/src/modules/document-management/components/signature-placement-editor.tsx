import { useRef, useState } from "react";
import { AlertTriangle, Loader2, PenLine, Plus, RotateCw, X } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import {
  PdfViewer,
  previewNameOf,
  useFileViewUrlQuery,
  type PdfPageOverlayContext,
  type PdfSource,
  type PdfViewerHandle,
  type SignedFileSource,
} from "@/modules/files";
import type { SignatureLocation } from "../types";

type SignaturePlacementEditorProps = {
  value: SignatureLocation[];
  onChange: (locations: SignatureLocation[]) => void;
  /** Stored file to render for visual placement (PDF only). */
  file?: SignedFileSource | null;
};

/**
 * Size of the stamped block in PDF points — keep in step with
 * BLOCK_WIDTH / BLOCK_HEIGHT in the backend's document-signature-stamp.ts,
 * so the box drawn here is exactly what gets stamped.
 */
const STAMP_WIDTH_PT = 200;
const STAMP_HEIGHT_PT = 68;
const NUDGE = 0.005;
const NUDGE_LARGE = 0.05;

type DragState = {
  index: number;
  /** The page overlay the box is dragged within. */
  surface: HTMLElement;
  offsetX: number;
  offsetY: number;
  moved: boolean;
};

function boxFractions(size: { width: number; height: number }) {
  return {
    width: Math.min(1, STAMP_WIDTH_PT / size.width),
    height: Math.min(1, STAMP_HEIGHT_PT / size.height),
  };
}

function clamp(
  x: number,
  y: number,
  box: { width: number; height: number }
): { x: number; y: number } {
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  return {
    x: round(Math.min(Math.max(0, x), 1 - box.width)),
    y: round(Math.min(Math.max(0, y), 1 - box.height)),
  };
}

/**
 * Visual signature placement on the app's PDF viewer: the whole document
 * scrolls continuously and boxes are drawn on the page they belong to, at
 * the stamp's true size. Positions are stored as top-left fractions (0..1)
 * per page — the backend stamps the signature block exactly there.
 */
export function SignaturePlacementEditor({
  value,
  onChange,
  file,
}: SignaturePlacementEditorProps) {
  const viewerRef = useRef<PdfViewerHandle | null>(null);
  const pageSizesRef = useRef(new Map<number, { width: number; height: number }>());
  const suppressClickRef = useRef(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const isPdf = /\.pdf$/i.test(file ? previewNameOf(file) : "");
  // Same-origin bytes when the source offers them; a signed storage URL is
  // only a fallback (it needs CORS on the bucket, which v4 buckets lack).
  const sameOrigin = Boolean(file?.contentPath || file?.getBytes);
  const viewQuery = useFileViewUrlQuery(
    file ?? undefined,
    Boolean(file) && isPdf && !sameOrigin
  );

  if (!file) {
    return (
      <PlacementNotice message="No file is available for this document, so signature positions cannot be placed." />
    );
  }

  // Office files: boxes are placed on (and stamped onto) the PDF copy.
  const pdfCopy = isPdf ? undefined : file.pdfCopy;
  if (!isPdf && pdfCopy?.status === "pending") {
    return (
      <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-muted/40 px-3 py-3 text-[0.8125rem] text-muted-foreground">
        <Loader2 className="size-4 shrink-0 animate-spin" />
        Preparing a PDF version for signing… This usually takes a few seconds.
      </div>
    );
  }
  if (!isPdf && pdfCopy?.status === "failed") {
    return (
      <div className="space-y-2">
        <PlacementNotice
          message={`A PDF version of this file could not be made${pdfCopy.error ? ` (${pdfCopy.error})` : ""}, so it cannot be signed yet.`}
        />
        {pdfCopy.retry ? (
          <Button type="button" size="sm" variant="outline" onClick={pdfCopy.retry}>
            <RotateCw className="size-3.5" />
            Try again
          </Button>
        ) : null}
      </div>
    );
  }
  if (!isPdf && pdfCopy?.status !== "ready") {
    return (
      <PlacementNotice message="Visual signature placement is available for PDF documents. This file cannot be stamped yet — please upload a PDF version to request signatures." />
    );
  }

  let source: PdfSource | null = null;
  if (pdfCopy?.status === "ready") source = { kind: "api", path: pdfCopy.path };
  else if (file.contentPath) source = { kind: "api", path: file.contentPath };
  else if (file.getBytes) source = { kind: "bytes", load: file.getBytes };
  else if (viewQuery.data?.url && !viewQuery.data.url.startsWith("memory://")) {
    source = { kind: "url", url: viewQuery.data.url };
  }

  function sizeOf(page: number) {
    return pageSizesRef.current.get(page) ?? { width: 595, height: 842 };
  }

  function update(index: number, patch: Partial<SignatureLocation>) {
    onChange(
      value.map((location, i) => (i === index ? { ...location, ...patch } : location))
    );
  }

  function addLocation() {
    const box = boxFractions(sizeOf(currentPage));
    const created: SignatureLocation = {
      page: currentPage,
      ...clamp((1 - box.width) / 2, 0.45, box),
    };
    onChange([...value, created]);
    setSelectedIndex(value.length);
  }

  function removeLocation(index: number) {
    onChange(value.filter((_, i) => i !== index));
    setSelectedIndex(null);
  }

  function nudge(index: number, dx: number, dy: number) {
    const location = value[index];
    if (!location) return;
    update(index, clamp(location.x + dx, location.y + dy, boxFractions(sizeOf(location.page))));
  }

  function handlePagePointerMove(event: React.PointerEvent) {
    if (!drag) return;
    const location = value[drag.index];
    if (!location) return;
    const rect = drag.surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const next = clamp(
      (event.clientX - rect.left) / rect.width - drag.offsetX,
      (event.clientY - rect.top) / rect.height - drag.offsetY,
      boxFractions(sizeOf(location.page))
    );
    if (!drag.moved) setDrag({ ...drag, moved: true });
    update(drag.index, next);
  }

  function endDrag() {
    if (drag?.moved) suppressClickRef.current = true;
    setDrag(null);
  }

  function renderOverlay({ pageNumber, size }: PdfPageOverlayContext) {
    pageSizesRef.current.set(pageNumber, size);
    const box = boxFractions(size);
    const markers = value
      .map((location, index) => ({ location, index }))
      .filter((entry) => entry.location.page === pageNumber);

    return (
      <div
        data-testid={`signature-page-${pageNumber}`}
        className="absolute inset-0 cursor-crosshair"
        onPointerMove={handlePagePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={(event) => {
          // Click-to-place: move the selected box here, or drop a new one.
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const next = {
            page: pageNumber,
            ...clamp(
              (event.clientX - rect.left) / rect.width - box.width / 2,
              (event.clientY - rect.top) / rect.height - box.height / 2,
              box
            ),
          };
          if (selectedIndex !== null && value[selectedIndex]) {
            update(selectedIndex, next);
            return;
          }
          onChange([...value, next]);
          setSelectedIndex(value.length);
        }}
      >
        {markers.map(({ location, index }) => {
          const selected = selectedIndex === index;
          return (
            <div
              key={index}
              role="button"
              tabIndex={0}
              aria-label={`Signature box ${index + 1} on page ${location.page}`}
              aria-pressed={selected}
              className={cn(
                "absolute flex touch-none cursor-grab select-none items-center justify-center gap-1.5 rounded-md border-2 text-[0.7rem] font-semibold uppercase tracking-wide shadow-sm outline-none backdrop-blur-[1px] transition-[box-shadow,background-color] active:cursor-grabbing",
                selected
                  ? "border-primary bg-primary/15 text-primary ring-4 ring-primary/20"
                  : "border-sky-600/80 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 focus-visible:ring-4 focus-visible:ring-sky-500/25"
              )}
              style={{
                left: `${location.x * 100}%`,
                top: `${location.y * 100}%`,
                width: `${box.width * 100}%`,
                height: `${box.height * 100}%`,
              }}
              onClick={(event) => {
                // The click ending a drag lands here; it is not a placement.
                event.stopPropagation();
                suppressClickRef.current = false;
              }}
              onFocus={() => setSelectedIndex(index)}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const surface = event.currentTarget.parentElement;
                if (!surface) return;
                const rect = surface.getBoundingClientRect();
                setSelectedIndex(index);
                (event.currentTarget as HTMLElement).focus({ preventScroll: true });
                setDrag({
                  index,
                  surface,
                  offsetX: (event.clientX - rect.left) / rect.width - location.x,
                  offsetY: (event.clientY - rect.top) / rect.height - location.y,
                  moved: false,
                });
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={handlePagePointerMove}
              onPointerUp={endDrag}
              onKeyDown={(event) => {
                const step = event.shiftKey ? NUDGE_LARGE : NUDGE;
                const moves: Record<string, [number, number]> = {
                  ArrowLeft: [-step, 0],
                  ArrowRight: [step, 0],
                  ArrowUp: [0, -step],
                  ArrowDown: [0, step],
                };
                const move = moves[event.key];
                if (move) {
                  event.preventDefault();
                  nudge(index, move[0], move[1]);
                } else if (event.key === "Delete" || event.key === "Backspace") {
                  event.preventDefault();
                  removeLocation(index);
                } else if (event.key === "Escape") {
                  setSelectedIndex(null);
                  event.currentTarget.blur();
                }
              }}
            >
              <PenLine className="size-3.5 shrink-0" />
              <span className="truncate">Signature {index + 1}</span>
              <button
                type="button"
                aria-label={`Remove signature box ${index + 1}`}
                className="absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  removeLocation(index);
                }}
              >
                <X className="size-3" />
              </button>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-border-subtle">
        {source ? (
          <PdfViewer
            ref={viewerRef}
            source={source}
            sourceKey={pdfCopy ? `${file.sourceId}:pdf` : file.sourceId}
            fileName={file.Name}
            className="h-[60vh] min-h-[24rem]"
            onPageChange={setCurrentPage}
            renderPageOverlay={renderOverlay}
            toolbarExtra={
              <Button type="button" size="sm" variant="outline" className="h-7" onClick={addLocation}>
                <Plus className="size-3.5" />
                Add signature box
              </Button>
            }
          />
        ) : viewQuery.isLoading ? (
          <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
            Loading document…
          </div>
        ) : (
          <div className="space-y-3 p-4">
            <p className="text-sm text-muted-foreground">
              This document could not be loaded for placement. You can still
              send the request — boxes added here will be used.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={addLocation}>
              <Plus className="size-3.5" />
              Add signature box
            </Button>
          </div>
        )}
      </div>

      <p className="text-[0.7rem] text-muted-foreground">
        Drag a box to where the signer should sign, or click on a page to put
        the selected box there. Arrow keys nudge the selected box (Shift for
        bigger steps). The signed PDF is stamped exactly where the boxes are.
      </p>

      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((location, index) => (
            <li
              key={index}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs",
                selectedIndex === index
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground"
              )}
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedIndex(index);
                  viewerRef.current?.scrollToPage(location.page);
                }}
              >
                #{index + 1} · Page {location.page} ·{" "}
                {Math.round(location.x * 100)}%, {Math.round(location.y * 100)}%
              </button>
              <button
                type="button"
                aria-label={`Remove signature box ${index + 1}`}
                onClick={() => removeLocation(index)}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-dashed border-border-subtle px-3 py-2.5 text-[0.75rem] text-muted-foreground">
          No signature boxes yet — add one, or click where it should go.
        </p>
      )}
    </div>
  );
}

function PlacementNotice({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-[0.75rem] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
