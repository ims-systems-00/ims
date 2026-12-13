/**
 * ALICE × Risks & Incidents UI: the draft card in the chat and the
 * register sheet it opens, prefilled. ALICE never saves; the user does,
 * through the form.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@/shared/theme";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { AliceDraftNotice } from "@/modules/ai/components/alice-draft-notice";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import { IncidentsListPage } from "@/modules/incidents";
import * as incidentsApi from "@/modules/incidents/api/incidents";
import * as usersApi from "@/modules/users/api/users";
import * as fuApi from "@/modules/functional-units/api/functional-units";

afterEach(() => {
  cleanup();
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const OWNER = "bbbbbbbbbbbbbbbbbbbbbbbb";
const UNIT = "cccccccccccccccccccccccc";

const reportDraft: AliceRegisterDraft = {
  kind: "report_incident",
  module: "incidents",
  fields: {
    title: "Slip on wet floor at goods-in",
    description: "Operative slipped on rainwater at the goods-in door; bruised elbow.",
    incidentType: "Minor injury",
    priority: "P3",
    ownerId: OWNER,
    businessUnitId: UNIT,
  },
  labels: { ownerId: "Ada Lovelace", businessUnitId: "Operations" },
  changes: [
    { field: "title", label: "Title", before: null, after: "Slip on wet floor at goods-in" },
    { field: "priority", label: "Priority", before: null, after: "P3" },
  ],
  reason: "The user described a minor slip with no lost time.",
  warnings: ["Check whether the injury needs first-aid recording."],
};

const asProposal = (draft: AliceRegisterDraft): AiChatProposal => ({
  action: "register_draft",
  payload: draft as unknown as Record<string, unknown>,
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
}

function renderCard(proposal: AiChatProposal) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <AliceProposalCard proposal={proposal} onConfirm={() => undefined} onDismiss={() => undefined} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function stubLookups() {
  const now = new Date().toISOString();
  vi.spyOn(usersApi, "listUsers").mockResolvedValue({
    items: [
      {
        user: {
          id: OWNER,
          reference: "USR-1",
          name: "Ada Lovelace",
          email: "ada@example.com",
          systemAccess: { status: "Active" },
          loggedIn: { status: null, on: null },
        },
        membership: null,
      },
    ],
    page: 1,
    pageSize: 100,
    total: 1,
    totalPages: 1,
  } as never);
  const unit = {
    id: UNIT,
    organizationId: "000000000000000000000001",
    reference: "FU-1",
    name: "Operations",
    accessType: "Internal business function" as const,
    responsibility: "Ops",
    totalMembers: 0,
    complianceToolkits: [],
    userLicences: {
      superUser: { allocated: 0, used: 0 },
      hosUser: { allocated: 0, used: 0 },
      basicUser: { allocated: 0, used: 0 },
      auditorUser: { allocated: 0, used: 0 },
    },
    isSystemDefault: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  vi.spyOn(fuApi, "listFunctionalUnits").mockResolvedValue({
    items: [unit],
    page: 1,
    pageSize: 100,
    total: 1,
    totalPages: 1,
  } as never);
  vi.spyOn(fuApi, "getFunctionalUnit").mockResolvedValue(unit as never);
  vi.spyOn(incidentsApi, "listIncidents").mockResolvedValue({
    items: [],
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  vi.spyOn(incidentsApi, "getIncidentStats").mockResolvedValue({
    total: 0,
    open: 0,
    escalated: 0,
    resolved: 0,
    byPriority: { P1: 0, P2: 0, P3: 0, P4: 0 },
  });
}

describe("ALICE register draft card", () => {
  it("shows what ALICE would fill in and why, without saving", () => {
    const create = vi.spyOn(incidentsApi, "createIncident");
    renderCard(asProposal(reportDraft));
    expect(screen.getByText("Report this incident?")).toBeInTheDocument();
    expect(screen.getAllByText("Slip on wet floor at goods-in").length).toBeGreaterThan(0);
    expect(screen.getByText("Priority")).toBeInTheDocument();
    expect(screen.getByText(/first-aid recording/i)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("opens the incident form with the draft and saves nothing", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(incidentsApi, "createIncident");
    renderCard(asProposal(reportDraft));
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe("/incidents?create=1");
    const active = useAliceDraftStore.getState().active;
    expect(active?.key).toBe(registerDraftKey(reportDraft));
    expect(active?.draft.fields.title).toBe("Slip on wet floor at goods-in");
    expect(create).not.toHaveBeenCalled();
  });

  it("opens an edit draft on the record itself", async () => {
    const user = userEvent.setup();
    const draft: AliceRegisterDraft = {
      kind: "update_incident",
      module: "incidents",
      record: { id: "aaaaaaaaaaaaaaaaaaaaaaaa", reference: "INC-007", title: "Racking upright struck", updatedAt: null, href: "/incidents" },
      fields: { resolved: { status: true }, resolution: "Upright replaced." },
      labels: {},
      changes: [{ field: "resolution", label: "Resolution", before: null, after: "Upright replaced." }],
      warnings: [],
    };
    renderCard(asProposal(draft));
    expect(screen.getByText("Change INC-007?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe("/incidents?incident=aaaaaaaaaaaaaaaaaaaaaaaa&edit=1");
  });

  it("says when the record changed after ALICE drafted it", () => {
    render(
      <AliceDraftNotice
        draft={{
          ...reportDraft,
          kind: "update_incident",
          record: { id: "x", reference: "INC-007", title: "t", updatedAt: "2026-12-01T10:00:00.000Z", href: "/incidents" },
        }}
        currentUpdatedAt="2026-12-02T09:00:00.000Z"
      />
    );
    expect(screen.getByText(/changed after ALICE drafted this/i)).toBeInTheDocument();
  });
});

describe("incident sheet prefilled from an ALICE draft", () => {
  it("fills the create form and shows the notice; clearing returns a blank form", async () => {
    const user = userEvent.setup();
    stubLookups();
    useAliceDraftStore.getState().open(registerDraftKey(reportDraft), reportDraft);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/incidents?create=1"]}>
            <Routes>
              <Route path="/incidents" element={<IncidentsListPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </ThemeProvider>
    );
    const title = await screen.findByDisplayValue("Slip on wet floor at goods-in");
    expect(title).toBeInTheDocument();
    expect(screen.getByDisplayValue(/bruised elbow/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /clear alice's suggestions/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /clear alice's suggestions/i }));
    await waitFor(() => expect(screen.queryByDisplayValue("Slip on wet floor at goods-in")).not.toBeInTheDocument());
    expect(useAliceDraftStore.getState().active).toBeNull();
  });
});
