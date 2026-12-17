/**
 * Live ISO compliance — types.
 *
 * Clause health is computed continuously from module data (training,
 * inventory, audits, risks, incidents, management reviews, legal register)
 * and layered on top of the organisation's existing ISO toolkit clauses
 * (Compliance `ControlStatus`). Prototype: frontend/src/assets/ims-os-live-compliance 1.html
 */

/**
 * Live health is a view over Compliance: authorised as the Compliance
 * resource (read to view, update to snooze). One-click commands are
 * additionally authorised by the owning module's own service.
 */
export const LIVE_COMPLIANCE_RESOURCE = "compliance" as const;

/** ISO standards the live engine evaluates (subset of compliance toolkits). */
export const LIVE_STANDARDS = ["ISO 9001", "ISO 14001", "ISO 45001"] as const;
export type LiveStandard = (typeof LIVE_STANDARDS)[number];

export function isLiveStandard(value: string): value is LiveStandard {
  return (LIVE_STANDARDS as readonly string[]).includes(value);
}

/**
 * not    Not started  — nothing recorded yet / not tracked
 * prog   In progress  — partially in place (e.g. evidence missing)
 * impl   Implemented  — manually marked implemented, not live-monitored
 * sus    Sustained    — in place and in date
 * risk   At risk      — something falls due soon
 * lapsed Lapsed       — overdue / failed; would be a finding today
 */
export const CLAUSE_HEALTH_STATUSES = [
  "not",
  "prog",
  "impl",
  "sus",
  "risk",
  "lapsed",
] as const;
export type ClauseHealthStatus = (typeof CLAUSE_HEALTH_STATUSES)[number];

export const CLAUSE_HEALTH_LABELS: Record<ClauseHealthStatus, string> = {
  not: "Not started",
  prog: "In progress",
  impl: "Implemented",
  sus: "Sustained",
  risk: "At risk",
  lapsed: "Lapsed",
};

/** Modules that own clause rules (also the advice `module` key). */
export const LIVE_MODULES = [
  "compliance",
  "inventory",
  "audits",
  "training",
  "risks",
  "incidents",
  "reviews",
  "documents",
  "suppliers",
  "certificates",
  "ofi",
  "tender",
  "tasks",
] as const;
export type LiveModule = (typeof LIVE_MODULES)[number];

export function isLiveModule(value: string): value is LiveModule {
  return (LIVE_MODULES as readonly string[]).includes(value);
}

export const LIVE_MODULE_NAMES: Record<LiveModule, string> = {
  compliance: "Compliance",
  inventory: "Inventory",
  audits: "Audits",
  training: "Training",
  risks: "Risks",
  incidents: "Incidents",
  reviews: "Management reviews",
  documents: "Documents",
  suppliers: "Suppliers",
  certificates: "Certificates",
  ofi: "Improvements (OFI)",
  tender: "Tender",
  tasks: "Tasks",
};

export type ClauseEvaluation = {
  status: ClauseHealthStatus;
  /** Plain-English live evidence, e.g. "Sam Patel: CSCS expires 29 Nov 2026". */
  detail: string;
  /** ISO date (YYYY-MM-DD) the clause next falls due, when date-driven. */
  due?: string | null;
};

/* ------------------------------------------------------------------ */
/* Snapshot — normalised module data the pure rules read.              */
/* `tracked: false` means the module (or required fields) is not       */
/* available for this organisation yet → rule reports "Not tracked".   */
/* ------------------------------------------------------------------ */

export type TrainingGapState = "none" | "grace" | "over" | "soon";

