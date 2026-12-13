import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({
  listBinnedNodes: vi.fn(),
  restoreNode: vi.fn(),
  hardDeleteNode: vi.fn(),
}));
vi.mock("@/modules/document-management/api/document-management", () => api);

import { BinnedDocumentsPanel } from "@/modules/document-management/components/binned-documents-panel";
import { daysLeft, restoreWindowText } from "@/modules/document-management/lib/bin";

const DAY = 86_400_000;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BinnedDocumentsPanel />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("restore window", () => {
  it("counts days left and says when it has passed", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(daysLeft(new Date(now + 12 * DAY).toISOString(), now)).toBe(12);
    expect(restoreWindowText(new Date(now - 10 * DAY).toISOString(), now)).toBe(
      "20 days left to restore"
    );
    expect(restoreWindowText(new Date(now - 31 * DAY).toISOString(), now)).toBe(
      "No longer restorable"
    );
  });
});

describe("BinnedDocumentsPanel", () => {
  it("lists binned documents with who binned them and restores one", async () => {
    const deletedAt = new Date(Date.now() - 2 * DAY).toISOString();
    api.listBinnedNodes.mockResolvedValue({
      retentionDays: 30,
      items: [
        {
          id: "n1",
          repositoryId: "r1",
          repositoryName: "Health & Safety",
          reference: "DOC-10044",
          name: "Fire Risk Assessment.docx",
          type: "document",
          status: "Published",
          path: "Assessments",
          versions: 3,
          deletedAt,
          deletedBy: "u-1",
          deletedByName: "Quality Lead",
          restorableUntil: new Date(Date.parse(deletedAt) + 30 * DAY).toISOString(),
        },
      ],
    });
    api.restoreNode.mockResolvedValue({ id: "n1" });

    renderPanel();
    expect(await screen.findByText("Fire Risk Assessment.docx")).toBeTruthy();
    expect(screen.getByText("Quality Lead")).toBeTruthy();
    expect(screen.getByText("Health & Safety / Assessments")).toBeTruthy();
    expect(screen.getByText(/3 versions/)).toBeTruthy();
    expect(screen.getByText("28 days left")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Restore Fire Risk Assessment.docx" }));
    await waitFor(() => expect(api.restoreNode).toHaveBeenCalledWith("r1", "n1"));
  });

  it("says so when the bin is empty", async () => {
    api.listBinnedNodes.mockResolvedValue({ retentionDays: 30, items: [] });
    renderPanel();
    expect(await screen.findByText("No documents in the bin")).toBeTruthy();
  });
});
