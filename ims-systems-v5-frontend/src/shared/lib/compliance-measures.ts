/**
 * L14 (release 4 Dec 2026: "two percentages for ISO 9001"). The product has
 * two different measures and keeps both, but each always carries its own
 * name and explanation so they are never read as the same number.
 */
export const COMPLIANCE_MEASURES = {
  /** Live compliance (backend live-compliance/lib/health.ts). */
  auditReady: {
    label: "Audit-ready (live)",
    hint:
      "Share of clauses whose records (audits, reviews, training, risks, documents) are in place today. Checked automatically and updated as records change.",
  },
  /** Compliance toolkit (backend compliance/lib/compliance-algorithms.ts). */
  selfAssessed: {
    label: "Self-assessed controls",
    hint:
      "Share of the controls selected in the toolkit that your team has marked implemented. Set by hand, not checked against records.",
  },
} as const;

export type ComplianceMeasure = keyof typeof COMPLIANCE_MEASURES;
