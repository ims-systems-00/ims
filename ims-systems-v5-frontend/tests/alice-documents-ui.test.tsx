/**
 * ALICE × Documents UI: citation location labels and the "mark reviewed"
 * proposal (exact documents, saved one by one, counted only when the server
 * shows the new date).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/modules/document-management/api/document-management", async (orig) => ({
  ...(await orig<typeof import("@/modules/document-management/api/document-management")>()),
  reviewDocument: vi.fn(),
  getDocumentTreeNode: vi.fn(),
}));

import * as dmApi from "@/modules/document-management/api/document-management";
import { citationLocationLabel } from "@/modules/ai/components/alice-citation-chip";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { ActionOutcomeHost } from "@/shared/components/action-outcome";
import { useOutcomeQueue } from "@/shared/components/action-outcome/outcome-store";
import { ApiClientError } from "@/shared/lib/http/errors";
import type { AiChatProposal } from "@/modules/ai/types-chat";

afterEach(() => {
  cleanup();
  useOutcomeQueue.setState({ queue: [] });
  vi.clearAllMocks();
});

describe("citation location", () => {
  it("shows reference, version, section and page for a document passage", () => {
    expect(
      citationLocationLabel({
        module: "documents",
        id: "n1",
        reference: "DOC-012",
        title: "Information Security Policy",
        href: "/documents",
        cite: { kind: "document", version: 3, section: "4.2 Access control", page: 7 },
      })
    ).toBe("DOC-012 · v3 · §4.2 Access control · p.7");
  });

  it("names the file for an attachment and leaves plain records alone", () => {
    expect(
      citationLocationLabel({
        module: "risks",
        id: "r1",
        reference: "RK-004",
        title: "Fire risk assessment.pdf (on Risk RK-004)",
        href: "/risks",
        cite: { kind: "attachment", page: 1, fileName: "Fire risk assessment.pdf", parentLabel: "Risk RK-004" },
      })
    ).toBe("RK-004 · Fire risk assessment.pdf · p.1");
    expect(
      citationLocationLabel({ module: "risks", id: "r2", reference: "RK-011", title: "Supplier insolvency", href: "/risks" })
    ).toBeNull();
  });
});

describe("mark documents reviewed proposal", () => {
  const next = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
  const proposal: AiChatProposal = {
    action: "mark_documents_reviewed",
    payload: {
      nextReviewDate: next,
      documents: [
        { documentId: "d1", repositoryId: "r1", reference: "DOC-011", title: "Health and Safety Policy", currentReviewDate: "2026-01-10", href: "/documents" },
        { documentId: "d2", repositoryId: "r1", reference: "DOC-019", title: "Lone Working Procedure", currentReviewDate: null, href: "/documents" },
      ],
    },
  };

  function renderCard(onDismiss = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AliceProposalCard proposal={proposal} onConfirm={vi.fn()} onDismiss={onDismiss} />
          <ActionOutcomeHost />
        </MemoryRouter>
      </QueryClientProvider>
    );
    return onDismiss;
  }

  it("saves exactly the listed documents and reports the one the server refused", async () => {
    vi.mocked(dmApi.reviewDocument).mockImplementation(async (_repo, nodeId) => {
      if (nodeId === "d2") {
        throw new ApiClientError({ message: "Only document owners can record a review", status: 403, code: "FORBIDDEN" });
      }
      return { id: nodeId } as never;
    });
    vi.mocked(dmApi.getDocumentTreeNode).mockResolvedValue({
      id: "d1",
      documentData: { reviewDate: `${next}T00:00:00.000Z` },
    } as never);
    const onDismiss = renderCard();

    expect(screen.getByText("Mark these 2 documents reviewed?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mark 2 reviewed" }));

    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(dmApi.reviewDocument).toHaveBeenCalledTimes(2);
    expect(dmApi.reviewDocument).toHaveBeenCalledWith("r1", "d1", {
      outcome: "no-change",
      nextReviewDate: next,
      note: undefined,
    });
    // Only the document that saved is read back and counted.
    expect(dmApi.getDocumentTreeNode).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("1 of 2 documents marked reviewed")).toBeInTheDocument();
    expect(screen.getByText(/DOC-019 not changed: Only document owners can record a review/)).toBeInTheDocument();
  });

  it("does not count a document whose new date did not save, and keeps the card when none did", async () => {
    vi.mocked(dmApi.reviewDocument).mockResolvedValue({ id: "x" } as never);
    vi.mocked(dmApi.getDocumentTreeNode).mockResolvedValue({
      id: "x",
      documentData: { reviewDate: "2026-01-10T00:00:00.000Z" },
    } as never);
    const onDismiss = renderCard();

    await userEvent.click(screen.getByRole("button", { name: "Mark 2 reviewed" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/None of the 2 documents was marked reviewed/);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
