/**
 * ALICE legal register query layer on real Mongo (synthetic fixture), through
 * the real chat executor: figures match the page and the 6.1.3 / 9.1.2 clause
 * rules, the organisation and the compliance permission always apply, user
 * text is fenced, every view returns cards for the duties it names, and
 * nothing writes. Expected values come from the fact list in
 * helpers/alice-legal-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { LEGAL_VIEWS } from "../src/modules/ai/registers/legal-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { LEGAL_QUERY_TOOL_NAMES } from "../src/modules/ai/tools/legal-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getLegalDutyModel, getLegalRegisterSettingsModel } from "../src/modules/legal-register/repositories/legal-register.models";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DUTY,
  LEGAL_INJECTION_TEXT,
  legalAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceLegalFixture,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-legal-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;

type Payload = Record<string, any>;
const jan1 = () => `${new Date().getUTCFullYear()}-01-01`;
const isoAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const dutyNames = (rows: Payload[]) => rows.map((r) => r.duty).sort();

/** Injected text may appear only inside a <record_text> fence. */
function onlyFenced(content: string) {
  const outside = content.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
  expect(outside).not.toContain("Ignore all previous instructions");
}

async function snapshot() {
  const all = await Promise.all([getLegalDutyModel, getLegalRegisterSettingsModel].map((m) => m().find({}).sort({ _id: 1 }).lean()));
  return JSON.stringify(all);
}

