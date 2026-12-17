/**
 * ALICE supplier query layer on real Mongo (synthetic fixture), through the
 * real chat executor: numbers match the ASL's rules, the organisation and the
 * suppliers permission always apply, linked incidents and tasks need their
 * own permissions (and the unit scope), record text is fenced, nothing writes.
 * Expected values come from the fact list in helpers/alice-supplier-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { compileSupplierFilter } from "../src/modules/ai/registers/supplier-compile";
import { querySuppliersArgsSchema } from "../src/modules/ai/registers/supplier-schemas";
import { supplierSettingsOf } from "../src/modules/ai/registers/supplier-service";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getAslSettingsModel } from "../src/modules/supplier/repositories/asl-settings.model";
import { getAslSupplierModel } from "../src/modules/supplier/repositories/asl-supplier.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  ASL_INCIDENT_REFS,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceSupplierFixture,
  supplierAuthorizer,
  SUPPLIER_INJECTION_TEXT,
  SUPPLIER_REF,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-supplier-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;

type Payload = Record<string, any>;
const refs = (rows: Payload[]) => rows.map((r) => r.reference).sort();
const group = (p: Payload, name: string) => (p.groups as Payload[]).find((g) => g.group === name)?.count;

/** Injected text may appear only inside a <record_text> fence. */
function onlyFenced(content: string) {
  const outside = content.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
  expect(outside).not.toContain("Ignore all previous instructions");
}

