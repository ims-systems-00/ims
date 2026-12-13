/**
 * The Growth Engine port must give the same answers as the tested handover
 * engine (ims-os-kit/growth). expected-from-handover.json was produced by the
 * original JavaScript modules on the same sample data.
 */
import { describe, expect, it } from "vitest";
import biz from "./fixtures/growth-engine/business-sample.json";
import bid from "./fixtures/growth-engine/bid-sample.json";
import expected from "./fixtures/growth-engine/expected-from-handover.json";
import * as V from "../src/modules/growth/engine/value";
import * as C from "../src/modules/growth/engine/citations";
import * as R from "../src/modules/growth/engine/review";
import * as D from "../src/modules/growth/engine/trust-documents";
import * as W from "../src/modules/growth/engine/contracts";

const json = (x: unknown) => JSON.parse(JSON.stringify(x));

describe("Growth Engine matches the handover engine", () => {
  const now = new Date(biz.now);
  const inp = { financials: biz.financials as never, evidence: biz.evidence, score: biz.score, now, applies: biz.applies };

  it("business value: range, profile, diligence, revenue quality", () => {
    const a = V.assess(inp);
    expect(json({ range: a.range, profile: a.profile, dd: { r: a.dd.readiness, c: a.dd.counts, f: a.dd.findings.map((f) => f.key + ":" + f.deal) }, q: { ...a.quality, years: undefined } })).toEqual(expected.value);
    expect(json(V.levers(inp).map((l) => [l.key, l.label, l.move, l.valueMove]))).toEqual(expected.levers);
  });

  const bnow = new Date(bid.now);
  const dates = { deadline: bid.tender.deadline, contractStart: bid.tender.contractStart, now: bnow };
  const answers = bid.tender.answers as Record<string, { text: string; sources?: string[] }>;
  const cites = Object.fromEntries(Object.entries(answers).filter(([, x]) => x.text).map(([ref, x]) => [ref, C.cite(x, bid.records as C.EvidenceRecord[], dates)]));

  it("citations and the evidence appendix", () => {
    expect(json(Object.fromEntries(Object.entries(cites).map(([k, c]) => [k, { i: c.issues.map((i) => i.kind), cov: c.coverage }])))).toEqual(expected.cites);
    expect(C.appendix(Object.entries(cites).map(([ref, cite]) => ({ ref, cite }))).map((r) => [r.label, r.status, r.answers.join(",")])).toEqual(expected.appendix);
  });

  it("bid review model", () => {
    const m = R.reviewModel({ ...(bid.tender as unknown as R.ReviewBid), signoff: null }, { cites, now: bnow });
    expect({ p: m.progress, s: m.items.map((i) => i.ref + ":" + i.status + ":" + i.why), h: m.contentHash, b: m.blockers.length }).toEqual(expected.review);
  });

  it("trust centre and won work", () => {
    const docs = [
      { id: "a", type: "publicLiability", amount: 1e7, validTo: "2027-06-30", fileId: "f" },
      { id: "b", type: "iso9001", issuer: "BSI", validTo: "2026-12-20", fileId: "f" },
      { id: "c", type: "healthSafetyPolicy", reviewedAt: "2025-01-01", fileId: "f" },
    ];
    expect(json({ r: D.readiness(docs, now), e: D.toEvidence(docs, now), s: ["CE plus.pdf", "Aviva PL 2026.pdf", "random.pdf"].map((n) => D.suggestType(n).key) })).toEqual(expected.trust);
    expect(json(W.wonSummary((bid.contracts as W.WonContract[]).map((c) => ({ ...c })), { now: bnow }))).toEqual(expected.won);
    expect(json(W.suggestRequirements("Must hold ISO 9001 and ISO 45001, CHAS, and 10m public liability; Cyber Essentials Plus desirable"))).toEqual(expected.suggest);
  });
});
