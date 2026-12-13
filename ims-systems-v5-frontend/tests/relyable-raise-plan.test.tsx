import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { RelyableRaisePlan } from "@/modules/relyable/components/relyable-raise-plan";
import type { RelyableDashboard, RelyableRaiseItItem } from "@/modules/relyable/types";

vi.mock("@/modules/document-management/api/document-management", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEvidenceCoverage: vi.fn().mockResolvedValue({ canConfirm: true }),
}));

function item(over: Partial<RelyableRaiseItItem>): RelyableRaiseItItem {
  return {
    type: "cert.iso45001",
    level: 2,
    from: 612,
    to: 650,
    delta: 38,
    afterCap: false,
    label: "ISO 45001",
    assumption: "",
    optional: false,
    requirement: "required",
    holdsCap: 699,
    liftsCap: null,
    state: "missing",
    title: "Upload your ISO 45001 certificate",
    how: "Add the certificate from your certification body, with its expiry date.",
    why: "Required for your organisation.",
    progress: null,
    documentId: null,
    action: { kind: "certificate", evidenceType: "cert.iso45001", cta: "Upload certificate" },
    match: null,
    gap: null,
    planGain: null,
    ...over,
  };
}

function dashboard(over: Partial<RelyableDashboard>): RelyableDashboard {
  return {
    rating: 612,
    band: "C",
    bandName: "Developing",
    raiseIt: [],
    nextBand: { band: "B", name: "Strong", min: 700 },
    plan: null,
    ...over,
  } as RelyableDashboard;
}

function renderPlan(data: RelyableDashboard) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RelyableRaisePlan data={data} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
});

describe("What would raise it", () => {
  it("says how many steps reach the next band and shows only two", () => {
    renderPlan(
      dashboard({
        plan: { steps: 2, from: 612, to: 734, reaches: true },
        raiseIt: [
          item({ planGain: 87 }),
          item({
            type: "supplier.approved",
            title: "Approve 1 critical supplier",
            delta: 0,
            planGain: 35,
            action: { kind: "link", href: "/suppliers?view=asl&crit=Critical", cta: "Open critical suppliers" },
          }),
          item({ type: "cert.iso9001", title: "Upload your ISO 9001 certificate", delta: 12 }),
        ],
      })
    );
    expect(screen.getByText("2 steps would take you to Strong: 612 → 734.")).toBeTruthy();
    // A step worth nothing alone still shows what it adds within the plan.
    expect(screen.getByText("+35")).toBeTruthy();
    // Capped at two: the third waits behind "Show more".
    expect(screen.queryByText("Upload your ISO 9001 certificate")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more step" }));
    expect(screen.getByText("Upload your ISO 9001 certificate")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /open critical suppliers/i }).getAttribute("href")
    ).toBe("/suppliers?view=asl&crit=Critical");
  });

  it("is honest when the plan falls short", () => {
    renderPlan(
      dashboard({
        plan: { steps: 1, from: 612, to: 680, reaches: false },
        raiseIt: [item({ planGain: 68 })],
      })
    );
    expect(screen.getByText(/20 short of Strong \(700\)/)).toBeTruthy();
  });

  it("offers a matching library document, without ALICE branding", () => {
    renderPlan(
      dashboard({
        raiseIt: [
          item({
            type: "policy.hs",
            title: "Publish your health and safety policy",
            action: { kind: "link", href: "/documents", cta: "Go to Documents" },
            match: {
              documentId: "d1",
              repositoryId: "r1",
              name: "H&S Policy v4.pdf",
              confidence: 0.9,
              reason: "Name mentions a health and safety policy",
              source: "alice",
            },
          }),
        ],
      })
    );
    expect(screen.getByText(/in your documents/)).toBeTruthy();
    expect(screen.queryByText(/alice/i)).toBeNull();
    expect(
      screen.getByRole("link", { name: /view document/i }).getAttribute("href")
    ).toBe("/documents/repositories/r1/nodes/d1");
  });
});
