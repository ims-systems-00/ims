import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

vi.mock("@/modules/document-management/api/document-management", () => ({
  getNodeVersions: vi.fn(async () => [
    {
      id: "node-v1",
      name: "policy.pdf",
      reference: "DOC-1",
      status: "Archived",
      documentData: {
        dvID: 1,
        storageInfo: { Name: "policy.pdf", Key: "k1", key: "k1", Bucket: "b" },
        owners: [],
      },
      updatedOn: "2026-01-01T00:00:00.000Z",
      createdOn: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "node-v2",
      name: "policy.pdf",
      reference: "DOC-1",
      status: "Published",
      documentData: {
        dvID: 2,
        storageInfo: { Name: "policy.pdf", Key: "k2", key: "k2", Bucket: "b" },
        owners: [],
      },
      updatedOn: "2026-02-01T00:00:00.000Z",
      createdOn: "2026-02-01T00:00:00.000Z",
    },
  ]),
  shareDocument: vi.fn(async () => ({
    sharedWith: ["partner@example.com"],
    expiresAt: "2026-03-01T00:00:00.000Z",
  })),
  inviteSignatures: vi.fn(async () => []),
  listPreservedReviewers: vi.fn(async () => []),
  listSignatures: vi.fn(async () => []),
}));

vi.mock("@/modules/files", () => ({
  downloadFile: vi.fn(async () => undefined),
  FilePreviewModal: () => null,
  useFileViewUrlQuery: () => ({ data: undefined, isLoading: false }),
  previewNameOf: (file: { Name: string }) => file.Name,
  // Two A4 pages; overlays drawn like the real viewer does.
  PdfViewer: ({
    renderPageOverlay,
    toolbarExtra,
  }: {
    renderPageOverlay?: (context: unknown) => unknown;
    toolbarExtra?: unknown;
  }) => (
    <div>
      {toolbarExtra as never}
      {[1, 2].map((pageNumber) => (
        <div key={pageNumber} style={{ position: "relative" }}>
          {renderPageOverlay?.({
            pageNumber,
            size: { width: 595, height: 842 },
            cssWidth: 595,
            cssHeight: 842,
          }) as never}
        </div>
      ))}
    </div>
  ),
}));

vi.mock("@/modules/users/hooks/use-users", () => ({
  useUsersQuery: () => ({
    data: { items: [], page: 1, pageSize: 100, total: 0, totalPages: 1 },
    isLoading: false,
  }),
}));

import * as dmApi from "@/modules/document-management/api/document-management";
import { DocumentVersionsPanel } from "@/modules/document-management/components/document-versions-panel";
import { ShareDocumentDialog } from "@/modules/document-management/components/share-document-dialog";
import { SignaturePlacementEditor } from "@/modules/document-management/components/signature-placement-editor";
import type {
  DocumentTreeNode,
  SignatureLocation,
} from "@/modules/document-management/types";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function withQueryClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const nodeFixture = {
  id: "node-1",
  repositoryId: "repo-1",
  name: "policy.pdf",
  type: "document",
  status: "Published",
} as unknown as DocumentTreeNode;

describe("DocumentVersionsPanel", () => {
  it("renders the version family returned by the API", async () => {
    render(
      withQueryClient(
        <MemoryRouter>
          <DocumentVersionsPanel
            repositoryId="repo-1"
            nodeId="node-1"
            userNames={{}}
          />
        </MemoryRouter>
      )
    );

    await waitFor(() => expect(screen.getByText("v2")).toBeTruthy());
    expect(screen.getByText("v1")).toBeTruthy();
    expect(dmApi.getNodeVersions).toHaveBeenCalledWith("repo-1", "node-1");
  });
});

