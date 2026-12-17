/**
 * ALICE × Inventory UI: each draft card opens the app's own form prefilled
 * (check result, lifecycle move, asset, stock item, competent persons), or
 * creates inspection tasks after the user clicks, each linked to its asset.
 * ALICE never saves; the user does. Stock quantities are never prefilled.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/shared/theme";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import * as inventoryApi from "@/modules/inventory/api/inventory";
import { InventoryChecksPanel } from "@/modules/inventory/components/inventory-checks-panel";
import { InventoryLifecyclePanel } from "@/modules/inventory/components/inventory-lifecycle-panel";
import { InventorySettingsPanel } from "@/modules/inventory/components/inventory-settings-panel";
import { InventoryStockPanel } from "@/modules/inventory/components/inventory-stock-panel";
import type { InventoryAsset, InventoryCategoryDef, InventorySettings, InventoryStockItem } from "@/modules/inventory/types";
import * as tasksApi from "@/modules/tasks/api/tasks";

afterEach(() => {
  cleanup();
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const ASSET_ID = "a00000000000000000000007";
const ASSET_2 = "a00000000000000000000013";
const STOCK_ID = "a00000000000000000000903";
const NOW = new Date().toISOString();
const TODAY = NOW.slice(0, 10);

const asProposal = (draft: AliceRegisterDraft): AiChatProposal => ({
  action: "register_draft",
  payload: draft as unknown as Record<string, unknown>,
});

const craneRecord = {
  id: ASSET_ID,
  reference: "LE-0201",
  title: "Overhead crane 3 (5 t)",
  updatedAt: NOW,
  href: `/inventory?asset=${ASSET_ID}&tab=checks&check=Thorough+examination`,
};

const checkDraft: AliceRegisterDraft = {
  kind: "record_check",
  module: "inventory",
  record: craneRecord,
  fields: { checkName: "Thorough examination", date: TODAY, result: "Pass with observations", by: "marcus hale", ref: "LOLER-9300", note: "Hook latch worn" },
  labels: {},
  changes: [{ field: "result", label: "Result", before: null, after: "Pass with observations" }],
  warnings: ["Attach the certificate file in the form; ALICE cannot upload it."],
};

function asset(over: Partial<InventoryAsset> = {}): InventoryAsset {
  return {
    id: ASSET_ID,
    organizationId: "o1",
    tag: "LE-0201",
    name: "Overhead crane 3 (5 t)",
    category: "Lifting equipment",
    location: "Assembly hall",
    custodian: "Sam Okafor",
    stage: "In service",
    criticality: "Critical",
    makeModel: "",
    serial: "",
    purchaseDate: "2020-01-01",
    cost: 3000,
    supplier: "",
    warrantyEnds: null,
    informationAsset: false,
    safetyNotes: "",
    labelPrinted: true,
    checks: {},
    history: [],
    disposal: null,
    createdBy: "u",
    createdOn: NOW,
    updatedBy: null,
    updatedOn: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    issues: [],
    ...over,
  };
}

const categories: InventoryCategoryDef[] = [
  {
    id: "lifting",
    name: "Lifting equipment",
    standards: ["LOLER 1998"],
    checks: [{ name: "Thorough examination", intervalMonths: 6, basis: "LOLER reg 9", requiresCompetence: true }],
  },
  {
    id: "it",
    name: "IT & information systems",
    standards: [],
    checks: [{ name: "Access review", intervalMonths: 12, basis: "ISO 27001" }],
  },
];

const settings: InventorySettings = {
  id: "s1",
  organizationId: "o1",
  leadDays: 30,
  requireLoginForScanActions: false,
  scanBase: null,
  categoryOverrides: {},
  competentPersons: ["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"],
  updatedBy: null,
  updatedOn: null,
  createdAt: NOW,
  updatedAt: NOW,
};

function stock(over: Partial<InventoryStockItem> = {}): InventoryStockItem {
  return {
    id: STOCK_ID,
    organizationId: "o1",
    code: "EW-SOL",
    name: "Eye-wash solution 500 ml",
    location: "Loading bay",
    qty: 3,
    min: 4,
    max: 12,
    batch: "EW-9",
    expiry: "2027-01-10",
    history: [],
    state: "expsoon",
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

const openDraft = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().open(registerDraftKey(draft), draft);

describe("ALICE inventory draft card", () => {
  it("a check result opens the asset's Checks tab on that check and saves nothing", async () => {
    const user = userEvent.setup();
    const record = vi.spyOn(inventoryApi, "recordInventoryCheck");
    renderCard(checkDraft);
    expect(screen.getByText("Record Thorough examination on LE-0201?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open to record/i }));
    expect(screen.getByTestId("where").textContent).toBe(craneRecord.href);
    expect(useAliceDraftStore.getState().active?.key).toBe(registerDraftKey(checkDraft));
    expect(record).not.toHaveBeenCalled();
  });

  it("asset create and edit open the register form; stock edit opens the item; settings open settings", async () => {
    const user = userEvent.setup();
    const create: AliceRegisterDraft = {
      kind: "create_asset",
      module: "inventory",
      fields: { tag: "LE-0205", name: "Chain block 1 t", category: "Lifting equipment", stage: "Requested" },
      labels: {},
      changes: [],
      warnings: [],
    };
    renderCard(create);
    expect(screen.getByText("Add LE-0205 to the register?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe("/inventory?view=register&create=1");
    cleanup();

    renderCard({ ...create, kind: "update_asset", record: { ...craneRecord, href: `/inventory?asset=${ASSET_ID}` }, fields: { custodian: "Dana Lewis" } });
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe(`/inventory?view=register&asset=${ASSET_ID}&edit=1`);
    cleanup();

    const stockHref = `/inventory?view=stock&stock=${STOCK_ID}`;
    renderCard({
      kind: "update_stock_item",
      module: "inventory",
      record: { id: STOCK_ID, reference: "EW-SOL", title: "Eye-wash", updatedAt: NOW, href: stockHref },
      fields: { min: 5 },
      labels: {},
      changes: [{ field: "min", label: "Minimum", before: "4", after: "5" }],
      warnings: [],
    });
    expect(screen.getByText("Change EW-SOL?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open in form/i }));
    expect(screen.getByTestId("where").textContent).toBe(stockHref);
    cleanup();

    renderCard({
      kind: "update_competent_persons",
      module: "inventory",
      record: { id: "settings", reference: "Inventory settings", title: "Competent persons", updatedAt: null, href: "/inventory?view=settings" },
      fields: { competentPersons: ["Marcus Hale", "Sam Okafor"] },
      labels: {},
      changes: [{ field: "add", label: "Add", before: null, after: "Sam Okafor" }],
      warnings: [],
    });
    await user.click(screen.getByRole("button", { name: /open settings/i }));
    expect(screen.getByTestId("where").textContent).toBe("/inventory?view=settings");
  });

  it("inspection tasks are created only on click, each linked to its own asset", async () => {
    const user = userEvent.setup();
    let n = 0;
    const create = vi.spyOn(tasksApi, "createTask").mockImplementation(async (body) => ({ id: `t${++n}`, reference: `TSK-95${n}`, ...body }) as never);
    const draft: AliceRegisterDraft = {
      kind: "inspection_tasks",
      module: "inventory",
      fields: {},
      labels: {},
      changes: [],
      warnings: ["Sam Okafor is not on the competent-persons list for Thorough examination on LE-0201."],
      tasks: [
        { name: "Thorough examination: LE-0201 Overhead crane 3", dueDate: "2027-01-05", assigneeId: "u-sam", assigneeName: "Sam Okafor", sourceId: ASSET_ID, sourceRef: "LE-0201" },
        { name: "Calibration: ME-0105 Pressure gauge test set", dueDate: "2027-01-05", sourceId: ASSET_2, sourceRef: "ME-0105" },
      ],
    };
    renderCard(draft);
    expect(screen.getByText("Create 2 tasks to book inspections?")).toBeInTheDocument();
    expect(screen.getByText("LE-0201, ME-0105")).toBeInTheDocument();
    expect(screen.getByText(/Unassigned · due/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /create tasks/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[0]![0]).toMatchObject({ source: { moduleType: "inventory", moduleId: ASSET_ID }, assigneeIds: ["u-sam"] });
    expect(create.mock.calls[1]![0]).toMatchObject({ source: { moduleType: "inventory", moduleId: ASSET_2 } });
    expect(create.mock.calls[1]![0]).not.toHaveProperty("assigneeIds");
    await waitFor(() => expect(useAliceDraftStore.getState().saved[registerDraftKey(draft)]?.reference).toBe("TSK-951, TSK-952"));
  });
});

describe("inventory forms prefilled by ALICE", () => {
  it("the check form: the drafted check, result, the list's spelling of the signer, reference and note", async () => {
    vi.spyOn(inventoryApi, "getInventoryCategories").mockResolvedValue(categories);
    vi.spyOn(inventoryApi, "getInventorySettings").mockResolvedValue(settings);
    vi.spyOn(inventoryApi, "listInventoryCalibrationLabs").mockResolvedValue([]);
    const record = vi.spyOn(inventoryApi, "recordInventoryCheck").mockResolvedValue({ ...asset(), nextDue: "2027-06-14" } as never);
    openDraft(checkDraft);
    const user = userEvent.setup();
    wrap(<InventoryChecksPanel asset={asset()} canEdit initialCheck="Thorough examination" />);
    expect(await screen.findByText("ALICE filled in this Thorough examination result")).toBeInTheDocument();
    const form = screen.getByText("Record a result").closest("form")!;
    const selects = within(form).getAllByRole("combobox") as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(["Thorough examination", "Pass with observations", "Marcus Hale"]);
    expect(within(form).getByDisplayValue("LOLER-9300")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("Hook latch worn")).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: /save result/i }));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record.mock.calls[0]).toEqual([
      ASSET_ID,
      expect.objectContaining({ checkName: "Thorough examination", result: "Pass with observations", by: "Marcus Hale", ref: "LOLER-9300" }),
    ]);
    await waitFor(() => expect(useAliceDraftStore.getState().saved[registerDraftKey(checkDraft)]?.reference).toBe("LE-0201"));
  });

  it("the lifecycle form: dispose with the drafted reason, approver, route, evidence and wipe certificate", async () => {
    const dispose: AliceRegisterDraft = {
      kind: "asset_lifecycle",
      module: "inventory",
      record: { id: ASSET_ID, reference: "IT-1004", title: "Desktop PC 12", updatedAt: NOW, href: `/inventory?asset=${ASSET_ID}&tab=lifecycle` },
      fields: {
        action: "dispose",
        stage: "Disposed",
        reason: "Obsolete",
        approvedBy: "Priya Shah, Quality Manager",
        route: "Licensed e-waste broker",
        evidence: "WTN-77",
        wipeCert: "WIPE-12",
      },
      labels: {},
      changes: [],
      warnings: ["Disposal is final: a disposed asset cannot move again."],
    };
    openDraft(dispose);
    wrap(<InventoryLifecyclePanel asset={asset({ tag: "IT-1004", stage: "Retired", informationAsset: true, category: "IT & information systems" })} canEdit />);
    expect(await screen.findByText("ALICE suggests moving it to Disposed")).toBeInTheDocument();
    const form = screen.getByRole("button", { name: /move stage/i }).closest("form")!;
    const [stage, route] = within(form).getAllByRole("combobox") as HTMLSelectElement[];
    expect(stage!.value).toBe("Disposed");
    // A route that is not in the app's list is kept, not dropped.
    expect(route!.value).toBe("Licensed e-waste broker");
    for (const v of ["Obsolete", "Priya Shah, Quality Manager", "WTN-77", "WIPE-12"]) expect(within(form).getByDisplayValue(v)).toBeInTheDocument();
    expect(screen.getByText(/Disposal is final/)).toBeInTheDocument();
  });

  it("the stock edit form: drafted minimum, no quantity field; save sends no quantity", async () => {
    vi.spyOn(inventoryApi, "listInventoryStock").mockResolvedValue([stock(), stock({ id: "x2", code: "GL-NIT-L", name: "Gloves" })]);
    const update = vi.spyOn(inventoryApi, "updateInventoryStock").mockResolvedValue(stock({ min: 5 }));
    const draft: AliceRegisterDraft = {
      kind: "update_stock_item",
      module: "inventory",
      record: { id: STOCK_ID, reference: "EW-SOL", title: "Eye-wash", updatedAt: NOW, href: `/inventory?view=stock&stock=${STOCK_ID}` },
      fields: { min: 5 },
      labels: {},
      changes: [{ field: "min", label: "Minimum", before: "4", after: "5" }],
      warnings: ["On hand is 3, so with minimum 5 it will show as low."],
    };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(<InventoryStockPanel canCreate focusId={STOCK_ID} />);
    const form = await screen.findByTestId("edit-stock-form");
    expect(within(form).getByText("ALICE suggested these changes")).toBeInTheDocument();
    // Number fields are Min and Max only: no quantity.
    expect(within(form).getAllByRole("spinbutton").map((i) => (i as HTMLInputElement).value)).toEqual(["5", "12"]);
    expect(within(form).queryByText(/^qty$|^quantity$/i)).toBeNull();
    expect(within(form).getByText("On hand 3: use Adjust to change it")).toBeInTheDocument();
    expect(document.querySelector('[data-focused="true"]')?.textContent).toBe("EW-SOL");
    await user.click(within(form).getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![0]).toBe(STOCK_ID);
    expect(update.mock.calls[0]![1]).toMatchObject({ min: 5, max: 12 });
    expect(update.mock.calls[0]![1]).not.toHaveProperty("qty");
    await waitFor(() => expect(useAliceDraftStore.getState().saved[registerDraftKey(draft)]?.reference).toBe("EW-SOL"));
  });

  it("the stock create form: drafted code and levels, quantity left at 0 for the user", async () => {
    vi.spyOn(inventoryApi, "listInventoryStock").mockResolvedValue([stock()]);
    openDraft({
      kind: "create_stock_item",
      module: "inventory",
      fields: { code: "GL-NIT-M", name: "Nitrile gloves M", min: 10, max: 60 },
      labels: {},
      changes: [],
      warnings: ["ALICE does not set quantities. Enter the opening quantity in the form yourself, or record a Receive after saving."],
    });
    wrap(<InventoryStockPanel canCreate />);
    expect(await screen.findByText("ALICE filled in this stock item")).toBeInTheDocument();
    expect(screen.getByDisplayValue("GL-NIT-M")).toBeInTheDocument();
    // Qty, Min, Max: the quantity stays at 0 for the user to enter.
    const form = screen.getByDisplayValue("GL-NIT-M").closest("form")!;
    expect(within(form).getAllByRole("spinbutton").map((i) => (i as HTMLInputElement).value)).toEqual(["0", "10", "60"]);
  });

  it("the settings list: ALICE's new list in the box, the notice, nothing saved", async () => {
    vi.spyOn(inventoryApi, "getInventorySettings").mockResolvedValue(settings);
    vi.spyOn(inventoryApi, "getInventoryCategories").mockResolvedValue(categories);
    const save = vi.spyOn(inventoryApi, "updateInventorySettings");
    openDraft({
      kind: "update_competent_persons",
      module: "inventory",
      record: { id: "settings", reference: "Inventory settings", title: "Competent persons", updatedAt: null, href: "/inventory?view=settings" },
      fields: { competentPersons: ["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd", "Sam Okafor"] },
      labels: {},
      changes: [{ field: "add", label: "Add", before: null, after: "Sam Okafor" }],
      warnings: ["This changes who may sign gated checks across the whole organisation."],
    });
    wrap(<InventorySettingsPanel canEdit />);
    expect(await screen.findByText("ALICE suggests changing the competent-persons list")).toBeInTheDocument();
    expect((screen.getByPlaceholderText(/D\. Brooks/) as HTMLTextAreaElement).value).toBe(
      "Marcus Hale\nAlbion Lifting Services\nPrecision Cal Ltd\nSam Okafor"
    );
    expect(save).not.toHaveBeenCalled();
  });
});
