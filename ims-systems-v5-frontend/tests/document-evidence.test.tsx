import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const api = vi.hoisted(() => ({
  getEvidenceCoverage: vi.fn(),
  listEvidenceSuggestions: vi.fn(),
  confirmEvidenceTypes: vi.fn(),
  suggestEvidenceTypes: vi.fn(),
}));

vi.mock("@/modules/document-management/api/document-management", () => api);

import { EvidenceCoverageCard } from "@/modules/document-management/components/evidence-coverage-card";
import { PublishEvidenceDialog } from "@/modules/document-management/components/publish-evidence-dialog";
import type { DocumentTreeNode } from "@/modules/document-management/types";

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const coverage = {
  total: 461,
  evidence: 0,
  notEvidence: 0,
  unclassified: 459,
  suggested: 2,
  suggestedEvidence: 2,
  byType: {},
  canConfirm: true,
};

function suggestion(id: string, name: string, type: string, confidence: number) {
  return {
    id,
    repositoryId: "r1",
    repositoryName: "Policies",
    reference: `DOC-${id}`,
    name,
    path: "Health and safety",
    purpose: "Policy",
    reviewDate: null,
    suggestion: {
      type,
      confidence,
      reason: "Name match",
      source: "alice",
      suggestedAt: "2026-12-03T00:00:00.000Z",
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EvidenceCoverageCard", () => {
  it("shows how many documents count, with the key types at 0", async () => {
    api.getEvidenceCoverage.mockResolvedValue(coverage);
    wrap(<EvidenceCoverageCard />);

    expect(await screen.findByText(/published\s+documents count as evidence/)).toBeTruthy();
    expect(screen.getByText("461")).toBeTruthy();
    expect(screen.getByText(/Health and safety policy/)).toBeTruthy();
    expect(screen.getByText(/Fire risk assessment/)).toBeTruthy();
    expect(screen.getByText(/Employers' liability insurance/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Ask ALICE to type 459 documents/ })
    ).toBeTruthy();
  });

  it("confirms the admin's choices, including an override", async () => {
    api.getEvidenceCoverage.mockResolvedValue(coverage);
    api.listEvidenceSuggestions.mockResolvedValue({
      items: [
        suggestion("a", "H&S Policy.pdf", "policy.hs", 0.9),
        suggestion("b", "Insurance 2026.pdf", "fin.insurance.pl", 0.4),
      ],
      page: 1,
      pageSize: 100,
      total: 2,
      totalPages: 1,
    });
    api.confirmEvidenceTypes.mockResolvedValue({ confirmed: 2, evidence: 2 });
    wrap(<EvidenceCoverageCard />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 2 suggestions/ }));
    await screen.findByText("H&S Policy.pdf");

    // Low confidence starts unticked; the admin corrects the type, which ticks it.
    const second = screen.getByText("Insurance 2026.pdf").closest("li")!;
    expect(
      (within(second).getByRole("checkbox") as HTMLInputElement).checked
    ).toBe(false);
    fireEvent.change(within(second).getByRole("combobox"), {
      target: { value: "fin.insurance.el" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Confirm 2/ }));
    await waitFor(() =>
      expect(api.confirmEvidenceTypes).toHaveBeenCalledWith([
        { nodeId: "a", evidenceType: "policy.hs" },
        { nodeId: "b", evidenceType: "fin.insurance.el" },
      ])
    );
  });
});

describe("PublishEvidenceDialog", () => {
  it("will not approve until the evidence question is answered", async () => {
    const onApprove = vi.fn();
    const node = {
      id: "n1",
      name: "FRA.pdf",
      documentData: { evidenceType: null, evidenceSuggestion: null },
    } as unknown as DocumentTreeNode;
    wrap(
      <PublishEvidenceDialog node={node} onOpenChange={() => {}} onApprove={onApprove} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Choose what this document proves")).toBeTruthy();
    expect(onApprove).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "fire.risk.assessment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith("fire.risk.assessment"));
  });
});
