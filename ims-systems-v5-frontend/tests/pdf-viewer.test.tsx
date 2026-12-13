import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { openPdf, renderPageToCanvas } = vi.hoisted(() => ({
  openPdf: vi.fn(),
  renderPageToCanvas: vi.fn(),
}));

vi.mock("@/modules/files/lib/pdfjs", () => ({
  openPdf,
  renderPageToCanvas,
  PdfPasswordError: class PdfPasswordError extends Error {},
}));

import { PdfViewer } from "@/modules/files/components/viewers/pdf-viewer";

/** Page 2 is landscape, the rest portrait. */
function fakeDocument(numPages: number) {
  return {
    numPages,
    getPage: vi.fn(async (n: number) => ({
      getViewport: () =>
        n === 2 ? { width: 842, height: 595 } : { width: 595, height: 842 },
    })),
  };
}

// A wide panel: no thumbnail rail is drawn even with room for one.
Object.defineProperty(HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get: () => 1000,
});

describe("PdfViewer", () => {
  afterEach(cleanup);
  beforeEach(() => {
    openPdf.mockReset();
    renderPageToCanvas.mockReset();
    renderPageToCanvas.mockImplementation(() => ({
      promise: Promise.resolve(document.createElement("canvas")),
      cancel: () => undefined,
    }));
  });

  it("lays out every page at its true size and paints them", async () => {
    const doc = fakeDocument(3);
    openPdf.mockResolvedValue({ document: doc, destroy: vi.fn() });

    render(
      <PdfViewer
        source={{ kind: "api", path: "/x/content" }}
        sourceKey="document:1"
        fileName="Policy.pdf"
        renderPageOverlay={({ pageNumber, size }) => (
          <span>{`overlay ${pageNumber} ${size.width}x${size.height}`}</span>
        )}
      />
    );

    expect(openPdf).toHaveBeenCalledWith({ kind: "api", path: "/x/content" });
    await waitFor(() => expect(screen.getByText("overlay 3 595x842")).toBeTruthy());
    // The landscape page gets its own size once read.
    await waitFor(() => expect(screen.getByText("overlay 2 842x595")).toBeTruthy());

    const page1 = screen.getByLabelText("Page 1");
    const page2 = screen.getByLabelText("Page 2");
    expect(parseFloat(page1.style.height)).toBeGreaterThan(parseFloat(page1.style.width));
    expect(parseFloat(page2.style.width)).toBeGreaterThan(parseFloat(page2.style.height));

    // No IntersectionObserver in jsdom: pages count as visible and paint.
    await waitFor(() => expect(page1.querySelector("canvas")).toBeTruthy());

    // Page counter, and no thumbnail rail.
    expect(screen.queryByRole("button", { name: "Go to page 3" })).toBeNull();
    expect(screen.queryByLabelText("Page thumbnails")).toBeNull();
    expect(screen.getByText("/ 3")).toBeTruthy();
  });

  it("opens each source once, not on every render", async () => {
    openPdf.mockResolvedValue({ document: fakeDocument(1), destroy: vi.fn() });
    const { rerender } = render(
      <PdfViewer source={{ kind: "url", url: "a" }} sourceKey="k1" fileName="a.pdf" />
    );
    await waitFor(() => expect(screen.getByLabelText("Page 1")).toBeTruthy());
    rerender(<PdfViewer source={{ kind: "url", url: "b" }} sourceKey="k1" fileName="a.pdf" />);
    expect(openPdf).toHaveBeenCalledTimes(1);
  });

  it("shows an error with retry and download when the PDF can't load", async () => {
    openPdf.mockRejectedValueOnce(new Error("boom"));
    openPdf.mockResolvedValueOnce({ document: fakeDocument(1), destroy: vi.fn() });
    const onDownload = vi.fn();
    render(
      <PdfViewer
        source={{ kind: "api", path: "/x" }}
        sourceKey="k"
        fileName="a.pdf"
        onDownload={onDownload}
      />
    );
    await waitFor(() =>
      expect(screen.getByText("This PDF could not be loaded.")).toBeTruthy()
    );
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    });
    await waitFor(() => expect(screen.getByLabelText("Page 1")).toBeTruthy());
  });
});
