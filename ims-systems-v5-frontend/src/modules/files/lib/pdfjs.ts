/**
 * The app's single pdf.js entry point.
 *
 * pdf.js is imported lazily: both pdfjs-dist builds ship top-level await, so
 * a static import makes the whole chunk fail to load if the bundler rejects
 * it (this once white-screened the app). A dynamic import inside a try/catch
 * means a pdf.js failure only degrades the viewer to its error state.
 */

import type * as PdfJs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { apiAuthHeaders, apiUrl } from "@/shared/lib/http/client";

export type PdfDocument = PdfJs.PDFDocumentProxy;
export type PdfPage = PdfJs.PDFPageProxy;

/** Where the viewer reads a PDF from. */
export type PdfSource =
  /** API path streamed with byte ranges and the user's auth headers. */
  | { kind: "api"; path: string }
  /** Any URL the browser may fetch directly (e.g. a signed storage URL). */
  | { kind: "url"; url: string }
  /** Bytes fetched by the caller. */
  | { kind: "bytes"; load: () => Promise<ArrayBuffer> };

export class PdfPasswordError extends Error {
  constructor() {
    super("This PDF is password protected");
    this.name = "PdfPasswordError";
  }
}

let pdfjsPromise: Promise<typeof PdfJs> | null = null;

export function loadPdfJs(): Promise<typeof PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs")
      .then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        return pdfjs;
      })
      .catch((error: unknown) => {
        pdfjsPromise = null; // allow a retry
        throw error;
      });
  }
  return pdfjsPromise;
}

/** Ranges of 256 KiB: few round trips, yet page 1 shows before the rest loads. */
const RANGE_CHUNK_SIZE = 256 * 1024;

export type OpenedPdf = {
  document: PdfDocument;
  /** Stop loading and free the worker-side document. */
  destroy: () => void;
};

export async function openPdf(source: PdfSource): Promise<OpenedPdf> {
  const pdfjs = await loadPdfJs();
  const common = {
    // Never compile fonts to JS (hardening; harmless for rendering).
    isEvalSupported: false,
    rangeChunkSize: RANGE_CHUNK_SIZE,
    // Fetch only what visible pages need; scrolling pulls in the rest.
    disableAutoFetch: true,
  };

  let params: Parameters<typeof pdfjs.getDocument>[0];
  if (source.kind === "api") {
    params = {
      ...common,
      url: apiUrl(source.path),
      httpHeaders: await apiAuthHeaders(),
      withCredentials: false,
    };
  } else if (source.kind === "url") {
    params = { ...common, url: source.url };
  } else {
    // Copy into a fresh Uint8Array: pdf.js may transfer the buffer.
    params = { ...common, data: new Uint8Array(await source.load()) };
  }

  const task = pdfjs.getDocument(params);
  try {
    const document = await task.promise;
    return { document, destroy: () => void task.destroy() };
  } catch (error) {
    void task.destroy();
    if (error instanceof Error && error.name === "PasswordException") {
      throw new PdfPasswordError();
    }
    throw error;
  }
}

/** Device pixel ratio for crisp canvases, capped to bound memory use. */
export function renderPixelRatio(): number {
  const ratio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return Math.min(Math.max(ratio, 1), 2);
}

/**
 * Render a page into a new canvas at `cssWidth` CSS pixels wide. Returns the
 * canvas once painted (so callers swap it in without a blank flash) and a
 * cancel handle.
 */
export function renderPageToCanvas(
  page: PdfPage,
  cssWidth: number
): { promise: Promise<HTMLCanvasElement>; cancel: () => void } {
  const base = page.getViewport({ scale: 1 });
  const ratio = renderPixelRatio();
  const viewport = page.getViewport({ scale: (cssWidth / base.width) * ratio });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  const context = canvas.getContext("2d");
  if (!context) {
    return {
      promise: Promise.reject(new Error("Canvas 2D is unavailable")),
      cancel: () => undefined,
    };
  }
  // pdf.js v4 accepts both canvas + canvasContext (types omit `canvas`).
  const task = page.render({
    canvasContext: context,
    canvas,
    viewport,
  } as Parameters<PdfPage["render"]>[0]);
  return {
    promise: task.promise.then(() => canvas),
    cancel: () => task.cancel(),
  };
}