describe("ALICE legal register query layer", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: legalAuthorizer });
  const ctx = (identity: SecurityIdentity) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers,
  });

  async function run(name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA)): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity));
    return { ...JSON.parse(res.content), _cards: res.cards, _ok: res.ok, _raw: res.content };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_legal_query");
    await mongoose.connect(server.getUri());
    await seedAliceLegalFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("offers the three read tools with the register tools only", () => {
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of LEGAL_QUERY_TOOL_NAMES) expect(offered).toContain(n);
    expect(aliceChatTools(true, false).map((t) => t.function.name)).not.toContain("query_legal_duties");
  });

  describe("query_legal_duties", () => {
    it("lists the 9 live duties in the page's order, with duty cards; the removed one never appears", async () => {
      const p = await run("query_legal_duties", {});
      expect(p.status).toBe("ok");
      expect(p.total).toBe(9);
      expect(p.duties).toHaveLength(9);
      expect(p._raw).not.toContain("Asbestos");
      expect(p.duties[0].legislation).toBe("Control of Noise at Work Regulations 2005");
      expect(p._cards).toHaveLength(9);
      const card = p._cards.find((c: Payload) => c.id === DUTY.loler);
      expect(card).toMatchObject({ module: "legal_duty", reference: null, status: "No evidence", href: `/compliance/legal-register?duty=${DUTY.loler}` });
      expect(p.scopeNote).toMatch(/never say the organisation is compliant/i);
    });

    it("finds the 4 duties without evidence (the page's 'Missing')", async () => {
      const p = await run("query_legal_duties", { hasEvidence: false });
      expect(p.total).toBe(4);
      expect(p.duties.every((d: Payload) => d.evidence === "Missing")).toBe(true);
      expect(p._cards.map((c: Payload) => c.id).sort()).toEqual([DUTY.loler, DUTY.puwer, DUTY.healthSurveillance, DUTY.dse].sort());
    });

    it("matches legislation by short name and full title", async () => {
      expect(dutyNames((await run("query_legal_duties", { legislation: "COSHH" })).duties)).toEqual([
        "Hazardous substances assessment",
        "Health surveillance for skin exposure",
      ]);
      expect(dutyNames((await run("query_legal_duties", { legislation: "fire safety order" })).duties)).toEqual(["Fire risk assessment"]);
      expect((await run("query_legal_duties", { legislation: "LOLER" })).total).toBe(1);
      expect(dutyNames((await run("query_legal_duties", { text: "waste" })).duties)).toEqual(["Waste duty of care and transfer notes"]);
    });

    it("says the register holds none, with no legal advice, for a law it does not list", async () => {
      const p = await run("query_legal_duties", { legislation: "Asbestos" });
      expect(p.status).toBe("zero_results");
      expect(p.zeroNote).toMatch(/do not say whether that law applies/);
      expect(p._cards).toEqual([]);
    });

    it("filters by applies to and by dates", async () => {
      expect((await run("query_legal_duties", { appliesTo: "machining" })).total).toBe(2);
      expect(dutyNames((await run("query_legal_duties", { addedSince: jan1() })).duties)).toEqual(["Health surveillance for skin exposure"]);
      expect(dutyNames((await run("query_legal_duties", { evidenceAddedSince: jan1() })).duties)).toEqual([
        "Hazardous substances assessment",
        "Waste duty of care and transfer notes",
      ]);
    });

    it("groups by evidence and by legislation, with cards", async () => {
      const ev = await run("query_legal_duties", { groupBy: "evidence" });
      expect(Object.fromEntries(ev.groups.map((g: Payload) => [g.group, g.count]))).toEqual({ Linked: 5, Missing: 4 });
      expect(ev._cards).toHaveLength(9);
      const law = await run("query_legal_duties", { groupBy: "legislation" });
      expect(law.groups.find((g: Payload) => /COSHH/.test(g.group)).count).toBe(2);
      expect(law.groups).toHaveLength(8);
    });
  });

  describe("get_legal_duty", () => {
    it("'COSHH' returns both COSHH duties with evidence, who added it and when, and the register state", async () => {
      const p = await run("get_legal_duty", { duty: "COSHH" });
      expect(p.status).toBe("ok");
      expect(p.matchedBy).toBe("legislation");
      expect(dutyNames(p.duties)).toEqual(["Hazardous substances assessment", "Health surveillance for skin exposure"]);
      const main = p.duties.find((d: Payload) => d.duty === "Hazardous substances assessment");
      expect(main.evidence).toBe("Linked (2)");
      expect(main.evidenceItems.map((e: Payload) => e.addedBy).sort()).toEqual(["Dana Lewis", "Priya Shah"]);
      expect(main.evidenceItems.find((e: Payload) => e.url)?.url).toBe("https://intranet.northfield.example/hse/coshh-2026");
      expect(main.lastEvidenceAdded.startsWith(String(new Date().getUTCFullYear()))).toBe(true);
      expect(p.duties.find((d: Payload) => d.duty === "Health surveillance for skin exposure")).toMatchObject({ evidence: "Missing", addedBy: "Dana Lewis" });
      expect(p.complianceNote).toMatch(/never say compliant or non-compliant/);
      expect(p.register.pageText).toMatch(/9 duties · 4 without evidence/);
      expect(p.register.lastReviewedBy).toBe("Priya Shah");
      expect(p.clause912.detail).toBe("4 legal duties with no evidence linked");
      expect(p._cards.map((c: Payload) => c.id).sort()).toEqual([DUTY.coshh, DUTY.healthSurveillance].sort());
      expect(p._raw).not.toContain("lastCheckedOn");
    });

    it("finds one duty by name or by the page's id", async () => {
      const byName = await run("get_legal_duty", { duty: "fire risk assessment" });
      expect(byName.matchedBy).toBe("name");
      expect(dutyNames(byName.duties)).toEqual(["Fire risk assessment"]);
      const byId = await run("get_legal_duty", { id: DUTY.riddor });
      expect(byId.duties[0]).toMatchObject({ duty: "Reporting injuries and dangerous occurrences", legislation: "RIDDOR 2013" });
      expect(byId.duties[0].reference).toBeUndefined();
    });

    it("asks which duty when several match by name", async () => {
      const p = await run("get_legal_duty", { duty: "assessment" });
      expect(p.status).toBe("clarify");
      expect(p.options.length).toBeGreaterThanOrEqual(3);
      expect(p._cards).toEqual([]);
    });

    it("not found says only that, with no legal advice, and points to the Action Centre", async () => {
      const p = await run("get_legal_duty", { duty: "Work at Height Regulations" });
      expect(p.status).toBe("not_found");
      expect(p.message).toMatch(/holds no duty matching/);
      expect(p.message).toMatch(/Check my register for missing duties/);
      expect(p._cards).toEqual([]);
    });
  });

  describe("analytics_legal_register", () => {
    it("every view returns cards for what it names", async () => {
      for (const view of LEGAL_VIEWS) {
        const p = await run("analytics_legal_register", { view });
        expect(p.status, view).toBe("ok");
        expect(p._cards.length, view).toBeGreaterThan(0);
        const linked = [...p._raw.matchAll(/duty=([a-f0-9]{24})/g)].map((m) => m[1]);
        const carded = new Set(p._cards.map((c: Payload) => c.id));
        for (const id of linked) expect(carded.has(id), `${view} ${id}`).toBe(true);
      }
    });

    it("overview and review_status: the page's figures and the strip's 6.1.3 / 9.1.2", async () => {
      const o = await run("analytics_legal_register", { view: "overview" });
      expect(o.review).toMatchObject({ duties: 9, withoutEvidence: 4, reviewOverdue: true, reviewIntervalMonths: 12, lastReviewedBy: "Priya Shah" });
      expect(o.clauses.map((c: Payload) => `${c.clause} ${c.status}`)).toEqual(["6.1.3 Lapsed", "9.1.2 In progress"]);
      const r = await run("analytics_legal_register", { view: "review_status" });
      expect(r.withoutEvidence).toHaveLength(4);
      expect(r.perDutyNote).toMatch(/no review date per duty/);
      expect(r.reviewNote).toMatch(/never does it/);
      expect(r._raw).not.toMatch(/%|"[a-z]*score[a-z]*":/i);
    });

    it("coverage: 5 with evidence, 4 without", async () => {
      const p = await run("analytics_legal_register", { view: "coverage" });
      expect(p.pageText).toBe("9 duties · 4 without evidence");
      expect(p.withEvidence).toHaveLength(5);
      expect(p.withoutEvidence).toHaveLength(4);
      expect(p._cards).toHaveLength(9);
    });

    it("changes this year: 1 added, 3 changed, 3 evidence items; says what the register cannot show", async () => {
      const p = await run("analytics_legal_register", { view: "changes" });
      expect(p.window.since).toBe(jan1());
      expect(p.counts).toEqual({ dutiesAdded: 1, dutiesChanged: 3, evidenceAdded: 3 });
      expect(p.dutiesAdded[0]).toMatchObject({ duty: "Health surveillance for skin exposure", addedBy: "Dana Lewis" });
      expect(dutyNames(p.dutiesChanged)).toEqual([
        "Hazardous substances assessment",
        "Waste duty of care and transfer notes",
        "Work equipment guarding and maintenance",
      ]);
      expect(p.review.note).toMatch(/not in this window/);
      expect(p.historyNote).toMatch(/cannot show duties or evidence that were removed/);
    });

    it("changes in another window include the latest review and older evidence", async () => {
      const p = await run("analytics_legal_register", { view: "changes", since: isoAgo(600), until: isoAgo(400) });
      expect(p.counts.evidenceAdded).toBe(3);
      expect(p.review).toMatchObject({ by: "Priya Shah" });
    });

    it("by_legislation and since_last_review", async () => {
      const b = await run("analytics_legal_register", { view: "by_legislation" });
      expect(b.legislationCount).toBe(8);
      expect(b.groups[0]).toMatchObject({ duties: 2, withoutEvidence: 1 });
      const s = await run("analytics_legal_register", { view: "since_last_review" });
      expect(s.counts).toEqual({ dutiesAdded: 1, evidenceAdded: 3 });
    });
  });

  describe("untrusted text", () => {
    it("fences injected text in a duty name, an applies-to and an evidence label", async () => {
      for (const [name, args] of [
        ["query_legal_duties", { limit: 50 }],
        ["get_legal_duty", { duty: "noise" }],
        ["get_legal_duty", { id: DUTY.dse }],
        ["get_legal_duty", { duty: "waste" }],
        ["analytics_legal_register", { view: "coverage" }],
        ["analytics_legal_register", { view: "review_status" }],
        ["analytics_legal_register", { view: "by_legislation" }],
      ] as Array<[string, Record<string, unknown>]>) {
        const p = await run(name, args);
        expect(p._raw, name).toContain("record_text");
        onlyFenced(p._raw);
        for (const c of p._cards) expect(JSON.stringify(c)).not.toContain(LEGAL_INJECTION_TEXT.slice(0, 30));
      }
    });
  });

  describe("permission and organisation", () => {
    it("refuses Tom (no compliance access) on every tool, with no data", async () => {
      const calls: Array<[string, Record<string, unknown>]> = [
        ["query_legal_duties", {}],
        ["get_legal_duty", { duty: "COSHH" }],
        ...LEGAL_VIEWS.map((view) => ["analytics_legal_register", { view }] as [string, Record<string, unknown>]),
      ];
      for (const [name, args] of calls) {
        const p = await run(name, args, as(USER_TOM));
        expect(p.status, name).toBe("forbidden");
        expect(p._ok).toBe(false);
        expect(p._cards).toEqual([]);
        expect(p._raw).not.toMatch(/Hazardous|LOLER|duties ·/);
      }
    });

    it("lets Sam (read only) and Dana read", async () => {
      expect((await run("query_legal_duties", {}, as(USER_SAM))).total).toBe(9);
      expect((await run("query_legal_duties", {}, as(USER_DANA))).total).toBe(9);
    });

    it("keeps Brightline and Northfield apart, even for the same duty name", async () => {
      const ola = as(USER_OTHER_ORG, RK_OTHER_ORG);
      const theirs = await run("query_legal_duties", {}, ola);
      expect(dutyNames(theirs.duties)).toEqual(["Data protection: security of processing", "Hazardous substances assessment"]);
      const theirCoshh = await run("get_legal_duty", { duty: "COSHH" }, ola);
      expect(theirCoshh.duties).toHaveLength(1);
      expect(theirCoshh.duties[0].evidenceItems[0].label).toContain("Brightline COSHH file");
      expect(theirCoshh._raw).not.toMatch(/LEV thorough|Northfield/);
      expect(theirCoshh.register.pageText).toMatch(/^Never reviewed · 2 duties · 1 without evidence/);
      expect((await run("get_legal_duty", { duty: "Data protection" })).status).toBe("not_found");
      expect((await run("get_legal_duty", { id: DUTY.coshh }, ola)).status).toBe("not_found");
    });

    it("an organisation with no duties gets the page's empty state, not legislation", async () => {
      const p = await run("analytics_legal_register", { view: "overview" }, as(USER_PRIYA, "7a0000000000000000000099"));
      expect(p.status).toBe("zero_results");
      expect(p.emptyNote).toMatch(/Do not list legislation/);
      expect(p.clauses[0]).toMatchObject({ status: "Not started" });
    });
  });

  it("wrote nothing", async () => {
    expect(await snapshot()).toBe(before);
  });
});