export type TrainingSnapshot = {
  tracked: boolean;
  peopleCount: number;
  /** False until at least one role and one competency exist. */
  setUp: boolean;
  /** Mandatory requirements that are missing / expired / expiring. */
  gaps: Array<{
    personId: string;
    personName: string;
    competencyId: string;
    competencyName: string;
    state: TrainingGapState;
    /** Expiry date (ISO) when known. */
    next: string | null;
    /** A planned session already includes this person for this competency. */
    booked: boolean;
    /** Date of the earliest such planned session (L4). */
    bookedFor?: string | null;
  }>;
  /** Roles that have people assigned but no required competencies. */
  rolesWithoutRequirements: Array<{ id: string; name: string }>;
  /** Policy acknowledgement competencies (evidence: Acknowledgement). */
  acknowledgements: Array<{
    competencyId: string;
    competencyName: string;
    acknowledged: number;
    required: number;
  }>;
  /** R2: entered results that nobody else has verified yet. */
  awaitingVerification?: number;
  /** Training Courses: people who used every attempt on a course without passing. */
  needsSupport?: number;
  /**
   * Training Courses: "mandatory assessments passed with a score". Only when a
   * mandatory course has a scored assessment. `unscored` counts in-date
   * records with no score or one below the pass mark (missing and expired are
   * already in `gaps`).
   */
  assessments?: {
    need: number;
    met: number;
    /** % met, rounded. */
    value: number;
    unscored: number;
    examples: Array<{ personName: string; competencyName: string; why: "no-score" | "below-pass-mark" }>;
  };
};

export type InventoryCheckSnapshot = {
  assetId: string;
  tag: string;
  name: string;
  category: string;
  /** Measuring & test equipment (ISO 9001 7.1.5) vs operational equipment (8.1). */
  measuring: boolean;
  stage: string;
  checkName: string;
  basis: string;
  nextDue: string | null;
  lastResult: string | null;
};

export type InventorySnapshot = {
  tracked: boolean;
  assetCount: number;
  checks: InventoryCheckSnapshot[];
};

export type AuditFindingSnapshot = {
  id: string;
  auditId: string;
  reference: string;
  text: string;
  clause: string | null;
  dueDate: string | null;
  open: boolean;
  hasEvidence: boolean;
};

export type AuditsSnapshot = {
  tracked: boolean;
  auditCount: number;
  /** Most recent completed internal audit (fallback when no programme). */
  lastCompletedOn: string | null;
  /** Current audit programme cycle (Phase 1 extension; null when not set up). */
  programme: {
    cycleEnd: string | null;
    /** Clause ids in scope per standard. */
    inScope: Partial<Record<LiveStandard, string[]>>;
  } | null;
  /** Clauses covered by a completed audit in the current cycle, per standard. */
  audited: Partial<Record<LiveStandard, string[]>>;
  /** Clauses covered by a scheduled (not completed) audit, per standard. */
  planned: Partial<Record<LiveStandard, string[]>>;
  /** Findings with clause/due/status — empty until audits store them. */
  findings: AuditFindingSnapshot[];
  findingsTracked: boolean;
  /**
   * Internal audits booked for a date and not completed yet, earliest first
   * (L1: booking an audit must change "Internal audit overdue").
   */
  booked?: AuditBookingSnapshot[];
};

export type AuditBookingSnapshot = { id: string; reference: string; date: string };

export type RisksSnapshot = {
  tracked: boolean;
  reviewTracked: boolean;
  items: Array<{
    id: string;
    reference: string;
    title: string;
    nextReviewDate: string | null;
    area: string | null;
    score: number;
  }>;
  /** Areas whose near-miss pattern has been reviewed (risk updated since). */
  reviewedPatternAreas: string[];
};

export type IncidentsSnapshot = {
  tracked: boolean;
  /** incidentType / occurredOn / area / investigation fields are available. */
  detailTracked: boolean;
  items: Array<{
    id: string;
    reference: string;
    title: string;
    type: string | null;
    occurredOn: string;
    area: string | null;
    investigation: "not_started" | "in_progress" | "done";
    /** Investigation start date (YYYY-MM-DD), when recorded. */
    investigationStartedOn?: string | null;
    /** P1–P4 when recorded (L23: old P1s reach the brief). */
    priority?: string | null;
    resolved?: boolean;
    ownerId?: string | null;
  }>;
};

