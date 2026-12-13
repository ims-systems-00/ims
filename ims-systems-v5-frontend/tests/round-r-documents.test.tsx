/**
 * Release 4 Dec 2026, round 3 documents: R11 (new version form), R13
 * (overdue review state) and the review defaults for R8.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const addDocumentVersion = vi.fn();
vi.mock("@/modules/document-management/api/document-management", async (orig) => ({
  ...(await orig<object>()),
  addDocumentVersion: (...args: unknown[]) => addDocumentVersion(...args),
}));
vi.mock("@/modules/files", async (orig) => ({
  ...(await orig<object>()),
  uploadFileViaHandler: vi.fn().mockResolvedValue({ Name: "x.pdf", Key: "k", key: "k", Bucket: "b" }),
}));
vi.mock("@/modules/users/hooks/use-users", async (orig) => ({
  ...(await orig<object>()),
  useUsersQuery: () => ({ data: { items: [] } }),
}));

import { NewVersionSheet } from "@/modules/document-management/components/new-version-sheet";
import { ApiClientError } from "@/shared/lib/http/errors";
import {
  newVersionFileProblem,
  versionRoute,
} from "@/modules/document-management/lib/version-upload";
import {
  defaultNextReview,
  documentReviewState,
  effectiveReviewDate,
} from "@/modules/document-management/lib/review-state";
import type { DocumentTreeNode } from "@/modules/document-management/types";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const node = {
  id: "n1",
  name: "policy.pdf",
  reference: "DOC-1",
  parentNodeId: null,
  status: "Published",
  documentData: {
    storageInfo: { Name: "policy.pdf", Key: "k1", key: "k1", Bucket: "b" },
    purpose: "Document",
    authorisation: [],
    owners: [],
    dvID: 1,
    reviewDate: null,
  },
} as unknown as DocumentTreeNode;

function renderSheet(onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NewVersionSheet open onOpenChange={onOpenChange} repositoryId="r1" node={node} mode="version" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return onOpenChange;
}

describe("R11 new version upload", () => {
  it("checks the file type before uploading", () => {
    expect(newVersionFileProblem({ name: "v2.docx", size: 10 }, "policy.pdf")).toMatch(/Upload a \.pdf file/);
    expect(newVersionFileProblem({ name: "Renamed.PDF", size: 10 }, "policy.pdf")).toBeNull();
    expect(newVersionFileProblem({ name: "empty.pdf", size: 0 }, "policy.pdf")).toMatch(/empty/);
  });

  it("never makes the uploader their own approver", () => {
    expect(versionRoute({ purpose: "Document", priorAuthoriserIds: [] })).toEqual({ kind: "publish" });
    expect(versionRoute({ purpose: "Policy", priorAuthoriserIds: [] })).toEqual({ kind: "needs-approver" });
    expect(versionRoute({ purpose: "Policy", priorAuthoriserIds: ["u2", "u2"] })).toEqual({ kind: "approval", authoriserIds: ["u2"] });
  });

  it("keeps the sheet open and shows the server's reason on a 400", async () => {
    addDocumentVersion.mockRejectedValue(
      new ApiClientError({ message: "This file is identical to the current version (v1).", status: 400, code: "VALIDATION_ERROR" })
    );
    const user = userEvent.setup();
    const onOpenChange = renderSheet();
    await user.upload(screen.getByLabelText(/File/), new File(["x"], "policy-v2.pdf", { type: "application/pdf" }));
    await user.type(screen.getByLabelText(/What changed/), "New scope");
    await user.click(screen.getByRole("button", { name: "Create version" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/identical to the current version/);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("refuses a different file type without calling the server", async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderSheet();
    await user.upload(screen.getByLabelText(/File/), new File(["x"], "policy.docx"));
    await user.type(screen.getByLabelText(/What changed/), "New scope");
    await user.click(screen.getByRole("button", { name: "Create version" }));
    await waitFor(() => expect(screen.getAllByText(/Upload a \.pdf file/).length).toBeGreaterThan(0));
    expect(addDocumentVersion).not.toHaveBeenCalled();
  });
});

describe("R13 review state and R8 defaults", () => {
  it("overdue, due soon, fine", () => {
    expect(documentReviewState("2026-11-12T00:00:00Z", "2026-12-04")).toBe("overdue");
    expect(documentReviewState("2026-12-20T00:00:00Z", "2026-12-04")).toBe("due-soon");
    expect(documentReviewState("2027-06-01T00:00:00Z", "2026-12-04")).toBe("ok");
    expect(documentReviewState(null, "2026-12-04")).toBe("none");
  });

  it("a document without its own date uses its folder's", () => {
    const doc = { documentData: { reviewDate: null } } as unknown as DocumentTreeNode;
    const folder = { folderData: { reviewDate: "2026-11-12T00:00:00Z" } } as unknown as DocumentTreeNode;
    expect(effectiveReviewDate(doc, folder)).toEqual({ date: "2026-11-12T00:00:00Z", source: "folder" });
  });

  it("next review defaults to the repository interval", () => {
    const today = new Date(2026, 11, 8);
    expect(defaultNextReview("Quarterly", today)).toBe("2027-03-08");
    expect(defaultNextReview(null, today)).toBe("2027-12-08");
  });
});
