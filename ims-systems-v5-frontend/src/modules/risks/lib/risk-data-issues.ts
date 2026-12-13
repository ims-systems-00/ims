import type { RiskStats } from "../types";

/**
 * Plain-English register problems (L13 / L24, kit riskDataIssues): a heat
 * map of 1 x 1 scores means nothing, and decisions need a who and a when.
 */
export function riskDataIssues(stats: RiskStats | undefined): string[] {
  const issues = stats?.dataIssues;
  if (!stats || !issues || !stats.total) return [];
  const out: string[] = [];
  if (issues.unscored / stats.total > 0.8) {
    out.push(
      `${issues.unscored} of ${stats.total} risks are scored 1 x 1. Score likelihood and consequence, or the heat map means nothing.`
    );
  }
  if (issues.noReview) {
    out.push(`${issues.noReview} ${issues.noReview === 1 ? "risk has" : "risks have"} no next review date.`);
  }
  if (issues.noDecider) {
    out.push(
      `${issues.noDecider} ${issues.noDecider === 1 ? "risk was" : "risks were"} accepted, mitigated or escalated with no record of who or when.`
    );
  }
  return out;
}
