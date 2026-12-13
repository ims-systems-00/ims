import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({
  listUnapprovedDocuments: vi.fn(),
  addDocumentAuthoriser: vi.fn(),
}));
vi.mock("@/modules/document-management/api/document-management", () => api);
vi.mock("@/modules/users/hooks/use-users", () => ({
  useUsersQuery: () => ({
    data: { items: [{ user: { id: "u-1", name: "Quality Lead", email: "q@x.test" } }] },
    isLoading: false,
  }),
}));

import { uploadDocumentFormSchema } from "@/modules/document-management/schemas";
import { UnapprovedDocumentsCard } from "@/modules/document-management/components/unapproved-documents-card";

const base = { applicableModules: [], complianceTools: [], owners: ["me"], authoriserId: "" };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("upload approval rule", () => {
  it.each(["Policy", "Standard operating procedure", "Process", "Legal"] as const)(
    "%s needs an authoriser",
    (purpose) => {
      expect(
        uploadDocumentFormSchema.safeParse({ ...base, purpose, requireAuthorisation: false }).success
      ).toBe(false);
      expect(
        uploadDocumentFormSchema.safeParse({
          ...base,
          purpose,
          requireAuthorisation: true,
          authoriserId: "u-1",
        }).success
      ).toBe(true);
    }
  );

  it("other documents may publish directly", () => {
    expect(
      uploadDocumentFormSchema.safeParse({ ...base, purpose: "Document", requireAuthorisation: false })
        .success
    ).toBe(true);
  });
});

describe("UnapprovedDocumentsCard", () => {
  it("lists live unapproved policies and requests approval in place", async () => {
    api.listUnapprovedDocuments.mockResolvedValue({
      total: 1,
      items: [
        {
          id: "n1",
          repositoryId: "r1",
          repositoryName: "Policies",
          reference: "DOC-10044",
          name: "Quality Policy.pdf",
          path: "",
          purpose: "Policy",
          createdBy: "migration",
          createdOn: "2026-01-01T00:00:00.000Z",
          approval: "none",
          sourceModule: null,
        },
      ],
    });
    api.addDocumentAuthoriser.mockResolvedValue({});
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <UnapprovedDocumentsCard />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/DOC-10044 · Quality Policy.pdf/)).toBeTruthy();
    expect(screen.getByText("Never approved")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Approver for DOC-10044"), { target: { value: "u-1" } });
    fireEvent.click(screen.getByRole("button", { name: /Request approval/ }));
    await waitFor(() => expect(api.addDocumentAuthoriser).toHaveBeenCalledWith("r1", "n1", "u-1"));
  });
});
