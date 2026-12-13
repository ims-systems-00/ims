import type { SecurityIdentity } from "../../security";
import type { NavSummaryId } from "./types";

export type NavFacts = {
  tender: {
    open: number;
    /** Due within 7 days, including dueNow. */
    dueSoon: number;
    /** Due today or past due. */
    dueNow: number;
    questions: number;
    ready: number;
    /** Tender v2 (N4): bids with every answer approved, not yet signed off. */
    awaitingSignoff?: number;
  };
  compliance: {
    standards: Array<{ name: string; sustained: number; total: number }>;
    /** Distinct clauses (one clause can belong to several standards). */
    lapsed: number;
    atRisk: number;
    inPlace: number;
  };
  documents: { withReviewDate: number; pastReview: number; reviewDueSoon: number };
  inventory: {
    active: number;
    withOverdue: number;
    overdueChecks: number;
    dueSoon: number;
    quarantined: number;
  };
  training: {
    required: number;
    inDate: number;
    expired: number;
    /** In date, but expiring within the lead time (subset of inDate). */
    dueSoon: number;
    /** Mandatory competences never achieved. */
    missing: number;
  };
  risks: {
    total: number;
    /** Open, not escalated: the risks page's "Open" card (R1). */
    open: number;
    escalated?: number;
    /** Open or escalated risks in the high band. */
    high: number;
    withReviewDate: number;
    pastReview: number;
  };
  incidents: {
    total: number;
    open: number;
    p1: number;
    escalated: number;
    notInvestigated: number;
  };
  audits: {
    completed: number;
    overdue: number;
    needsDate: number;
    upcoming: number;
    next: Date | null;
  };
  reviews: { overdue: number; needsDate: number; upcoming: number; next: Date | null };
  ofi: { total: number; open: number; unowned?: number; stale?: number };
  suppliers: {
    live: number;
    approved: number;
    docsExpired: number;
    docsSoon: number;
    docsMissing: number;
    evaluationsOverdue: number;
  };
  tasks: {
    /** Incomplete, due by the end of the 7th day (includes overdue). */
    dueThisWeek: number;
    /** Incomplete, due by the end of today (includes overdue). */
    dueNow: number;
    /** Incomplete, due before today. */
    overdue: number;
    todayDone: number;
    todayTotal: number;
  };
};

/** Each provider enforces its own module's permission and list scope. */
export type NavFactsProviders = {
  [K in NavSummaryId]: (identity: SecurityIdentity) => Promise<NavFacts[K]>;
};
