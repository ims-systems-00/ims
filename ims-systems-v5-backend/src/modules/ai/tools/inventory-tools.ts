/**
 * ALICE tools over inventory: assets, inspections (the check schedule),
 * stock, and who may sign a check (competence: settings list + Training + ASL).
 *
 * Same contract as register-tools.ts and audit-tools.ts: the model fills
 * typed arguments; registers/inventory-service.ts checks the inventory
 * permission, applies the organisation and computes due states and stock
 * flags with the inventory module's own rules.
 */
import { INVENTORY_CHECK_RESULTS, INVENTORY_CRITICALITIES, INVENTORY_STAGES } from "../../inventory/types";
import {
  CHECK_STATES,
  INVENTORY_CATEGORY_NAMES,
  INVENTORY_VIEWS,
  STOCK_FLAGS,
} from "../registers/inventory-schemas";
import { createInventoryProposals, LIFECYCLE_ACTIONS, type InventoryProposals } from "../registers/inventory-proposals";
import { createAliceInventory, type AliceInventory } from "../registers/inventory-service";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import type { SecurityIdentity } from "../../../security";
import type { GptToolDefinition } from "../types";

export const INVENTORY_QUERY_TOOL_NAMES = new Set([
  "query_assets",
  "query_inspections",
  "query_stock",
  "get_asset",
  "get_stock_item",
  "analytics_inventory",
  "check_competence",
]);

const many = (values: readonly string[], description: string) => ({
  type: "array",
  items: { type: "string", enum: [...values] },
  description,
});

const common = {
  category: many(INVENTORY_CATEGORY_NAMES, "Equipment category; several = any of them."),
  location: { type: "string", description: "Location / site words, e.g. 'loading bay' (contains)." },
  tag: { type: "string", description: "Exact asset tag, e.g. LE-0201." },
  checkName: { type: "string", description: "Check name, e.g. 'Calibration', 'Thorough examination', 'PAT', 'MOT' (contains)." },
  limit: { type: "integer", minimum: 1, maximum: 25, description: "Rows to return (default 10)." },
} as const;

const states =
  "overdue = past its next due date; due_soon = due within the organisation's lead days; never = never recorded " +
  "(and no purchase date to count from); ok = in date.";