/** Open improvement opportunities (L31, clause 10.3). */
/** Tender v2 (N4): open bids, for deadline and sign-off items in the brief. */
export type TendersSnapshot = {
  tracked: boolean;
  items: Array<{
    id: string;
    buyer: string;
    title: string;
    /** YYYY-MM-DD, when known. */
    due: string | null;
    /** Answers still blank or needing input. */
    blank: number;
    /** Every answer approved. */
    allApproved: boolean;
    signedOff: boolean;
    /** Mandatory requirements marked "cannot comply" (Action Centre v2). */
    cannotComply?: number;
    /** Library certificates that expire before this bid's deadline. */
    certificatesExpiring?: Array<{ id: string; entityId?: string; name: string; expires: string }>;
  }>;
};

/** Open tasks past their due date (Action Centre v2). */
export type TasksSnapshot = {
  tracked: boolean;
  items: Array<{
    id: string;
    reference: string;
    name: string;
    /** YYYY-MM-DD. */
    due: string;
    assigneeIds: string[];
    /** Module that raised the task (e.g. "audits"), when known. */
    sourceModule: string | null;
  }>;
};

export type OfiSnapshot = {
  tracked: boolean;
  items: Array<{
    id: string;
    reference: string;
    title: string;
    ownerId: string | null;
    /** Last change (YYYY-MM-DD). */
    lastUpdated: string | null;
  }>;
};

export type ReviewsSnapshot = {
  tracked: boolean;
  /** Most recent completed management review date. */
  lastHeld: string | null;
  intervalMonths: number | null;
  /** Next scheduled (not completed) review. */
  scheduled: { id: string; date: string } | null;
  /**
   * Scheduled reviews whose date has passed without being held, earliest
   * first (L22: 35 of these showed as clause 9.3 "Sustained").
   */
  overdue?: Array<{ id: string; title: string; date: string }>;
  inputsTracked: boolean;
  inputs: Array<{ key: string; label: string; ready: boolean }>;
  actions: Array<{ id: string; title: string; due: string | null; open: boolean }>;
};

export type ObjectivesSnapshot = {
  tracked: boolean;
  count: number;
};

export type LegalSnapshot = {
  tracked: boolean;
  lastReviewedOn: string | null;
  reviewIntervalMonths: number;
  duties: Array<{ id: string; name: string; hasEvidence: boolean }>;
};

export type DocumentsSnapshot = {
  tracked: boolean;
  /** Published documents that have a review date. */
  items: Array<{
    id: string;
    repositoryId: string;
    name: string;
    purpose: string;
    reviewDate: string;
    ownerUserIds: string[];
  }>;
};

export type SupplierIssueKind =
  | "expired"
  | "soon"
  | "missing"
  | "eval"
  | "evalsoon"
  /** Last evaluation scored below 3.0 (ASL collectIssues). */
  | "score"
  /** Requirements to the supplier not recorded (ISO 9001 8.4.3). */
  | "reqs";

export type SuppliersSnapshot = {
  tracked: boolean;
  items: Array<{
    id: string;
    name: string;
    approved: boolean;
    issues: Array<{
      kind: SupplierIssueKind;
      text: string;
      /** Document type (certificate) or null for evaluation issues. */
      docType: string | null;
      docId: string | null;
      due: string | null;
    }>;
  }>;
};

/** The organisation's own certificates (ISO, insurance, accreditations). */
export type CertificatesSnapshot = {
  tracked: boolean;
  items: Array<{
    id: string;
    /** Library API id (tender certificates are addressed by entityId). */
    entityId?: string;
    name: string;
    standard: string | null;
    expires: string | null;
  }>;
};

/** Toolkit clauses marked Implemented with no evidence attached or linked. */
export type EvidenceSnapshot = {
  tracked: boolean;
  missing: Array<{ id: string; standard: LiveStandard; clause: string; title: string }>;
};

