import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@/shared/theme";
import * as liveApi from "@/modules/live-compliance/api/live-compliance";
import * as risksApi from "@/modules/risks/api/risks";
import * as trainingApi from "@/modules/training/api/training";
import * as inventoryApi from "@/modules/inventory/api/inventory";
import * as auditsApi from "@/modules/audits/api/audits";
import * as aslApi from "@/modules/supplier/api/asl-supplier";
import * as tasksApi from "@/modules/tasks/api/tasks";
import { SignInActionSummaryInner } from "@/modules/live-compliance/components/action-centre";
import { useActionCentreStore } from "@/modules/live-compliance/lib/action-centre";
import type { Risk } from "@/modules/risks/types";
import type { TopIssue, TopIssuesResponse, VerifyFixResponse } from "@/modules/live-compliance/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useActionCentreStore.setState({ open: false, greeting: false, view: { name: "top" }, before: null, handoff: null });
});

const base: Omit<TopIssue, "id" | "module" | "clause" | "title" | "fix" | "action"> = {
  standards: ["ISO 9001"],
  severity: "high",
  due: "2026-11-20",
  why: "",
  bucket: "now",
  priority: 100,
  impact: { stake: "certification", headline: "An auditor would raise a finding.", ifIgnored: "", readiness: [] },
  similar: 0,
  clauses: [],
};

const readiness: TopIssuesResponse["readiness"] = [
  { standard: "ISO 9001", percentage: 80, atRisk: 0, lapsed: 1, worst: "lapsed", compliant: 40, total: 50 },
];

