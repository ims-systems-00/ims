/**
 * ALICE × Inventory, Phase 3: drafts. Nothing here writes.
 *
 * Each draft is checked the way the real save would be: the inventory create
 * permission, the module's own schemas and rules (validateAsset,
 * validateStageMove, the competent-person gate). Missing evidence, approvers
 * and signers are asked for, never invented. Quantities are never drafted.
 * Expected values come from helpers/alice-inventory-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { proposeUpdateStockItemArgsSchema } from "../src/modules/ai/registers/inventory-proposals";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { addMonthsUtc, startOfToday, toIsoDate } from "../src/modules/inventory/lib/inventory-rules";
import { getInventoryAssetModel } from "../src/modules/inventory/repositories/inventory-asset.model";
import { getInventorySettingsModel } from "../src/modules/inventory/repositories/inventory-settings.model";
import { getInventoryStockModel } from "../src/modules/inventory/repositories/inventory-stock.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  ASSET_ID,
  inventoryAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceInventoryFixture,
  STOCK_ID,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-inventory-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const DAY = 86_400_000;
const today = toIsoDate(startOfToday());
const inDays = (n: number) => toIsoDate(new Date(startOfToday().getTime() + n * DAY));

describe("ALICE inventory drafts", () => {
  let server: MongoMemoryServer;
  const registers = createAliceRegisters({ authorizer: inventoryAuthorizer });
  const ctx = (identity: SecurityIdentity) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers,
  });
  /** The tool result: status + message, or the draft (meta.payload) for ok. */
  async function draft(name: string, args: Record<string, unknown>, identity = as(USER_PRIYA)): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity));
    const content = JSON.parse(res.content);
    const meta = res.meta as Payload | undefined;
    // The model sees "draft_ready"; the outcome status is in meta.
    return { ...content, status: meta?.status ?? content.status, draft: meta?.payload, _raw: res.content, _meta: meta };
  }
  const changes = (p: Payload) => Object.fromEntries((p.draft.changes as Payload[]).map((c) => [c.field, c.before ? `${c.before} → ${c.after}` : c.after]));
  const warns = (p: Payload) => (p.draft.warnings as string[]).join(" | ");

  let counts: number[] = [];
  const snapshot = async () =>
    Promise.all([
      getInventoryAssetModel().countDocuments({}),
      getInventoryStockModel().countDocuments({}),
      getTaskModel().countDocuments({}),
      getIncidentModel().countDocuments({}),
      getInventorySettingsModel().countDocuments({}),
      getInventoryAssetModel().countDocuments({ updatedAt: { $gt: new Date(Date.now() - 60_000) } }),
    ]);

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
    counts = await snapshot();
  }, 60_000);

  afterAll(async () => {
    // Nothing any draft did reached the database.
    expect(await snapshot()).toEqual(counts);
    await mongoose.disconnect();
    await server.stop();
  });

  it("offers the eight draft tools, and quantity is not an argument of the stock edit", () => {
    const names = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of [
      "propose_record_check",
      "propose_asset_lifecycle",
      "propose_create_asset",
      "propose_update_asset",
      "propose_create_stock_item",
      "propose_update_stock_item",
      "propose_update_competent_persons",
      "propose_inspection_tasks",
    ]) {
      expect(names).toContain(n);
    }
    const stock = aliceChatTools(true, true).find((t) => t.function.name === "propose_update_stock_item")!;
    expect(Object.keys((stock.function.parameters as Payload).properties)).not.toContain("qty");
    expect(proposeUpdateStockItemArgsSchema.parse({ code: "EW-SOL", qty: 50 })).not.toHaveProperty("qty");
  });

  describe("propose_record_check", () => {
    it("a listed person's Pass: the check, next due date and a certificate reminder", async () => {
      const p = await draft("propose_record_check", { tag: "le-0201", result: "pass", by: "marcus hale" });
      expect(p.status).toBe("ok");
      expect(p._meta).toMatchObject({ action: "register_draft", requiresUiConfirmation: true });
      expect(p.draft).toMatchObject({
        kind: "record_check",
        module: "inventory",
        record: { id: ASSET_ID(7), reference: "LE-0201" },
        fields: { checkName: "Thorough examination", date: today, result: "Pass", by: "marcus hale" },
      });
      expect(p.draft.record.href).toBe(`/inventory?asset=${ASSET_ID(7)}&tab=checks&check=Thorough+examination`);
      expect(changes(p).nextDue).toMatch(new RegExp(`→ ${addMonthsUtc(today, 6)}$`));
      expect(warns(p)).toMatch(/Date set to today/);
      expect(warns(p)).toMatch(/No certificate or report reference/);
      expect(p.note).toMatch(/Nothing has been saved/);
    });

    it("an unlisted name on a gated check is blocked and the listed names are given", async () => {
      const sam = await draft("propose_record_check", { tag: "LE-0201", result: "Pass", by: "Sam Okafor" });
      expect(sam.status).toBe("blocked");
      expect(sam.message).toMatch(/not on the competent-persons list/);
      expect(sam.message).toContain("Marcus Hale, Albion Lifting Services, Precision Cal Ltd");
      expect(sam.draft).toBeUndefined();
      const typo = await draft("propose_record_check", { tag: "LE-0201", result: "Pass", by: "Marcus Hales" });
      expect(typo.message).toMatch(/Did you mean Marcus Hale\?/);
    });

    it("not gated: anyone; a listed firm on a calibration is a concern, not a block", async () => {
      expect((await draft("propose_record_check", { tag: "PP-0702", check: "thorough examination", result: "Pass", by: "Tom Reid" })).status).toBe("ok");
      const albion = await draft("propose_record_check", { tag: "ME-0105", result: "Pass", by: "Albion Lifting Services", ref: "C-1" });
      expect(albion.status).toBe("ok");
      expect(warns(albion)).toMatch(/Not an approved calibration lab/);
    });

    it("a Fail quarantines, raises an NCR and asks for the 7.1.5.2 review; a Pass on a quarantined asset returns it", async () => {
      const fail = await draft("propose_record_check", { tag: "ME-0102", result: "Fail", by: "Precision Cal Ltd", ref: "CERT-5000" });
      expect(changes(fail).stage).toBe("In service → Quarantined");
      expect(warns(fail)).toMatch(/quarantines ME-0102, raises an NCR/);
      expect(warns(fail)).toMatch(/7\.1\.5\.2/);
      const back = await draft("propose_record_check", { tag: "ME-0103", result: "Pass", by: "Precision Cal Ltd", ref: "CERT-5001" });
      expect(changes(back).stage).toBe("Quarantined → In service");
      expect(warns(back)).toMatch(/returns it to In service/);
    });

    it("asks who did it, refuses future dates and each-use checks, warns on a date earlier than the last record", async () => {
      const noBy = await draft("propose_record_check", { tag: "LE-0202", result: "Pass" });
      expect(noBy.status).toBe("invalid");
      expect(noBy.message).toMatch(/Ask the user for: who carried out the check/);
      expect((await draft("propose_record_check", { tag: "LE-0202", result: "Pass", by: "Marcus Hale", date: inDays(3) })).message).toMatch(/future/);
      expect((await draft("propose_record_check", { tag: "VH-0801", check: "Walk-round", result: "Pass", by: "Dana Lewis" })).message).toMatch(/each-use/);
      const old = await draft("propose_record_check", { tag: "LE-0203", result: "Pass", by: "Marcus Hale", date: inDays(-120) });
      expect(warns(old)).toMatch(/Saving replaces it/);
      expect((await draft("propose_record_check", { tag: "PP-0702", check: "Thorough examination", result: "Pass", by: "x" }, as(USER_PRIYA))).status).toBe("ok");
      expect((await draft("propose_record_check", { tag: "PM-0301", result: "Pass", by: "x" })).status).toBe("clarify");
    });

    it("read-only Sam and no-access Tom get no draft; the other organisation drafts on its own ME-0102", async () => {
      expect((await draft("propose_record_check", { tag: "LE-0202", result: "Pass", by: "Marcus Hale" }, as(USER_SAM))).status).toBe("forbidden");
      expect((await draft("propose_record_check", { tag: "LE-0202", result: "Pass", by: "Marcus Hale" }, as(USER_TOM))).status).toBe("forbidden");
      const ola = await draft("propose_record_check", { tag: "ME-0102", result: "Pass", by: "Brightline QA" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(ola.draft.record.id).toBe(ASSET_ID(40));
      expect((await draft("propose_record_check", { tag: "ME-0102", result: "Pass", by: "Precision Cal Ltd" }, as(USER_OTHER_ORG, RK_OTHER_ORG))).status).toBe("blocked");
      expect((await draft("propose_record_check", { tag: "LE-0201", result: "Pass", by: "Brightline QA" }, as(USER_OTHER_ORG, RK_OTHER_ORG))).status).toBe("not_found");
    });
  });

  describe("propose_asset_lifecycle", () => {
    it("report_fault needs the fault, moves to Under maintenance and warns of the NCR; not on retired assets", async () => {
      const p = await draft("propose_asset_lifecycle", { tag: "LE-0202", action: "report_fault", note: "Mast chain worn" });
      expect(p.draft.fields).toEqual({ action: "report_fault", note: "Mast chain worn" });
      expect(changes(p).stage).toBe("In service → Under maintenance");
      expect(warns(p)).toMatch(/raises an NCR/);
      expect(p.draft.record.href).toBe(`/inventory?asset=${ASSET_ID(8)}`);
      expect((await draft("propose_asset_lifecycle", { tag: "LE-0202", action: "report_fault" })).message).toMatch(/Ask the user for: what the fault is/);
      expect((await draft("propose_asset_lifecycle", { tag: "IT-1004", action: "report_fault", note: "x" })).status).toBe("blocked");
    });

    it("dispose asks for every missing piece of evidence, including the wipe certificate for an information asset", async () => {
      const d = await draft("propose_asset_lifecycle", { tag: "IT-1004", action: "dispose", reason: "Obsolete" });
      expect(d.status).toBe("invalid");
      expect(d.message).toMatch(/who approved it/);
      expect(d.message).toMatch(/disposal route/);
      expect(d.message).toMatch(/disposal evidence/);
      expect(d.message).toMatch(/Do not make these up/);
      const full = await draft("propose_asset_lifecycle", {
        tag: "IT-1004",
        action: "dispose",
        reason: "Obsolete",
        approvedBy: "Priya Shah, Quality Manager",
        route: "Recycling (WEEE)",
        evidence: "WTN-77",
      });
      expect(full.status).toBe("ok");
      expect(full.draft.fields).toMatchObject({ action: "dispose", stage: "Disposed", route: "Recycling (WEEE)", evidence: "WTN-77" });
      expect(full.draft.record.href).toBe(`/inventory?asset=${ASSET_ID(28)}&tab=lifecycle`);
      expect(warns(full)).toMatch(/final/);
    });

    it("blocks moves the lifecycle doesn't allow; return to service warns about the Fail and overdue checks", async () => {
      expect((await draft("propose_asset_lifecycle", { tag: "LE-0204", action: "quarantine" })).message).toMatch(/Cannot move from Procured to Quarantined/);
      expect((await draft("propose_asset_lifecycle", { tag: "IT-1003", action: "reinstate" })).status).toBe("invalid");
      const rts = await draft("propose_asset_lifecycle", { tag: "ME-0103", action: "return_to_service" });
      expect(rts.status).toBe("ok");
      expect(warns(rts)).toMatch(/last Calibration result was a Fail. Record a passing check instead/);
      const retire = await draft("propose_asset_lifecycle", { tag: "ME-0101", action: "retire", reason: "Replaced" });
      expect(retire.message).toMatch(/Ask the user for: who approved it/);
      expect((await draft("propose_asset_lifecycle", { tag: "IT-1004", action: "return_to_service" })).message).toMatch(/use reinstate/);
      expect((await draft("propose_asset_lifecycle", { tag: "IT-1004", action: "reinstate" })).status).toBe("ok");
    });

    it("move_location: new place only", async () => {
      expect((await draft("propose_asset_lifecycle", { tag: "LE-0203", action: "move_location", location: "stores" })).message).toMatch(/already at/);
      const p = await draft("propose_asset_lifecycle", { tag: "LE-0203", action: "move_location", location: "Loading bay" });
      expect(changes(p).location).toBe("Stores → Loading bay");
    });
  });

  describe("assets", () => {
    it("create: offers the next free tag, refuses a taken one, asks for custodian and location when active", async () => {
      const noTag = await draft("propose_create_asset", { name: "Chain block 1 t", category: "lifting" });
      expect(noTag.message).toMatch(/next free Lifting equipment tag is LE-0205/);
      expect((await draft("propose_create_asset", { tag: "LE-0201", name: "x", category: "lifting" })).message).toMatch(/already on the register. The next free LE tag is LE-0205/);
      expect((await draft("propose_create_asset", { tag: "L-1", name: "x", category: "lifting" })).message).toMatch(/Tag must look like/);
      const active = await draft("propose_create_asset", { tag: "LE-0205", name: "Chain block 1 t", category: "lifting", stage: "In service" });
      expect(active.message).toMatch(/custodian/);
      expect(active.message).toMatch(/location/);
      const ok = await draft("propose_create_asset", { tag: "le-0205", name: "Chain block 1 t", category: "Lifting equipment", criticality: "high" });
      expect(ok.status).toBe("ok");
      expect(ok.draft).toMatchObject({ kind: "create_asset", fields: { tag: "LE-0205", category: "Lifting equipment", stage: "Requested", criticality: "High" } });
      expect(ok.draft.record).toBeUndefined();
      expect(warns(ok)).toMatch(/Thorough examination every 6 months/);
    });

    it("update: only real changes; location and stage are not fields here; disposed is blocked", async () => {
      const p = await draft("propose_update_asset", { tag: "IT-1002", custodian: "Dana Lewis" });
      expect(p.draft).toMatchObject({ kind: "update_asset", fields: { custodian: "Dana Lewis" } });
      expect(changes(p)).toEqual({ custodian: "Dana Lewis" });
      expect((await draft("propose_update_asset", { tag: "LE-0201", name: "Overhead crane 3 (5 t)" })).message).toMatch(/Nothing would change/);
      const cat = await draft("propose_update_asset", { tag: "GE-1101", category: "machinery" });
      expect(warns(cat)).toMatch(/Planned maintenance, Guarding inspection/);
      expect((await draft("propose_update_asset", { tag: "IT-1003", name: "x" })).status).toBe("blocked");
      const unset = await draft("propose_update_asset", { tag: "LE-0201", stage: "Disposed", location: "Moon" });
      expect(unset.message).toMatch(/Nothing would change/);
    });
  });

  describe("stock items", () => {
    it("create: unique code, min ≤ max, and ALICE never sets the quantity", async () => {
      expect((await draft("propose_create_stock_item", { code: "gl-nit-l", name: "Gloves" })).message).toMatch(/already exists/);
      expect((await draft("propose_create_stock_item", { code: "GL-NIT-M", name: "Nitrile gloves M", min: 20, max: 10 })).message).toMatch(/above maximum/);
      const ok = await draft("propose_create_stock_item", { code: "GL-NIT-M", name: "Nitrile gloves M", min: 10, max: 60, qty: 40 });
      expect(ok.draft.fields).toEqual({ code: "GL-NIT-M", name: "Nitrile gloves M", min: 10, max: 60 });
      expect(warns(ok)).toMatch(/ALICE does not set quantities/);
    });

    it("update: min, max, expiry; the stock link; low after the change is explained; quantity alone changes nothing", async () => {
      const p = await draft("propose_update_stock_item", { code: "EW-SOL", min: 5 });
      expect(p.draft).toMatchObject({ kind: "update_stock_item", record: { id: STOCK_ID(3), reference: "EW-SOL" }, fields: { min: 5 } });
      expect(p.draft.record.href).toBe(`/inventory?view=stock&stock=${STOCK_ID(3)}`);
      expect(changes(p)).toEqual({ min: "4 → 5" });
      expect(warns(p)).toMatch(/On hand is 3, so with minimum 5 it will show as low. Changing the minimum does not raise a purchase task/);
      expect((await draft("propose_update_stock_item", { code: "EW-SOL", qty: 50 })).message).toMatch(/quantities change only through stock movements/);
      expect((await draft("propose_update_stock_item", { code: "NOPE-1", min: 1 })).status).toBe("not_found");
      const ola = await draft("propose_update_stock_item", { code: "GL-NIT-L", min: 2 }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(ola.draft.record.id).not.toBe(STOCK_ID(1));
    });
  });

  describe("propose_update_competent_persons", () => {
    it("adding Sam: Training confirms lifting; the change is organisation-wide", async () => {
      const p = await draft("propose_update_competent_persons", { add: ["Sam Okafor"] });
      expect(p.draft.fields.competentPersons).toEqual(["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd", "Sam Okafor"]);
      expect(p.draft.record.href).toBe("/inventory?view=settings");
      expect(warns(p)).toMatch(/across the whole organisation/);
      expect(warns(p)).toMatch(/Sam Okafor: Training or the lab rule confirms Thorough examination \(Lifting equipment\)/);
      expect((await draft("propose_update_competent_persons", { add: ["marcus hale"] })).message).toMatch(/already on the list/);
      expect((await draft("propose_update_competent_persons", { remove: ["Nobody"] })).message).toMatch(/not on the list/);
    });

    it("removing Albion names what it last signed; emptying the list turns the gate off", async () => {
      const p = await draft("propose_update_competent_persons", { remove: ["albion lifting services"] });
      expect(changes(p)).toEqual({ remove: "Albion Lifting Services → (removed)" });
      expect(warns(p)).toMatch(/Last signed by a removed name: LE-0201 Thorough examination/);
      const all = await draft("propose_update_competent_persons", { remove: ["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"] });
      expect(all.draft.fields.competentPersons).toEqual([]);
      expect(warns(all)).toMatch(/turns the gate off/);
    });

    it("an unknown name is flagged; Dana's Training is not checked; Sam can't change settings", async () => {
      const p = await draft("propose_update_competent_persons", { add: ["Albion Lifting Ltd"] });
      expect(warns(p)).toMatch(/not in Training or the approved supplier list. Did you mean Albion Lifting Services\?/);
      const dana = await draft("propose_update_competent_persons", { add: ["Sam Okafor"] }, as(USER_DANA));
      expect(warns(dana)).toMatch(/Training: you cannot read Training/);
      expect((await draft("propose_update_competent_persons", { add: ["X"] }, as(USER_SAM))).status).toBe("forbidden");
    });
  });

  describe("propose_inspection_tasks", () => {
    it("one task per asset with the right check, due date and source; duplicates and unlisted bookers are warned", async () => {
      const p = await draft("propose_inspection_tasks", { items: [{ tag: "LE-0201" }, { tag: "ME-0105" }, { tag: "LE-0202" }], assigneeName: "Sam Okafor" });
      expect(p.status).toBe("ok");
      const [crane, gauge, flt] = p.draft.tasks as Payload[];
      expect(crane).toMatchObject({ name: "Thorough examination: LE-0201 Overhead crane 3 (5 t)", dueDate: inDays(7), sourceId: ASSET_ID(7), sourceRef: "LE-0201", assigneeId: USER_SAM });
      expect(crane.description).toMatch(/Overdue since/);
      expect(crane.description).toMatch(/Must be signed by a listed competent person: Marcus Hale/);
      expect(gauge).toMatchObject({ name: "Calibration: ME-0105 Pressure gauge test set", dueDate: inDays(7) });
      expect(gauge.description).toMatch(/Never recorded/);
      expect(flt.dueDate > today && flt.dueDate <= inDays(30)).toBe(true);
      expect(warns(p)).toMatch(/LE-0201 already has an open task for Thorough examination: TSK-902/);
      expect(warns(p)).toMatch(/Sam Okafor is not on the competent-persons list/);
      expect(JSON.parse(p._raw).tasks[0]).toMatchObject({ asset: "LE-0201", assignee: "Sam Okafor" });
    });

    it("needs inventory read and Tasks create; refuses each-use checks and past dates", async () => {
      expect((await draft("propose_inspection_tasks", { items: [{ tag: "LE-0201" }] }, as(USER_TOM))).status).toBe("forbidden");
      expect((await draft("propose_inspection_tasks", { items: [{ tag: "LE-0201" }] }, as(USER_SAM))).status).toBe("forbidden");
      expect((await draft("propose_inspection_tasks", { items: [{ tag: "VH-0801", check: "Walk-round" }] })).message).toMatch(/each-use/);
      expect((await draft("propose_inspection_tasks", { items: [{ tag: "LE-0201" }], dueDate: inDays(-1) })).message).toMatch(/past/);
      const none = await draft("propose_inspection_tasks", { items: [{ tag: "PM-0301", check: "guarding inspection" }] });
      expect(none.draft.tasks[0].name).toMatch(/^Guarding inspection: PM-0301/);
      expect(warns(none)).toMatch(/No assignee/);
    });
  });
});
