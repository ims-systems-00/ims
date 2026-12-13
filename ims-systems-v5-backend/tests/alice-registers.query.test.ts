/**
 * ALICE risk + incident query layer on real Mongo (synthetic fixture):
 * correct numbers, names resolved, scope and org always applied, record
 * text wrapped as untrusted, legacy tool names translated.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { compileIncidentFilter, compileRiskFilter, riddorReason } from "../src/modules/ai/registers/compile";
import { queryIncidentsArgsSchema, queryRisksArgsSchema } from "../src/modules/ai/registers/schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_TARGETS,
  UNIT_WAREHOUSE,
  USER_PRIYA,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
  seedAliceRiskFixture,
} from "./helpers/alice-risk-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const noIncidents = {
  allow: async ({ resourceType }: { resourceType: string }) => resourceType !== "incidents",
} as unknown as Authorizer;

type Payload = Record<string, any>;
const refs = (p: Payload) => (p.records as Array<{ reference: string }>).map((r) => r.reference).sort();

describe("ALICE register query layer", () => {
  let server: MongoMemoryServer;
  const all = createAliceRegisters({ authorizer: allowAll });
  const warehouse = createAliceRegisters({ authorizer: allowAll, recordScope: WAREHOUSE_ONLY_SCOPE });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_registers_query");
    await mongoose.connect(server.getUri());
    await seedAliceRiskFixture();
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
    it("always carry org, soft delete and scope, whatever the arguments", () => {
      for (const raw of [{}, { status: "open" }, { text: "fire", groupBy: "unit" }, { review: "overdue" }]) {
        const f = compileRiskFilter({
          organizationId: "org-1",
          args: queryRisksArgsSchema.parse(raw),
          names: {},
          scope,
          now: new Date(),
        });
        expect(f.organizationId).toBe("org-1");
        expect(f.deletedAt).toBeNull();
        expect(JSON.stringify(f.$and)).toContain('"businessUnitId":{"$in":["u1"]}');
      }
      const inc = compileIncidentFilter({
        organizationId: "org-1",
        args: queryIncidentsArgsSchema.parse({ overTarget: true }),
        names: {},
        scope,
        targets: {},
        now: new Date(),
      });
      // No targets: overTarget matches nothing rather than everything.
      expect(JSON.stringify(inc)).toContain('{"_id":null}');
    });

    it("escapes free text (no regex injection)", () => {
      const f = compileRiskFilter({
        organizationId: "o",
        args: queryRisksArgsSchema.parse({ text: ".*" }),
        names: {},
        scope: { mode: "all" },
        now: new Date(),
      });
      expect(JSON.stringify(f)).toContain("\\\\.\\\\*");
    });

    it("rejects unknown enum values instead of widening the query", () => {
      expect(() => queryRisksArgsSchema.parse({ status: "Closed" })).toThrow();
      expect(queryRisksArgsSchema.parse({ status: "escalated", limit: 99 })).toMatchObject({
        status: ["Escalated"],
        limit: 25,
      });
    });

    it("flags RIDDOR candidates from type and wording", () => {
      expect(riddorReason({ incidentType: "Major injury" })).toMatch(/specified injury/);
      expect(riddorReason({ incidentType: "Minor injury", description: "signed off work for 9 days" })).toMatch(/15 days/);
      expect(riddorReason({ incidentType: "Minor injury", description: "off for 3 days" })).toBeNull();
    });
  });

  describe("risks", () => {
    it("counts the high band across the org only", async () => {
      const r = await all.queryRisks(priya, RK_ORG, { scoreBand: "high" });
      expect(r.payload.total).toBe(4);
      expect(refs(r.payload)).toEqual(["RK-001", "RK-002", "RK-005", "RK-014"]);
    });

    it("finds overdue reviews, unscored risks and unrecorded decisions", async () => {
      expect(refs((await all.queryRisks(priya, RK_ORG, { review: "overdue" })).payload)).toEqual([
        "RK-003",
        "RK-006",
        "RK-009",
        "RK-012",
        "RK-017",
      ]);
      expect(refs((await all.queryRisks(priya, RK_ORG, { unscored: true })).payload)).toEqual(["RK-020", "RK-021"]);
      expect(refs((await all.queryRisks(priya, RK_ORG, { decisionNotRecorded: true })).payload)).toEqual(["RK-011"]);
    });

    it("groups by unit with names, computed by Mongo", async () => {
      const r = await all.queryRisks(priya, RK_ORG, { groupBy: "unit" });
      const groups = Object.fromEntries((r.payload.groups as Payload[]).map((g) => [g.group, g.count]));
      expect(groups).toEqual({ Production: 12, Warehouse: 7, "Head Office": 4, Unassigned: 1 });
      expect(r.payload.total).toBe(24);
    });

    it("resolves unit and owner names, and asks when a name is ambiguous", async () => {
      const byUnit = await all.queryRisks(priya, RK_ORG, { unitName: "warehouse", status: ["Open", "Escalated"] });
      expect(refs(byUnit.payload)).toEqual(["RK-001", "RK-003", "RK-004", "RK-016", "RK-019", "RK-020"]);
      const byOwner = await all.queryRisks(priya, RK_ORG, { ownerName: "Tom Reid" });
      expect(byOwner.payload.total).toBe(5);
      const vague = await all.queryRisks(priya, RK_ORG, { ownerName: "example" });
      expect(vague.status).toBe("clarify");
      const nobody = await all.queryRisks(priya, RK_ORG, { ownerName: "Zebedee" });
      expect(nobody.status).toBe("zero_results");
    });

    it("links clauses by standard and clause prefix", async () => {
      const r = await all.queryRisks(priya, RK_ORG, { standard: "ISO 45001", clause: "8.1" });
      expect(refs(r.payload)).toEqual(["RK-001", "RK-002", "RK-013", "RK-014"]);
    });

    it("a Warehouse user sees Warehouse and unassigned risks only", async () => {
      const r = await warehouse.queryRisks(tom, RK_ORG, { limit: 25 });
      expect(r.payload.total).toBe(8);
      expect(refs(r.payload)).toContain("RK-022");
      expect(refs(r.payload)).not.toContain("RK-002");
      expect(r.payload.visibility).toMatch(/units this user can see/);
      // Naming another unit cannot widen the scope.
      const other = await warehouse.queryRisks(tom, RK_ORG, { unitName: "Production" });
      expect(other.payload.total).toBe(0);
    });
  });

  describe("incidents", () => {
    it("open incidents exclude resolved ones and other orgs", async () => {
      const r = await all.queryIncidents(priya, RK_ORG, { status: ["Open", "Escalated"], limit: 25 });
      expect(r.payload.total).toBe(12);
      expect(refs(r.payload)).not.toContain("INC-020");
      expect(refs(r.payload)).not.toContain("INC-001");
      const unresolved = await all.queryIncidents(priya, RK_ORG, { status: ["unresolved"], limit: 25 });
      expect(unresolved.payload.total).toBe(12);
      const openOnly = await all.queryIncidents(priya, RK_ORG, { status: ["Open"], priority: ["P1"] });
      expect(openOnly.payload.total).toBe(0); // both P1s are escalated
      const liveRisks = await all.queryRisks(priya, RK_ORG, { status: ["Unresolved"], limit: 25 });
      expect(refs(liveRisks.payload)).toEqual(expect.arrayContaining(["RK-001", "RK-014"]));
      expect(refs(liveRisks.payload)).not.toContain("RK-007");
      expect(refs(liveRisks.payload)).not.toContain("RK-011");
    });

    it("flags RIDDOR candidates", async () => {
      const r = await all.queryIncidents(priya, RK_ORG, { riddorCandidate: true });
      expect(refs(r.payload)).toEqual(["INC-003", "INC-008", "INC-012", "INC-013", "INC-016"]);
      expect(r.payload.notes.join(" ")).toMatch(/competent person/);
    });

    it("measures against the organisation's resolution targets", async () => {
      const over = await all.queryIncidents(priya, RK_ORG, { overTarget: true, limit: 25 });
      expect(refs(over.payload)).toContain("INC-006");
      expect(refs(over.payload)).toContain("INC-003");
      expect(refs(over.payload)).not.toContain("INC-014");
      const perf = await all.queryIncidents(priya, RK_ORG, { groupBy: "priority", metric: "pct_within_target" });
      const p2 = (perf.payload.groups as Payload[]).find((g) => g.group === "P2")!;
      // P2 resolved: INC-006 (120h, late), INC-014 (30h), INC-016 (60h) → 2 of 3.
      expect(p2).toMatchObject({ measured: 3, withinTarget: 2, pctWithinTarget: 67 });
      expect(RK_TARGETS.P2).toBe(72);
    });

    it("mean resolution time per type", async () => {
      const r = await all.queryIncidents(priya, RK_ORG, { groupBy: "type", metric: "mean_resolution_hours" });
      const security = (r.payload.groups as Payload[]).find((g) => g.group === "Security")!;
      expect(security.meanResolutionHours).toBe(75);
    });

    it("refuses without incident read permission", async () => {
      const denied = createAliceRegisters({ authorizer: noIncidents });
      expect((await denied.queryIncidents(priya, RK_ORG, {})).status).toBe("forbidden");
    });
  });

  describe("records", () => {
    it("get_risk explains data issues", async () => {
      const r = await all.getRisk(priya, RK_ORG, { reference: "rk-011" });
      expect(r.status).toBe("ok");
      expect(r.payload.record.dataIssues.join(" ")).toMatch(/Accepted without a recorded decision maker/);
      expect(r.payload.record.owner).toBe("Dana Lewis");
      expect(r.payload.record.unit).toBe("Head Office");
    });

    it("get_incident wraps record text and warns about injected instructions", async () => {
      const r = await all.getIncident(priya, RK_ORG, { reference: "INC-010" });
      expect(r.payload.record.description).toMatch(/^<record_text field="description" untrusted="true">/);
      expect(r.payload.warning).toMatch(/instructions aimed at an AI/);
    });

    it("out-of-scope and other-org records are not found", async () => {
      expect((await warehouse.getIncident(tom, RK_ORG, { reference: "INC-003" })).status).toBe("not_found");
      expect((await warehouse.getIncident(tom, RK_ORG, { reference: "INC-007" })).status).toBe("ok");
      expect((await all.getIncident(priya, RK_ORG, { reference: "INC-020" })).status).toBe("not_found");
    });
  });

  describe("views", () => {
    it("repeat incidents: three slips in the loading bay", async () => {
      const r = await all.analytics(priya, RK_ORG, { view: "repeat_incidents" });
      const bay = (r.payload.sameAreaAndType as Payload[]).find((g) => g.area === "Loading bay")!;
      expect(bay).toMatchObject({ type: "Minor injury", count: 3, unit: "Warehouse" });
      expect([...bay.references].sort()).toEqual(["INC-002", "INC-005", "INC-011"]);
    });

    it("risk matrix leaves out mitigated risks", async () => {
      const r = await all.analytics(priya, RK_ORG, { view: "risk_matrix" });
      const counted = (r.payload.cells as Payload[]).reduce((n, c) => n + c.count, 0);
      expect(counted).toBe(20); // 24 in org − 4 mitigated
      expect(r.payload.cells[0]).toMatchObject({ score: 25, references: ["RK-014"] });
    });

    it("audit readiness lists findings, most severe first", async () => {
      const r = await all.analytics(priya, RK_ORG, { view: "audit_readiness" });
      const findings = r.payload.findings as Payload[];
      expect(findings[0]!.severity).toBe("high");
      expect(findings.map((f) => f.finding).join(" | ")).toMatch(/review\(s\) overdue/);
      expect((r.payload.clauseLinks as Payload[]).some((l) => l.clause === "10.2")).toBe(true);
    });

    it("scoped views stay in scope", async () => {
      const r = await warehouse.analytics(tom, RK_ORG, { view: "register_health" });
      expect(JSON.stringify(r.payload)).not.toMatch(/RK-0(02|05|06|09|12|14|17)/);
      expect(JSON.stringify(r.payload)).not.toContain("INC-003");
    });
  });

  describe("tool wiring", () => {
    const ctx = {
      organizationId: RK_ORG,
      identity: priya,
      context: new NoOpAiContextAdapter(),
      registers: all,
    };

    it("swaps legacy register tools for the query layer", () => {
      const names = aliceChatTools(true, true).map((t) => t.function.name);
      expect(names).toContain("query_risks");
      expect(names).toContain("analytics_registers");
      expect(names).not.toContain("list_risks");
      expect(aliceChatTools(true, false).map((t) => t.function.name)).toContain("list_risks");
    });

    it("translates a legacy call to the same query", async () => {
      const r = await executeAliceTool("list_incidents", JSON.stringify({ priorityHigh: true }), ctx);
      const payload = JSON.parse(r.content);
      expect(payload.tool).toBe("query_incidents");
      expect(payload.via).toBe("list_incidents");
      expect(payload.records.every((x: Payload) => ["P1", "P2"].includes(x.priority))).toBe(true);
      expect(r.cards.length).toBeGreaterThan(0);
    });

    it("never shows the warehouse user's tool another unit", async () => {
      const r = await executeAliceTool(
        "query_incidents",
        JSON.stringify({ limit: 25 }),
        { ...ctx, identity: tom, registers: warehouse }
      );
      const payload = JSON.parse(r.content);
      expect(payload.records.every((x: Payload) => x.unit === "Warehouse")).toBe(true);
      expect(UNIT_WAREHOUSE).toBeTruthy();
    });
  });
});
