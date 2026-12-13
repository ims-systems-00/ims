import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import * as api from "@/modules/growth/api/growth";
import { GrowthPage } from "@/modules/growth";
import { formatValue, toList, webUrl } from "@/modules/growth/lib/format";
import type { GrowthOpportunity, GrowthOverview } from "@/modules/growth/types";

const opp = (p: Partial<GrowthOpportunity> = {}): GrowthOpportunity => ({
  id: "o1", status: "open", source: "Find a Tender", title: "Lift maintenance", buyer: "Midshire Council", description: "",
  workType: "Lift-maintenance services", value: 1_800_000, deadline: "2099-01-01T12:00:00Z", deadlineChangedFrom: null, regions: ["West Midlands"],
  noticeUrl: "https://www.find-tender.service.gov.uk/Notice/1", portalUrl: "https://portal.example/", downloadableFiles: 0, relevance: 80,
  matchReasons: ["Work type: Lifts"], fit: { score: null, known: 0, total: 0, reasons: [] }, why: "Too few requirements.", whySource: "template", pass: null, bid: null, ...p,
});
const bid = { questionnaireId: "tq1", state: "needs-pack" as const, files: [], drafted: 0, questions: 0, error: null };
const data = (p: Partial<GrowthOverview> = {}): GrowthOverview => ({
  canManage: true, enabled: true, feedEnabled: true,
  feeds: [{ source: "Find a Tender", lastSuccessAt: new Date().toISOString(), stale: false, failing: false }],
  scannedLastDay: 1, kpis: { pipeline: 0, inProgress: 0, withoutValue: 0, won: 0, lost: 0, winRate: null }, suggestions: [], opportunities: [opp()], ...p,
});
const settings = {
  settings: { enabled: false, cpv: [], keywords: [], regions: [], minValue: null, maxValue: null, minDays: 7, excludeKeywords: [], competences: [], confirmedBy: null },
  suggestedKeywords: ["Lift servicing"], competencies: [], regions: [{ code: "UKG", name: "West Midlands" }],
};
const show = (d: GrowthOverview) => {
  vi.spyOn(api, "getGrowthOverview").mockResolvedValue(d);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><GrowthPage /></MemoryRouter>
    </QueryClientProvider>
  );
};
beforeEach(() => { vi.spyOn(api, "getGrowthSettings").mockResolvedValue(settings as never); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Growth page", () => {
  it("shows no percentage when fit is not known", async () => {
    show(data());
    expect(await screen.findByText("Lift maintenance")).toBeInTheDocument();
    expect(screen.getByText(/Not enough information/)).toBeInTheDocument();
    expect(screen.queryByText(/%/)).toBeNull();
  });
  it("shows score, coverage, reasons and evidence", async () => {
    show(data({ opportunities: [opp({ fit: { score: 92, known: 3, total: 4, reasons: [
      { state: "met", level: "mandatory", text: "ISO 9001: held", quote: "q", evidence: { label: "ISO 9001", href: "/tender?view=evidence" } },
      { state: "unknown", level: "desirable", text: "Turnover: check", quote: "q", evidence: null },
    ] } })] }));
    expect(await screen.findByRole("img", { name: "92% fit" })).toBeInTheDocument();
    expect(screen.getByText("3 of 4 checked")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ISO 9001" })).toHaveAttribute("href", "/tender?view=evidence");
    expect(screen.getByLabelText("Check by hand")).toBeInTheDocument();
  });
  it("says when the feed is off, stale or failing", async () => {
    show(data({ feedEnabled: false }));
    expect(await screen.findByText(/feed is switched off/)).toBeInTheDocument();
    cleanup();
    show(data({ feeds: [{ source: "Contracts Finder", lastSuccessAt: null, stale: true, failing: true }] }));
    expect(await screen.findByText(/not checked yet.*failed/)).toBeInTheDocument();
    expect(screen.queryByText(/in the last 24 hours/)).toBeNull();
  });
  it("starts a bid, then offers portal and pack upload", async () => {
    const start = vi.spyOn(api, "startBid").mockResolvedValue(opp());
    show(data());
    const button = await screen.findByRole("button", { name: "Start bid" });
    vi.spyOn(api, "getGrowthOverview").mockResolvedValue(data({ opportunities: [opp({ status: "bidding", bid })] }));
    fireEvent.click(button);
    expect(await screen.findByRole("link", { name: "Upload pack" })).toHaveAttribute("href", "/tender?q=tq1&tab=pack");
    expect(start.mock.calls[0]![0]).toBe("o1");
    expect(screen.getByRole("link", { name: /Open portal/ })).toHaveAttribute("rel", "noopener noreferrer");
  });
  it("asks why before hiding a tender", async () => {
    const pass = vi.spyOn(api, "passOpportunity").mockResolvedValue(opp());
    show(data());
    fireEvent.click(await screen.findByRole("button", { name: "Not for us" }));
    expect(pass).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Too small" }));
    await waitFor(() => expect(pass).toHaveBeenCalledWith("o1", "too-small"));
  });
  it("shows failed files and a retry", async () => {
    show(data({ opportunities: [opp({ status: "bidding", bid: { ...bid, files: [{ name: "ITT", state: "failed", error: "Download failed (503)" }] } })] }));
    fireEvent.click(await screen.findByRole("tab", { name: /Bids started/ }));
    expect(screen.getByText(/Download failed \(503\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
  it("hides profile controls from people who cannot manage", async () => {
    show(data({ enabled: false, opportunities: [], canManage: false }));
    expect(await screen.findByText(/Ask a Super Admin/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /set up/i })).toBeNull();
  });
  it("saves a first profile from suggested keywords only on confirmation", async () => {
    const save = vi.spyOn(api, "updateGrowthSettings").mockResolvedValue({} as never);
    show(data({ enabled: false, opportunities: [] }));
    fireEvent.click(await screen.findByRole("button", { name: "Set up Growth" }));
    expect(await screen.findByDisplayValue("Lift servicing")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("West Midlands"));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({ enabled: true, keywords: ["Lift servicing"], regions: ["UKG"], minValue: null });
  });
  it("shows a retry when loading fails", async () => {
    vi.spyOn(api, "getGrowthOverview").mockRejectedValue(new Error("x"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><GrowthPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText("Growth could not be loaded")).toBeInTheDocument();
  });
  it("formats values and refuses unsafe links", () => {
    expect([null, 999, 640_000, 1_800_000].map(formatValue)).toEqual(["Not stated", "£999", "£640k", "£1.8m"]);
    expect(toList("a, b\nb,, c")).toEqual(["a", "b", "c"]);
    expect(webUrl("javascript:alert(1)")).toBeUndefined();
  });
});