describe("ShareDocumentDialog", () => {
  it("collects recipient emails and shares via the API", async () => {
    render(
      withQueryClient(
        <MemoryRouter>
          <ShareDocumentDialog
            open
            onOpenChange={() => undefined}
            repositoryId="repo-1"
            node={nodeFixture}
          />
        </MemoryRouter>
      )
    );

    fireEvent.change(screen.getByLabelText(/Recipient emails/i), {
      target: { value: "partner@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("partner@example.com")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() =>
      expect(dmApi.shareDocument).toHaveBeenCalledWith("repo-1", "node-1", {
        emails: ["partner@example.com"],
        message: undefined,
      })
    );
  });
});

describe("SignaturePlacementEditor", () => {
  const pdfFile = {
    Name: "policy.pdf",
    sourceId: "document:node-1",
    extension: "pdf",
    getUrl: async () => ({ url: "memory://policy.pdf", expiresInSeconds: 300 }),
    contentPath: "/document-repositories/repo-1/nodes/node-1/content",
  };

  it("adds a draggable signature box on the PDF page", () => {
    function Harness() {
      const [locations, setLocations] = useState<SignatureLocation[]>([]);
      return (
        <>
          <SignaturePlacementEditor
            value={locations}
            onChange={setLocations}
            file={pdfFile}
          />
          <span>{locations.length} location(s)</span>
        </>
      );
    }

    render(withQueryClient(<Harness />));
    // Visual editor: every page gets a placement surface.
    expect(screen.getByTestId("signature-page-1")).toBeTruthy();
    expect(screen.getByTestId("signature-page-2")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /Add signature box/i })
    );
    expect(screen.getByText("1 location(s)")).toBeTruthy();
    const box = screen.getByLabelText(/Signature box 1 on page 1/i);
    // Drawn at the stamp's true size: 200×68 pt on an A4 page.
    expect(box.style.width).toBe(`${(200 / 595) * 100}%`);
    expect(screen.getByText(/Page 1 · 33%, 45%/i)).toBeTruthy();

    // Arrow keys nudge the selected box.
    fireEvent.keyDown(box, { key: "ArrowRight", shiftKey: true });
    expect(screen.getByText(/Page 1 · 38%, 45%/i)).toBeTruthy();
  });

  it("places a box on the page that was clicked", () => {
    function Harness() {
      const [locations, setLocations] = useState<SignatureLocation[]>([]);
      return (
        <>
          <SignaturePlacementEditor
            value={locations}
            onChange={setLocations}
            file={pdfFile}
          />
          <span>{JSON.stringify(locations)}</span>
        </>
      );
    }
    render(withQueryClient(<Harness />));
    const page2 = screen.getByTestId("signature-page-2");
    page2.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 595, height: 842 }) as DOMRect;
    fireEvent.click(page2, { clientX: 297, clientY: 700 });
    expect(screen.getByLabelText(/Signature box 1 on page 2/i)).toBeTruthy();

    // Delete removes the selected box.
    fireEvent.keyDown(screen.getByLabelText(/Signature box 1 on page 2/i), {
      key: "Delete",
    });
    expect(screen.queryByLabelText(/Signature box 1/i)).toBeNull();
  });

  it("places boxes on an Office file's PDF copy once it is ready", () => {
    function Harness() {
      const [locations, setLocations] = useState<SignatureLocation[]>([]);
      return (
        <SignaturePlacementEditor
          value={locations}
          onChange={setLocations}
          file={{
            ...pdfFile,
            Name: "policy.docx",
            pdfCopy: { status: "ready", path: "/x/rendition" },
          }}
        />
      );
    }
    render(withQueryClient(<Harness />));
    expect(screen.getByTestId("signature-page-1")).toBeTruthy();
  });

  it("waits for, or offers to retry, an Office file's PDF copy", () => {
    const retry = vi.fn();
    const { rerender } = render(
      withQueryClient(
        <SignaturePlacementEditor
          value={[]}
          onChange={() => undefined}
          file={{
            ...pdfFile,
            Name: "policy.docx",
            pdfCopy: { status: "pending", path: "/x/rendition" },
          }}
        />
      )
    );
    expect(screen.getByText(/Preparing a PDF version for signing/i)).toBeTruthy();

    rerender(
      withQueryClient(
        <SignaturePlacementEditor
          value={[]}
          onChange={() => undefined}
          file={{
            ...pdfFile,
            Name: "policy.docx",
            pdfCopy: {
              status: "failed",
              path: "/x/rendition",
              error: "The file is password protected",
              retry,
            },
          }}
        />
      )
    );
    expect(screen.getByText(/password protected/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(retry).toHaveBeenCalled();
    expect(screen.queryByTestId("signature-page-1")).toBeNull();
  });

  it("explains that non-PDF files cannot be placed yet", () => {
    render(
      withQueryClient(
        <SignaturePlacementEditor
          value={[]}
          onChange={() => undefined}
          file={{ ...pdfFile, Name: "policy.docx" }}
        />
      )
    );

    expect(
      screen.getByText(/Visual signature placement is available for PDF/i)
    ).toBeTruthy();
    expect(screen.queryByTestId("signature-page-1")).toBeNull();
  });
});