function open(issue: TopIssue) {
  vi.spyOn(liveApi, "getTopIssues").mockResolvedValue({
    evaluatedAt: "2026-11-26T09:00:00.000Z",
    scope: "all",
    readiness,
    counts: { now: 1, week: 0, later: 0, total: 1 },
    top: [issue],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SignInActionSummaryInner />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
  useActionCentreStore.setState({ open: true, view: { name: "fix", issue }, before: readiness });
}

function verified(clause: string, to: "sus" | "risk" = "sus"): VerifyFixResponse {
  return {
    evaluatedAt: "2026-11-26T09:05:00.000Z",
    outcome: "resolved",
    item: null,
    readiness: [{ ...readiness[0]!, percentage: 82, compliant: 41 }],
    clauses: [{ standard: "ISO 9001", clause, title: "Clause", status: to }],
    next: null,
    remaining: 0,
  };
}

describe("guided fixers", () => {
  it("risk review: confirms the controls still hold, marks it reviewed, shows the impact", async () => {
    const issue: TopIssue = {
      ...base,
      id: "rr-r1-2026-11-20",
      module: "risks",
      clause: "6.1",
      title: "RSK-1 Falls: review overdue",
      action: { type: "execute", label: "Mark reviewed", command: "risk.review", ref: "r1" },
      fix: { kind: "risk.review", params: { riskId: "r1", reference: "RSK-1", title: "Falls" } },
      clauses: [{ standard: "ISO 9001", clause: "6.1", title: "Clause", status: "lapsed" }],
    };
    vi.spyOn(risksApi, "getRisk").mockResolvedValue({
      id: "r1",
      reference: "RSK-1",
      title: "Falls",
      description: "",
      currentScore: { likelihood: 4, consequence: 4, total: 16 },
      mitigationText: "Edge protection on all scaffolds",
      reviewIntervalMonths: 6,
      lastReviewedOn: null,
      nextReviewDate: "2026-11-20",
    } as unknown as Risk);
    const review = vi
      .spyOn(risksApi, "markRiskReviewed")
      .mockResolvedValue({ id: "r1", reference: "RSK-1", nextReviewDate: "2027-05-26" } as unknown as Risk);
    const verify = vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue(verified("6.1"));
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("4 × 4 = 16 (high)")).toBeTruthy();
    expect(within(dialog).getByText("Edge protection on all scaffolds")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Mark reviewed" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole("radio", { name: /Yes, still accurate/ }));
    await user.click(save);

    expect(review).toHaveBeenCalledWith("r1");
    expect(await within(dialog).findByText("Fixed")).toBeTruthy();
    expect(within(dialog).getByText("RSK-1 reviewed. Next review 26 May 2027.")).toBeTruthy();
    expect(within(dialog).getByText("+2")).toBeTruthy();
    expect(verify).toHaveBeenCalledWith("rr-r1-2026-11-20", "6.1");
  });

  it("training: books the refresher on the suggested date for the right person", async () => {
    const issue: TopIssue = {
      ...base,
      id: "tr-p1-c1",
      module: "training",
      clause: "7.2",
      title: "Sam Patel: Forklift expires 10 Dec 2026",
      action: { type: "navigate", label: "Book refresher", href: "/training" },
      fix: {
        kind: "training.book",
        params: {
          personId: "p1",
          personName: "Sam Patel",
          competencyId: "c1",
          competencyName: "Forklift",
          expires: "2099-12-10",
          suggestedDate: "2099-12-03",
        },
      },
    };
    const create = vi.spyOn(trainingApi, "createSession").mockResolvedValue({ id: "s1" } as never);
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue({
      ...verified("7.2", "risk"),
      outcome: "progressed",
      item: { ...issue, title: "Sam Patel: Forklift booked for 3 Dec 2099" },
    });
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Sam Patel")).toBeTruthy();
    expect((within(dialog).getByLabelText("Session date") as HTMLInputElement).value).toBe("2099-12-03");
    await user.type(within(dialog).getByLabelText("Trainer or provider (optional)"), "Acme Training");
    await user.click(within(dialog).getByRole("button", { name: "Book refresher" }));

    expect(create).toHaveBeenCalledWith({
      cid: "c1",
      date: "2099-12-03",
      attendees: ["p1"],
      trainer: "Acme Training",
      location: undefined,
    });
    expect(await within(dialog).findByText("Good progress")).toBeTruthy();
    expect(within(dialog).getByText(/Next step: Sam Patel: Forklift booked for 3 Dec 2099/)).toBeTruthy();
  });

  it("inventory: quarantines failed equipment in one step", async () => {
    const issue: TopIssue = {
      ...base,
      id: "fail-a1",
      module: "inventory",
      clause: "8.1",
      due: null,
      title: "Hoist failed its LOLER and is still in service",
      action: { type: "navigate", label: "Quarantine or repair", href: "/inventory" },
      impact: { ...base.impact, stake: "safety" },
      fix: { kind: "inventory.quarantine", params: { assetId: "a1", assetName: "Hoist", checkName: "LOLER" } },
    };
    const move = vi.spyOn(inventoryApi, "moveInventoryStage").mockResolvedValue({ id: "a1" } as never);
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue(verified("8.1"));
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Reason") as HTMLInputElement).value).toBe("Failed loler");
    await user.click(within(dialog).getByRole("button", { name: "Quarantine it now" }));
    expect(move).toHaveBeenCalledWith("a1", { stage: "Quarantined", reason: "Failed loler" });
    expect(await within(dialog).findByText("Hoist is quarantined and out of use.")).toBeTruthy();
  });

  it("audit finding: shows what was found and closes it with a closure note", async () => {
    const issue: TopIssue = {
      ...base,
      id: "f-a1-i1",
      module: "audits",
      clause: "10.2",
      title: "AUD-3 finding open past due",
      action: { type: "navigate", label: "Open finding", href: "/audits/internal?audit=a1" },
      fix: {
        kind: "audit.finding.close",
        params: { auditId: "a1", findingId: "i1", reference: "AUD-3", text: "No calibration record", findingClause: "7.1.5" },
      },
    };
    vi.spyOn(auditsApi, "getAudit").mockResolvedValue({
      id: "a1",
      reference: "AUD-3",
      title: "Stores audit",
      identifications: [
        { id: "i1", nonConformity: "No calibration record for torque wrench", rootCause: "No asset register", clause: "7.1.5", clauseIds: [], dueDate: "2026-11-20" },
      ],
    } as never);
    const close = vi.spyOn(auditsApi, "setFindingStatus").mockResolvedValue({ id: "a1" } as never);
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue(verified("10.2"));
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("No calibration record for torque wrench")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Close finding" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const note = within(dialog).getByLabelText("Closure note");
    await user.clear(note);
    await user.type(note, "Wrench added to register and calibrated, cert CAL-55.");
    await user.click(save);

    expect(close).toHaveBeenCalledWith("a1", "i1", {
      status: "closed",
      closureNote: "Wrench added to register and calibrated, cert CAL-55.",
    });
    expect(await within(dialog).findByText("Fixed")).toBeTruthy();
  });

  it("supplier request: emails the supplier and is honest that it clears on upload", async () => {
    const issue: TopIssue = {
      ...base,
      id: "sup-s1-missing-Insurance",
      module: "suppliers",
      clause: "8.4",
      title: "Acme Scaffolding has no insurance on file",
      action: { type: "navigate", label: "Open supplier", href: "/suppliers?supplier=s1" },
      impact: { ...base.impact, stake: "supplier" },
      fix: { kind: "supplier.request", params: { supplierId: "s1", supplierName: "Acme Scaffolding", docType: "Insurance" } },
    };
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue({ id: "s1", name: "Acme Scaffolding", email: "ops@acme.test", docs: [] } as never);
    const send = vi.spyOn(aslApi, "notifyAslSuppliers").mockResolvedValue([
      { supplierId: "s1", name: "Acme Scaffolding", email: "ops@acme.test", sent: true, type: "request", subject: "" },
    ]);
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue({ ...verified("8.4", "risk"), outcome: "unchanged", item: issue });
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("ops@acme.test")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Send the request" }));
    expect(send).toHaveBeenCalledWith(["s1"]);
    expect(await within(dialog).findByText("Requested")).toBeTruthy();
    expect(within(dialog).getByText(/clears once they upload it/)).toBeTruthy();
  });

  it("task: moves an overdue task to a realistic new date", async () => {
    const issue: TopIssue = {
      ...base,
      id: "task-t1",
      module: "tasks",
      clause: "8.1",
      title: "Task overdue: Fit guard to saw",
      action: { type: "navigate", label: "Open task", href: "/tasks?task=t1" },
      impact: { ...base.impact, stake: "housekeeping" },
      fix: { kind: "task.complete", params: { taskId: "t1", name: "Fit guard to saw", due: "2026-11-20" } },
    };
    vi.spyOn(tasksApi, "getTask").mockResolvedValue({
      id: "t1",
      reference: "TSK-9",
      name: "Fit guard to saw",
      description: "",
      dueDate: "2026-11-20",
    } as never);
    const update = vi.spyOn(tasksApi, "updateTask").mockResolvedValue({ id: "t1" } as never);
    vi.spyOn(liveApi, "verifyAdviceFix").mockResolvedValue({ ...verified("8.1"), clauses: [] });
    const user = userEvent.setup();
    open(issue);

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("TSK-9 Fit guard to saw")).toBeTruthy();
    await user.click(within(dialog).getByRole("radio", { name: /Needs more time/ }));
    const date = within(dialog).getByLabelText("New due date");
    await user.clear(date);
    await user.type(date, "2099-01-15");
    await user.click(within(dialog).getByRole("button", { name: "Move the task" }));
    expect(update).toHaveBeenCalledWith("t1", { dueDate: "2099-01-15" });
    expect(await within(dialog).findByText("Fit guard to saw moved to 15 Jan 2099.")).toBeTruthy();
  });

  it("falls back to the guided handoff for kinds without a fixer", async () => {
    const issue: TopIssue = {
      ...base,
      id: "assign-p1",
      module: "training",
      clause: "7.2",
      title: "Sam needs 2 courses",
      action: { type: "navigate", label: "Open training record", href: "/training?person=p1" },
      fix: { kind: "handoff", params: {} },
    };
    open(issue);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /Open training record in Training/ })).toBeTruthy();
  });
});
