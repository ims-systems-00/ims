import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ThemeProvider } from "@/shared/theme";
import * as liveApi from "@/modules/live-compliance/api/live-compliance";
import {
  ActionCentreButtonInner,
  SignInActionSummaryInner,
} from "@/modules/live-compliance/components/action-centre";
import { actionMeta, useActionCentreStore } from "@/modules/live-compliance/lib/action-centre";
import { dueText, readinessHint } from "@/modules/live-compliance/lib/issue-copy";
import { ActionOutcomeHost, showOutcome, useOutcomeQueue } from "@/shared/components/action-outcome";
import {
  hasPendingSignInSummary,
  requestSignInSummary,
} from "@/shared/lib/sign-in-summary";
import type {
  ActionCentreItem,
  ActionCentreResponse,
  TopIssue,
  TopIssuesResponse,
  VerifyFixResponse,
} from "@/modules/live-compliance/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  useActionCentreStore.setState({ open: false, greeting: false, view: { name: "top" }, before: null, handoff: null, merged: null });
  useOutcomeQueue.setState({ queue: [] });
});

const policy: TopIssue = {
  id: "doc-p1-2026-11-20",
  module: "documents",
  clause: "7.5",
  standards: ["ISO 9001"],
  severity: "high",
  due: "2026-11-20",
  title: 'Policy "Health and safety policy" review overdue since 20 Nov 2026',
  why: "Controlled documents must be reviewed on schedule.",
  action: { type: "navigate", label: "Review document", href: "/documents/repositories/r1/nodes/p1?action=review" },
  bucket: "now",
  // A kind with no guided fixer: the Action Centre hands off to the module.
  fix: { kind: "handoff", params: {} },
  priority: 120,
  impact: {
    stake: "certification",
    headline: "An auditor would raise a finding against clause 7.5 (Documented information) today.",
    ifIgnored: "Staff may be working to an out-of-date policy.",
    readiness: [{ standard: "ISO 9001", effect: "gain", clauses: 1, percent: 4.2 }],
  },
  similar: 2,
  clauses: [{ standard: "ISO 9001", clause: "7.5", title: "Documented information", status: "lapsed" }],
};

const tender: TopIssue = {
  ...policy,
  id: "tender-due-b1-2026-11-28",
  module: "tender",
  clause: "",
  severity: "high",
  due: "2026-11-28",
  title: "Council: Repairs due in 2 days",
  action: { type: "navigate", label: "Open bid", href: "/tender?q=b1" },
  bucket: "week",
  impact: { stake: "bid", headline: "This bid is at risk of being rejected.", ifIgnored: "It can cost you the bid.", readiness: [] },
  similar: 0,
  clauses: [],
};

const top: TopIssuesResponse = {
  evaluatedAt: "2026-11-26T09:00:00.000Z",
  scope: "all",
  readiness: [{ standard: "ISO 9001", percentage: 82, atRisk: 1, lapsed: 1, worst: "lapsed", compliant: 41, total: 50 }],
  counts: { now: 1, week: 1, later: 3, total: 5 },
  top: [policy, tender],
};

