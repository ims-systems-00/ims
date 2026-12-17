/**
 * ALICE × Audits & OFI UI: the draft card opens the app's own form or the
 * audit itself, prefilled; non-conformities show their state and can be
 * closed (with a note) or reopened. ALICE never saves; the user does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/shared/theme";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import { AuditFindingsSection, ncState } from "@/modules/audits/components/audit-findings-section";
import * as auditsApi from "@/modules/audits/api/audits";
import type { Audit } from "@/modules/audits/types";
import { OfisListPage } from "@/modules/ofi";
import * as ofiApi from "@/modules/ofi/api/ofi";
import * as usersApi from "@/modules/users/api/users";
import * as fuApi from "@/modules/functional-units/api/functional-units";

afterEach(() => {
  cleanup();
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const AUDIT_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
const OFI_ID = "dddddddddddddddddddddddd";
const UNIT = "cccccccccccccccccccccccc";
const OWNER = "bbbbbbbbbbbbbbbbbbbbbbbb";
const DAY = 86_400_000;
const isoIn = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const asProposal = (draft: AliceRegisterDraft): AiChatProposal => ({
  action: "register_draft",
  payload: draft as unknown as Record<string, unknown>,
});

const auditRecord = {
  id: AUDIT_ID,
  reference: "AUD-014",
  title: "Warehouse racking inspection audit",
  updatedAt: null,
  href: `/audits/internal?audit=${AUDIT_ID}`,
};

const ncDraft: AliceRegisterDraft = {
  kind: "add_finding",
  module: "audits",
  record: auditRecord,
  fields: {
    findingKind: "nc",
    nonConformity: "Damaged upright in aisle 4 not reported",
    rootCause: "No racking inspection between annual surveys",
    clause: "8.1",
    dueDate: isoIn(30).slice(0, 10),
  },
  labels: {},
  changes: [{ field: "nonConformity", label: "Non-conformity", before: null, after: "Damaged upright in aisle 4 not reported" }],
  warnings: ["When the audit is completed this becomes an incident."],
};

function makeAudit(overrides: Partial<Audit> = {}): Audit {
  const now = new Date().toISOString();
  return {
    id: AUDIT_ID,
    organizationId: "000000000000000000000001",
    reference: "AUD-014",
    title: "Warehouse racking inspection audit",
    type: "Internal",
    focusArea: "Racking condition",
    businessUnitId: UNIT,
    complianceBodyId: UNIT,
    auditorId: OWNER,
    startDate: now,
    interval: "Yearly",
    identifications: [
      { id: "nc-1", nonConformity: "Load notices missing", rootCause: "Not replaced after re-rack", clause: "7.1.3", dueDate: isoIn(10), status: "open" },
      { id: "nc-2", nonConformity: "Inspection log not signed", rootCause: "No owner for the log", dueDate: isoIn(-5), status: "open" },
      {
        id: "nc-3",
        nonConformity: "Beam locks missing",
        rootCause: "Locks not ordered",
        status: "closed",
        closedOn: isoIn(-2),
        closureNote: "Locks fitted to all beams; checked on walk-round.",
      },
    ],
    risks: [],
    ofis: [],
    attachments: [],
    complianceLinks: [],
    completed: { status: false, by: null, on: null },
    createdBy: OWNER,
    createdOn: now,
    updatedBy: null,
    updatedOn: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    displayStatus: "Scheduled",
    ...overrides,
  } as Audit;
}

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
}

function wrap(children: ReactNode, initial = "/dashboard") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initial]}>
          {children}
          <Where />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const renderCard = (draft: AliceRegisterDraft) =>
  wrap(<AliceProposalCard proposal={asProposal(draft)} onConfirm={() => undefined} onDismiss={() => undefined} />);

describe("ALICE audit and OFI draft card", () => {
  it("opens the audit for a finding draft and saves nothing", async () => {
    const user = userEvent.setup();
    const add = vi.spyOn(auditsApi, "addIdentification");
    renderCard(ncDraft);
    expect(screen.getByText("Add a non-conformity to AUD-014?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open audit/i }));
    expect(screen.getByTestId("where").textContent).toBe(`/audits/internal?audit=${AUDIT_ID}`);
    expect(useAliceDraftStore.getState().active?.key).toBe(registerDraftKey(ncDraft));
    expect(add).not.toHaveBeenCalled();
  });

  it("routes a schedule draft to the list of its own type", async () => {
    const user = userEvent.setup();
    renderCard({
      kind: "schedule_audit",
      module: "audits",
      fields: { title: "ISO 9001 stage 2", type: "External", interval: "Yearly", startDate: "2027-03-01" },
      labels: {},
      changes: [],
      warnings: [],
    });
    expect(screen.getByText("Schedule this external audit?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe("/audits/external?create=1");
  });

  it("sends OFI drafts to the right place: edit form, activity, or the implement confirm", async () => {
    const user = userEvent.setup();
    const record = { id: OFI_ID, reference: "OFI-008", title: "Digital forklift checks", updatedAt: null, href: `/ofi?ofi=${OFI_ID}` };
    const base = { module: "ofi" as const, record, labels: {}, changes: [], warnings: [] };

    renderCard({ ...base, kind: "update_ofi", fields: { ownerId: OWNER } });
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe(`/ofi?ofi=${OFI_ID}&edit=1`);
    cleanup();

    renderCard({ ...base, kind: "update_ofi", fields: { progressNote: "Trial agreed." } });
    expect(screen.getByText("Add a progress note to OFI-008?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open to add note/i }));
    expect(screen.getByTestId("where").textContent).toBe(`/ofi?ofi=${OFI_ID}`);
    cleanup();

    const implement = vi.spyOn(ofiApi, "implementOfi");
    renderCard({ ...base, kind: "implement_ofi", fields: {} });
    await user.click(screen.getByRole("button", { name: /mark implemented/i }));
    expect(screen.getByTestId("where").textContent).toBe(`/ofi?ofi=${OFI_ID}`);
    expect(implement).not.toHaveBeenCalled();
  });
});

describe("non-conformity state and close / reopen", () => {
  it("uses the app's rule: closed, overdue past the due date, otherwise open", () => {
    const [a, b, c] = makeAudit().identifications;
    expect([ncState(a!), ncState(b!), ncState(c!)]).toEqual(["open", "overdue", "closed"]);
  });

  it("shows each NC's state and the closure note", () => {
    wrap(<AuditFindingsSection audit={makeAudit()} editable />);
    expect(within(screen.getByTestId("nc-nc-1")).getByText("Open")).toBeInTheDocument();
    expect(within(screen.getByTestId("nc-nc-2")).getByText("Overdue")).toBeInTheDocument();
    const closed = screen.getByTestId("nc-nc-3");
    expect(within(closed).getByText("Closed")).toBeInTheDocument();
    expect(within(closed).getByText(/Locks fitted to all beams/)).toBeInTheDocument();
    expect(within(closed).getByRole("button", { name: /reopen/i })).toBeInTheDocument();
  });

  it("closing needs a note, then saves through the app's own endpoint", async () => {
    const user = userEvent.setup();
    const set = vi.spyOn(auditsApi, "setFindingStatus").mockResolvedValue(makeAudit());
    wrap(<AuditFindingsSection audit={makeAudit()} editable />);
    const row = screen.getByTestId("nc-nc-2");
    await user.click(within(row).getByRole("button", { name: /^close$/i }));
    await user.click(within(row).getByRole("button", { name: /close finding/i }));
    expect(within(row).getByText(/describe the corrective action/i)).toBeInTheDocument();
    expect(set).not.toHaveBeenCalled();
    await user.type(within(row).getByRole("textbox"), "Log signed weekly by the shift lead.");
    await user.click(within(row).getByRole("button", { name: /close finding/i }));
    await waitFor(() =>
      expect(set).toHaveBeenCalledWith(AUDIT_ID, "nc-2", { status: "closed", closureNote: "Log signed weekly by the shift lead." })
    );
  });

  it("closing stays possible on a completed audit (findings otherwise locked)", () => {
    wrap(<AuditFindingsSection audit={makeAudit({ completed: { status: true, by: OWNER, on: isoIn(-1) } } as Partial<Audit>)} editable={false} />);
    const row = screen.getByTestId("nc-nc-1");
    expect(within(row).getByRole("button", { name: /^close$/i })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^add$/i })).not.toBeInTheDocument();
  });
});

describe("audit findings prefilled from an ALICE draft", () => {
  it("opens the NC form with ALICE's values and saves nothing", async () => {
    const add = vi.spyOn(auditsApi, "addIdentification");
    useAliceDraftStore.getState().open(registerDraftKey(ncDraft), ncDraft);
    wrap(<AuditFindingsSection audit={makeAudit()} editable />);
    expect(await screen.findByDisplayValue("Damaged upright in aisle 4 not reported")).toBeInTheDocument();
    expect(screen.getByDisplayValue("No racking inspection between annual surveys")).toBeInTheDocument();
    expect(screen.getByDisplayValue("8.1")).toBeInTheDocument();
    expect(screen.getByText("ALICE filled in this non-conformity")).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
  });

  it("prefills the closure note on the NC ALICE suggests closing", async () => {
    const draft: AliceRegisterDraft = {
      kind: "set_finding_status",
      module: "audits",
      record: auditRecord,
      fields: { identificationId: "nc-1", status: "closed", closureNote: "Notices replaced on all bays.", nonConformity: "Load notices missing" },
      labels: {},
      changes: [{ field: "status", label: "Non-conformity", before: "Open", after: "Closed" }],
      warnings: [],
    };
    useAliceDraftStore.getState().open(registerDraftKey(draft), draft);
    wrap(<AuditFindingsSection audit={makeAudit()} editable />);
    const row = screen.getByTestId("nc-nc-1");
    expect(await within(row).findByDisplayValue("Notices replaced on all bays.")).toBeInTheDocument();
    expect(within(row).getByText("ALICE suggests closing this non-conformity")).toBeInTheDocument();
  });
});

describe("OFI sheet prefilled from an ALICE draft", () => {
  it("fills the raise form", async () => {
    const now = new Date().toISOString();
    vi.spyOn(usersApi, "listUsers").mockResolvedValue({ items: [], page: 1, pageSize: 100, total: 0, totalPages: 1 } as never);
    vi.spyOn(fuApi, "listFunctionalUnits").mockResolvedValue({
      items: [{ id: UNIT, name: "Warehouse", accessType: "Internal business function", createdAt: now, updatedAt: now }],
      page: 1,
      pageSize: 100,
      total: 1,
      totalPages: 1,
    } as never);
    vi.spyOn(ofiApi, "listOfis").mockResolvedValue({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 1 });
    vi.spyOn(ofiApi, "getOfiStats").mockResolvedValue({ total: 0, pending: 0, inProgress: 0, implemented: 0 });
    const create = vi.spyOn(ofiApi, "createOfi");
    const draft: AliceRegisterDraft = {
      kind: "raise_ofi",
      module: "ofi",
      fields: { title: "Solar panels on the warehouse roof", opportunityForImprovement: "Fit 50 kW of panels.", businessUnitId: UNIT, cost: 40000 },
      labels: { businessUnitId: "Warehouse" },
      changes: [{ field: "title", label: "Title", before: null, after: "Solar panels on the warehouse roof" }],
      warnings: ["No owner suggested. The form asks for one."],
    };
    useAliceDraftStore.getState().open(registerDraftKey(draft), draft);
    wrap(
      <Routes>
        <Route path="/ofi" element={<OfisListPage />} />
      </Routes>,
      "/ofi?create=1"
    );
    expect(await screen.findByDisplayValue("Solar panels on the warehouse roof")).toBeInTheDocument();
    expect(screen.getByDisplayValue("40000")).toBeInTheDocument();
    expect(screen.getByText("ALICE filled in this OFI")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});