export const ALICE_INVENTORY_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_assets",
      description:
        "Find, count or group equipment and assets on the inventory register (machinery, lifting equipment, " +
        "measuring instruments, extinguishers, vehicles, IT…). Use for 'which assets are quarantined', 'what equipment " +
        "is in the loading bay', 'can we use X' (okToUse), 'assets with no custodian', 'value of our IT kit'. " +
        `Check states: ${states} Disposed assets are left out unless asked.`,
      parameters: {
        type: "object",
        properties: {
          tag: common.tag,
          text: { type: "string", description: "Words in tag, name, serial, make/model, location or custodian." },
          category: common.category,
          stage: many(INVENTORY_STAGES, "Lifecycle stage."),
          criticality: many(INVENTORY_CRITICALITIES, "Criticality."),
          location: common.location,
          custodian: { type: "string", description: "Custodian's name (contains)." },
          noCustodian: { type: "boolean" },
          informationAsset: { type: "boolean", description: "ISO 27001 information assets." },
          okToUse: { type: "boolean", description: "The app's ok-to-use rule: in service or commissioned, no overdue check, not quarantined." },
          labelPrinted: { type: "boolean" },
          checkState: many(CHECK_STATES, "Any of the asset's checks in one of these states."),
          checkName: common.checkName,
          dueWithinDays: { type: "integer", minimum: 1, maximum: 730, description: "Any check due within N days (overdue included)." },
          warrantyEndsWithinDays: { type: "integer", minimum: 1, maximum: 730 },
          includeDisposed: { type: "boolean" },
          groupBy: { type: "string", enum: ["category", "stage", "location", "criticality", "custodian", "next_due_state"] },
          metric: { type: "string", enum: ["count", "sum_cost"] },
          sort: { type: "string", enum: ["next_due_asc", "tag_asc", "cost_desc", "updated_desc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_inspections",
      description:
        "Find, count or group equipment inspections and checks (calibration, LOLER thorough examination, PUWER guarding, " +
        "PSSR written scheme, PAT, fire extinguisher service, MOT…), one row per asset and check, like the app's " +
        "schedule. Use for 'what's overdue for inspection', 'calibrations due next month', 'who signed the last LOLER " +
        `exams', 'checks signed by someone not on the competent-persons list'. ${states}`,
      parameters: {
        type: "object",
        properties: {
          state: many(CHECK_STATES, "Check state; several = any of them."),
          checkName: common.checkName,
          category: common.category,
          tag: common.tag,
          text: { type: "string", description: "Words in the asset's tag, name, serial or location." },
          location: common.location,
          dueWithinDays: { type: "integer", minimum: 1, maximum: 730, description: "Due within N days (overdue included)." },
          lastResult: many(INVENTORY_CHECK_RESULTS, "Result of the last check."),
          lastByName: { type: "string", description: "Who signed the last check (contains)." },
          gatedOnly: { type: "boolean", description: "Only checks that need a listed competent person." },
          signedByUnlisted: { type: "boolean", description: "Gated checks last signed by someone not on the competent-persons list." },
          groupBy: { type: "string", enum: ["check", "category", "state", "month", "last_by", "location"] },
          sort: { type: "string", enum: ["due_asc", "due_desc", "tag_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_stock",
      description:
        "Find, count or group stock and consumables (PPE, first aid, spill kits, fluids…). Flags are independent: " +
        "low = at or below its minimum; expired; expiring = within the lead days or expiringWithinDays; no_minimum; " +
        "ok = none of low / expired / expiring. Low items carry a suggested reorder (max − on hand). Use for " +
        "'what's running low', 'what's out of date', 'are we running out of gloves'.",
      parameters: {
        type: "object",
        properties: {
          flag: many(STOCK_FLAGS, "Any of these flags."),
          expiringWithinDays: { type: "integer", minimum: 1, maximum: 730 },
          code: { type: "string", description: "Exact stock code, e.g. GL-NIT-L." },
          text: { type: "string", description: "Words in code, name or batch, e.g. 'gloves'." },
          location: common.location,
          groupBy: { type: "string", enum: ["location", "flag"] },
          sort: { type: "string", enum: ["expiry_asc", "shortfall_desc", "code_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_asset",
      description:
        "One asset in full by tag (e.g. LE-0201) or a name that matches one asset: whether it is ok to use and why " +
        "not, every check with its state, last result and signer, the competence rule for each check, issues, safety " +
        "notes, disposal, history, and the tasks and NCR incidents raised from it.",
      parameters: {
        type: "object",
        properties: {
          tag: { type: "string", description: "Asset tag, or the asset's name." },
        },
        required: ["tag"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stock_item",
      description: "One stock item in full by code (e.g. GL-NIT-L) or a name that matches one item: flags, reorder suggestion, history and purchase tasks.",
      parameters: {
        type: "object",
        properties: {
          code: { type: "string", description: "Stock code, or the item's name." },
        },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_inventory",
      description:
        "Ready-made inventory views. inspection_plan: overdue, never-recorded and due-within-N-days checks (days, " +
        "default the lead days), grouped by check, category, location or last signer, with who may sign gated checks " +
        "and any open inspection tasks. stock_health: low, expired, expiring, low-and-expiring, no minimum. " +
        "failures_and_faults: failed checks and reported faults in the last N days (default 365), repeats, " +
        "quarantined and under maintenance now, NCRs raised. register_readiness: the inventory module's own " +
        "readiness checks (calibration, LOLER, PAT, fire, ISO 27001 custodians and disposal, WEEE) as met or gap. " +
        "competence_coverage: gaps in who can sign gated checks (empty list, listed people with no valid Training " +
        "competency or lapsing, last checks signed by someone not listed or a leaver, calibration labs with an expired " +
        "UKAS schedule), plus trained people not yet listed. " +
        "Use for 'are we on top of inspections', 'what do we need to book', 'what keeps failing', 'is our equipment audit ready'.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...INVENTORY_VIEWS] },
          days: { type: "integer", minimum: 1, maximum: 1095 },
          groupBy: { type: "string", enum: ["check", "category", "location", "last_by"] },
          category: common.category,
          location: common.location,
        },
        required: ["view"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "check_competence",
      description:
        "Who may sign a check, and whether a named person can. Joins the inventory competent-persons list (the only " +
        "rule the app enforces, for gated checks), Training competencies for the asset's category (valid, lapsing, " +
        "leaver) and, for calibration, the approved calibration labs on the ASL. Give a tag (uses its category and " +
        "next due date), or a category, or just a check name ('LOLER', 'PAT', 'calibration'). With person, returns a " +
        "verdict: blocked (the app will refuse it), concerns, ok or not_verified. Use for 'who can sign off X', " +
        "'can Sam do the LOLER on LE-0201', 'which lab can calibrate ME-0105'.",
      parameters: {
        type: "object",
        properties: {
          tag: { type: "string", description: "Asset tag, e.g. LE-0201." },
          category: { type: "string", enum: [...INVENTORY_CATEGORY_NAMES] },
          check: { type: "string", description: "Check name or a common word for it, e.g. 'Thorough examination', 'LOLER', 'PAT', 'Calibration'." },
          person: { type: "string", description: "A person's or firm's name to judge, exactly as the user gave it." },
        },
      },
    },
  },
];

// ── Drafts ─────────────────────────────────────────────────────────────────

/** Draft tools → inventory proposals method. */
export const INVENTORY_PROPOSAL_TOOLS = new Map<string, keyof InventoryProposals>([
  ["propose_record_check", "recordCheck"],
  ["propose_asset_lifecycle", "assetLifecycle"],
  ["propose_create_asset", "createAsset"],
  ["propose_update_asset", "updateAsset"],
  ["propose_create_stock_item", "createStockItem"],
  ["propose_update_stock_item", "updateStockItem"],
  ["propose_update_competent_persons", "updateCompetentPersons"],
  ["propose_inspection_tasks", "inspectionTasks"],
]);

const inventoryDraftNote =
  "Drafts only: nothing is saved. The user checks the draft in the app's own form and saves it. Use get_asset / " +
  "get_stock_item first for changes to an existing record. Never invent evidence, approvers, certificate references or " +
  "who carried out a check: ask. Never claim the change was made.";

const str = (description: string) => ({ type: "string", description });

export const ALICE_INVENTORY_DRAFT_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "propose_record_check",
      description:
        "Draft recording an inspection, test or calibration result on an asset. by (who did it) is required: ask if " +
        "unknown. For a gated check the name must be on the competent-persons list or the draft is blocked. A Fail " +
        "quarantines the asset and raises an NCR; a Pass on a quarantined asset returns it to service. The user " +
        `attaches the certificate in the form. ${inventoryDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          tag: str("Asset tag, e.g. LE-0201."),
          check: str("Check name or word ('LOLER', 'PAT', 'Calibration'). Omit when the asset has one (gated) check."),
          result: { type: "string", enum: [...INVENTORY_CHECK_RESULTS] },
          by: str("Who carried it out (person or lab), exactly as the user said."),
          date: str("YYYY-MM-DD; default today. Not in the future."),
          ref: str("Certificate or report reference."),
          note: str("Observations or notes."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["tag", "result"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_asset_lifecycle",
      description:
        "Draft a lifecycle change on an asset: report_fault (note; moves it to Under maintenance and raises an NCR), " +
        "move_location (location), quarantine, maintenance, return_to_service, retire (reason and approvedBy " +
        "required), dispose (reason, approvedBy, route, evidence; wipeCert for information assets), reinstate (a " +
        "retired asset), procure, commission. Missing evidence makes the tool ask: never invent it. " +
        inventoryDraftNote,
      parameters: {
        type: "object",
        properties: {
          tag: str("Asset tag."),
          action: { type: "string", enum: [...LIFECYCLE_ACTIONS] },
          note: str("report_fault: what is wrong."),
          location: str("move_location: the new location."),
          reason: str("Reason for the stage move."),
          approvedBy: str("Retire / dispose: who approved it (name and role)."),
          route: str("Dispose: route, e.g. 'Recycling (WEEE)'."),
          evidence: str("Dispose: waste transfer note or certificate reference."),
          wipeCert: str("Dispose an information asset: data-wipe / destruction certificate reference."),
          why: str("One line on why ALICE suggests it, shown on the draft."),
        },
        required: ["tag", "action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_create_asset",
      description:
        "Draft a new asset on the register. Active stages (Commissioned, In service...) need a location and custodian; " +
        "information assets need a custodian. Leave tag out to be offered the next free tag for the category. " +
        inventoryDraftNote,
      parameters: {
        type: "object",
        properties: {
          tag: str("Asset tag, e.g. LE-0205."),
          name: str("What it is."),
          category: { type: "string", enum: [...INVENTORY_CATEGORY_NAMES] },
          stage: { type: "string", enum: [...INVENTORY_STAGES], description: "Default Requested." },
          location: str("Site and area."),
          custodian: str("Who is responsible for it."),
          criticality: { type: "string", enum: [...INVENTORY_CRITICALITIES] },
          makeModel: str("Make and model."),
          serial: str("Serial number."),
          purchaseDate: str("YYYY-MM-DD."),
          cost: { type: "number", minimum: 0 },
          supplier: str("Supplier."),
          warrantyEnds: str("YYYY-MM-DD."),
          informationAsset: { type: "boolean" },
          safetyNotes: str("Safety notes."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["name", "category"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_asset",
      description:
        "Draft changes to an asset's details (name, category, custodian, criticality, make/model, serial, purchase date, " +
        "cost, supplier, warranty, information asset, safety notes). Location changes use propose_asset_lifecycle " +
        `move_location; stage changes use the other lifecycle actions. ${inventoryDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          tag: str("Asset tag."),
          name: str("New name."),
          category: { type: "string", enum: [...INVENTORY_CATEGORY_NAMES] },
          custodian: str("New custodian."),
          criticality: { type: "string", enum: [...INVENTORY_CRITICALITIES] },
          makeModel: str("Make and model."),
          serial: str("Serial number."),
          purchaseDate: str("YYYY-MM-DD."),
          cost: { type: "number", minimum: 0 },
          supplier: str("Supplier."),
          warrantyEnds: str("YYYY-MM-DD."),
          informationAsset: { type: "boolean" },
          safetyNotes: str("Safety notes (replaces the current text)."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["tag"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_create_stock_item",
      description:
        "Draft a new stock / consumable item: code, name, location, min and max levels, batch, expiry. ALICE never sets " +
        `quantities: the user enters the opening quantity or records a Receive. ${inventoryDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          code: str("Stock code, e.g. GL-NIT-M."),
          name: str("Item name."),
          location: str("Store location."),
          min: { type: "number", minimum: 0, description: "Reorder level (low at or below)." },
          max: { type: "number", minimum: 0 },
          batch: str("Batch."),
          expiry: str("YYYY-MM-DD."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["code", "name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_stock_item",
      description:
        "Draft changes to a stock item's name, location, min / max levels, batch or expiry. Quantities are NOT " +
        "editable: issuing, receiving and counting stock are movements the user records themselves; say so. " +
        inventoryDraftNote,
      parameters: {
        type: "object",
        properties: {
          code: str("Stock code."),
          name: str("New name."),
          location: str("New location."),
          min: { type: "number", minimum: 0 },
          max: { type: "number", minimum: 0 },
          batch: str("Batch on record."),
          expiry: str("YYYY-MM-DD."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_competent_persons",
      description:
        "Draft adding or removing names on the inventory competent-persons list, which decides who may sign gated " +
        "checks (Calibration, LOLER, PSSR) across the organisation. Warns when a name has no Training competency or " +
        `when removing the last name turns the gate off. Use check_competence first. ${inventoryDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          add: { type: "array", items: { type: "string" }, description: "Names to add, exactly as they sign." },
          remove: { type: "array", items: { type: "string" }, description: "Names to remove." },
          reason: str("One line on why, shown on the draft."),
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_inspection_tasks",
      description:
        "Draft up to 10 tasks to book inspections, one per asset and check, linked to the asset. Without check, the " +
        "asset's most urgent check is used (overdue, then never recorded, then soonest). Due date defaults to the " +
        "check's next due date, or today + 7 days when overdue. assigneeName must be a user of the app (e.g. the " +
        `person who books the lab), who need not be on the competent-persons list. Use after inspection_plan. ${inventoryDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { tag: str("Asset tag."), check: str("Check name (optional).") },
              required: ["tag"],
            },
          },
          assigneeName: str("User to assign the tasks to."),
          dueDate: str("YYYY-MM-DD for all tasks (optional)."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["items"],
      },
    },
  },
];

export function runInventoryProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = INVENTORY_PROPOSAL_TOOLS.get(name)!;
  const proposals = createInventoryProposals({
    authorizer: ctx.registers.authorizer,
    inventory: inventoryFor(ctx.registers),
    ...(ctx.registers.now ? { now: ctx.registers.now } : {}),
  });
  return proposals[method](ctx.identity, ctx.organizationId, args);
}

const cache = new WeakMap<AliceRegisters, AliceInventory>();

/** The inventory layer shares the registers' authorizer, scope port (for linked NCRs) and clock. */
export function inventoryFor(registers: AliceRegisters): AliceInventory {
  let inventory = cache.get(registers);
  if (!inventory) {
    inventory = createAliceInventory({
      authorizer: registers.authorizer,
      ...(registers.recordScope ? { recordScope: registers.recordScope } : {}),
      ...(registers.now ? { now: registers.now } : {}),
    });
    cache.set(registers, inventory);
  }
  return inventory;
}

export async function runInventoryQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const inventory = inventoryFor(ctx.registers);
  const { identity, organizationId } = ctx;
  switch (name) {
    case "query_assets":
      return inventory.queryAssets(identity, organizationId, args);
    case "query_inspections":
      return inventory.queryInspections(identity, organizationId, args);
    case "query_stock":
      return inventory.queryStock(identity, organizationId, args);
    case "get_asset":
      return inventory.getAsset(identity, organizationId, args);
    case "get_stock_item":
      return inventory.getStockItem(identity, organizationId, args);
    case "check_competence":
      return inventory.checkCompetence(identity, organizationId, args);
    default:
      return inventory.analytics(identity, organizationId, args);
  }
}