const all: ActionCentreResponse = {
  evaluatedAt: top.evaluatedAt,
  scope: "all",
  counts: top.counts,
  readiness: top.readiness,
  items: [policy as ActionCentreItem, tender as ActionCentreItem],
};

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderWith(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  {ui}
                  <Where />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const app = (
  <>
    <ActionCentreButtonInner />
    <SignInActionSummaryInner />
  </>
);

describe("action centre helpers", () => {
  it("describes module, clause and due date", () => {
    expect(actionMeta(policy)).toBe("Documents · ISO 7.5 · Was due 20 Nov 2026");
  });

  it("says how late or soon, and what a fix does for readiness", () => {
    expect(dueText("2026-11-20", "2026-11-26")).toBe("Overdue 6 days");
    expect(dueText("2026-11-26", "2026-11-26")).toBe("Due today");
    expect(dueText("2026-11-29", "2026-11-26")).toBe("Due in 3 days");
    expect(readinessHint(policy.impact.readiness)).toBe("+4.2% ISO 9001");
    expect(readinessHint([{ standard: "ISO 9001", effect: "protect", clauses: 1, percent: 2 }])).toBe(
      "Protects 2% ISO 9001"
    );
    expect(readinessHint([])).toBeNull();
  });
});

describe("Action Centre", () => {
  it("badges urgent items and opens the top issues with what is at stake", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    vi.spyOn(liveApi, "getActionCentre").mockResolvedValue(all);
    const user = userEvent.setup();
    renderWith(app);

    const button = await screen.findByRole("button", { name: "Action centre, 2 need attention" });
    await user.click(button);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 things stand between you and a clean audit")).toBeTruthy();

    const card = within(dialog).getByRole("listitem", { name: policy.title });
    expect(within(card).getByText("Certification")).toBeTruthy();
    expect(within(card).getByText(policy.impact.headline)).toBeTruthy();
    expect(within(card).getByText(policy.impact.ifIgnored)).toBeTruthy();
    expect(within(card).getByText("+4.2% ISO 9001")).toBeTruthy();
    expect(within(card).getByText("+2 more like this")).toBeTruthy();
    expect(within(dialog).getByRole("listitem", { name: tender.title })).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "See all 5 actions" }));
    expect(await within(dialog).findByText("All actions")).toBeTruthy();
    expect(liveApi.getActionCentre).toHaveBeenCalledWith("all");
    await user.click(within(dialog).getByRole("button", { name: "Back to top issues" }));
    expect(within(dialog).getByRole("list", { name: "Top issues" })).toBeTruthy();
  });

  it("shows an all-clear state", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue({
      ...top,
      counts: { now: 0, week: 0, later: 0, total: 0 },
      top: [],
    });
    const user = userEvent.setup();
    renderWith(app);
    await user.click(await screen.findByRole("button", { name: "Action centre" }));
    expect(await screen.findByText("You're all caught up")).toBeTruthy();
    expect(screen.getByText("Nothing needs you right now")).toBeTruthy();
  });

  it("hands off to the module, watches the fix, then shows what it did for readiness", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    const verify = vi.spyOn(liveApi, "verifyAdviceFix");
    const unchanged: VerifyFixResponse = {
      evaluatedAt: "2026-11-26T09:01:00.000Z",
      outcome: "unchanged",
      item: policy,
      readiness: top.readiness,
      clauses: policy.clauses,
      next: null,
      remaining: 5,
    };
    verify.mockResolvedValueOnce(unchanged).mockResolvedValueOnce({
      evaluatedAt: "2026-11-26T09:02:00.000Z",
      outcome: "resolved",
      item: null,
      readiness: [{ ...top.readiness[0]!, percentage: 86, compliant: 43, worst: "risk" }],
      clauses: [{ standard: "ISO 9001", clause: "7.5", title: "Documented information", status: "sus" }],
      next: tender,
      remaining: 4,
    });
    const user = userEvent.setup();
    renderWith(app);

    await user.click(await screen.findByRole("button", { name: "Action centre, 2 need attention" }));
    const card = await screen.findByRole("listitem", { name: policy.title });
    await user.click(within(card).getByRole("button", { name: /Review document/ }));
    // Handoff explains itself first, then opens the module.
    await user.click(await screen.findByRole("button", { name: /Review document in Documents/ }));
    expect(screen.getByTestId("where").textContent).toBe("/documents/repositories/r1/nodes/p1?action=review");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const pill = screen.getByRole("status");
    expect(within(pill).getByText(policy.title)).toBeTruthy();
    await user.click(within(pill).getByRole("button", { name: "I've done it" }));
    expect(await within(pill).findByText(/Not fixed yet/)).toBeTruthy();

    await user.click(within(pill).getByRole("button", { name: "I've done it" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Fixed")).toBeTruthy();
    expect(within(dialog).getAllByText("82%").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("+4")).toBeTruthy();
    expect(within(dialog).getByText(/43 of 50 clauses compliant/).textContent).toBe("43 of 50 clauses compliant (+2)");
    expect(within(dialog).getByText("Sustained")).toBeTruthy();
    expect(
      within(dialog).getByText("An auditor sampling clause 7.5 Documented information would now find it in order.")
    ).toBeTruthy();
    expect(verify).toHaveBeenLastCalledWith(policy.id, "7.5");
    expect(screen.queryByText("I've done it")).toBeNull();
  });
});

