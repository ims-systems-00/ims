/**
 * L27 (release 4 Dec 2026): a classic tender answer marked accepted still
 * said "{{hsLead}}", and the response named another company.
 */
import { describe, expect, it } from "vitest";
import {
  accept,
  assertExportable,
  bidBlocks,
  canSubmit,
  companyMismatch,
  exportRows,
  fromRows,
  newQuestionnaire,
  unresolvedAnswers,
  DEFAULT_SETTINGS,
} from "../src/modules/tender/lib/tender-rules";
import type { TenderRulesModel } from "../src/modules/tender/types";

function model(facts: Record<string, string> = {}): TenderRulesModel {
  return {
    org: "Blue Manufacturing Ltd",
    settings: { ...DEFAULT_SETTINGS },
    facts: { company: "Blue Manufacturing Ltd", companyNumber: "08123456", ...facts },
    library: { answers: [], certificates: [], policies: [], services: [], cases: [], rates: [] },
    questionnaires: [],
    log: [],
  } as unknown as TenderRulesModel;
}

function questionnaire(M: TenderRulesModel, answers: string[]) {
  const rows = [["Ref", "Question", "Answer"], ...answers.map((a, i) => [String(i + 1), `Question number ${i + 1}?`, a])];
  return newQuestionnaire(M, { buyer: "City Council", title: "PQQ" }, fromRows(rows), "t");
}

describe("tender placeholders and company name (L27)", () => {
  it("fills known facts and lists what is still unfinished", () => {
    const M = model({ hsLead: "J. Patel" });
    const Q = questionnaire(M, ["Our lead is {{hsLead}}.", "Signed by {{director}}.", "[Confirm the figure] 12"]);
    expect(unresolvedAnswers(M, Q).map((u) => u.ref)).toEqual(["2", "3"]);
    expect(exportRows(Q, { facts: M.facts })[1]![4]).toBe("Our lead is J. Patel.");
    expect(() => assertExportable(M, Q)).toThrow(/Complete 2 answers before exporting: 2, 3/);
  });

  it("accept fills facts, and still refuses unfinished text", () => {
    const M = model({ hsLead: "J. Patel" });
    const Q = questionnaire(M, ["Our lead is {{hsLead}}.", "Our lead is {{nobody}}."]);
    expect(accept(M, Q.id, Q.questions[0]!.id).answer).toBe("Our lead is J. Patel.");
    expect(() => accept(M, Q.id, Q.questions[1]!.id)).toThrow(/brackets/);
  });

  it("an answer already marked accepted with a placeholder blocks submission", () => {
    const M = model();
    const Q = questionnaire(M, ["Our lead is {{hsLead}}."]);
    Q.questions[0]!.status = "approved";
    Q.submissionEmail = "bids@council.example";
    const result = canSubmit(M, Q);
    expect(result.ok).toBe(false);
    expect(result.errs.join(" ")).toMatch(/text to fill in \(1\)/);
  });

  it("flags another company's name or number, and uses the organisation on the cover", () => {
    const M = model({ company: "Northfield Engineering Ltd" });
    const Q = questionnaire(M, [
      "Northfield Engineering Ltd, company number 04871234.",
      "Blue Manufacturing Ltd has 80 staff.",
    ]);
    const issues = companyMismatch(M, Q);
    expect(issues.map((i) => i.ref)).toEqual(["facts", "1", "1"]);
    expect(issues[1]!.issue).toMatch(/Northfield Engineering Ltd/);
    expect(issues[2]!.issue).toMatch(/04871234/);
    const cover = bidBlocks(M, Q).find((b) => "p" in b && typeof b.p === "string" && b.p.includes("pleased to submit"));
    expect((cover as { p: string }).p.startsWith("Blue Manufacturing Ltd")).toBe(true);
  });
});

describe("fix-tender-placeholders repair (L27)", () => {
  it("fills known facts and moves unfinished accepted answers back to edited", async () => {
    const { repairQuestionnaire } = await import("../scripts/fix-tender-placeholders");
    const M = model({ hsLead: "J. Patel" });
    const Q = questionnaire(M, ["Lead: {{hsLead}}.", "Signed: {{director}}.", "Fine."]);
    Q.questions.forEach((q) => (q.status = "approved"));
    const result = repairQuestionnaire(Q, M.facts);
    expect(result).toEqual({ filled: 1, reset: 1 });
    expect(Q.questions.map((q) => q.status)).toEqual(["approved", "edited", "approved"]);
    expect(Q.questions[0]!.answer).toBe("Lead: J. Patel.");
    expect(Q.status).toBe("drafting");
  });
});
