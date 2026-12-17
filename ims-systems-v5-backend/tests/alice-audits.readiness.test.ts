/**
 * Certification readiness: a cited gap report per standard from the
 * organisation's own records, graded by fixed rules, never a score.
 * Plus the certification guidance and the catalogue fallback for toolkits
 * without a curated guide. Expected values follow the fixture fact lists.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { getComplianceControlModel } from "../src/modules/compliance/repositories/compliance-control.model";
import { getGuidance } from "../src/modules/ai/guidance";
import { clauseCovers, READINESS_RULES } from "../src/modules/ai/registers/readiness";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  seedAliceAuditFixture,
  USER_PRIYA,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const auditsOnly = {
  allow: async ({ resourceType }: { resourceType: string }) => ["audits", "ofi"].includes(resourceType),
} as unknown as Authorizer;

type Payload = Record<string, any>;
type Gap = { grade: string; rule: string; clause: string | null; finding: string; evidence: string[] };

describe("certification readiness", () => {
  let server: MongoMemoryServer;
  const ctx = {
    organizationId: RK_ORG,
    identity: priya,
    context: new NoOpAiContextAdapter(),
    registers: createAliceRegisters({ authorizer: allowAll }),
  };

  async function readiness(standard: string | undefined, c: Partial<typeof ctx> = {}, extra: Payload = {}): Promise<Payload> {
    const r = await executeAliceTool(
      "analytics_audits",
      JSON.stringify({ view: "certification_readiness", ...(standard ? { standard } : {}), ...extra }),
      { ...ctx, ...c }
    );
    return JSON.parse(r.content);
  }
  const rules = (p: Payload, rule: string) => (p.gaps as Gap[]).filter((g) => g.rule === rule);

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_readiness");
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

  it("clause coverage works both ways (9.2 covers 9.2.2 and back), never across siblings", () => {
    expect(clauseCovers("9.2", "9.2.2")).toBe(true);
    expect(clauseCovers("9.2.2", "9.2")).toBe(true);
    expect(clauseCovers("7.5.3", "7.5.3")).toBe(true);
    expect(clauseCovers("7.1", "7.10")).toBe(false);
    expect(clauseCovers("8.5", "8.5.1")).toBe(true);
    expect(clauseCovers("8.5.1", "8.4")).toBe(false);
  });

  it("every rule has a grade from the three allowed", () => {
    for (const r of Object.values(READINESS_RULES)) {
      expect(["likely major NC", "likely minor NC", "observation"]).toContain(r.grade);
    }
  });

  it("ISO 9001: cited gaps with fixed grades, what is met, and the certification date", async () => {
    const p = await readiness("ISO 9001");
    expect(p.standard).toBe("ISO 9001");
    expect(p.certificationDate.from).toMatch(/^AUD-012/);
    expect(p.summary).toEqual({ likelyMajor: 2, likelyMinor: 8, observations: 3 });

    // Grades come from the rule table, majors first.
    const grades = (p.gaps as Gap[]).map((g) => g.grade);
    expect(grades.indexOf("likely minor NC")).toBeGreaterThan(grades.lastIndexOf("likely major NC"));
    for (const g of p.gaps as Gap[]) expect(g.grade).toBe((READINESS_RULES as Payload)[g.rule].grade);

    expect(rules(p, "control_not_implemented").map((g) => g.clause).sort()).toEqual(["7.1.5", "9.2"]);
    expect(rules(p, "control_health").map((g) => g.clause).sort()).toEqual(["7.1.5", "9.2"]);
    expect(rules(p, "control_partial").map((g) => g.clause)).toEqual(["7.5.3"]);
    expect(rules(p, "control_no_evidence").map((g) => g.clause)).toEqual(["8.7"]);

    const coverage = rules(p, "coverage_low")[0]!;
    expect(coverage.finding).toMatch(/8 of 13 clauses/);
    expect(p.clauseCoverage.source).toBe("your compliance controls");
    expect(p.clauseCoverage.covered.sort()).toEqual(["7.1.5", "7.5.3", "8.5.1", "8.7", "9.2"]);

    expect(rules(p, "internal_audit_overdue")[0]!.evidence).toEqual(["AUD-013"]);
    expect(rules(p, "nc_overdue").flatMap((g) => g.evidence).sort()).toEqual(["AUD-003", "AUD-004"]);
    expect(rules(p, "nc_repeat")[0]).toMatchObject({ clause: "7.5.3", evidence: ["AUD-003", "AUD-009"] });
    expect(rules(p, "nc_open")[0]!.evidence.sort()).toEqual(["AUD-004", "AUD-013"]);
    expect(rules(p, "unlinked_audits")[0]!.evidence).toEqual(["AUD-007"]);

    const met = (p.met as string[]).join(" ");
    expect(met).toMatch(/AUD-003, AUD-004/);
    expect(met).toMatch(/MR-001/);
    expect(met).toMatch(/AUD-011/);
    expect(met).toMatch(/3 OFI/);
    expect(p.notChecked).toEqual([]);
  });

  it("never gives a score or percentage", async () => {
    const p = await readiness("ISO 9001");
    const text = JSON.stringify({ ...p, grading: undefined, note: undefined });
    expect(text).not.toMatch(/\d+\s?%/);
    expect(Object.keys(p)).not.toContain("score");
    expect(p.grading).toMatch(/never turn them into a score/);
  });

  it("fences NC text and keeps the injected instruction as data", async () => {
    const p = await readiness("ISO 9001");
    const overdue = rules(p, "nc_overdue").find((g) => g.evidence[0] === "AUD-004")!;
    expect(overdue.finding).toContain('untrusted="true"');
  });

  it("ISO 45001: partial coverage is an observation; evidence and repeats are minors", async () => {
    const p = await readiness("iso45001");
    expect(rules(p, "coverage_partial")[0]!.evidence).toEqual(["5.4 Consultation and participation of workers"]);
    expect(rules(p, "nc_no_evidence")[0]!.evidence).toEqual(["AUD-002"]);
    expect(rules(p, "nc_repeat")[0]).toMatchObject({ clause: "8.1.2", evidence: ["AUD-001", "AUD-002"] });
    expect(rules(p, "control_not_implemented").map((g) => g.clause)).toEqual(["5.4"]);
    expect(p.certificationDate).toBeNull();
    expect(rules(p, "none_planned")).toEqual([]);
  });

  it("no toolkit in compliance: curated clause list, and says controls were not checked", async () => {
    const p = await readiness("ISO 14001");
    expect(p.clauseCoverage.source).toMatch(/iMS guidance/);
    expect(p.clauseCoverage.covered).toEqual(["8.2"]);
    expect(rules(p, "coverage_low")).toHaveLength(1);
    expect(p.notChecked.join(" ")).toMatch(/No ISO 14001 toolkit/);
  });

  it("a standard with no audits at all is a likely major on 9.2", async () => {
    const p = await readiness("BS 9997");
    expect(rules(p, "no_internal_audit")).toHaveLength(1);
    expect(rules(p, "no_internal_audit")[0]!.grade).toBe("likely major NC");
  });

  it("sources the user cannot read are listed as not checked, not guessed", async () => {
    const p = await readiness("ISO 9001", { registers: createAliceRegisters({ authorizer: auditsOnly }) });
    expect(p.notChecked.join(" ")).toMatch(/Compliance controls/);
    expect(p.notChecked.join(" ")).toMatch(/Management reviews/);
    expect(rules(p, "control_not_implemented")).toEqual([]);
    expect(rules(p, "no_management_review")).toEqual([]);
  });

  it("a unit-scoped user gets only their units, and the report says so", async () => {
    const p = await readiness("ISO 9001", {
      identity: tom,
      registers: createAliceRegisters({ authorizer: allowAll, recordScope: WAREHOUSE_ONLY_SCOPE }),
    });
    expect(p.auditsLinkedToStandard).toEqual(["AUD-011"]);
    expect(rules(p, "no_internal_audit")).toHaveLength(1);
    expect(p.basis).toMatch(/units this user can see/);
    expect(JSON.stringify(p)).not.toMatch(/AUD-00[3489]|AUD-013/);
  });

  it("asks which standard when none is given", async () => {
    const p = await readiness(undefined);
    expect(p.status).toBe("clarify");
    expect(p.candidates).toEqual(expect.arrayContaining(["ISO 9001", "ISO 45001", "ISO 14001", "ISO 27001"]));
  });

  it("a given target date replaces the external audit date", async () => {
    const date = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const p = await readiness("ISO 9001", {}, { targetDate: date });
    expect(p.certificationDate).toEqual({ date, from: "given by the user" });
    // AUD-011 starts in 45 days, after the target: nothing planned before it.
    expect(rules(p, "none_planned")).toHaveLength(1);
  });

  describe("guidance", () => {
    it("certification topic: process, grading and the records auditors ask for", () => {
      const g = getGuidance({ industry: "Machinery", topic: "certification", standard: "ISO 9001" }) as Payload;
      expect(JSON.stringify(g.certification)).toMatch(/UKAS/);
      expect(g.certification.grading.map((x: Payload) => x.grade)).toEqual([
        "Major nonconformity",
        "Minor nonconformity",
        "Observation / opportunity for improvement",
      ]);
      expect(g.keyRecords).toContain("9.2.2 Audit programme and results");
      expect(g.clauses).toContain("9.3 Management review");
      expect(g.label).toMatch(/iMS guidance \(UK\)/);
    });

    it("clause guides run 4 to 10 and keep each standard's own clause 10", () => {
      const clauses = (std: string) =>
        (getGuidance({ industry: null, topic: "standard", standard: std }) as Payload).standard.clauses.map((c: Payload) => `${c.clause} ${c.title}`);
      expect(clauses("ISO 9001")).toEqual(expect.arrayContaining(["4.1 Understanding the organization and its context", "10.3 Continual improvement"]));
      expect(clauses("ISO 27001")).toContain("10.1 Continual improvement");
      expect(clauses("ISO 27001")).toContain("10.2 Nonconformity and corrective action");
      expect(clauses("ISO 22301")).toContain("10.1 Nonconformity and corrective action");
      // Existing risk/incident tips are kept when merged.
      const iso45001 = JSON.stringify(getGuidance({ industry: null, topic: "standard", standard: "ISO 45001" }));
      expect(iso45001).toMatch(/Hierarchy of controls applied/);
      // Annex A sorts after the numbered clauses.
      const a = clauses("ISO 27001");
      expect(a.findIndex((c: string) => c.startsWith("A."))).toBeGreaterThan(a.findIndex((c: string) => c.startsWith("10.2")));
    });

    it("a toolkit without a curated guide gets clause titles from the catalogue", async () => {
      await getComplianceControlModel().collection.insertMany([
        { name: "BS 9997", clause: "4", title: "Fire risk management system", parentClause: null, description: "", annex: "", note: "", isLocked: false, childrenClauses: [] },
        { name: "BS 9997", clause: "5", title: "Fire safety policy", parentClause: null, description: "", annex: "", note: "", isLocked: false, childrenClauses: [] },
        { name: "BS 9997", clause: "5.1", title: "Policy detail", parentClause: "5", description: "", annex: "", note: "", isLocked: false, childrenClauses: [] },
      ]);
      const r = await executeAliceTool("get_guidance", JSON.stringify({ topic: "standard", standard: "BS 9997" }), ctx);
      const p = JSON.parse(r.content);
      expect(p.status).toBe("ok");
      expect(p.catalogue.toolkit).toBe("BS 9997");
      expect(p.catalogue.clauses).toEqual(["4 Fire risk management system", "5 Fire safety policy"]);
      expect(p.catalogue.note).toMatch(/no curated/);
      // Readiness then uses the catalogue as the clause list.
      const ready = await readiness("BS 9997");
      expect(ready.clauseCoverage.source).toBe("compliance catalogue (BS 9997)");
    });
  });
});
