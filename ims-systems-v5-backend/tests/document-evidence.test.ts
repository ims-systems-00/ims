import { describe, expect, it } from "vitest";
import {
  buildAliceEvidencePrompt,
  classifyByRules,
  parseAliceEvidenceReply,
} from "../src/modules/document-management/lib/evidence-classify";
import { createDocumentEvidenceClassifierAdapter } from "../src/modules/document-management/adapters";
import type { EvidenceCandidate } from "../src/modules/document-management/types";
import {
  DOCUMENT_LIBRARY_SOURCE,
  aggregateDocumentEvidence,
  type EvidenceDocument,
} from "../src/modules/relyable/lib/collectors-aggregate";
import { compute, defaultScope } from "../src/modules/relyable/lib/relyable-rules";

const now = new Date("2026-12-03T12:00:00Z");

function candidate(name: string, path = "", repositoryName = "Policies"): EvidenceCandidate {
  return { id: name, name, path, repositoryName, purpose: "Document" };
}

function doc(overrides: Partial<EvidenceDocument> = {}): EvidenceDocument {
  return {
    id: "d1",
    name: "Health and Safety Policy.pdf",
    evidenceType: "policy.hs",
    reviewDate: new Date("2027-06-01T00:00:00Z"),
    ...overrides,
  };
}

describe("classifyByRules", () => {
  it.each([
    ["Health and Safety Policy 2026.docx", "policy.hs"],
    ["H&S Policy Statement.pdf", "policy.hs"],
    ["Fire Risk Assessment - Head Office.pdf", "fire.risk.assessment"],
    ["FRA Unit 4.pdf", "fire.risk.assessment"],
    ["Employers Liability Certificate 2026.pdf", "fin.insurance.el"],
    ["Public Liability Schedule.pdf", "fin.insurance.pl"],
    ["ISO 9001 Certificate.pdf", "cert.iso9001"],
    ["CHAS certificate.pdf", "cert.ssip"],
    ["Modern Slavery Statement.pdf", "supplier.modern-slavery"],
  ])("%s → %s", (name, type) => {
    expect(classifyByRules(candidate(name))?.type).toBe(type);
  });

  it("does not call every H&S procedure a policy", () => {
    expect(classifyByRules(candidate("Health and Safety Induction Form.docx"))).toBeNull();
    expect(classifyByRules(candidate("Fire drill log.xlsx"))).toBeNull();
  });

  it("falls back to the folder with lower confidence", () => {
    const hit = classifyByRules(candidate("Certificate 2026.pdf", "Insurance / Employers liability"));
    expect(hit).toMatchObject({ type: "fin.insurance.el", confidence: 0.4 });
  });
});

describe("ALICE reply parsing", () => {
  const asked = new Set(["a", "b"]);

  it("keeps only asked ids with allowed types, and clamps confidence", () => {
    const rows = parseAliceEvidenceReply(
      '```json\n{"items":[{"id":"a","type":"policy.hs","confidence":3,"reason":"H&S policy"},' +
        '{"id":"b","type":"made.up"},{"id":"zzz","type":"none"},{"id":"a","type":"none"}]}\n```',
      asked
    );
    expect(rows).toEqual([
      { id: "a", type: "policy.hs", confidence: 1, reason: "H&S policy" },
    ]);
  });

  it("returns nothing for junk", () => {
    expect(parseAliceEvidenceReply("sorry, I can't", asked)).toEqual([]);
  });

  it("prompt lists allowed types and sends names, not contents", () => {
    const prompt = buildAliceEvidencePrompt([candidate("FRA.pdf", "Fire", "Safety")]);
    expect(prompt).toContain("fire.risk.assessment");
    expect(prompt).toContain('"path":"Safety / Fire"');
  });
});

describe("ALICE classifier adapter", () => {
  it("returns null when ALICE is not configured, so rules take over", async () => {
    const adapter = createDocumentEvidenceClassifierAdapter(async () => {
      throw new Error("AI_NOT_CONFIGURED");
    });
    expect(await adapter.classify("org", [candidate("x.pdf")])).toBeNull();
  });

  it("batches and merges replies", async () => {
    const calls: string[] = [];
    const adapter = createDocumentEvidenceClassifierAdapter(async ({ prompt }) => {
      calls.push(prompt);
      const ids = [...prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
      return JSON.stringify({
        items: ids.map((id) => ({ id, type: "none", confidence: 0.9, reason: "form" })),
      });
    });
    const many = Array.from({ length: 85 }, (_, i) => candidate(`doc-${i}.pdf`));
    const rows = await adapter.classify("org", many);
    expect(calls).toHaveLength(3);
    expect(rows).toHaveLength(85);
  });
});

describe("aggregateDocumentEvidence", () => {
  it("emits one row per type under the document subject", () => {
    const rows = aggregateDocumentEvidence(
      [
        doc({ id: "old", reviewDate: new Date("2027-01-01T00:00:00Z") }),
        doc({ id: "new", reviewDate: new Date("2027-09-01T00:00:00Z") }),
        doc({ id: "fra", evidenceType: "fire.risk.assessment", reviewDate: null }),
        doc({ id: "no", evidenceType: "none" }),
      ],
      [],
      now
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.type === "policy.hs")).toMatchObject({
      status: "valid",
      source: DOCUMENT_LIBRARY_SOURCE,
      subject: { kind: "document", id: "policy.hs" },
      payload: { documentId: "new" },
    });
    expect(rows.find((r) => r.type === "fire.risk.assessment")?.status).toBe("valid");
  });

  it("an overdue review counts as partial, not expired", () => {
    const [row] = aggregateDocumentEvidence(
      [doc({ reviewDate: new Date("2026-01-01T00:00:00Z") })],
      [],
      now
    );
    expect(row).toMatchObject({ status: "partial", payload: { reviewOverdue: true } });
  });

  it("expires a type that is no longer held", () => {
    const rows = aggregateDocumentEvidence([], ["fin.insurance.el"], now);
    expect(rows).toMatchObject([{ type: "fin.insurance.el", status: "expired" }]);
  });

  it("typed documents raise the rating", () => {
    const scope = defaultScope();
    const score = (items: ReturnType<typeof aggregateDocumentEvidence>) =>
      compute({ scope, now, items: items.map((i) => ({ ...i })) }).score;
    const typed = aggregateDocumentEvidence(
      [
        doc(),
        doc({ id: "fra", evidenceType: "fire.risk.assessment" }),
        doc({ id: "el", evidenceType: "fin.insurance.el" }),
      ],
      [],
      now
    );
    expect(score(typed)).toBeGreaterThan(score([]));
  });
});