export type ComplianceSnapshot = {
  /** Evaluation date (YYYY-MM-DD, UTC). */
  today: string;
  standards: LiveStandard[];
  training: TrainingSnapshot;
  inventory: InventorySnapshot;
  audits: AuditsSnapshot;
  risks: RisksSnapshot;
  incidents: IncidentsSnapshot;
  reviews: ReviewsSnapshot;
  objectives: ObjectivesSnapshot;
  legal: LegalSnapshot;
  documents: DocumentsSnapshot;
  suppliers: SuppliersSnapshot;
  certificates: CertificatesSnapshot;
  evidence: EvidenceSnapshot;
  /** Optional so older stored/test snapshots stay valid. */
  ofi?: OfiSnapshot;
  /** Tender v2 (N4) only: open bids. Optional so older snapshots stay valid. */
  tenders?: TendersSnapshot;
  /** Overdue tasks (Action Centre v2). Optional so older snapshots stay valid. */
  tasks?: TasksSnapshot;
};

/* ------------------------------------------------------------------ */
/* Advice                                                              */
/* ------------------------------------------------------------------ */

export const ADVICE_SEVERITIES = ["high", "med", "low"] as const;
export type AdviceSeverity = (typeof ADVICE_SEVERITIES)[number];

/**
 * navigate — open a module screen (deep link) where the user completes the work.
 * execute  — one-click server command (POST /advice/:id/action).
 */
export type AdviceAction =
  | { type: "navigate"; label: string; href: string }
  | { type: "execute"; label: string; command: string; ref: string | null };

/* ------------------------------------------------------------------ */
/* Action Centre v2: guided fixes                                      */
/* ------------------------------------------------------------------ */

/**
 * How the Action Centre helps the user fix an item inside the popup. The
 * frontend has one guided fixer per kind; "handoff" (and any kind it does
 * not know yet) opens the module screen prefilled and watches for the fix.
 */
export const FIX_KINDS = [
  "risk.review",
  "incident.investigate",
  "legal.review",
  "legal.evidence",
  "document.review",
  "training.book",
  "training.result",
  "training.verify",
  "inventory.check",
  "inventory.quarantine",
  "certificate.renew",
  "evidence.add",
  "objective.create",
  "audit.finding.close",
  "audit.schedule",
  "review.schedule",
  "review.reschedule",
  "supplier.request",
  "supplier.upload",
  "supplier.evaluate",
  "ofi.assign",
  "task.complete",
  "tender.requirements",
  "alice.approve",
  "handoff",
] as const;
export type FixKind = (typeof FIX_KINDS)[number];

export type FixParamValue = string | number | boolean | null | string[];

export type AdviceFix = {
  kind: FixKind;
  /** Ids and prefill values the guided fixer needs (no id parsing). */
  params: Record<string, FixParamValue>;
};

/**
 * What is at stake if the item is ignored; decides the wording and weight.
 * certification: an auditor would raise a nonconformity against a clause.
 * bid: a tender deadline or a certificate a bid depends on.
 */
export const IMPACT_STAKES = [
  "certification",
  "bid",
  "legal",
  "safety",
  "supplier",
  "housekeeping",
] as const;
export type ImpactStake = (typeof IMPACT_STAKES)[number];

export type ReadinessEffect = {
  standard: LiveStandard;
  /** gain: the clause should turn compliant; protect: it stops it lapsing. */
  effect: "gain" | "protect";
  clauses: number;
  /** Share of the standard's monitored clauses, one decimal. */
  percent: number;
};

export type AdviceImpact = {
  stake: ImpactStake;
  /** Why it matters, in one sentence. */
  headline: string;
  /** What happens if nobody acts. */
  ifIgnored: string;
  readiness: ReadinessEffect[];
};

export type AdviceItem = {
  /** Deterministic id so snooze/dedupe survive recalculation. */
  id: string;
  module: LiveModule;
  clause: string;
  standards: LiveStandard[];
  severity: AdviceSeverity;
  due: string | null;
  title: string;
  why: string;
  action: AdviceAction;
  /** Optional ALICE offer (Phase 3). */
  offer?: { task: string; label: string; ref?: string | null };
  /** Record-level owners (e.g. document owners) — drives "my actions". */
  ownerUserIds?: string[];
  /** Action Centre v2: the guided fix (missing = handoff). */
  fix?: AdviceFix;
};

