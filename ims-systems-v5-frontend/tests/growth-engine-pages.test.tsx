import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import * as api from "@/modules/growth/api/engine";
import {
  AccountingConnectPage,
  BidReviewPage,
  BusinessValuePage,
  GrowthSetupPage,
  PublicTrustPage,
  TendersPage,
  TrustCentrePage,
  WonWorkPage,
} from "@/modules/growth";
import type { GrowthSetup, ReviewPayload, ValueOverview } from "@/modules/growth/engine-types";
// Real responses from the backend (seeded through its HTTP API).
import fixture from "./fixtures/growth-engine-api.json";

const F = fixture as unknown as {
  tenderId: string;
  trust: Awaited<ReturnType<typeof api.getTrust>>;
  activity: Awaited<ReturnType<typeof api.getTrustActivity>>;
  won: Awaited<ReturnType<typeof api.getWon>>;
  value: Awaited<ReturnType<typeof api.getValue>>;
  bids: Awaited<ReturnType<typeof api.listBids>>;
  review: ReviewPayload;
  shares: Awaited<ReturnType<typeof api.listShares>>;
  publicTrust: Awaited<ReturnType<typeof api.getPublicTrust>>;
};

const show = (path: string, route: string, el: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={el} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const SETUP: GrowthSetup = {
  canManage: true,
  features: { files: true, proofLinks: true, email: true, alerts: true, inbound: true, xero: false, quickbooks: false, score: true },
  items: [
    { key: "files", label: "Document uploads", ok: true, detail: "Trust Centre uploads are on." },
    { key: "proofLinks", label: "Buyer proof links", ok: true, detail: "On" },
    { key: "inbound", label: "Tender packs by email", ok: true, detail: "Forward packs", webhookUrl: "https://app.example/api/v1/public/growth/inbound/secret" },
    { key: "xero", label: "Xero", ok: false, detail: "Set XERO_CLIENT_ID" },
  ],
  accounting: {
    xero: { available: false, connected: false, name: null, connectedAt: null },
    quickbooks: { available: false, connected: false, name: null, connectedAt: null },
  },
};
const withSetup = (over: { features?: Partial<GrowthSetup["features"]>; items?: GrowthSetup["items"]; accounting?: Partial<GrowthSetup["accounting"]> }) =>
  vi.spyOn(api, "getGrowthSetup").mockResolvedValue({
    ...SETUP,
    features: { ...SETUP.features, ...over.features },
    items: over.items ?? SETUP.items,
    accounting: { ...SETUP.accounting, ...over.accounting },
  });

beforeEach(() => {
  vi.spyOn(api, "getGrowthSetup").mockResolvedValue(SETUP);
  vi.spyOn(api, "getGrowthInbox").mockResolvedValue({ enabled: true, address: "acme-1a2b3c@bids.example.com", received: 0 });
  vi.spyOn(api, "getTrust").mockResolvedValue(F.trust);
  vi.spyOn(api, "getTrustActivity").mockResolvedValue(F.activity);
  vi.spyOn(api, "getWon").mockResolvedValue(F.won);
  vi.spyOn(api, "getValue").mockResolvedValue(F.value);
  vi.spyOn(api, "listBids").mockResolvedValue(F.bids);
  vi.spyOn(api, "getReview").mockResolvedValue(F.review);
  vi.spyOn(api, "listShares").mockResolvedValue(F.shares);
  vi.spyOn(api, "getPublicTrust").mockResolvedValue(F.publicTrust);
  vi.spyOn(api, "getTrustPreview").mockResolvedValue(F.publicTrust);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll(".ge, .ge-cel").forEach((n) => n.remove());
});

describe("Growth Engine pages", () => {
  it("Won work shows the year total, the contract and what won it", async () => {
    show("/growth/won", "/growth/won", <WonWorkPage />);
    expect(await screen.findByRole("heading", { name: "Won work" })).toBeInTheDocument();
    expect(screen.getAllByText("Greenway Housing").length).toBeGreaterThan(0);
    expect(screen.getByText("Added by you")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Evidence flows into 1 bids/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open bid" })).toHaveAttribute("href", `/growth/review/${F.tenderId}`);
  });

  it("Add won work validates, then saves with the picked requirements", async () => {
    const create = vi.spyOn(api, "createContract").mockResolvedValue({ ...F.won.contracts[0]!, id: "c-new" });
    vi.spyOn(api, "suggestRequirements").mockResolvedValue([]);
    show("/growth/won", "/growth/won", <WonWorkPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add won work" }));
    const dialog = screen.getByRole("dialog", { name: "Add won work" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to Won work" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Name the customer");
    fireEvent.change(dialog.querySelector('input[name="buyer"]')!, { target: { value: "Severn Trent" } });
    fireEvent.change(dialog.querySelector('input[name="title"]')!, { target: { value: "Lifting" } });
    fireEvent.change(dialog.querySelector('input[name="start"]')!, { target: { value: "2027-04-01" } });
    fireEvent.change(dialog.querySelector('input[name="end"]')!, { target: { value: "2030-03-31" } });
    fireEvent.change(dialog.querySelector('input[name="totalValue"]')!, { target: { value: "420,000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "ISO 9001" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to Won work" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0]).toMatchObject({ buyer: "Severn Trent", totalValue: "420,000", requires: ["iso9001"] });
  });

  it("Trust Centre shows readiness, groups documents and needs a file to save", async () => {
    show("/growth/trust", "/growth/trust", <TrustCentrePage />);
    expect(await screen.findByRole("heading", { name: "Trust Centre" })).toBeInTheDocument();
    expect(screen.getByText(`${F.trust.readiness.score}%`)).toBeInTheDocument();
    expect(screen.getByText("Public liability insurance")).toBeInTheDocument();
    expect(screen.getAllByText(/^Expired/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Upload" })[0]!);
    const dialog = screen.getByRole("dialog", { name: /^Upload / });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save to Trust Centre" }));
    expect(await within(dialog).findByText("Upload the document")).toBeInTheDocument();
  });

  it("Trust Centre public tab previews the live page and copies its link", async () => {
    show("/growth/trust", "/growth/trust", <TrustCentrePage />);
    fireEvent.click(await screen.findByRole("tab", { name: "Public trust page" }));
    expect(await screen.findByDisplayValue(/\/trust\/acme$/)).toBeInTheDocument();
    expect(await screen.findByText(F.publicTrust.items[0]!.label.replace(/ certificate$/, ""))).toBeInTheDocument();
    // The owner's own preview is not a buyer view.
    expect(api.getPublicTrust).not.toHaveBeenCalled();
  });

  it("Tenders shows the selected bid with links to review and the bid workspace", async () => {
    show("/growth/tenders", "/growth/tenders", <TendersPage />);
    expect(await screen.findByRole("heading", { name: "Severn Trent" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review the full bid" })).toHaveAttribute("href", `/growth/review/${F.tenderId}`);
    expect(screen.getByRole("link", { name: "Open in the bid workspace" })).toHaveAttribute("href", `/tender?q=${F.tenderId}`);
  });

  it("Bid review marks placeholders, blocks sign-off and approves ready answers", async () => {
    const approved = structuredClone(F.review);
    approved.approved = ["1.1"];
    approved.skipped = ["2.1", "2.2"];
    const act = vi.spyOn(api, "reviewAction").mockResolvedValue(approved);
    show(`/growth/review/${F.tenderId}`, "/growth/review/:id", <BidReviewPage />);
    expect(await screen.findByRole("heading", { name: "Severn Trent · full bid" })).toBeInTheDocument();
    expect(screen.getByText("[confirm date]").tagName).toBe("MARK");
    expect(screen.getByRole("button", { name: "Sign off bid" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Approve all ready answers/ }));
    await waitFor(() => expect(act).toHaveBeenCalledWith(F.tenderId, { action: "approveAll" }));
    expect(await screen.findByText("1 answer approved")).toBeInTheDocument();
  });

  it("Bid review edits an answer through the review action", async () => {
    const act = vi.spyOn(api, "reviewAction").mockResolvedValue(F.review);
    show(`/growth/review/${F.tenderId}`, "/growth/review/:id", <BidReviewPage />);
    await screen.findByRole("heading", { name: "Severn Trent · full bid" });
    fireEvent.click(screen.getByRole("button", { name: "Fill it in" }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "We start on 1 March." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(act).toHaveBeenCalledWith(F.tenderId, { action: "edit", ref: "2.1", text: "We start on 1 March." }));
  });

  it("Business value shows the indicative value, data room and investor preview", async () => {
    show("/growth/value", "/growth/value", <BusinessValuePage />);
    expect(await screen.findByRole("heading", { name: "Business value" })).toBeInTheDocument();
    expect(screen.getByText("Indicative enterprise value")).toBeInTheDocument();
    expect(screen.getByText("Deal risk profile")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Data room" }));
    expect(screen.getAllByText(/of \d+$/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "What an investor sees" }));
    expect(screen.getByText("Investor readiness report")).toBeInTheDocument();
    expect(await screen.findByText(/No live links/)).toBeInTheDocument();
  });

  it("public trust page needs no sign-in data and lists shared documents", async () => {
    show("/trust/acme", "/trust/:slug", <PublicTrustPage />);
    expect(await screen.findByRole("heading", { name: F.publicTrust.name })).toBeInTheDocument();
    expect(api.getPublicTrust).toHaveBeenCalledWith("acme", null);
  });
  it("Trust Centre opens the upload for a document named in the link", async () => {
    show("/growth/trust?upload=publicLiability", "/growth/trust", <TrustCentrePage />);
    expect(await screen.findByRole("dialog", { name: /Upload Public liability insurance/ })).toBeInTheDocument();
  });

  it("Trust Centre hides uploads when the server has no file storage, and tells admins why", async () => {
    withSetup({ features: { files: false }, items: [{ key: "files", label: "Document uploads", ok: false, detail: "Set FILES_ENABLED" }] });
    show("/growth/trust", "/growth/trust", <TrustCentrePage />);
    expect(await screen.findByText("Document uploads are switched off on this server")).toBeInTheDocument();
    expect(screen.queryByText("Choose files")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Upload|Replace|Upload new|Update)$/ })).not.toBeInTheDocument();
    expect(await screen.findByText(/Document uploads is not set up on this server/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /See what’s needed/ })[0]).toHaveAttribute("href", "/growth/setup");
  });

  it("Tenders shows the address for forwarding tender packs", async () => {
    show(`/growth/tenders?id=${F.tenderId}`, "/growth/tenders", <TendersPage />);
    expect(await screen.findByText("acme-1a2b3c@bids.example.com")).toBeInTheDocument();
  });

  it("Business value sends each Fix to the right place and shows the live iMS score", async () => {
    const v: ValueOverview = {
      ...F.value,
      score: { value: 812, band: "A", tier: 2 },
      levers: [
        { kind: "finding", key: "publicLiability", label: "Upload public liability", removes: "Insurance", fixIn: "Trust Centre", move: 0.1, valueMove: 50_000, protects: 0, fix: { kind: "upload", type: "publicLiability" } },
        { kind: "finding", key: "training", label: "Close training gaps", removes: "Training records", fixIn: "Training", move: 0.1, valueMove: 20_000, protects: 0, fix: { kind: "link", href: "/training", label: "Training" } },
        { kind: "finding", key: "financials", label: "Add audited figures", removes: "Accounts", fixIn: "Figures", move: 0.1, valueMove: null, protects: 0, fix: { kind: "figures" } },
      ],
    };
    vi.spyOn(api, "getValue").mockResolvedValue(v);
    show("/growth/value", "/growth/value", <BusinessValuePage />);
    expect(await screen.findByText("iMS Score 812")).toBeInTheDocument();
    const fixes = screen.getAllByText("Fix");
    expect(fixes[0]!.closest("a")).toHaveAttribute("href", "/growth/trust?upload=publicLiability");
    expect(fixes[1]!.closest("a")).toHaveAttribute("href", "/training");
    fireEvent.click(fixes[2]!);
    expect(await screen.findByRole("dialog", { name: "Your figures" })).toBeInTheDocument();
    // Xero is not set up on this server: no connect button.
    expect(screen.queryByRole("button", { name: /Connect Xero/ })).not.toBeInTheDocument();
  });

  it("Business value imports figures from a connected Xero for the owner to check", async () => {
    withSetup({ features: { xero: true }, accounting: { xero: { available: true, connected: true, name: "Acme Ltd", connectedAt: "2026-06-01" } } });
    const imp = vi.spyOn(api, "importAccounting").mockResolvedValue({
      provider: "xero",
      name: "Acme Ltd",
      years: [{ year: "2025/26", revenue: 7_100_000, ebitda: 990_000 }],
    });
    show("/growth/value?figures=1", "/growth/value", <BusinessValuePage />);
    const dialog = await screen.findByRole("dialog", { name: "Your figures" });
    expect(await within(dialog).findByText("Connected to Acme Ltd")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Import figures" }));
    await waitFor(() => expect(imp).toHaveBeenCalledWith("xero", { yearEndMonth: 3, years: 3 }));
    expect(await within(dialog).findByDisplayValue("7100000")).toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Filled 1 year from Xero");
  });

  it("finishes a Xero connection once and returns to the figures", async () => {
    const finish = vi.spyOn(api, "finishAccounting").mockResolvedValue(SETUP.accounting);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/growth/value/connect/xero?code=abc&state=s.t"]}>
          <Routes>
            <Route path="/growth/value/connect/:provider" element={<AccountingConnectPage />} />
            <Route path="/growth/value" element={<p>Value page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Value page")).toBeInTheDocument();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith("xero", { code: "abc", state: "s.t" });
  });

  it("explains a cancelled connection", async () => {
    show("/growth/value/connect/quickbooks?error=access_denied", "/growth/value/connect/:provider", <AccountingConnectPage />);
    expect(await screen.findByText("The connection was cancelled.")).toBeInTheDocument();
  });

  it("Bid review offers Word and PDF once signed off", async () => {
    const dl = vi.spyOn(api, "downloadBid").mockResolvedValue(undefined);
    const signed = { ...F.review, model: { ...F.review.model, signoff: { valid: true, by: "Ada", at: "2026-06-14T10:00:00Z" } } } as ReviewPayload;
    vi.spyOn(api, "getReview").mockResolvedValue(signed);
    show(`/growth/review/${F.tenderId}`, "/growth/review/:id", <BidReviewPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Word document/ }));
    await waitFor(() => expect(dl).toHaveBeenCalledWith(F.tenderId, "docx", expect.stringContaining("response")));
    expect(screen.getByRole("button", { name: /PDF, ready to submit/ })).toBeInTheDocument();
  });

  it("Growth setup lists what is on and the inbound webhook", async () => {
    show("/growth/setup", "/growth/setup", <GrowthSetupPage />);
    expect(await screen.findByRole("heading", { name: "Growth setup" })).toBeInTheDocument();
    expect(screen.getByText("https://app.example/api/v1/public/growth/inbound/secret")).toBeInTheDocument();
    expect(screen.getByText("Set XERO_CLIENT_ID")).toBeInTheDocument();
  });
});
