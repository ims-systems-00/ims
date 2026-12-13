import { describe, expect, it } from "vitest";
import { mapRiskScores, transformRisk } from "../scripts/migrate-v4/transforms/wave2-3";
import type { MigrateContext } from "../scripts/migrate-v4/types";

// L13 / L24: V4 risks arrived as 1 x 1 with no review date and no decision
// owner. V4 nests scores per stage and names fields differently.
const OLD_USER = "aaaaaaaaaaaaaaaaaaaaaaaa";
const NEW_USER = "bbbbbbbbbbbbbbbbbbbbbbbb";
const ctx = { userIdRemap: new Map([[OLD_USER, NEW_USER]]) } as unknown as MigrateContext;

const v4Risk = {
  _id: "cccccccccccccccccccccccc",
  title: "Server room flood",
  type: "Premise",
  score: {
    likelihood: { initial: 4, current: 2 },
    consequence: { initial: 5, current: 3 },
    total: { initial: 20, current: 6 },
  },
  controlsAndMitigation: "Raised floor and leak sensors",
  acceptanceRational: "Residual risk is tolerable",
  accepted: { status: true, by: OLD_USER, on: new Date("2025-03-01") },
  created: { by: OLD_USER, on: new Date("2025-01-15T10:00:00Z") },
};

describe("V4 risk transform", () => {
  it("maps nested V4 scores to likelihood x consequence", () => {
    const out = transformRisk(v4Risk, "org-1", ctx);
    expect(out.initialScore).toEqual({ likelihood: 4, consequence: 5, total: 20 });
    expect(out.currentScore).toEqual({ likelihood: 2, consequence: 3, total: 6 });
  });

  it("carries the initial score forward when current was never set", () => {
    const { currentScore } = mapRiskScores({
      score: { likelihood: { initial: 3, current: 1 }, consequence: { initial: 4, current: 1 } },
    });
    expect(currentScore).toEqual({ likelihood: 3, consequence: 4, total: 12 });
  });

  it("keeps already-flat scores and clamps nonsense to 1", () => {
    expect(mapRiskScores({ initialScore: { likelihood: 2, impact: 5 } }).initialScore).toEqual({
      likelihood: 2,
      consequence: 5,
      total: 10,
    });
    expect(mapRiskScores({ score: { likelihood: { initial: 9 } } }).initialScore.likelihood).toBe(1);
  });

  it("sets a review date, maps V4 text fields and remaps the decision maker", () => {
    const out = transformRisk(v4Risk, "org-1", ctx) as Record<string, any>;
    expect(out.nextReviewDate).toEqual(new Date("2026-01-15T10:00:00Z"));
    expect(out.reviewIntervalMonths).toBe(12);
    expect(out.mitigationText).toBe("Raised floor and leak sensors");
    expect(out.acceptanceRationale).toBe("Residual risk is tolerable");
    expect(out.accepted).toEqual({ status: true, by: NEW_USER, on: new Date("2025-03-01") });
  });
});
