/**
 * ALICE × Suppliers UI: each draft card opens the hub's own form, tab, button
 * or Send upload link dialog, prefilled. ALICE never saves or sends; the user
 * does, and the card then shows what was saved. Evaluations get the evidence
 * note only: the scores stay at the form's defaults for the user to set.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/shared/theme";
import { ConfirmHost } from "@/shared/components/confirm-host";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import * as aslApi from "@/modules/supplier/api/asl-supplier";
import { AslSettingsPanel } from "@/modules/supplier/components/asl-settings-panel";
import { AslSupplierSheet } from "@/modules/supplier/components/asl-supplier-sheet";
import { AslHubPage } from "@/modules/supplier/pages/asl-hub-page";
import type { AslSettings, AslSupplier } from "@/modules/supplier/types";

vi.mock("@/shared/lib/env", () => ({
  loadPublicEnv: () => ({
    VITE_API_BASE_URL: "http://127.0.0.1:3001/api/v1",
    VITE_SECURITY_PROVIDER: "development-stub",
    VITE_AUTH0_DOMAIN: "",
    VITE_AUTH0_CLIENT_ID: "",
    VITE_AUTH0_AUDIENCE: "",
    VITE_AUTH0_ORGANIZATION_ID: "",
    VITE_ONLYOFFICE_URL: "http://localhost:8088",
  }),
}));

afterEach(() => {
  cleanup();
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const ID = "7a0000000000000000100011";
const ID_2 = "7a0000000000000000100012";
const NOW = new Date().toISOString();
const href = (tab?: string) => `/suppliers?supplier=${ID}${tab ? `&tab=${tab}` : ""}`;
const record = (tab?: string) => ({ id: ID, reference: "SUP-011", title: "Brightwater Plating Ltd", updatedAt: NOW, href: href(tab) });

function supplier(over: Partial<AslSupplier> = {}): AslSupplier {
  return {
    id: ID,
    organizationId: "o1",
    reference: "SUP-011",
    name: "Brightwater Plating Ltd",
    cat: "Subcontract process",
    crit: "High",
    status: "Conditional",
    contact: "Jo Reid",
    email: "jo@brightwater.example",
    stds: ["ISO 9001"],
    scope: "Zinc plating",
    reqs: "",
    appby: "Priya Shah",
    appon: "2025-03-01",
    evalDue: null,
    evalDueNotifiedOn: null,
    docs: [],
    evals: [],
    comms: [],
    trail: [],
    createdBy: "u",
    createdOn: NOW,
    updatedBy: null,
    updatedOn: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const settings: AslSettings = {
  id: "s1",
  organizationId: "o1",
  lead: 30,
  follow: 7,
  esc: 14,
  from: "quality@rk.example",
  interval: { Critical: 6, High: 12, Standard: 24 },
  criteria: [
    { k: "quality", n: "Quality of supply", w: 35 },
    { k: "delivery", n: "Delivery", w: 25 },
    { k: "service", n: "Service", w: 20 },
    { k: "compliance", n: "Compliance", w: 20 },
  ],
  updatedBy: null,
  updatedOn: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const asProposal = (draft: AliceRegisterDraft): AiChatProposal => ({
  action: "register_draft",
  payload: draft as unknown as Record<string, unknown>,
});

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
          <ConfirmHost />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const renderCard = (draft: AliceRegisterDraft) =>
  wrap(<AliceProposalCard proposal={asProposal(draft)} onConfirm={() => undefined} onDismiss={() => undefined} />);
const openDraft = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().open(registerDraftKey(draft), draft);
const savedRef = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().saved[registerDraftKey(draft)]?.reference;

const sheet = (mode: "create" | "view" | "edit", tab = "overview") => (
  <AslSupplierSheet
    open
    mode={mode}
    supplierId={mode === "create" ? null : ID}
    initialTab={tab}
    onOpenChange={() => undefined}
    onModeChange={() => undefined}
    canCreate
    canDelete
  />
);

const createDraft: AliceRegisterDraft = {
  kind: "create_supplier",
  module: "suppliers",
  fields: { name: "Hillside Electrical", cat: "Contractor on site", crit: "High", email: "jobs@hillside.example", stds: ["ISO 9001", "ISO 45001"] },
  labels: {},
  changes: [{ field: "name", label: "Name", before: null, after: "Hillside Electrical" }],
  warnings: ["Hillside Electrical is added as Prospective. It becomes Approved when an evaluation scores 3 or more."],
};

const statusDraft = (action: "suspend" | "remove" | "reinstate", status: string): AliceRegisterDraft => ({
  kind: "supplier_status",
  module: "suppliers",
  record: record(),
  fields: { action, status },
  labels: {},
  changes: [{ field: "status", label: "Status", before: "Suspended", after: status }],
  warnings: [],
});

const chaseDraft: AliceRegisterDraft = {
  kind: "supplier_chase",
  module: "suppliers",
  fields: { ids: [ID, ID_2] },
  labels: { [ID]: "Brightwater Plating Ltd (SUP-011)", [ID_2]: "Northgate Scaffolding (SUP-012)" },
  changes: [
    { field: ID, label: "Brightwater Plating Ltd (Notification)", before: null, after: "Insurance (PL/EL): expired" },
    { field: ID_2, label: "Northgate Scaffolding (Reminder)", before: null, after: "RAMS: expired" },
  ],
  warnings: ["Pressing Send emails each supplier a secure upload link. ALICE does not send it."],
};

describe("ALICE supplier draft card", () => {
  it("each kind names the action and opens the hub in the right place, saving nothing", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(aslApi, "createAslSupplier");
    const update = vi.spyOn(aslApi, "updateAslSupplier");
    const cases: Array<[AliceRegisterDraft, string, RegExp, string]> = [
      [createDraft, "Add this supplier to the list?", /open in form/i, "/suppliers?view=asl&create=1"],
      [
        { ...createDraft, kind: "update_supplier", record: record(), fields: { crit: "Critical" } },
        "Change SUP-011?",
        /open in form/i,
        `/suppliers?supplier=${ID}&edit=1`,
      ],
      [
        { ...createDraft, kind: "supplier_document", record: record("documents"), fields: { type: "Insurance (PL/EL)", exp: "2027-10-01" } },
        "Record Insurance (PL/EL) for SUP-011?",
        /open in form/i,
        href("documents"),
      ],
      [statusDraft("suspend", "Suspended"), "Suspend SUP-011?", /open to suspend/i, href()],
      [statusDraft("reinstate", "Conditional"), "Reinstate SUP-011?", /open to reinstate/i, href()],
      [{ ...createDraft, kind: "asl_settings", fields: { lead: 60 } }, "Change the supplier settings?", /open settings/i, "/suppliers?view=settings"],
      [
        { ...createDraft, kind: "supplier_evaluation", record: record("evaluations"), fields: { note: "Evidence" } },
        "Evaluate SUP-011?",
        /open to evaluate/i,
        href("evaluations"),
      ],
      [chaseDraft, "Send an upload link to 2 suppliers?", /open to send/i, "/suppliers?view=documents"],
    ];
    for (const [draft, title, button, to] of cases) {
      renderCard(draft);
      expect(screen.getByText(title)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: button }));
      expect(screen.getByTestId("where").textContent).toBe(to);
      expect(useAliceDraftStore.getState().active?.key).toBe(registerDraftKey(draft));
      cleanup();
    }
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("the chase card lists who will be emailed and says nothing is sent from the chat", () => {
    renderCard(chaseDraft);
    expect(screen.getByText("Brightwater Plating Ltd (SUP-011), Northgate Scaffolding (SUP-012)")).toBeInTheDocument();
    expect(screen.getByText("Nothing is sent until you press Send link.")).toBeInTheDocument();
  });
});

describe("supplier forms prefilled by ALICE", () => {
  it("create: the drafted supplier in the form; saving records the new reference on the card", async () => {
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const create = vi
      .spyOn(aslApi, "createAslSupplier")
      .mockResolvedValue(supplier({ id: "new1", reference: "SUP-020", name: "Hillside Electrical", status: "Prospective" }));
    openDraft(createDraft);
    const user = userEvent.setup();
    wrap(sheet("create"));
    expect(await screen.findByText("ALICE filled in this supplier")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Hillside Electrical")).toBeInTheDocument();
    expect(screen.getByDisplayValue("jobs@hillside.example")).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(["Contractor on site", "High"]);
    expect((screen.getByRole("checkbox", { name: "ISO 45001" }) as HTMLInputElement).checked).toBe(true);
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ name: "Hillside Electrical", cat: "Contractor on site", crit: "High" });
    await waitFor(() => expect(savedRef(createDraft)).toBe("SUP-020"));
  });

  it("edit: the record with ALICE's change on top", async () => {
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier());
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const update = vi.spyOn(aslApi, "updateAslSupplier").mockResolvedValue(supplier({ reqs: "Site induction" }));
    const draft: AliceRegisterDraft = {
      kind: "update_supplier",
      module: "suppliers",
      record: record(),
      fields: { reqs: "Site induction" },
      labels: {},
      changes: [{ field: "reqs", label: "Requirements to supplier", before: null, after: "Site induction" }],
      warnings: [],
    };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(sheet("edit"));
    expect(await screen.findByText("ALICE suggested these changes")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Site induction")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Zinc plating")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![1]).toMatchObject({ reqs: "Site induction", scope: "Zinc plating" });
    await waitFor(() => expect(savedRef(draft)).toBe("SUP-011"));
  });

  it("document: type, expiry and reference filled in; saving still needs the file", async () => {
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier());
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const add = vi.spyOn(aslApi, "addAslDocument");
    openDraft({
      kind: "supplier_document",
      module: "suppliers",
      record: record("documents"),
      fields: { type: "Insurance (PL/EL)", exp: "2027-10-01", ref: "PL-77" },
      labels: {},
      changes: [],
      warnings: ["Attach the document in the form; ALICE cannot upload it."],
    });
    wrap(sheet("view", "documents"));
    expect(await screen.findByText("ALICE filled in this Insurance (PL/EL) entry")).toBeInTheDocument();
    const section = screen.getByText("Add / replace document").closest("section, div")!.parentElement!;
    expect((within(section).getByRole("combobox") as HTMLSelectElement).value).toBe("Insurance (PL/EL)");
    expect(within(section).getByDisplayValue("2027-10-01")).toBeInTheDocument();
    expect(within(section).getByDisplayValue("PL-77")).toBeInTheDocument();
    expect(screen.getByText(/ALICE cannot upload it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save document/i })).toBeDisabled();
    expect(add).not.toHaveBeenCalled();
  });

  it("evaluation: the evidence note, scores left at the form's default", async () => {
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier());
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const evaluate = vi.spyOn(aslApi, "addAslEvaluation");
    const note = "Evidence from the record (prepared by ALICE, check before saving):\n- Incidents in the last 12 months: INC-301";
    openDraft({
      kind: "supplier_evaluation",
      module: "suppliers",
      record: record("evaluations"),
      fields: { note },
      labels: { quality: "Quality of supply (35%)" },
      changes: [],
      warnings: ["Score every criterion yourself."],
    });
    wrap(sheet("view", "evaluations"));
    expect(await screen.findByText("ALICE gathered the evidence for this evaluation")).toBeInTheDocument();
    expect(screen.getByText("Score each criterion yourself. Nothing is saved until you press Save evaluation.")).toBeInTheDocument();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(note);
    const sliders = screen.getAllByRole("slider") as HTMLInputElement[];
    expect(sliders.map((s) => s.value)).toEqual(["3", "3", "3", "3"]);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("status: the notice points at the button; Reinstate asks, saves the target and marks the card", async () => {
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier({ status: "Suspended" }));
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const update = vi.spyOn(aslApi, "updateAslSupplier").mockResolvedValue(supplier({ status: "Conditional" }));
    const draft = statusDraft("reinstate", "Conditional");
    openDraft(draft);
    const user = userEvent.setup();
    wrap(sheet("view"));
    expect(await screen.findByText("ALICE suggests reinstating this supplier")).toBeInTheDocument();
    expect(screen.getByText("Nothing changes until you press Reinstate below and confirm.")).toBeInTheDocument();
    // A Suspended supplier offers Reinstate, not Suspend.
    expect(screen.queryByRole("button", { name: /^suspend$/i })).toBeNull();
    const reinstate = screen.getByRole("button", { name: /reinstate/i });
    expect(reinstate.className).toMatch(/ring-2/);
    await user.click(reinstate);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/goes back on your live supplier list as Conditional/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: /^reinstate$/i }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(ID, { status: "Conditional" }));
    await waitFor(() => expect(savedRef(draft)).toBe("SUP-011"));
  });

  it("reinstating a supplier never approved goes back as Prospective", async () => {
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier({ status: "Removed", appon: null }));
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const update = vi.spyOn(aslApi, "updateAslSupplier").mockResolvedValue(supplier({ status: "Prospective", appon: null }));
    const user = userEvent.setup();
    wrap(sheet("view"));
    await user.click(await screen.findByRole("button", { name: /reinstate/i }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^reinstate$/i }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(ID, { status: "Prospective" }));
  });

  it("settings: ALICE's values over the saved ones; saving marks the card", async () => {
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const save = vi.spyOn(aslApi, "updateAslSettings").mockResolvedValue({ ...settings, lead: 60 });
    const draft: AliceRegisterDraft = {
      kind: "asl_settings",
      module: "suppliers",
      fields: { lead: 60, interval: { High: 6 } },
      labels: {},
      changes: [{ field: "lead", label: "Expiry lead time (days)", before: "30", after: "60" }],
      warnings: ["This changes the rules for every supplier in the organisation, not just one."],
    };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(<AslSettingsPanel canEdit />);
    expect(await screen.findByText("ALICE suggests changing the supplier settings")).toBeInTheDocument();
    // Lead, follow-up, escalate, then Critical, High, Standard.
    const numbers = (screen.getAllByRole("spinbutton") as HTMLInputElement[]).slice(0, 6).map((i) => i.value);
    expect(numbers).toEqual(["60", "7", "14", "6", "6", "24"]);
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /save settings/i }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toMatchObject({ lead: 60, interval: { Critical: 6, High: 6, Standard: 24 } });
    await waitFor(() => expect(savedRef(draft)).toBe("Supplier settings"));
  });
});

describe("the hub", () => {
  it("edit=1 opens the supplier in its edit form", async () => {
    vi.spyOn(aslApi, "getAslOverview").mockReturnValue(new Promise(() => undefined));
    vi.spyOn(aslApi, "getAslSupplier").mockResolvedValue(supplier());
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    wrap(<AslHubPage />, `/suppliers?supplier=${ID}&edit=1`);
    expect(await screen.findByRole("button", { name: /save changes/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/suppliers?supplier=${ID}`));
  });

  it("a chase draft opens Send upload link with ALICE's suppliers; sending marks the card", async () => {
    vi.spyOn(aslApi, "listAslSuppliers").mockReturnValue(new Promise(() => undefined));
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const send = vi.spyOn(aslApi, "notifyAslSuppliers").mockResolvedValue([
      { supplierId: ID, name: "Brightwater Plating Ltd", email: "jo@b.example", sent: true, type: "Notification", subject: "Documents" },
      { supplierId: ID_2, name: "Northgate Scaffolding", email: "ops@n.example", sent: true, type: "Reminder", subject: "Documents" },
    ]);
    openDraft(chaseDraft);
    const user = userEvent.setup();
    wrap(<AslHubPage />, "/suppliers?view=documents");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("ALICE selected these 2 suppliers")).toBeInTheDocument();
    expect(within(dialog).getByText("Northgate Scaffolding (Reminder)")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: /send link/i }));
    await waitFor(() => expect(send).toHaveBeenCalledWith([ID, ID_2]));
    await waitFor(() => expect(savedRef(chaseDraft)).toBe("2 suppliers"));
  });

  it("cancelling the chase sends nothing and drops ALICE's selection", async () => {
    vi.spyOn(aslApi, "listAslSuppliers").mockReturnValue(new Promise(() => undefined));
    vi.spyOn(aslApi, "getAslSettings").mockResolvedValue(settings);
    const send = vi.spyOn(aslApi, "notifyAslSuppliers");
    openDraft(chaseDraft);
    const user = userEvent.setup();
    wrap(<AslHubPage />, "/suppliers?view=documents");
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(send).not.toHaveBeenCalled();
    expect(useAliceDraftStore.getState().active).toBeNull();
  });
});
