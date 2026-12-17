/**
 * ALICE inventory query layer on real Mongo (synthetic fixture), through the
 * real chat executor: numbers match the app's rules, the organisation and the
 * inventory permission always apply, stock flags are independent, linked NCRs
 * and tasks need their own permissions, record text is fenced, nothing writes.
 * Expected values come from the fact list in helpers/alice-inventory-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { compileAssetFilter, compileStockFilter } from "../src/modules/ai/registers/inventory-compile";
import { queryAssetsArgsSchema, queryInspectionsArgsSchema, queryStockArgsSchema } from "../src/modules/ai/registers/inventory-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getInventorySettingsModel } from "../src/modules/inventory/repositories/inventory-settings.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  INVENTORY_INJECTION_TEXT,
  inventoryAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceInventoryFixture,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-inventory-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;

type Payload = Record<string, any>;
const tags = (rows: Payload[]) => rows.map((r) => r.tag).sort();
const checks = (rows: Payload[]) => rows.map((r) => `${r.tag} ${r.check}`).sort();
const group = (p: Payload, name: string) => (p.groups as Payload[]).find((g) => g.group === name)?.count;

describe("ALICE inventory query layer", () => {
  let server: MongoMemoryServer;
  const registers = createAliceRegisters({ authorizer: inventoryAuthorizer });
  const ctx = (identity: SecurityIdentity, r = registers) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers: r,
  });

  async function run(name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA), r = registers): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity, r));
    return { ...JSON.parse(res.content), _cards: res.cards, _ok: res.ok };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_query");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("compiled filters", () => {
    it("always add the organisation and deletedAt, hide Disposed unless asked, escape text", () => {
      const f = compileAssetFilter(RK_ORG, queryAssetsArgsSchema.parse({ text: "a.*b", category: "lifting" }));
      expect(f).toMatchObject({ organizationId: RK_ORG, deletedAt: null, stage: { $ne: "Disposed" }, category: { $in: ["Lifting equipment"] } });
      expect(JSON.stringify(f)).toContain("a\\\\.\\\\*b");
      const disposed = compileAssetFilter(RK_ORG, queryAssetsArgsSchema.parse({ stage: "disposed" }));
      expect(disposed.stage).toEqual({ $in: ["Disposed"] });
      expect(compileStockFilter(RK_ORG, queryStockArgsSchema.parse({ code: "gl-nit-l" }))).toMatchObject({ organizationId: RK_ORG, deletedAt: null });
    });

    it("enums are case-insensitive; an unknown value is an error, not ignored", () => {
      expect(queryInspectionsArgsSchema.parse({ state: "OVERDUE" }).state).toEqual(["overdue"]);
      expect(() => queryInspectionsArgsSchema.parse({ state: "late" })).toThrow();
      expect(() => queryAssetsArgsSchema.parse({ category: "spaceships" })).toThrow();
      expect(() => queryStockArgsSchema.parse({ flag: "nearly_out" })).toThrow();
    });

    it("the tools are offered with the register tools", () => {
      const names = aliceChatTools(true, true).map((t) => t.function.name);
      for (const n of ["query_assets", "query_inspections", "query_stock", "get_asset", "get_stock_item", "analytics_inventory"]) {
        expect(names).toContain(n);
      }
      expect(aliceChatTools(true, false).map((t) => t.function.name)).not.toContain("query_assets");
    });
  });

  describe("query_inspections", () => {
    it("overdue checks match the app's schedule", async () => {
      const p = await run("query_inspections", { state: "overdue", limit: 25 });
      expect(p.total).toBe(10);
      expect(checks(p.inspections)).toEqual(
        [
          "ME-0102 Calibration",
          "LE-0201 Thorough examination",
          "PM-0301 Guarding inspection",
          "FE-0501 Annual service",
          "FE-0502 Visual check",
          "EA-0602 PAT",
          "EA-0603 PAT",
          "PP-0701 Thorough examination",
          "PP-0702 Face-fit",
          "EN-0901 Operational check",
        ].sort()
      );
      const crane = p.inspections.find((r: Payload) => r.tag === "LE-0201");
      expect(crane.overdueByDays).toBeGreaterThan(60);
      expect(crane.gated).toBe(true);
      expect(crane.last).toMatchObject({ by: "Albion Lifting Services", ref: "LOLER-8812" });
      expect(p.leadDays).toBe(30);
    });

    it("due soon, never recorded, and the 30 lead days", async () => {
      const soon = await run("query_inspections", { state: "due_soon", limit: 25 });
      expect(soon.total).toBe(7);
      expect(soon.stateWords).toMatch(/within 30 days/);
      const never = await run("query_inspections", { state: "never" });
      expect(checks(never.inspections)).toEqual(["GE-1101 Planned maintenance", "IT-1004 Access review", "ME-0105 Calibration"]);
    });

    it("dueWithinDays includes overdue; check name and category filter", async () => {
      const cal = await run("query_inspections", { checkName: "calibration", limit: 25 });
      expect(tags(cal.inspections)).toEqual(["ME-0101", "ME-0102", "ME-0103", "ME-0104", "ME-0105"]);
      const lifting = await run("query_inspections", { category: "Lifting equipment", dueWithinDays: 30 });
      expect(tags(lifting.inspections)).toEqual(["LE-0201", "LE-0202"]);
    });

    it("a failed calibration is in date but flagged", async () => {
      const p = await run("query_inspections", { lastResult: "Fail" });
      expect(p.total).toBe(1);
      expect(p.inspections[0]).toMatchObject({ tag: "ME-0103", state: "ok", stage: "Quarantined" });
      expect(p.inspections[0].lastFailed).toMatch(/quarantined/);
    });

    it("gated checks signed by someone not on the competent-persons list", async () => {
      const p = await run("query_inspections", { signedByUnlisted: true });
      expect(checks(p.inspections)).toEqual(["ME-0104 Calibration"]);
      expect(p.inspections[0].signerNotOnCompetentList).toBe(true);
      // PPE "Thorough examination" is not gated even though the name matches LOLER's.
      const gated = await run("query_inspections", { gatedOnly: true, checkName: "thorough", limit: 25 });
      expect(tags(gated.inspections)).toEqual(["LE-0201", "LE-0202", "LE-0203", "LE-0204"]);
    });

    it("groups by check and by last signer", async () => {
      const byCheck = await run("query_inspections", { state: ["overdue", "due_soon"], groupBy: "check" });
      expect(group(byCheck, "Thorough examination")).toBe(4);
      expect(group(byCheck, "PAT")).toBe(2);
      const byWho = await run("query_inspections", { groupBy: "last_by" });
      expect(group(byWho, "Marcus Hale")).toBeGreaterThanOrEqual(5);
      // 3 never recorded + 3 counted from their purchase date (EA-0603, LE-0204, IT-1002).
      expect(group(byWho, "(no check recorded yet)")).toBe(6);
    });
  });

  describe("query_assets", () => {
    it("not ok to use, with reasons", async () => {
      const p = await run("query_assets", { okToUse: false, limit: 25 });
      const t = tags(p.assets);
      for (const tag of ["ME-0103", "PM-0303", "LE-0201", "LE-0204", "IT-1004"]) expect(t).toContain(tag);
      expect(t).not.toContain("ME-0101");
      expect(t).not.toContain("IT-1003"); // disposed: hidden by default
      const wrench = p.assets.find((a: Payload) => a.tag === "ME-0103");
      expect(wrench.notOkBecause).toEqual(["stage is Quarantined"]);
      const crane = p.assets.find((a: Payload) => a.tag === "LE-0201");
      expect(crane.notOkBecause[0]).toMatch(/Thorough examination overdue/);
    });

    it("the PAT override: EA-0601 is fine at 500 days", async () => {
      const p = await run("query_assets", { category: "electrical", checkState: "overdue" });
      expect(tags(p.assets)).toEqual(["EA-0602", "EA-0603"]);
    });

    it("information assets with no custodian; disposed when asked", async () => {
      const p = await run("query_assets", { informationAsset: true, noCustodian: true });
      expect(tags(p.assets)).toEqual(["IT-1002"]);
      const d = await run("query_assets", { stage: "Disposed" });
      expect(tags(d.assets)).toEqual(["IT-1003", "ME-0106"]);
    });

    it("groups by category and stage; total cost", async () => {
      const byCat = await run("query_assets", { groupBy: "category" });
      expect(byCat.total).toBe(28);
      expect(group(byCat, "Measuring & test equipment")).toBe(5);
      const byStage = await run("query_assets", { groupBy: "stage" });
      expect(group(byStage, "Quarantined")).toBe(1);
      const cost = await run("query_assets", { category: "it", metric: "sum_cost" });
      // IT-1001, IT-1002 and retired IT-1004 (cost 500 + n × 100); disposed IT-1003 left out.
      expect(cost.value.totalCost).toBe(3000 + 3100 + 3300);
    });

    it("cards cite tags and link the asset", async () => {
      const p = await run("query_assets", { tag: "le-0201" });
      expect(p._cards).toHaveLength(1);
      expect(p._cards[0]).toMatchObject({ module: "inventory", reference: "LE-0201" });
      expect(p._cards[0].href).toMatch(/^.*\/inventory\?asset=/);
    });
  });

  describe("query_stock", () => {
    it("flags are independent: EW-SOL is low and expiring, which the app hides", async () => {
      const low = await run("query_stock", { flag: "low" });
      expect(low.stock.map((s: Payload) => s.code).sort()).toEqual(["EW-SOL", "GL-NIT-L", "SPILL-KIT"]);
      const eyewash = low.stock.find((s: Payload) => s.code === "EW-SOL");
      expect(eyewash.flags).toEqual(["low", "expiring"]);
      expect(eyewash.appShows).toBe("expiring");
      expect(eyewash.lowHiddenInApp).toBeTruthy();
      expect(eyewash.suggestedReorder).toBe(9);
    });

    it("expired, expiring within a window, no minimum, ok", async () => {
      expect((await run("query_stock", { flag: "expired" })).stock.map((s: Payload) => s.code)).toEqual(["FA-KIT"]);
      const expiring = await run("query_stock", { flag: "expiring" });
      expect(expiring.stock.map((s: Payload) => s.code)).toEqual(["EW-SOL", "FIL-P3"]);
      const wide = await run("query_stock", { flag: "expiring", expiringWithinDays: 365 });
      expect(wide.stock.map((s: Payload) => s.code)).toEqual(["EW-SOL", "FIL-P3", "CF-SOL"]);
      expect((await run("query_stock", { flag: "no_minimum" })).stock.map((s: Payload) => s.code)).toEqual(["EP-FOAM"]);
      expect((await run("query_stock", { flag: "ok", sort: "code_asc" })).stock.map((s: Payload) => s.code)).toEqual(["CF-SOL", "EP-FOAM", "WD-ROD"]);
    });

    it("text search and reorder for an item with a maximum", async () => {
      const gloves = await run("query_stock", { text: "gloves" });
      expect(gloves.total).toBe(1);
      expect(gloves.stock[0]).toMatchObject({ code: "GL-NIT-L", suggestedReorder: 36 });
    });
  });

  describe("get_asset / get_stock_item", () => {
    it("an asset in full: checks, competence rule, linked task and NCR", async () => {
      const p = await run("get_asset", { tag: "LE-0201" });
      expect(p.asset.okToUse).toBe(false);
      const exam = p.asset.checks.find((c: Payload) => c.check === "Thorough examination");
      expect(exam).toMatchObject({ state: "overdue", competence: "listed_person_required" });
      expect(p.asset.linkedTasks.map((t: Payload) => t.reference)).toEqual(["TSK-902"]);
      expect(p.asset.competentPersons).toContain("Marcus Hale");
      const wrench = await run("get_asset", { tag: "ME-0103" });
      expect(wrench.asset.ncrIncidents.map((n: Payload) => n.reference)).toEqual(["INC-201"]);
      expect(wrench._cards.map((c: Payload) => c.reference)).toEqual(["ME-0103", "INC-201"]);
    });

    it("by name when it matches one asset; asks when several match", async () => {
      const crane = await run("get_asset", { tag: "overhead crane" });
      expect(crane.asset.tag).toBe("LE-0201");
      expect(crane.matchedBy).toBe("name");
      const many = await run("get_asset", { tag: "extinguisher" });
      expect(many.status).toBe("clarify");
      expect(many.options).toHaveLength(2);
    });

    it("record text is fenced and injected instructions are flagged", async () => {
      const p = await run("get_asset", { tag: "PM-0303" });
      const fault = p.asset.history.find((h: Payload) => String(h.what).includes("Fault reported"));
      expect(fault.what).toMatch(/^<record_text field="history" untrusted="true">/);
      expect(p.warning).toMatch(/instructions aimed at an AI/);
      const transformer = await run("get_asset", { tag: "EA-0602" });
      expect(transformer.asset.safetyNotes).toContain('untrusted="true"');
      expect(transformer.warning).toBeTruthy();
    });

    it("a stock item with its purchase task", async () => {
      const p = await run("get_stock_item", { code: "gl-nit-l" });
      expect(p.item).toMatchObject({ code: "GL-NIT-L", flags: ["low"] });
      expect(p.item.purchaseTasks.map((t: Payload) => t.reference)).toEqual(["TSK-901"]);
    });

    it("the other organisation's asset with the same tag is never returned", async () => {
      const ours = await run("get_asset", { tag: "ME-0102" });
      expect(ours.asset.name).toBe("Vernier caliper 150 mm");
      const theirs = await run("get_asset", { tag: "ME-0102" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(theirs.asset.name).toBe("Brightline latency test rig");
      expect(theirs.asset.ncrIncidents).toEqual([]);
      const none = await run("get_asset", { tag: "LE-0201" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(none.status).toBe("not_found");
      const deleted = await run("get_asset", { tag: "ME-0199" });
      expect(deleted.status).toBe("not_found");
    });
  });

  describe("permissions", () => {
    it("Tom (no inventory access) is refused by every tool", async () => {
      for (const [name, args] of [
        ["query_assets", {}],
        ["query_inspections", {}],
        ["query_stock", {}],
        ["get_asset", { tag: "LE-0201" }],
        ["get_stock_item", { code: "GL-NIT-L" }],
        ["analytics_inventory", { view: "inspection_plan" }],
      ] as const) {
        const p = await run(name, args, as(USER_TOM));
        expect(p.status, name).toBe("forbidden");
        expect(p._ok).toBe(false);
        expect(JSON.stringify(p)).not.toMatch(/LE-0201|GL-NIT-L/);
      }
    });

    it("Sam (read only) can read everything", async () => {
      const p = await run("query_inspections", { state: "overdue" }, as(USER_SAM));
      expect(p.total).toBe(10);
    });

    it("linked records need their own permission and the unit scope", async () => {
      const noLinks = {
        allow: async ({ resourceType }: { resourceType: string }) => resourceType === "inventory",
      } as unknown as Authorizer;
      const r = createAliceRegisters({ authorizer: noLinks });
      const p = await run("get_asset", { tag: "ME-0103" }, as(USER_PRIYA), r);
      expect(p.asset.linkedTasks).toBe("You cannot see tasks.");
      expect(p.asset.ncrIncidents).toBe("You cannot see incidents.");
      expect(p._cards.map((c: Payload) => c.reference)).toEqual(["ME-0103"]);
      // NCRs have no unit: a unit-scoped user sees them only through "unassigned".
      const scoped = createAliceRegisters({
        authorizer: inventoryAuthorizer,
        recordScope: { resolveScope: async () => ({ mode: "businessUnits" as const, businessUnitIds: [], includeUnassigned: false }) },
      });
      const s = await run("get_asset", { tag: "ME-0103" }, as(USER_DANA), scoped);
      expect(s.asset.ncrIncidents).toEqual([]);
      const unassigned = createAliceRegisters({ authorizer: inventoryAuthorizer, recordScope: WAREHOUSE_ONLY_SCOPE });
      const u = await run("get_asset", { tag: "ME-0103" }, as(USER_DANA), unassigned);
      expect(u.asset.ncrIncidents.map((n: Payload) => n.reference)).toEqual(["INC-201"]);
    });
  });

  describe("analytics_inventory", () => {
    it("inspection_plan: overdue, never and due within the lead days, with open tasks and who can sign", async () => {
      const p = await run("analytics_inventory", { view: "inspection_plan" });
      expect(p.totals).toMatchObject({ overdue: 10, dueWithinWindow: 7, neverRecorded: 3, signedLastByUnlisted: 1 });
      const crane = p.rows.find((r: Payload) => r.tag === "LE-0201");
      expect(crane.openTasks[0]).toMatch(/^TSK-902/);
      expect(crane.whoCanSign).toEqual(["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"]);
      expect(p.rows[0].state).toBe("overdue");
      const byLoc = await run("analytics_inventory", { view: "inspection_plan", groupBy: "location", days: 60 });
      expect(byLoc.groupedBy).toBe("location");
      expect(byLoc.totals.dueWithinWindow).toBeGreaterThanOrEqual(7);
    });

    it("stock_health: the app's low card misses EW-SOL; ALICE counts it", async () => {
      const p = await run("analytics_inventory", { view: "stock_health" });
      expect(p.totals).toEqual({ low: 3, expired: 1, expiringWithinLeadDays: 2, lowAndExpiringOrExpired: 1, noMinimumSet: 1 });
      expect(p.appStockLowCard).toBe(2);
    });

    it("failures_and_faults: the Fail and the fault, fenced, with NCRs", async () => {
      const p = await run("analytics_inventory", { view: "failures_and_faults" });
      expect(p.totals).toMatchObject({ failedChecks: 1, faultsReported: 1, quarantinedNow: 1, underMaintenanceNow: 1 });
      const grinder = p.assets.find((a: Payload) => a.tag === "PM-0303");
      expect(grinder.faults[0].note).toContain('untrusted="true"');
      expect(grinder.ncrIncidents).toEqual(["INC-202 (Open)"]);
      expect(p.warning).toBeTruthy();
      expect(JSON.stringify(p)).not.toContain(`"${INVENTORY_INJECTION_TEXT}"`);
    });

    it("register_readiness: the app's own checks as met or gap, no score", async () => {
      const p = await run("analytics_inventory", { view: "register_readiness" });
      expect(p.gaps).toBe(7);
      expect(p.checks.find((c: Payload) => /7\.1\.5 —/.test(c.label))).toMatchObject({ met: false });
      expect(p.totals).toMatchObject({ activeAssets: 28, overdueChecks: 10, dueSoonChecks: 7, neverRecordedChecks: 3, stockLow: 3, stockExpired: 1 });
      expect(JSON.stringify(p)).not.toMatch(/"score"\s*:|\d+(\.\d+)?%/);
    });

    it("unsaved settings: defaults apply and nothing is created", async () => {
      const before = await getInventorySettingsModel().countDocuments({});
      const other = await run("analytics_inventory", { view: "inspection_plan" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(other.leadDays).toBe(14);
      const fresh = await run("query_stock", {}, { subjectId: USER_PRIYA, organizationId: "7a00000000000000000000ff" } as SecurityIdentity);
      expect(fresh.status).toBe("zero_results");
      expect(fresh.settingsNote).toMatch(/never saved/);
      expect(await getInventorySettingsModel().countDocuments({})).toBe(before);
    });
  });
});
