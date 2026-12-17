/**
 * ALICE audit, finding and OFI query layer on real Mongo (synthetic fixture):
 * correct numbers, the app's status rules, names resolved, scope and org
 * always applied, record text fenced as untrusted, legacy tools translated.
 * Expected values come from the fact lists in helpers/alice-audit-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import {
  compileAuditFilter,
  compileFindingStages,
  compileOfiFilter,
} from "../src/modules/ai/registers/audit-compile";
import {
  queryAuditsArgsSchema,
  queryFindingsArgsSchema,
  queryOfisArgsSchema,
} from "../src/modules/ai/registers/audit-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  AUDIT_REF,
  OFI_REF,
  RK_ORG,
  seedAliceAuditFixture,
  USER_PRIYA,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const noOfi = {
  allow: async ({ resourceType }: { resourceType: string }) => resourceType !== "ofi",
} as unknown as Authorizer;

type Payload = Record<string, any>;
const A = (...ns: number[]) => ns.map(AUDIT_REF).sort();
const O = (...ns: number[]) => ns.map(OFI_REF).sort();

describe("ALICE audit and OFI query layer", () => {
  let server: MongoMemoryServer;
  const all = createAliceRegisters({ authorizer: allowAll });
  const warehouse = createAliceRegisters({ authorizer: allowAll, recordScope: WAREHOUSE_ONLY_SCOPE });
  const ctx = { organizationId: RK_ORG, identity: priya, context: new NoOpAiContextAdapter(), registers: all };
  const tomCtx = { ...ctx, identity: tom, registers: warehouse };

  /** Run a tool through the real chat executor and return its JSON payload. */
  async function run(name: string, args: Record<string, unknown> = {}, c: typeof ctx = ctx): Promise<Payload> {
    const r = await executeAliceTool(name, JSON.stringify(args), c);
    return { ...JSON.parse(r.content), _cards: r.cards };
  }
  const audits = (p: Payload) => (p.records as Payload[]).map((r) => r.reference).sort();
  const findingAudits = (p: Payload) => (p.records as Payload[]).map((r) => r.audit).sort();
  const group = (p: Payload, name: string) => (p.groups as Payload[]).find((g) => g.group === name)?.count;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_query");
    await mongoose.connect(server.getUri());
    await seedAliceAuditFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  describe("compiled filters", () => {
    const scope = { mode: "businessUnits" as const, businessUnitIds: ["u1"], includeUnassigned: false };
    const base = { organizationId: "org-1", names: {}, scope, now: new Date() };

    it("always carry org, soft delete and scope, whatever the arguments", () => {
      const filters = [
        compileAuditFilter({ ...base, args: queryAuditsArgsSchema.parse({ status: "overdue", text: "fire" }) }),
        compileOfiFilter({ ...base, args: queryOfisArgsSchema.parse({ status: "open", staleDays: 30 }) }),
        compileFindingStages({ ...base, args: queryFindingsArgsSchema.parse({ clause: "7.5" }) })[0]!.$match as Payload,
      ];
      for (const f of filters) {
        expect(f.organizationId).toBe("org-1");
        expect(f.deletedAt).toBeNull();
        expect(JSON.stringify(f.$and)).toContain('"businessUnitId":{"$in":["u1"]}');
      }
    });

    it("escapes free text and rejects unknown enum values", () => {
      const f = compileAuditFilter({ ...base, args: queryAuditsArgsSchema.parse({ text: "a.b(c" }) });
      expect(JSON.stringify(f)).toContain("a\\\\.b\\\\(c");
      expect(() => queryAuditsArgsSchema.parse({ status: "Cancelled" })).toThrow();
      expect(() => queryFindingsArgsSchema.parse({ kind: "observation" })).toThrow();
      expect(() => queryOfisArgsSchema.parse({ status: "Done" })).toThrow();
      expect(queryOfisArgsSchema.parse({ status: "in progress" }).status).toEqual(["In Progress"]);
    });
  });

  describe("query_audits", () => {
    it("uses the app's schedule rule for status", async () => {
      expect(audits(await run("query_audits", { status: "Overdue" }))).toEqual(A(13, 14));
      expect(audits(await run("query_audits", { status: "Upcoming" }))).toEqual(A(10, 11, 12));
      const byStatus = await run("query_audits", { groupBy: "status" });
      expect(byStatus.total).toBe(14);
      expect(group(byStatus, "Completed")).toBe(9);
      expect(group(byStatus, "Upcoming")).toBe(3);
      expect(group(byStatus, "Overdue")).toBe(2);
    });

    it("filters by type, compliance body, auditor, standard and clause", async () => {
      expect(audits(await run("query_audits", { type: "external" }))).toEqual(A(9, 12));
      expect(audits(await run("query_audits", { complianceBodyName: "Albion" }))).toEqual(A(9, 12));
      expect((await run("query_audits", { auditorName: "Dana" })).total).toBe(6);
      expect(audits(await run("query_audits", { standard: "ISO 9001", limit: 25 }))).toEqual(A(3, 4, 8, 9, 11, 12, 13));
      expect(audits(await run("query_audits", { clause: "7.5" }))).toEqual(A(3, 9));
      expect(audits(await run("query_audits", { linked: false }))).toEqual(A(7, 14));
    });

    it("finds audits by findings and dates", async () => {
      expect(audits(await run("query_audits", { hasOverdueFindings: true }))).toEqual(A(1, 3, 4, 7));
      expect(audits(await run("query_audits", { hasOpenFindings: true }))).toEqual(A(1, 2, 3, 4, 7, 13));
      expect(audits(await run("query_audits", { completed: { withinDays: 365 } }))).toEqual(A(1, 2, 3, 4, 5, 6, 7, 9));
      expect(audits(await run("query_audits", { startsWithinDays: 30 }))).toEqual(A(10));
    });

    it("rows carry names, NC counts and links; groups name units", async () => {
      const p = await run("query_audits", { text: "Loading bay" });
      const row = p.records[0];
      expect(row).toMatchObject({ reference: "AUD-001", unit: "Warehouse", auditor: "Priya Shah", complianceBody: "QHSE Team" });
      expect(row.findings).toMatchObject({ ncOpen: 1, ncOverdue: 1, ncClosed: 1, ofis: 1, risks: 1 });
      expect(row.standards).toBe("ISO 45001: 6.1.2, 8.1.2, 9.1");
      expect(p._cards[0].reference).toBe("AUD-001");
      const byUnit = await run("query_audits", { groupBy: "unit" });
      expect(group(byUnit, "Warehouse")).toBe(5);
    });

    it("never shows another organisation's audit", async () => {
      const p = await run("query_audits", { limit: 25 });
      expect(p.total).toBe(14);
      expect(audits(p)).not.toContain(AUDIT_REF(15));
    });
  });

  describe("query_findings", () => {
    it("counts NC states with overdue = open and past due", async () => {
      expect((await run("query_findings", { status: "open" })).total).toBe(8);
      expect(findingAudits(await run("query_findings", { status: "overdue" }))).toEqual(A(1, 3, 4, 7));
      expect((await run("query_findings", { status: "closed" })).total).toBe(6);
      const g = await run("query_findings", { groupBy: "status" });
      expect(group(g, "overdue")).toBe(4);
      expect(group(g, "open, not overdue")).toBe(4);
      expect(group(g, "closed")).toBe(6);
    });

    it("finds evidence gaps and due dates", async () => {
      expect(findingAudits(await run("query_findings", { closedWithoutNote: true }))).toEqual(A(2));
      expect(findingAudits(await run("query_findings", { noDueDate: true }))).toEqual(A(13));
      expect(findingAudits(await run("query_findings", { dueWithinDays: 14 }))).toEqual(A(4));
      const overdue = await run("query_findings", { status: "overdue" });
      expect(overdue.records[0].daysOverdue).toBeGreaterThanOrEqual(149);
    });

    it("groups by clause and filters by clause, standard and unit", async () => {
      const g = await run("query_findings", { groupBy: "clause" });
      expect(group(g, "7.5.3")).toBe(2);
      expect(group(g, "8.1.2")).toBe(2);
      expect(group(g, "(no clause)")).toBe(1);
      expect((await run("query_findings", { clause: "7.5" })).total).toBe(2);
      expect((await run("query_findings", { standard: "ISO 45001" })).total).toBe(4);
      expect((await run("query_findings", { unitName: "warehouse" })).total).toBe(3);
    });

    it("lists risks and OFIs recorded on audits", async () => {
      expect((await run("query_findings", { kind: "ofi" })).total).toBe(6);
      expect((await run("query_findings", { kind: "risk" })).total).toBe(2);
    });

    it("fences finding text and warns about injected instructions", async () => {
      const p = await run("query_findings", { auditReference: "AUD-004" });
      expect(p.total).toBe(3);
      expect(JSON.stringify(p.records)).toContain('untrusted=\\"true\\"');
      expect(p.warning).toMatch(/instructions aimed at an AI/);
    });

    it("stays in the user's units; an out-of-scope audit is not found", async () => {
      const p = await run("query_findings", { limit: 25 }, tomCtx);
      expect(p.total).toBe(3);
      expect(new Set(p.records.map((r: Payload) => r.unit))).toEqual(new Set(["Warehouse"]));
      const hidden = await run("query_findings", { auditReference: "AUD-003" }, tomCtx);
      expect(hidden.status).toBe("zero_results");
      const other = await run("query_findings", { auditReference: "AUD-015" });
      expect(other.status).toBe("zero_results");
    });
  });

  describe("query_ofis", () => {
    it("Open = Pending + In Progress; filters by source, owner and staleness", async () => {
      expect((await run("query_ofis", { status: "Open", limit: 25 })).total).toBe(10);
      expect(audits(await run("query_ofis", { status: "Implemented" }))).toEqual(O(2, 7, 13));
      expect(audits(await run("query_ofis", { source: "audit" }))).toEqual(O(1, 2, 3, 4, 5));
      expect(audits(await run("query_ofis", { source: "risk" }))).toEqual(O(9));
      expect((await run("query_ofis", { source: "none", limit: 25 })).total).toBe(7);
      expect(audits(await run("query_ofis", { auditReference: "AUD-001" }))).toEqual(O(1));
      expect(audits(await run("query_ofis", { staleDays: 90 }))).toEqual(O(3, 10));
      expect(audits(await run("query_ofis", { noOwner: true }))).toEqual(O(10));
      expect((await run("query_ofis", { ownerName: "Tom" })).total).toBe(4);
    });

    it("totals cost and time to implement in Mongo", async () => {
      const cost = await run("query_ofis", { status: "Open", metric: "sum_cost" });
      expect(cost.value).toMatchObject({ count: 10, totalCost: 23500, withCostRecorded: 5 });
      const time = await run("query_ofis", { status: "Implemented", metric: "avg_days_to_implement" });
      expect(time.value.avgDaysToImplement).toBe(100);
    });

    it("rows show source audit, owner and days since progress", async () => {
      const p = await run("query_ofis", { text: "leaver" });
      expect(p.records[0]).toMatchObject({
        reference: "OFI-004",
        owner: "Dana Lewis",
        unit: "Head Office",
        cost: 3000,
        source: { from: "audit", reference: "AUD-005" },
      });
    });

    it("stays in scope and respects OFI read permission", async () => {
      const p = await run("query_ofis", { limit: 25 }, tomCtx);
      expect(audits(p)).toEqual(O(1, 5, 8, 13));
      const denied = createAliceRegisters({ authorizer: noOfi });
      const r = await run("query_ofis", {}, { ...ctx, registers: denied });
      expect(r.status).toBe("forbidden");
      // Audits are still readable without OFI permission.
      expect((await run("query_audits", {}, { ...ctx, registers: denied })).status).toBe("ok");
    });
  });

  describe("get_audit / get_ofi", () => {
    it("pairs each finding with the record completion created", async () => {
      const p = await run("get_audit", { reference: "aud-001" });
      const r = p.record;
      expect(r.status).toBe("Completed");
      expect(r.nonConformities.map((n: Payload) => n.becameIncident.reference)).toEqual(["INC-101", "INC-102"]);
      expect(r.ofis[0].becameOfi.reference).toBe("OFI-001");
      expect(r.risks[0].becameRisk).toBe("no linked record found");
      expect(r.nonConformities[1].state).toBe("overdue");
    });

    it("reports data issues and warns about injected text", async () => {
      expect((await run("get_audit", { reference: "AUD-002" })).record.dataIssues.join(" ")).toMatch(/no closure note/);
      const seven = (await run("get_audit", { reference: "AUD-007" })).record.dataIssues.join(" ");
      expect(seven).toMatch(/Not linked/);
      expect(seven).toMatch(/has no clause/);
      const thirteen = (await run("get_audit", { reference: "AUD-013" })).record;
      expect(thirteen.status).toBe("Overdue");
      expect(thirteen.editable).toMatch(/can be added/);
      expect(thirteen.onCompletion).toBeTruthy();
      const four = await run("get_audit", { reference: "AUD-004" });
      expect(four.warning).toMatch(/instructions aimed at an AI/);
    });

    it("get_ofi shows source, lock rules and staleness", async () => {
      const p = await run("get_ofi", { reference: "OFI-003" });
      expect(p.record.source).toMatchObject({ from: "audit", reference: "AUD-003" });
      expect(p.record.editable).toMatch(/Title and text are locked/);
      expect(p.record.dataIssues.join(" ")).toMatch(/No progress recorded for 120 days/);
      expect((await run("get_ofi", { reference: "OFI-010" })).record.dataIssues).toContain("No owner.");
    });

    it("out-of-scope and other-org records are not found", async () => {
      expect((await run("get_audit", { reference: "AUD-003" }, tomCtx)).status).toBe("not_found");
      expect((await run("get_audit", { reference: "AUD-015" })).status).toBe("not_found");
      expect((await run("get_ofi", { reference: "OFI-011" }, tomCtx)).status).toBe("not_found");
      expect((await run("get_ofi", { reference: "OFI-014" })).status).toBe("not_found");
    });
  });

  describe("analytics_audits", () => {
    it("programme coverage: units, clauses, unlinked, overdue, upcoming, external", async () => {
      const p = await run("analytics_audits", { view: "programme_coverage" });
      expect(p.internalAuditsCompleted).toBe(7);
      expect(p.externalAuditsCompleted).toBe(1);
      expect(p.unitsWithNoInternalAudit).toEqual([]);
      const iso9001 = p.clauseCoverageByStandard.find((s: Payload) => s.standard === "ISO 9001");
      expect(iso9001.clausesCovered).toEqual(["7.1.5", "7.5.3", "8.5.1", "8.7", "9.2"]);
      expect(p.completedButNotLinked).toEqual(["AUD-007"]);
      expect(p.overdue.map((o: Payload) => o.audit).sort()).toEqual(A(13, 14));
      expect(p.upcomingNext90Days.map((o: Payload) => o.audit)).toEqual(["AUD-010", "AUD-011", "AUD-012"]);
      expect(p.nextExternal.audit).toBe("AUD-012");
      expect(p.lastExternal.audit).toBe("AUD-009");
    });

    it("finding trends: repeat clauses across audits", async () => {
      const p = await run("analytics_audits", { view: "finding_trends" });
      expect(p.nonConformities).toBe(13);
      expect(p.repeatClauses).toEqual(
        expect.arrayContaining([
          { clause: "ISO 9001 7.5.3", audits: ["AUD-003", "AUD-009"] },
          { clause: "ISO 45001 8.1.2", audits: ["AUD-001", "AUD-002"] },
        ])
      );
    });

    it("corrective action performance", async () => {
      const p = await run("analytics_audits", { view: "corrective_action_performance" });
      expect(p.closedInWindow).toBe(5);
      expect(p.closedAfterDueDate).toEqual(["AUD-002"]);
      expect(p.closedWithoutEvidence.map((x: Payload) => x.audit)).toEqual(["AUD-002"]);
      expect(p.overdueTotal).toBe(4);
      expect(p.overdue[0].audit).toBe("AUD-001");
      expect(p.noDueDate).toEqual(["AUD-013"]);
    });

    it("OFI pipeline", async () => {
      const p = await run("analytics_audits", { view: "ofi_pipeline" });
      expect(p.total).toBe(13);
      expect(p.byStatus).toEqual({ Pending: 6, "In Progress": 4, Implemented: 3 });
      expect(p.stale.sort()).toEqual(O(3, 10));
      expect(p.noOwner).toEqual(["OFI-010"]);
      expect(p.openCost).toMatchObject({ total: 23500, withCostRecorded: 5 });
      expect(p.implementedInWindow).toBe(3);
      expect(p.avgDaysToImplement).toBe(100);
    });

    it("auditor load", async () => {
      const p = await run("analytics_audits", { view: "auditor_load" });
      const priyaRow = p.auditors.find((a: Payload) => a.auditor === "Priya Shah");
      expect(priyaRow.completedInWindow).toBe(4);
    });

    it("views stay in the user's units", async () => {
      const p = await run("analytics_audits", { view: "programme_coverage" }, tomCtx);
      expect(p.byUnit.map((u: Payload) => u.unit)).toEqual(["Warehouse"]);
      expect(p.overdue.map((o: Payload) => o.audit)).toEqual(["AUD-014"]);
      expect(p.visibility).toBeTruthy();
      expect(JSON.stringify(p)).not.toContain("AUD-013");
    });
  });

  describe("tool wiring", () => {
    it("offers the audit tools and drops list_audits / list_ofi when the query layer is on", () => {
      const names = aliceChatTools(true, true).map((t) => t.function.name);
      for (const n of ["query_audits", "query_findings", "query_ofis", "get_audit", "get_ofi", "analytics_audits"]) {
        expect(names).toContain(n);
      }
      expect(names).not.toContain("list_audits");
      expect(names).not.toContain("list_ofi");
    });

    it("translates legacy calls", async () => {
      const a = await run("list_audits", { limit: 8 });
      expect(a.tool).toBe("query_audits");
      expect(a.via).toBe("list_audits");
      expect(audits(a)).toEqual(A(10, 11, 12, 13, 14));
      const o = await run("list_ofi", { ownerName: "Tom" });
      expect(o.tool).toBe("query_ofis");
      expect(audits(o)).toEqual(O(1, 5, 8));
    });
  });
});
