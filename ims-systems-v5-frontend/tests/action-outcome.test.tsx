import { decisionAction } from "@/modules/document-management/lib/outcomes";
import type { DocumentTreeNode } from "@/modules/document-management/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import toast, { Toaster } from "react-hot-toast";
import { clearMetricSources, registerMetricSource } from "@/shared/lib/metrics";
import { useSheetAction, type SheetActionOptions } from "@/shared/hooks/use-sheet-action";
import { ActionOutcomeHost, showOutcome, useOutcomeQueue } from "@/shared/components/action-outcome";
import { ConfirmHost } from "@/shared/components/confirm-host";
import { askConfirm, splitQuestion } from "@/shared/components/confirm-store";
import { ACTIONS, outcomePoints, type ActionType } from "@/shared/lib/actions/registry";
import { useCelebratePreferences } from "@/shared/celebrate";

/** Major actions: an in-app confirm first, then a popup that says what the action did. */

if (typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
}

let stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };

beforeEach(() => {
  stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };
  clearMetricSources();
  registerMetricSource("risks", {
    queryKey: ["test", "risk-stats"],
    fetch: async () => ({ ...stats }),
    read: (data) => data as Record<string, number>,
    labels: { total: "Total", open: "Open", escalated: "Escalated", mitigated: "Mitigated" },
  });
  useCelebratePreferences.getState().setSoundOn(false);
  useOutcomeQueue.setState({ queue: [] });
});

