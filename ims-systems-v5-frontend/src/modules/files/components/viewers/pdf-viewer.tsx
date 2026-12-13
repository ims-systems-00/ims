import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import {
  openPdf,
  PdfPasswordError,
  renderPageToCanvas,
  type PdfDocument,
  type PdfSource,
} from "../../lib/pdfjs";

/** Page size in PDF points, rotation applied (what the reader sees). */
export type PdfPageSize = { width: number; height: number };

export type PdfPageOverlayContext = {
  pageNumber: number;
  size: PdfPageSize;
  cssWidth: number;
  cssHeight: number;
};

export type PdfViewerHandle = {
  scrollToPage: (pageNumber: number) => void;
};

type PdfViewerProps = {
  source: PdfSource;
  /** Stable id of the file: the document reloads only when this changes. */
  sourceKey: string;
  fileName: string;
  /** Stretch to fill the parent instead of a fixed height. */
  fill?: boolean;
  className?: string;
  onDownload?: () => void;
  downloading?: boolean;
  /** Extra toolbar controls (right side, before download). */
  toolbarExtra?: ReactNode;
  /** Drawn over each page, sized to it (e.g. signature boxes). */
  renderPageOverlay?: (context: PdfPageOverlayContext) => ReactNode;
  onPageChange?: (pageNumber: number) => void;
  ref?: Ref<PdfViewerHandle>;
};

const PAGE_GAP = 16;
const PAGE_PADDING = 24;
const MAX_FIT_WIDTH = 960;
/** Read every page size up front for documents up to this many pages. */
const EAGER_SIZE_PAGES = 300;
const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

type LoadState =
  | { status: "loading" }
  | { status: "ready"; document: PdfDocument }
  | { status: "error"; message: string };

/**
 * The app's PDF viewer: continuous scroll with placeholders at each page's
 * true size, pages rendered only near the viewport (and released when far
 * away), crisp on high-density screens, and a slim toolbar.
 * Reads through pdf.js with byte ranges, so large files start fast.
 */