/* ------------------------------------------------------------------ */
/* Action centre (Phase 2.5)                                           */
/* ------------------------------------------------------------------ */

/** now: overdue or failing · week: due within 7 days · later: the rest. */
export const ACTION_BUCKETS = ["now", "week", "later"] as const;
export type ActionBucket = (typeof ACTION_BUCKETS)[number];

export type ActionCentreItem = AdviceItem & { bucket: ActionBucket };

export type ReadinessRow = {
  standard: LiveStandard;
  percentage: number;
  atRisk: number;
  lapsed: number;
  worst: ClauseHealthStatus;
  /** Clauses compliant today, and all monitored clauses (v2). */
  compliant: number;
  total: number;
};

export type ActionCentreResponse = {
  evaluatedAt: string | null;
  /** "mine": owned by me (record or clause) + unowned items for admins. */
  scope: "mine" | "all";
  counts: Record<ActionBucket, number> & { total: number };
  /** Audit readiness per standard ("compliant today"). */
  readiness: ReadinessRow[];
  items: ActionCentreItem[];
};

/** Clause health for the item's clause, per standard (impact "before"). */
export type IssueClause = {
  standard: LiveStandard;
  clause: string;
  title: string;
  status: ClauseHealthStatus;
};

/** One of the top issues: ranked, explained and with a guided fix. */
export type TopIssue = ActionCentreItem & {
  fix: AdviceFix;
  priority: number;
  impact: AdviceImpact;
  /** Other open items of the same kind (rolled up, not shown). */
  similar: number;
  clauses: IssueClause[];
};

export type TopIssuesResponse = {
  evaluatedAt: string | null;
  scope: "mine" | "all";
  readiness: ReadinessRow[];
  counts: Record<ActionBucket, number> & { total: number };
  top: TopIssue[];
};

/** After a guided fix: what really changed. */
export type VerifyFixResponse = {
  evaluatedAt: string;
  /** resolved: the item is gone · progressed: still open but changed · unchanged. */
  outcome: "resolved" | "progressed" | "unchanged";
  /** The item as it is now (null when resolved). */
  item: AdviceItem | null;
  readiness: ReadinessRow[];
  /** Current health of the clause that was fixed, per standard. */
  clauses: IssueClause[];
  /** The new most important issue for this user, if any. */
  next: TopIssue | null;
  remaining: number;
};

/* ------------------------------------------------------------------ */
/* API DTOs                                                            */
/* ------------------------------------------------------------------ */

export type StoredClauseHealth = {
  status: ClauseHealthStatus;
  detail: string;
  due: string | null;
  ruleId: string | null;
  evaluatedAt: Date;
};

export type LiveClause = {
  /** ControlStatus id. */
  id: string;
  standard: LiveStandard;
  clause: string;
  title: string;
  module: LiveModule | null;
  /** True when a live rule drives the status (false = manual toolkit state). */
  live: boolean;
  status: ClauseHealthStatus;
  detail: string;
  due: string | null;
  evaluatedAt: string | null;
};

export type StandardHealth = {
  standard: LiveStandard;
  total: number;
  sustained: number;
  implemented: number;
  atRisk: number;
  lapsed: number;
  inProgress: number;
  notStarted: number;
  /** (sustained + implemented + atRisk) / total — "compliant today". */
  percentage: number;
  worst: ClauseHealthStatus;
};

export type LiveHealthResponse = {
  evaluatedAt: string | null;
  standards: StandardHealth[];
  clauses: LiveClause[];
};

export type ModuleHealthResponse = {
  module: LiveModule;
  name: string;
  percentage: number;
  worst: ClauseHealthStatus;
  clauses: LiveClause[];
};

export type LiveActivity = {
  id: string;
  source: string;
  text: string;
  at: string;
};
