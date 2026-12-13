import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

vi.mock("@/modules/files/components/viewers/pdf-viewer", () => ({
  PdfViewer: ({ source, sourceKey }: { source: { path: string }; sourceKey: string }) => (
    <div data-testid="pdf-viewer">{`${source.path} ${sourceKey}`}</div>
  ),
}));

vi.mock("@/modules/files/components/viewers/docx-viewer", () => ({
  DocxViewer: ({ url }: { url: string }) => <div data-testid="docx-viewer">{url}</div>,
}));

import { FilePreview } from "@/modules/files/components/file-preview";
import type { SignedFileSource } from "@/modules/files";

function withClient(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const getUrl = vi.fn(async () => ({ url: "https://s3/x", expiresInSeconds: 300 }));
const docx: SignedFileSource = {
  Name: "Policy.docx",
  sourceId: "document:n1",
  getUrl,
  contentPath: "/x/content",
};
// Office files other than .docx still preview as their PDF copy.
const legacyDoc: SignedFileSource = { ...docx, Name: "Policy.doc" };

describe("FilePreview with an Office file's PDF copy", () => {
  afterEach(cleanup);

  it("shows the PDF copy in the PDF viewer, without a storage URL", () => {
    render(
      withClient(
        <FilePreview file={{ ...legacyDoc, pdfCopy: { status: "ready", path: "/x/rendition" } }} />
      )
    );
    expect(screen.getByTestId("pdf-viewer").textContent).toBe(
      "/x/rendition document:n1:pdf"
    );
    expect(getUrl).not.toHaveBeenCalled();
  });

  it("says the preview is being prepared, and offers retry on failure", () => {
    const retry = vi.fn();
    const { rerender } = render(
      withClient(
        <FilePreview file={{ ...legacyDoc, pdfCopy: { status: "pending", path: "/x/rendition" } }} />
      )
    );
    expect(screen.getByText("Preparing preview…")).toBeTruthy();

    rerender(
      withClient(
        <FilePreview
          file={{
            ...legacyDoc,
            pdfCopy: { status: "failed", path: "/x/rendition", error: "Conversion timed out", retry },
          }}
        />
      )
    );
    expect(screen.getByText(/Conversion timed out/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(retry).toHaveBeenCalled();
  });

  it("opens Word files in Office Online from a signed URL, not the PDF copy", async () => {
    const { container } = render(
      withClient(
        <FilePreview
          file={{
            ...docx,
            getUrl: async () => ({
              url: "https://bucket.s3.amazonaws.com/Policy.docx?X-Amz-Signature=abc",
              expiresInSeconds: 300,
            }),
            getBytes: async () => new ArrayBuffer(4),
            pdfCopy: { status: "ready", path: "/x/rendition" },
          }}
        />
      )
    );
    const frame = await waitFor(() => {
      const element = container.querySelector("iframe");
      expect(element).toBeTruthy();
      return element!;
    });
    expect(frame.getAttribute("src")).toBe(
      "https://view.officeapps.live.com/op/embed.aspx?src=" +
        encodeURIComponent("https://bucket.s3.amazonaws.com/Policy.docx?X-Amz-Signature=abc")
    );
    expect(screen.queryByTestId("pdf-viewer")).toBeNull();
  });

  it("falls back to in-browser rendering when the URL is not public", async () => {
    const { container } = render(
      withClient(
        <FilePreview
          file={{
            ...docx,
            getUrl: async () => ({ url: "http://localhost:4000/f/Policy.docx", expiresInSeconds: 300 }),
          }}
        />
      )
    );
    const viewer = await waitFor(() => screen.getByTestId("docx-viewer"));
    expect(viewer.textContent).toBe("http://localhost:4000/f/Policy.docx");
    expect(container.querySelector("iframe")).toBeNull();
  });
});