export function PdfViewer({
  source,
  sourceKey,
  fileName,
  fill = false,
  className,
  onDownload,
  downloading = false,
  toolbarExtra,
  renderPageOverlay,
  onPageChange,
  ref,
}: PdfViewerProps) {
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const zoomAnchorRef = useRef<{ page: number; fraction: number } | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [sizes, setSizes] = useState<PdfPageSize[]>([]);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageDraft, setPageDraft] = useState<string | null>(null);

  // Open the document once per source.
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setLoad({ status: "loading" });
    setSizes([]);
    setCurrentPage(1);

    (async () => {
      try {
        const opened = await openPdf(sourceRef.current);
        if (cancelled) {
          opened.destroy();
          return;
        }
        destroy = opened.destroy;
        const doc = opened.document;
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        if (cancelled) return;
        // Every page starts at page 1's size; real sizes follow below.
        setSizes(
          Array.from({ length: doc.numPages }, () => ({
            width: first.width,
            height: first.height,
          }))
        );
        setLoad({ status: "ready", document: doc });

        const eager = Math.min(doc.numPages, EAGER_SIZE_PAGES);
        let pending: Array<[number, PdfPageSize]> = [];
        for (let n = 2; n <= eager; n += 1) {
          const viewport = (await doc.getPage(n)).getViewport({ scale: 1 });
          if (cancelled) return;
          if (
            Math.abs(viewport.width - first.width) > 0.5 ||
            Math.abs(viewport.height - first.height) > 0.5
          ) {
            pending.push([n - 1, { width: viewport.width, height: viewport.height }]);
          }
          if (pending.length && (n % 20 === 0 || n === eager)) {
            const batch = pending;
            pending = [];
            setSizes((current) => {
              const next = current.slice();
              for (const [index, size] of batch) next[index] = size;
              return next;
            });
          }
        }
      } catch (error) {
        if (cancelled) return;
        setLoad({
          status: "error",
          message:
            error instanceof PdfPasswordError
              ? "This PDF is password protected and cannot be previewed."
              : "This PDF could not be loaded.",
        });
      }
    })();

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [sourceKey, reloadKey]);

  // The scroll-area width drives the fit-to-width scale.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setViewportWidth(scroller.clientWidth);
    });
    observer.observe(scroller);
    setViewportWidth(scroller.clientWidth);
    return () => observer.disconnect();
  }, [load.status]);

  const numPages = sizes.length;
  const referenceWidth = sizes[0]?.width ?? 612;
  const available = Math.max(
    160,
    Math.min(viewportWidth || 800, MAX_FIT_WIDTH + PAGE_PADDING * 2) -
      PAGE_PADDING * 2
  );
  const scale = (available / referenceWidth) * zoom;

  const scrollToPage = useCallback(
    (pageNumber: number, behavior: ScrollBehavior = "smooth") => {
      const scroller = scrollRef.current;
      const element = pageRefs.current[pageNumber - 1];
      if (!scroller || !element) return;
      scroller.scrollTo({ top: element.offsetTop - PAGE_GAP / 2, behavior });
    },
    []
  );

  useImperativeHandle(ref, () => ({ scrollToPage }), [scrollToPage]);

  // Track the page under the upper third of the viewport.
  const updateCurrentPage = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const probe = scroller.scrollTop + scroller.clientHeight * 0.35;
    let page = 1;
    for (let i = 0; i < pageRefs.current.length; i += 1) {
      const element = pageRefs.current[i];
      if (!element) continue;
      if (element.offsetTop <= probe) page = i + 1;
      else break;
    }
    setCurrentPage((previous) => (previous === page ? previous : page));
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateCurrentPage);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [updateCurrentPage, load.status]);

  useEffect(() => {
    onPageChange?.(currentPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- page changes only
  }, [currentPage]);

  // Keep the reader's place when zooming.
  function changeZoom(next: number) {
    const scroller = scrollRef.current;
    const element = pageRefs.current[currentPage - 1];
    if (scroller && element && element.offsetHeight > 0) {
      zoomAnchorRef.current = {
        page: currentPage,
        fraction: (scroller.scrollTop - element.offsetTop) / element.offsetHeight,
      };
    }
    setZoom(next);
  }

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    const scroller = scrollRef.current;
    const element = anchor ? pageRefs.current[anchor.page - 1] : null;
    if (anchor && scroller && element) {
      scroller.scrollTop = element.offsetTop + anchor.fraction * element.offsetHeight;
    }
  }, [zoom]);

  const zoomIndex = ZOOM_STEPS.indexOf(zoom);

  function commitPageDraft() {
    if (pageDraft === null) return;
    const next = Number(pageDraft);
    setPageDraft(null);
    if (Number.isFinite(next) && numPages > 0) {
      scrollToPage(Math.min(numPages, Math.max(1, Math.round(next))));
    }
  }

  const ready = load.status === "ready" ? load.document : null;

  return (
    <div
      className={cn(
        "flex min-h-0 w-full flex-col overflow-hidden bg-muted/40",
        fill ? "h-full flex-1" : "h-[70vh] min-h-[28rem]",
        className
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle bg-card/90 px-2 py-1.5 backdrop-blur">
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Previous page"
            disabled={!ready || currentPage <= 1}
            onClick={() => scrollToPage(currentPage - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <div className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
            <input
              aria-label="Page number"
              inputMode="numeric"
              disabled={!ready}
              className="h-6 w-9 rounded border border-border-subtle bg-background px-1 text-center text-xs text-foreground outline-none focus:border-primary"
              value={pageDraft ?? String(currentPage)}
              onChange={(event) => setPageDraft(event.target.value.replace(/\D/g, ""))}
              onBlur={commitPageDraft}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitPageDraft();
                if (event.key === "Escape") setPageDraft(null);
              }}
            />
            <span>/ {numPages || "–"}</span>
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Next page"
            disabled={!ready || currentPage >= numPages}
            onClick={() => scrollToPage(currentPage + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>

        <div className="mx-1 h-4 w-px bg-border-subtle" />

        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Zoom out"
            disabled={!ready || zoomIndex === 0}
            onClick={() => changeZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)]!)}
          >
            <ZoomOut className="size-4" />
          </Button>
          <button
            type="button"
            className="h-6 min-w-[4.5rem] rounded px-1.5 text-xs tabular-nums text-muted-foreground hover:bg-muted disabled:opacity-50"
            disabled={!ready || zoom === 1}
            title="Fit to width"
            onClick={() => changeZoom(1)}
          >
            {zoom === 1 ? "Fit width" : `${Math.round(zoom * 100)}%`}
          </button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label="Zoom in"
            disabled={!ready || zoomIndex === ZOOM_STEPS.length - 1}
            onClick={() =>
              changeZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)]!)
            }
          >
            <ZoomIn className="size-4" />
          </Button>
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {toolbarExtra}
          {onDownload ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={`Download ${fileName}`}
              disabled={downloading}
              onClick={onDownload}
            >
              {downloading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div
          ref={scrollRef}
          tabIndex={0}
          aria-label={`${fileName}, ${numPages} page${numPages === 1 ? "" : "s"}`}
          className="relative min-h-0 flex-1 overflow-auto outline-none"
        >
          {load.status === "loading" ? (
            <div className="flex h-full min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading document…
            </div>
          ) : null}

          {load.status === "error" ? (
            <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-8 text-center">
              <AlertTriangle className="size-5 text-muted-foreground" />
              <p className="max-w-sm text-sm text-muted-foreground">{load.message}</p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  <RotateCw className="size-3.5" />
                  Try again
                </Button>
                {onDownload ? (
                  <Button type="button" size="sm" onClick={onDownload} disabled={downloading}>
                    <Download className="size-3.5" />
                    Download
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {ready ? (
            <div
              className="mx-auto flex w-max min-w-full flex-col items-center"
              style={{ padding: PAGE_PADDING, gap: PAGE_GAP }}
            >
              {sizes.map((size, index) => (
                <PdfPageView
                  key={index}
                  document={ready}
                  pageNumber={index + 1}
                  size={size}
                  cssWidth={Math.round(size.width * scale)}
                  cssHeight={Math.round(size.height * scale)}
                  rootRef={scrollRef}
                  pageRef={(element) => {
                    pageRefs.current[index] = element;
                  }}
                  onRetry={() => setReloadKey((key) => key + 1)}
                  overlay={renderPageOverlay}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** True while the element is within `margin` of the root's viewport. */
function useNearViewport(
  elementRef: React.RefObject<HTMLElement | null>,
  rootRef: React.RefObject<HTMLElement | null>,
  margin: string
): boolean {
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === "undefined"
  );
  useEffect(() => {
    const element = elementRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setNear(entry.isIntersecting);
      },
      { root: rootRef.current, rootMargin: margin }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [elementRef, rootRef, margin]);
  return near;
}

/**
 * Paint `pageNumber` into `host` at `cssWidth` while `active`; the new canvas
 * replaces the old one only once painted (no blank flash on resize/zoom).
 * Inactive pages are released to keep memory flat on long documents.
 */
function usePageCanvas(
  host: React.RefObject<HTMLDivElement | null>,
  document: PdfDocument,
  pageNumber: number,
  cssWidth: number,
  active: boolean,
  debounceMs: number
): { painted: boolean; failed: boolean } {
  const [painted, setPainted] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (!active) {
      element.replaceChildren();
      setPainted(false);
      return;
    }
    if (cssWidth < 1) return;
    let cancelled = false;
    let cancelRender: (() => void) | null = null;
    const timer = setTimeout(async () => {
      try {
        const page = await document.getPage(pageNumber);
        if (cancelled) return;
        const task = renderPageToCanvas(page, cssWidth);
        cancelRender = task.cancel;
        const canvas = await task.promise;
        if (cancelled) return;
        element.replaceChildren(canvas);
        setFailed(false);
        setPainted(true);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof Error && error.name === "RenderingCancelledException") {
          return;
        }
        setFailed(true);
      }
    }, element.childElementCount ? debounceMs : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelRender?.();
    };
  }, [host, document, pageNumber, cssWidth, active, debounceMs]);

  return { painted, failed };
}

function PdfPageView({
  document,
  pageNumber,
  size,
  cssWidth,
  cssHeight,
  rootRef,
  pageRef,
  onRetry,
  overlay,
}: {
  document: PdfDocument;
  pageNumber: number;
  size: PdfPageSize;
  cssWidth: number;
  cssHeight: number;
  rootRef: React.RefObject<HTMLDivElement | null>;
  pageRef: (element: HTMLDivElement | null) => void;
  onRetry: () => void;
  overlay?: (context: PdfPageOverlayContext) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const near = useNearViewport(containerRef, rootRef, "150% 0px");
  const { painted, failed } = usePageCanvas(
    hostRef,
    document,
    pageNumber,
    cssWidth,
    near,
    120
  );

  return (
    <div
      ref={(element) => {
        containerRef.current = element;
        pageRef(element);
      }}
      data-page-number={pageNumber}
      aria-label={`Page ${pageNumber}`}
      className="relative shrink-0 overflow-hidden rounded-[3px] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.08),0_8px_24px_-8px_rgba(15,23,42,0.18)] ring-1 ring-black/5"
      style={{ width: cssWidth, height: cssHeight }}
    >
      <div
        ref={hostRef}
        className={cn(
          "absolute inset-0 transition-opacity duration-300 ease-out",
          painted ? "opacity-100" : "opacity-0"
        )}
      />
      {!painted && !failed ? (
        <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-white to-muted/30" />
      ) : null}
      {failed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          Page {pageNumber} could not be shown.
          <button type="button" className="underline" onClick={onRetry}>
            Reload document
          </button>
        </div>
      ) : null}
      {overlay ? (
        <div className="absolute inset-0">
          {overlay({ pageNumber, size, cssWidth, cssHeight })}
        </div>
      ) : null}
    </div>
  );
}