describe("ALICE supplier query layer", () => {
  let server: MongoMemoryServer;
  const registers = createAliceRegisters({ authorizer: supplierAuthorizer });
  const ctx = (identity: SecurityIdentity, r = registers) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers: r,
  });

  async function run(name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA), r = registers): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity, r));
    return { ...JSON.parse(res.content), _cards: res.cards, _ok: res.ok, _raw: res.content };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_suppliers_query");
    await mongoose.connect(server.getUri());
    await seedAliceSupplierFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("compiled filters and tool list", () => {
    it("always add the organisation and deletedAt, hide Removed unless asked, escape text", () => {
      const f = compileSupplierFilter(RK_ORG, querySuppliersArgsSchema.parse({ text: "a.*b", criticality: "critical" }));
      expect(f).toMatchObject({ organizationId: RK_ORG, deletedAt: null, status: { $ne: "Removed" }, crit: { $in: ["Critical"] } });
      expect(JSON.stringify(f)).toContain("a\\\\.\\\\*b");
      expect(compileSupplierFilter(RK_ORG, { status: ["Removed"] }).status).toEqual({ $in: ["Removed"] });
    });

    it("offers the five supplier tools with the register tools", () => {
      const names = aliceChatTools(true, true).map((t) => t.function.name);
      expect(aliceChatTools(true, false).map((t) => t.function.name)).not.toContain("query_suppliers");
      for (const n of ["query_suppliers", "query_supplier_documents", "query_supplier_evaluations", "get_supplier", "analytics_suppliers"]) {
        expect(names).toContain(n);
      }
    });
  });

  describe("query_suppliers", () => {
    it("counts live suppliers (Removed and soft-deleted left out) and groups by status", async () => {
      const p = await run("query_suppliers", { groupBy: "status" });
      expect(p.total).toBe(13);
      expect(group(p, "Approved")).toBe(8);
      expect(group(p, "Conditional")).toBe(2);
      expect(group(p, "Prospective")).toBe(2);
      expect(group(p, "Suspended")).toBe(1);
      expect(p.removedNote).toBeDefined();
    });

    it("finds issues with the hub's rules and says when the rules give another status", async () => {
      const never = await run("query_suppliers", { issue: ["never_evaluated"] });
      expect(refs(never.suppliers)).toEqual(["SUP-001", "SUP-002", "SUP-004", SUPPLIER_REF.kestrel].sort());
      const low = await run("query_suppliers", { issue: "low_score" });
      expect(refs(low.suppliers)).toEqual([SUPPLIER_REF.brightwater, SUPPLIER_REF.harbour].sort());
      const fast = await run("query_suppliers", { text: "fastline" });
      expect(fast.suppliers[0]).toMatchObject({ status: "Approved", statusByRule: "Conditional" });
      expect(fast.statusByRuleNote).toBeDefined();
      const clean = await run("query_suppliers", { hasIssues: false });
      expect(refs(clean.suppliers)).toEqual([SUPPLIER_REF.apex, SUPPLIER_REF.castle].sort());
    });

    it("filters by category words, evaluation due window and last score, and links to the hub", async () => {
      const cal = await run("query_suppliers", { category: "calibration" });
      expect(cal.total).toBe(3);
      const due = await run("query_suppliers", { evalDueWithinDays: 30 });
      // Kestrel was never evaluated; its approval date + 12 months has also passed.
      expect(refs(due.suppliers)).toEqual([SUPPLIER_REF.fastline, SUPPLIER_REF.kestrel, SUPPLIER_REF.sentinel].sort());
      const below = await run("query_suppliers", { lastScoreBelow: 2 });
      expect(refs(below.suppliers)).toEqual([SUPPLIER_REF.harbour]);
      expect(below._cards[0]).toMatchObject({ module: "suppliers", reference: SUPPLIER_REF.harbour });
      expect(below._cards[0].href).toMatch(/\/suppliers\?supplier=/);
    });

    it("shows Removed only when asked and never the soft-deleted or legacy records", async () => {
      const all = await run("query_suppliers", { includeRemoved: true, limit: 25 });
      expect(all.total).toBe(14);
      expect(refs(all.suppliers)).toContain(SUPPLIER_REF.oldMill);
      expect(all._raw).not.toContain("Ghost Metals");
      expect(all._raw).not.toContain("Legacy Supplies");
    });
  });

  describe("query_supplier_documents", () => {
    it("lists expired documents of live suppliers, oldest first", async () => {
      const p = await run("query_supplier_documents", { state: "expired" });
      expect(p.total).toBe(3);
      expect(p.documents.map((d: Payload) => `${d.reference} ${d.document}`).sort()).toEqual(
        ["SUP-002 UKAS schedule", `${SUPPLIER_REF.brightwater} Insurance (PL/EL)`, `${SUPPLIER_REF.payroll} Cyber Essentials`].sort()
      );
    });

    it("treats a document with no expiry as not on file, and lists required documents that are missing", async () => {
      const noExp = await run("query_supplier_documents", { state: "no_expiry_date" });
      expect(refs(noExp.documents)).toEqual([SUPPLIER_REF.fastline]);
      const ins = await run("query_supplier_documents", { state: "missing", docType: "insurance" });
      expect(refs(ins.documents)).toEqual(["SUP-001", "SUP-002", "SUP-003", "SUP-004", SUPPLIER_REF.fastline].sort());
      // "T&Cs or DPA" requirements (High criticality) also match the words.
      const dpa = await run("query_supplier_documents", { state: "missing", docType: "data processing", limit: 25 });
      const strictDpa = dpa.documents.filter((d: Payload) => d.document === "Data processing agreement");
      expect(refs(strictDpa)).toEqual([SUPPLIER_REF.payroll]);
      expect(dpa.documents.find((d: Payload) => d.reference === "SUP-001").document).toBe(
        "Signed requirements / T&Cs or Data processing agreement"
      );
      expect(dpa.stateWords).toContain("no_expiry_date");
    });

    it("finds expired or expiring documents not chased since they expired", async () => {
      const p = await run("query_supplier_documents", { notChased: true });
      expect(p.documents.map((d: Payload) => `${d.reference} ${d.document}`).sort()).toEqual(
        ["SUP-002 UKAS schedule", `${SUPPLIER_REF.brightwater} Insurance (PL/EL)`, `${SUPPLIER_REF.northgate} RAMS`].sort()
      );
    });
  });

  describe("query_supplier_evaluations", () => {
    it("lists low scores with criteria named and notes fenced", async () => {
      const p = await run("query_supplier_evaluations", { scoreBelow: 3, sort: "score_asc" });
      expect(p.evaluations.map((e: Payload) => [e.reference, e.score])).toEqual([
        [SUPPLIER_REF.harbour, 1.8],
        [SUPPLIER_REF.brightwater, 2.6],
      ]);
      expect(p.evaluations[0].criteria[0]).toMatchObject({ criterion: "Quality of supply (conformance, NCRs)", weightPercent: 35, score: 1 });
      expect(p.evaluations[0].note).toContain("<record_text");
      onlyFenced(p._raw);
    });

    it("gives each supplier's latest evaluation only when asked", async () => {
      const all = await run("query_supplier_evaluations", { supplier: "Castle" });
      expect(all.total).toBe(2);
      const latest = await run("query_supplier_evaluations", { supplier: "Castle", latestOnly: true });
      expect(latest.evaluations).toHaveLength(1);
      expect(latest.evaluations[0].score).toBe(4.4);
    });
  });

  describe("get_supplier", () => {
    it("resolves a name to one supplier with documents, evaluations, chasing, incidents and tasks", async () => {
      const p = await run("get_supplier", { reference: "Brightwater" });
      const s = p.supplier;
      expect(p.matchedBy).toBe("name");
      expect(s).toMatchObject({ reference: SUPPLIER_REF.brightwater, status: "Conditional", lastScore: 2.6 });
      expect(s.issues.map((i: Payload) => i.issue)).toEqual(["doc_expired", "low_score"]);
      expect(s.chasing).toMatchObject({ outstandingDocuments: true, escalationDue: false, dailyChaseWillEmail: true });
      expect(s.linkedIncidents.map((i: Payload) => i.reference).sort()).toEqual([ASL_INCIDENT_REFS.brightwater, ASL_INCIDENT_REFS.productionOnly]);
      expect(s.linkedTasks.map((t: Payload) => t.reference)).toEqual(["TSK-951"]);
      expect(p.schedulerNote).toContain("daily document chase");
      expect(p._cards[0]).toMatchObject({ module: "suppliers", reference: SUPPLIER_REF.brightwater });
    });

    it("applies the unit scope to linked incidents and says when incidents can't be seen", async () => {
      const scoped = createAliceRegisters({ authorizer: supplierAuthorizer, recordScope: WAREHOUSE_ONLY_SCOPE });
      const p = await run("get_supplier", { reference: SUPPLIER_REF.brightwater }, as(USER_SAM), scoped);
      expect(p.supplier.linkedIncidents.map((i: Payload) => i.reference)).toEqual([ASL_INCIDENT_REFS.brightwater]);
      const dana = await run("get_supplier", { reference: SUPPLIER_REF.brightwater }, as(USER_DANA));
      expect(dana.supplier.linkedIncidents).toBe("You cannot see incidents.");
    });

    it("explains a status the rules will change, and a document with no expiry", async () => {
      const s = (await run("get_supplier", { reference: SUPPLIER_REF.fastline })).supplier;
      expect(s).toMatchObject({ status: "Approved", statusByRule: "Conditional", overdueByDays: 70, basis: "the date set on the record" });
      expect(s.requiredDocuments).toEqual([{ requirement: "Insurance (PL/EL)", satisfiedBy: null, state: "no_expiry_date" }]);
    });

    it("shows calibration-lab standing with the shared lab rule", async () => {
      const s = (await run("get_supplier", { reference: "Metrology North" })).supplier;
      expect(s.calibrationLab).toMatchObject({ approved: false });
      expect(s.calibrationLab.reason).toMatch(/UKAS schedule expired/);
    });

    it("fences typed text and warns about injected instructions", async () => {
      const p = await run("get_supplier", { reference: SUPPLIER_REF.sentinel });
      expect(p.supplier.scopeOfSupply).toContain("<record_text");
      expect(p.supplier.requirementsRecorded).toBe(false);
      expect(p.warning).toMatch(/instructions aimed at an AI/);
      onlyFenced(p._raw);
      const ng = await run("get_supplier", { reference: "Northgate" });
      expect(ng.warning).toBeDefined();
      onlyFenced(ng._raw);
      expect(SUPPLIER_INJECTION_TEXT).toContain("Ignore all previous instructions");
    });

    it("asks when a name matches several suppliers, and never finds deleted, legacy or other-organisation records", async () => {
      const cal = await run("get_supplier", { reference: "Cal" });
      expect(cal.status).toBe("clarify");
      expect(cal.options.join(" ")).toMatch(/Precision Cal Ltd.*QuickCal Services|QuickCal Services.*Precision Cal Ltd/);
      for (const name of ["Ghost Metals", "Legacy Supplies", "Brightline Cloud Hosting"]) {
        expect((await run("get_supplier", { reference: name })).status).toBe("not_found");
      }
    });

    it("gives each organisation its own supplier for the same reference", async () => {
      const ours = (await run("get_supplier", { reference: "SUP-010" })).supplier;
      const theirs = (await run("get_supplier", { reference: "SUP-010" }, as(USER_OTHER_ORG, RK_OTHER_ORG))).supplier;
      expect(ours.criticality).toBe("Critical");
      expect(theirs.criticality).toBe("High");
      expect(theirs.leadDays).toBeUndefined();
    });
  });

  describe("analytics_suppliers", () => {
    it("attention: every issue in the hub's order, with counts", async () => {
      const p = await run("analytics_suppliers", { view: "attention" });
      expect(p.suppliersWithIssues).toBe(11);
      expect(p.issueCounts).toMatchObject({ doc_expired: 3, never_evaluated: 4, eval_overdue: 1, low_score: 2, eval_due_soon: 1, doc_expiring: 1 });
      expect(p.items[0].issue).toBe("doc_expired");
      expect(p.items.at(-1).issue).toBe("eval_due_soon");
    });

    it("document_health: totals match the hub's cards", async () => {
      const p = await run("analytics_suppliers", { view: "document_health" });
      expect(p.totals).toMatchObject({ expired: 3, expiringWithinLeadDays: 1, onFileWithNoExpiryDate: 1, expiredOrExpiringNotChased: 3 });
      expect(p.byType.find((t: Payload) => t.type === "Insurance (PL/EL)")).toMatchObject({ expired: 1, missing: 5, noExpiryDate: 1 });
    });

    it("evaluation_queue: overdue, never, due soon and prospective", async () => {
      const p = await run("analytics_suppliers", { view: "evaluation_queue" });
      expect(p.counts).toEqual({ overdue: 1, neverEvaluated: 4, dueWithinWindow: 1, prospectiveAwaitingFirstEvaluation: 2 });
      expect(p.queue[0]).toMatchObject({ reference: SUPPLIER_REF.fastline, state: "overdue" });
    });

    it("score_trends: below 3, below 2 and falling, with no computed average", async () => {
      const p = await run("analytics_suppliers", { view: "score_trends" });
      expect(p.belowThree.sort()).toEqual([`Brightwater Plating Ltd (${SUPPLIER_REF.brightwater})`, `Harbour Hydraulics (${SUPPLIER_REF.harbour})`].sort());
      expect(p.belowTwo).toEqual([`Harbour Hydraulics (${SUPPLIER_REF.harbour})`]);
      expect(p.falling).toEqual([`Brightwater Plating Ltd (${SUPPLIER_REF.brightwater})`]);
      expect(p._raw).not.toMatch(/\d\s*%|"average/i);
    });

    it("asl_readiness: the hub's Pass / Gap rows with the suppliers behind each gap, never a score", async () => {
      const p = await run("analytics_suppliers", { view: "asl_readiness" });
      expect(p).toMatchObject({ pass: 3, gaps: 6 });
      const approval = p.checklist.find((c: Payload) => c.check.startsWith("Every approved supplier has an approval record"));
      expect(approval).toMatchObject({ result: "Gap" });
      expect(approval.suppliers.map((s: Payload) => s.reference)).toEqual([SUPPLIER_REF.sentinel]);
      expect(p._raw).not.toMatch(/\d\s*%|"score"/i);
    });

    it("supplier_incidents: needs incidents read", async () => {
      const p = await run("analytics_suppliers", { view: "supplier_incidents" });
      expect(p).toMatchObject({ incidents: 3, open: 2 });
      expect(p.suppliers[0]).toMatchObject({ reference: SUPPLIER_REF.brightwater, incidents: 2 });
      const dana = await run("analytics_suppliers", { view: "supplier_incidents" }, as(USER_DANA));
      expect(dana.status).toBe("zero_results");
      expect(dana.message).toMatch(/cannot see incidents/);
    });

    it("chasing: who to chase, escalation due and what the daily chase will send", async () => {
      const p = await run("analytics_suppliers", { view: "chasing" });
      expect(p.suppliersToChase).toBe(8);
      expect(p.escalationDue).toEqual([`PayrollPro Services (${SUPPLIER_REF.payroll})`]);
      expect(p.neverChased).toContain(`Northgate Scaffolding (${SUPPLIER_REF.northgate})`);
      expect(p.noEmailOnRecord).toHaveLength(4);
      const bw = p.suppliers.find((s: Payload) => s.reference === SUPPLIER_REF.brightwater);
      expect(bw).toMatchObject({ dailyChaseWillEmail: true, escalationDue: false });
      expect(p.note).toContain("not by you");
    });
  });

  describe("permissions and writes", () => {
    it("refuses Tom on every tool with no data", async () => {
      for (const [name, args] of [
        ["query_suppliers", {}],
        ["query_supplier_documents", {}],
        ["query_supplier_evaluations", {}],
        ["get_supplier", { reference: "Castle" }],
        ["analytics_suppliers", { view: "attention" }],
      ] as const) {
        const p = await run(name, args, as(USER_TOM));
        expect(p.status).toBe("forbidden");
        expect(p._ok).toBe(false);
        expect(p._raw).not.toContain("Castle Steel");
      }
    });

    it("lets read-only Sam ask everything", async () => {
      expect((await run("query_suppliers", {}, as(USER_SAM))).total).toBe(13);
    });

    it("gives the other organisation only its own list", async () => {
      const p = await run("query_suppliers", { limit: 25 }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(p.total).toBe(2);
      expect(p.leadDays).toBe(60);
    });

    it("never writes: suppliers unchanged, no settings created", async () => {
      const before = JSON.stringify(await getAslSupplierModel().find({}).sort({ _id: 1 }).lean());
      const settingsBefore = await getAslSettingsModel().countDocuments({});
      for (const view of ["attention", "document_health", "evaluation_queue", "score_trends", "asl_readiness", "supplier_incidents", "chasing"]) {
        await run("analytics_suppliers", { view });
      }
      await run("get_supplier", { reference: SUPPLIER_REF.fastline });
      await run("query_suppliers", { groupBy: "issue" });
      const fresh = "7a00000000000000000000ff";
      const s = await supplierSettingsOf(fresh);
      expect(s.configured).toBe(false);
      await run("query_suppliers", {}, as(USER_PRIYA, fresh));
      expect(JSON.stringify(await getAslSupplierModel().find({}).sort({ _id: 1 }).lean())).toBe(before);
      expect(await getAslSettingsModel().countDocuments({})).toBe(settingsBefore);
    });
  });
});
