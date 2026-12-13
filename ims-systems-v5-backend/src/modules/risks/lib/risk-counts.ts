/**
 * One definition of the risk numbers (R1, release 4 Dec 2026).
 *
 * The sidebar said "N open" counting open + escalated risks, while the risks
 * page's "Open" card counted open only, so the two disagreed whenever a risk
 * was escalated. Both now come from here:
 *
 *   open        not mitigated, accepted or escalated (the page's "Open" card)
 *   escalated   escalated, not yet mitigated or accepted
 *   unresolved  open + escalated: still needs work
 *   high        unresolved risks scoring in the high band
 *   reviews     dated and overdue reviews among unresolved risks
 */
import { deriveDisplayStatus, riskScoreBand, type RiskDisplayStatus } from "../types";

export type RiskCountInput = {
  mitigated: { status: boolean };
  accepted: { status: boolean };
  escalated: { status: boolean };
  scoreTotal: number;
  nextReviewDate?: Date | null;
};

export type RiskCounts = {
  total: number;
  open: number;
  escalated: number;
  mitigated: number;
  accepted: number;
  unresolved: number;
  high: number;
  withReviewDate: number;
  pastReview: number;
};

export function riskCounts(rows: RiskCountInput[], today: Date = new Date()): RiskCounts {
  const counts: RiskCounts = {
    total: rows.length,
    open: 0,
    escalated: 0,
    mitigated: 0,
    accepted: 0,
    unresolved: 0,
    high: 0,
    withReviewDate: 0,
    pastReview: 0,
  };
  for (const row of rows) {
    const status: RiskDisplayStatus = deriveDisplayStatus(row);
    if (status === "Mitigated") counts.mitigated += 1;
    else if (status === "Accepted") counts.accepted += 1;
    else if (status === "Escalated") counts.escalated += 1;
    else counts.open += 1;
    if (status !== "Open" && status !== "Escalated") continue;
    counts.unresolved += 1;
    if (riskScoreBand(row.scoreTotal) === "high") counts.high += 1;
    if (row.nextReviewDate) {
      counts.withReviewDate += 1;
      if (row.nextReviewDate < today) counts.pastReview += 1;
    }
  }
  return counts;
}