describe("Sign-in", () => {
  it("opens the Action Centre with a greeting after entering an organisation, once", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    requestSignInSummary();
    renderWith(<SignInActionSummaryInner />);
    const dialog = await screen.findByRole("dialog", {}, { timeout: 3000 });
    expect(within(dialog).getByText(/^Good (morning|afternoon|evening)$/)).toBeTruthy();
    expect(within(dialog).getByText("2 things stand between you and a clean audit")).toBeTruthy();
    expect(hasPendingSignInSummary()).toBe(false);
  });

  it("waits until the new organisation's pages have finished loading", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    requestSignInSummary();
    let finish!: () => void;
    const dashboard = new Promise<string>((resolve) => {
      finish = () => resolve("loaded");
    });
    function Dashboard() {
      useQuery({ queryKey: ["dashboard"], queryFn: () => dashboard });
      return null;
    }
    renderWith(
      <>
        <Dashboard />
        <SignInActionSummaryInner />
      </>
    );
    await new Promise((r) => setTimeout(r, 1500));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hasPendingSignInSummary()).toBe(true);
    act(() => finish());
    expect(await screen.findByRole("dialog", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("waits for the sign-in intro overlay to finish", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    requestSignInSummary();
    const overlay = document.createElement("div");
    overlay.id = "imsi";
    document.body.appendChild(overlay);
    renderWith(<SignInActionSummaryInner />);
    await new Promise((r) => setTimeout(r, 900));
    expect(screen.queryByRole("dialog")).toBeNull();
    overlay.remove();
    expect(await screen.findByRole("dialog", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("does not open without a sign-in", async () => {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    renderWith(<SignInActionSummaryInner />);
    await new Promise((r) => setTimeout(r, 900));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("One action, one popup", () => {
  const resolved: VerifyFixResponse = {
    evaluatedAt: "2026-11-26T09:02:00.000Z",
    outcome: "resolved",
    item: null,
    readiness: [{ ...top.readiness[0]!, percentage: 86, compliant: 43, worst: "risk" }],
    clauses: [{ standard: "ISO 9001", clause: "7.5", title: "Documented information", status: "sus" }],
    next: tender,
    remaining: 4,
  };

  function watching() {
    vi.spyOn(liveApi, "getTopIssues").mockResolvedValue(top);
    renderWith(
      <>
        <SignInActionSummaryInner />
        <ActionOutcomeHost />
      </>
    );
    act(() =>
      useActionCentreStore.setState({
        handoff: { issue: policy, before: top.readiness, since: top.evaluatedAt },
      })
    );
  }

  it("puts the readiness change into the module's own popup instead of opening a second one", async () => {
    const verify = vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue(resolved);
    watching();
    act(() => {
      showOutcome({ tone: "success", title: "Document reviewed", points: ["Next review 1 Dec 2027"] });
    });

    const popup = await screen.findByTestId("action-outcome");
    expect(within(popup).getByText("Document reviewed")).toBeTruthy();
    expect(await within(popup).findByText(policy.title)).toBeTruthy();
    expect(within(popup).getByText("Fixed:")).toBeTruthy();
    expect(within(popup).getByText("+4")).toBeTruthy();
    expect(within(popup).getByText("Sustained")).toBeTruthy();
    expect(verify).toHaveBeenCalledWith(policy.id, "7.5");

    // Only the module popup: the Action Centre stays closed and stops watching.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(useActionCentreStore.getState().open).toBe(false);
    expect(useActionCentreStore.getState().handoff).toBeNull();
    expect(screen.queryByText("I've done it")).toBeNull();
  });

  it("adds nothing when that action did not fix the issue, and keeps watching", async () => {
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue({ ...resolved, outcome: "unchanged", item: policy });
    watching();
    act(() => {
      showOutcome({ tone: "raise", title: "Task created", points: ["Assigned to you"] });
    });

    const popup = await screen.findByTestId("action-outcome");
    await waitFor(() => expect(within(popup).queryByText(/Checking what this did/)).toBeNull());
    expect(within(popup).queryByText("Audit readiness")).toBeNull();
    expect(useActionCentreStore.getState().open).toBe(false);
    expect(useActionCentreStore.getState().handoff?.issue.id).toBe(policy.id);
  });
});