afterEach(() => {
  cleanup();
  act(() => toast.remove());
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function Runner<T>({ type, options }: { type: ActionType; options: SheetActionOptions<T> }) {
  const { run } = useSheetAction();
  return (
    <button type="button" onClick={() => void run(type, options)}>
      Go
    </button>
  );
}

function renderAt<T>(path: string, type: ActionType, options: SheetActionOptions<T>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Toaster />
        <ActionOutcomeHost />
        <ConfirmHost />
        <Routes>
          <Route path="/" element={<><Where /><Runner type={type} options={options} /></>} />
          <Route
            path="/risks"
            element={
              <>
                <Where />
                <div data-metric="risks.open">Open {stats.open}</div>
                <Runner type={type} options={options} />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("outcomePoints", () => {
  it("fills lines and leaves out the ones it can't fill", () => {
    expect(
      outcomePoints(
        ["Added as {ref}", "{?owner}The owner was told", "Next review {next}", "Logged"],
        { ref: "RSK-1", owner: false }
      )
    ).toEqual(["Added as RSK-1", "Logged"]);
    expect(outcomePoints(["{?owner}The owner was told"], { owner: true })).toEqual([
      "The owner was told",
    ]);
  });
});

describe("audit outcomes", () => {
  const points = ACTIONS["audit.complete"].outcome.points;

  it("says what completing raised elsewhere, with counts", () => {
    expect(
      outcomePoints(points, {
        ncCount: 2,
        ncNoun: "non-conformities were",
        riskCount: 1,
        riskNoun: "risk was",
        noFindings: false,
      })
    ).toEqual([
      "Marked Completed, signed with your name and the time",
      "2 non-conformities were raised on the incident register, owned by the auditor",
      "1 risk was added to the risk register, owned by the auditor",
      "The auditor and the person who scheduled it were notified",
      "Findings are now locked and can't be changed",
    ]);
  });

  it("says nothing was raised when there were no findings", () => {
    expect(outcomePoints(points, { noFindings: true })).toContain(
      "No findings were recorded, so nothing was raised elsewhere"
    );
  });
});

describe("OFI and management review outcomes", () => {
  it("says how ready the review inputs were and keeps the minutes line honest", () => {
    const points = ACTIONS["review.complete"].outcome.points;
    expect(
      outcomePoints(points, { inputsReady: 5, inputsTotal: 7, minutesFiles: "2 files", noMinutes: false })
    ).toEqual([
      "Marked Completed, signed with your name and the time",
      "5 of 7 required review inputs (ISO 9.3.2) were marked ready",
      "2 files of minutes kept as the record of the meeting",
      "Agenda, minutes and attendees are now locked and can't be changed",
    ]);
    expect(outcomePoints(points, { noMinutes: true })).toContain(
      "No minutes were attached: it was completed without them"
    );
  });

  it("drops the attendee line when nobody was invited", () => {
    const points = ACTIONS["review.schedule"].outcome.points;
    expect(outcomePoints(points, { ref: "MR-1", date: "9 Dec 2026" }).join(" ")).not.toMatch(/notified/);
    expect(outcomePoints(points, { ref: "MR-1", attendees: "3 attendees were" })).toContain(
      "3 attendees were notified, with one message for the whole series"
    );
  });

  it("mentions the audit only for OFIs that came from one", () => {
    const points = ACTIONS["ofi.implement"].outcome.points;
    expect(outcomePoints(points, { fromAudit: true })).toContain(
      "It closes the loop on the audit finding it came from"
    );
    expect(outcomePoints(points, { fromAudit: false }).join(" ")).not.toMatch(/audit/);
  });
});

describe("training outcomes", () => {
  it("reports how invitations went, leaving out empty counts", () => {
    const points = ACTIONS["training.session.invite"].outcome.points;
    expect(outcomePoints(points, { sent: "5 people were", noEmail: "2 people" })).toEqual([
      "5 people were emailed a calendar invite with Accept and Decline links",
      "2 people skipped: no email address on file",
      "Replies show on the session as people answer",
    ]);
  });

  it("explains a pass and a fail differently", () => {
    const points = ACTIONS["training.result"].outcome.points;
    const base = { name: "Ana Ruiz", title: "Forklift", date: "8 Dec 2026", needsVerify: true };
    const pass = outcomePoints(points, { ...base, result: "Pass", competent: true, failed: false });
    expect(pass).toContain("Their matrix cell turns green: they count as competent");
    expect(pass).toContain("It waits for verification by someone other than you");
    const fail = outcomePoints(points, { ...base, result: "Fail", competent: false, failed: true });
    expect(fail).toContain("They still count as not competent until a pass is recorded");
    expect(fail.join(" ")).not.toMatch(/turns green/);
  });

  it("counts records written and absences when a session completes", () => {
    const points = ACTIONS["training.session.complete"].outcome.points;
    expect(outcomePoints(points, { records: "4 training records were" })[0]).toBe(
      "4 training records were written, dated the day of the session"
    );
    expect(outcomePoints(points, { records: "4 training records were" }).join(" ")).not.toMatch(/did not attend/);
  });
});

describe("inventory outcome copy", () => {
  it("explains a failed check: quarantine, and an NCR only when one was raised", () => {
    const points = ACTIONS["inventory.check.fail"].outcome.points;
    const raised = outcomePoints(points, { tag: "AST-0007", ncr: true });
    expect(raised[0]).toBe("AST-0007 was quarantined: it is marked unsafe to use");
    expect(raised).toContain("A non-conformity was raised in Incidents so the failure is followed up");
    expect(outcomePoints(points, { tag: "AST-0007", ncr: false }).join(" ")).not.toMatch(/non-conformity/);
  });

  it("mentions observations, certificates and a return to service only when they apply", () => {
    const points = ACTIONS["inventory.check"].outcome.points;
    const base = { title: "Calibration", result: "Pass", date: "8 Dec 2026", by: "you", tag: "AST-0007", nextDate: "8 Dec 2027" };
    const plain = outcomePoints(points, base);
    expect(plain[0]).toBe("Calibration recorded as Pass on 8 Dec 2026, by you");
    expect(plain).toContain("Next Calibration is due 8 Dec 2027");
    expect(plain.join(" ")).not.toMatch(/observations|certificate|back in service/);
    const full = outcomePoints(points, { ...base, conditional: true, certificate: true, backInService: true });
    expect(full).toContain("It passed after quarantine, so AST-0007 is back in service");
    expect(full).toContain("The certificate was filed in your document library");
  });

  it("lists what the disposal record kept", () => {
    const points = ACTIONS["inventory.dispose"].outcome.points;
    expect(outcomePoints(points, { tag: "AST-0007", route: "WEEE recycler", kept: "the reason and approval by Sam" }).slice(0, 2)).toEqual([
      "AST-0007 was disposed of via WEEE recycler",
      "A disposal record was kept: the reason and approval by Sam",
    ]);
    expect(ACTIONS["inventory.dispose"].confirmTone).toBe("danger");
  });
});

describe("as: a result that turned into a bigger action", () => {
  it("pops the low-stock outcome only when the movement crossed the minimum", async () => {
    const low = (state: string) => ({
      save: async () => ({ name: "Bolts", qty: 2, min: 5, state }),
      as: (saved: { state: string }) => (saved.state === "low" ? ("inventory.stock.low" as const) : undefined),
      fromSaved: (saved: { name: string; qty: number; min: number }) => ({ name: saved.name, qty: String(saved.qty), min: String(saved.min) }),
    });
    const first = renderAt("/", "inventory.stock.move", low("ok"));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Stock movement recorded")).toBeTruthy();
    expect(screen.queryByTestId("action-outcome")).toBeNull();
    first.unmount();

    renderAt("/", "inventory.stock.move", low("low"));
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const popup = await screen.findByTestId("action-outcome");
    expect(within(popup).getByText("Bolts is low: reorder task created")).toBeTruthy();
    expect(within(popup).getByText("On hand is now 2, at or below the minimum of 5")).toBeTruthy();
  });
});

describe("supplier outcome copy", () => {
  it("tells a low score apart from a suspension", () => {
    const low = outcomePoints(ACTIONS["supplier.evaluate.low"].outcome.points, {
      title: "Acme", score: "2.6", conditional: true, prospective: false, nextDate: "8 Jun 2027",
    });
    expect(low[0]).toBe("Scored 2.6 out of 5: below the pass mark of 3");
    expect(low).toContain("Acme moved to Conditional until it scores 3 or more");
    expect(low.join(" ")).not.toMatch(/stays Prospective/);
    const suspended = outcomePoints(ACTIONS["supplier.evaluate.suspend"].outcome.points, { title: "Acme", score: "1.4" });
    expect(suspended[0]).toBe("Scored 1.4 out of 5: below 2, so Acme was suspended automatically");
  });

  it("reports sent and failed upload links, and drops lines that don't apply", () => {
    const points = ACTIONS["supplier.notify"].outcome.points;
    const all = outcomePoints(points, { sent: "3 suppliers were", failed: "", reasons: "", esc: "14" });
    expect(all[0]).toBe("3 suppliers were emailed a secure upload link: no login needed");
    expect(all.join(" ")).not.toMatch(/not sent/);
    const some = outcomePoints(points, { sent: "Acme was", failed: "Bolt Ltd", reasons: "no email on record", esc: "14" });
    expect(some).toContain("Bolt Ltd not sent: no email on record");
  });

  it("only promises an automatic chase when the supplier has an email", () => {
    const points = ACTIONS["supplier.doc"].outcome.points;
    const base = { type: "ISO 9001", title: "Acme", exp: "1 Mar 2027", lead: "30", replaced: "" };
    expect(outcomePoints(points, base).join(" ")).not.toMatch(/emailed/);
    expect(outcomePoints(points, { ...base, email: true })).toContain(
      "Once it expires, the supplier is emailed for a new one automatically"
    );
  });

  it("asks before removing, in red", () => {
    expect(ACTIONS["supplier.remove"].confirmTone).toBe("danger");
    expect(ACTIONS["supplier.doc.remove"].confirm).toMatch(/document library is kept/);
  });
});

describe("document outcome copy", () => {
  it("tells a final approval apart from one of several", () => {
    const node = {
      id: "d1", name: "Quality policy.pdf", reference: "DOC-0004", status: "Pending",
      documentData: { dvID: 0, authorisation: [] },
    } as unknown as DocumentTreeNode;
    const approve = decisionAction(node, "Approved");
    const published = { ...node, status: "Published", documentData: { dvID: 3, authorisation: [{ status: "Approved" }] } } as unknown as DocumentTreeNode;
    const waiting = { ...node, documentData: { dvID: 0, authorisation: [{ status: "Approved" }, { status: "Pending" }] } } as unknown as DocumentTreeNode;
    expect(approve.as!(published)).toBeUndefined();
    expect(outcomePoints(ACTIONS["document.approve"].outcome.points, { ...approve.record, ...approve.fromSaved!(published) })[0]).toBe(
      "Every approver has approved, so Quality policy.pdf is published as version 3"
    );
    expect(approve.as!(waiting)).toBe("document.approve.partial");
    expect(outcomePoints(ACTIONS["document.approve.partial"].outcome.points, approve.fromSaved!(waiting))).toContain(
      "1 approver is still to approve it before it goes live"
    );
    const live = { ...node, status: "Published" } as DocumentTreeNode;
    expect(decisionAction(live, "Approved").as!(live)).toBe("document.approve.retro");
    expect(decisionAction(live, "Rejected").type).toBe("document.reject.retro");
  });

  it("only lists skipped files and the review date when there are some", () => {
    const points = ACTIONS["document.upload"].outcome.points;
    const plain = outcomePoints(points, { what: "Policy.pdf" });
    expect(plain[0]).toBe("Policy.pdf published as version 1, live for everyone with access to this repository");
    expect(plain.join(" ")).not.toMatch(/Skipped|review/);
    expect(outcomePoints(points, { what: "2 documents", skipped: "a.pdf and b.pdf" })).toContain(
      "Skipped a.pdf and b.pdf: a document with that name is already in this folder. Upload a new version of it instead"
    );
  });

  it("says what went to the bin with a folder or a document", () => {
    const points = ACTIONS["document.delete"].outcome.points;
    expect(outcomePoints(points, { title: "Policies", folder: true, document: false, days: "30" })).toEqual([
      "Policies was moved to the bin",
      "Everything inside the folder went with it",
      "You can restore it from the bin for 30 days",
      "Logged in the audit trail",
    ]);
  });
});

describe("askConfirm", () => {
  it("splits a registry question into title and description", () => {
    expect(splitQuestion("Escalate risk R-1? Everyone is alerted.")).toEqual({
      title: "Escalate risk R-1?",
      description: "Everyone is alerted.",
    });
    expect(splitQuestion("Remove this file?")).toEqual({ title: "Remove this file?" });
  });

  it("uses the browser prompt only when no host is mounted", async () => {
    const native = vi.spyOn(window, "confirm").mockReturnValue(true);
    await expect(askConfirm("Delete it?")).resolves.toBe(true);
    expect(native).toHaveBeenCalledWith("Delete it?");
  });

  it("asks in an in-app dialog when the host is mounted", async () => {
    const native = vi.spyOn(window, "confirm");
    render(<ConfirmHost />);
    let answer: Promise<boolean> | undefined;
    act(() => {
      answer = askConfirm({ title: "Archive it?", description: "Records are kept.", confirmLabel: "Archive" });
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Archive it?")).toBeTruthy();
    expect(within(dialog).getByText("Records are kept.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await expect(answer).resolves.toBe(true);
    expect(native).not.toHaveBeenCalled();
  });
});

describe("useSheetAction with the outcome popup", () => {
  it("confirms in-app, and saves nothing on cancel", async () => {
    const native = vi.spyOn(window, "confirm");
    const save = vi.fn(async () => ({}));
    renderAt("/", "risk.escalate", { save, record: { ref: "RSK-0007" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Escalate risk RSK-0007?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
  });

  it("closes the panel, pops what the action did, and highlights the tiles once closed", async () => {
    const close = vi.fn();
    const afterOutcome = vi.fn();
    renderAt("/risks", "risk.close", {
      save: async () => {
        stats = { ...stats, open: 29, mitigated: 9 };
        return { id: "r1", reference: "RSK-0042", title: "Forklift near walkway" };
      },
      confirmed: true,
      fromSaved: (saved) => ({ ref: saved.reference }),
      subtitle: (saved) => saved.title,
      close,
      afterOutcome,
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));

    const popup = await screen.findByTestId("action-outcome");
    expect(close).toHaveBeenCalledTimes(1);
    expect(within(popup).getByText("Risk RSK-0042 mitigated")).toBeTruthy();
    expect(within(popup).getByText("Forklift near walkway")).toBeTruthy();
    expect(within(popup).getByText("It no longer counts as an open risk")).toBeTruthy();
    const facts = within(within(popup).getByRole("list", { name: "Numbers that changed" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent?.replace(/\s+/g, " "));
    expect(facts).toEqual(["Open 30 →to 29", "Mitigated 8 →to 9"]);
    // No toast while the popup speaks for the action.
    expect(screen.queryByRole("status")).toBeNull();

    const open = document.querySelector<HTMLElement>('[data-metric="risks.open"]')!;
    expect(open.classList.contains("ims-changed")).toBe(false);
    fireEvent.click(within(popup).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(open.classList.contains("ims-changed")).toBe(true));
    expect(afterOutcome).toHaveBeenCalledTimes(1);
  });

  it("keeps the toast for routine actions", async () => {
    renderAt("/", "risk.update", {
      save: async () => ({ reference: "RSK-0001" }),
      fromSaved: (saved) => ({ ref: saved.reference }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Risk RSK-0001 updated")).toBeTruthy();
    expect(screen.queryByTestId("action-outcome")).toBeNull();
  });

  it("goes to the changed page only after the popup closes", async () => {
    renderAt("/", "risk.raise", {
      save: async () => {
        stats = { ...stats, total: 41, open: 31 };
        return { id: "r9", reference: "RSK-0099" };
      },
      fromSaved: (saved) => ({ ref: saved.reference }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const popup = await screen.findByTestId("action-outcome");
    await new Promise((r) => setTimeout(r, 800));
    expect(screen.getByTestId("where").textContent).toBe("/");
    fireEvent.click(within(popup).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/^\/risks/));
  });
});

describe("explain-once outcomes", () => {
  it("explains the first finding, then falls back to the toast", async () => {
    sessionStorage.clear();
    const options = { save: async () => ({}), record: { ref: "AUD-0003" } };
    renderAt("/", "audit.finding.nc", options);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const popup = await screen.findByTestId("action-outcome");
    expect(within(popup).getByText("Added to the findings of AUD-0003")).toBeTruthy();
    fireEvent.click(within(popup).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByTestId("action-outcome")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Non-conformity recorded")).toBeTruthy();
    expect(screen.queryByTestId("action-outcome")).toBeNull();
  });
});

describe("showOutcome", () => {
  it("returns false with no host, so callers fall back to a toast", () => {
    expect(showOutcome({ tone: "success", title: "Done", points: [] })).toBe(false);
  });
});
