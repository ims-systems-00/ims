/**
 * Relyable rating module — domain types (Standard v1.1).
 * Product requirements: frontend/src/assets/relyable-platform/SPECIFICATION.md
 */

export const RELYABLE_RESOURCE = "relyable" as const;

export const RELYABLE_ATTRS = [
  "employs",
  "sites",
  "premises",
  "contractor",
  "vehicles",
  "lifting",
  "food",
  "regulated",
  "data",
] as const;
export type RelyableAttr = (typeof RELYABLE_ATTRS)[number];

export const RELYABLE_FAMILIES = [
  "construction",
  "engineering",
  "transport",
  "facilities",
  "care",
  "food",
  "hospitality",
  "professional",
  "security",
  "education",
  "charity",
  "other",
] as const;
export type RelyableFamily = (typeof RELYABLE_FAMILIES)[number];

export const RELYABLE_SIZE_BANDS = [
  "1-10",
  "11-50",
  "51-250",
  "251+",
  "unknown",
] as const;
export type RelyableSizeBand = (typeof RELYABLE_SIZE_BANDS)[number];

export const RELYABLE_EVIDENCE_STATUSES = [
  "valid",
  "partial",
  "fail",
  "expired",
  "adverse",
  "clear",
] as const;
export type RelyableEvidenceStatus =
  (typeof RELYABLE_EVIDENCE_STATUSES)[number];

export const RELYABLE_APPLICABILITY_STATES = [
  "required",
  "expected",
  "optional",
  "na",
] as const;
export type RelyableApplicabilityState =
  (typeof RELYABLE_APPLICABILITY_STATES)[number];

export const RELYABLE_BANDS = ["A", "B", "C", "D", "E"] as const;
export type RelyableBand = (typeof RELYABLE_BANDS)[number];

export type RelyableAttrs = Record<RelyableAttr, 0 | 1>;

export type RelyableScope = {
  family: RelyableFamily;
  sizeBand: RelyableSizeBand;
  attrs: RelyableAttrs;
  confirmed: boolean;
  declarations: Array<{
    attr: RelyableAttr;
    contradicted: boolean;
    reason?: string;
  }>;
};

export type RelyableCapFacts = {
  accountsOverdue?: boolean;
  insolvency?: boolean;
  enforcement?: boolean;
  disqualifiedDirector?: boolean;
  riddorOpen?: boolean;
};

export type RelyableEvidenceSubject = {
  kind: string;
  id: string;
};

export type RelyableEvidenceItem = {
  id: string;
  organizationId: string;
  type: string;
  subject: RelyableEvidenceSubject | null;
  status: RelyableEvidenceStatus;
  observedAt: string;
  validUntil: string | null;
  payload: Record<string, unknown>;
  level: 0 | 1 | 2 | 3;
  source: string;
  disputed: boolean;
  prevHash: string | null;
  hash: string;
  at: string;
  createdAt: string;
  updatedAt: string;
};

export type EmitEvidenceInput = {
  type: string;
  subject?: RelyableEvidenceSubject | null;
  status: RelyableEvidenceStatus;
  observedAt: string;
  validUntil?: string | null;
  payload?: Record<string, unknown>;
  level: 0 | 1 | 2 | 3;
  source: string;
  disputed?: boolean;
};

export type RelyableCap = {
  limit: number | null;
  reason: string;
  /** Named items behind the limit, e.g. missing evidence labels. */
  items?: string[];
};

export type RelyableExplainRow = {
  type: string;
  domain: string;
  state: RelyableApplicabilityState;
  weight: number;
  score: number;
  level: number | null;
  count: number;
};

/** Module contribution as stored on a snapshot (no per-evidence items). */
export type RelyableSnapshotModule = Pick<
  RelyableModuleContribution,
  "id" | "name" | "points" | "max" | "share" | "gap"
>;

export type RelyableHistoryPoint = {
  day: string;
  score: number;
  band: RelyableBand;
  capped: boolean;
  capReasons: string[];
  modules: Array<{ id: string; name: string; points: number; max: number }>;
  contributionsEstimated: boolean;
};

export type RelyableHistory = {
  from: string;
  to: string;
  firstRecordedOn: string | null;
  /** Last point before `from`, so the line has a starting value. */
  baseline: RelyableHistoryPoint | null;
  points: RelyableHistoryPoint[];
};

/** A record that falls due, and how it changes a module aggregate. */
export type UpcomingLapse = {
  id: string;
  type: string;
  day: string;
  count: number;
  /** "lost": a held item lapses. "added": a new unmet item appears. */
  effect: "lost" | "added";
  title: string;
  /** Read access needed to see the title. */
  resource: string;
  href: string;
};

export type RelyableForecastPoint = RelyableHistoryPoint & {
  bandName: string;
  tier: number;
  verifiedRatio: number;
};

export type RelyableForecastEvent = {
  id: string;
  day: string;
  kind: "lapse" | "decay";
  type: string;
  title: string;
  resource: string | null;
  href: string | null;
  /** Points lost, by day. Sum up to a day for the impact on that day. */
  steps: Array<{ day: string; points: number }>;
};

export type RelyableForecast = {
  from: string;
  to: string;
  baseline: RelyableForecastPoint;
  points: RelyableForecastPoint[];
  events: RelyableForecastEvent[];
  /** Module records that could not be read; their lapses are missing. */
  unavailable: string[];
};

export type RelyableSnapshotAsOf = {
  asOf: string;
  recordedAt: string;
  score: number;
  raw: number;
  band: RelyableBand;
  bandName: string;
  tier: number;
  verifiedRatio: number;
  domains: Record<string, number | null>;
  caps: RelyableCap[];
  modules: RelyableSnapshotModule[];
  modelVersion: string;
  /** True when contributions were rebuilt using the current scope. */
  contributionsEstimated: boolean;
};

export type RelyableSnapshot = {
  id: string;
  organizationId: string;
  score: number;
  raw: number;
  band: RelyableBand;
  bandName: string;
  tier: number;
  verifiedRatio: number;
  domains: Record<string, number | null>;
  caps: RelyableCap[];
  explain: RelyableExplainRow[];
  modelVersion: string;
  computedAt: string;
  reason: string;
  scope: RelyableScope | null;
  modules: RelyableSnapshotModule[] | null;
  createdAt: string;
};

export type RelyableSettings = {
  id: string;
  organizationId: string;
  companyNumber: string | null;
  legalName: string | null;
  sic: string[];
  employees: number | null;
  scope: RelyableScope;
  facts: RelyableCapFacts;
  listedCertifications: string[];
  enabled: boolean;
  lastSyncedAt: string | null;
  updatedBy: string | null;
  updatedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

export type UpdateRelyableSettingsInput = {
  companyNumber?: string | null;
  legalName?: string | null;
  sic?: string[];
  employees?: number | null;
  facts?: RelyableCapFacts;
  listedCertifications?: string[];
  enabled?: boolean;
};

export type UpdateRelyableScopeInput = {
  family?: RelyableFamily;
  sizeBand?: RelyableSizeBand;
  attrs?: Partial<RelyableAttrs>;
  confirmed?: boolean;
};

export type RelyableScopeView = {
  scope: RelyableScope;
  /** What the organisation's records point to right now. */
  suggested: RelyableScope;
  basis: {
    family: "sic" | "industry" | "default";
    sizeBand: "people" | "filed-accounts" | "sign-up" | "unknown";
    industry: string | null;
    activePeople: number | null;
    premises: number | null;
    businessUnits: number | null;
  };
  /** Evidence items in scope under the current and suggested scope. */
  evidence: { required: number; expected: number };
  suggestedEvidence: { required: number; expected: number };
};

export type RelyableModuleContributionItem = {
  type: string;
  label: string;
  state: RelyableApplicabilityState;
  /** False when no iMS module records this yet: shown, never counted. */
  available: boolean;
  /** For aggregates: how many records meet the rule (live dashboard only). */
  progress?: { ok: number; total: number } | null;
  points: number;
  max: number;
  score: number | null;
  tier: number | null;
  count: number;
};

export type RelyableModuleContribution = {
  id: string;
  name: string;
  emits: string;
  points: number;
  max: number;
  share: number;
  gap: number;
  items: RelyableModuleContributionItem[];
};

export type RelyableRaiseItItem = {
  type: string;
  level: number;
  from: number;
  to: number;
  delta: number;
  afterCap: boolean;
  label: string;
  /** What the gain assumes, e.g. "if verified by the issuer or certification body". */
  assumption: string;
  /** Optional for this scope: only counts once added. */
  optional: boolean;
  /** Required, expected or optional under the current scope. */
  requirement: RelyableApplicabilityState;
  /** The cap this missing item holds the rating under, if any. */
  holdsCap: number | null;
  /** The cap that disappears once this item is in place (it is the last one holding it). */
  liftsCap: number | null;
  /** Nothing held, lapsed, or partly met. */
  state: RelyableRaiseState;
  /** The task, in plain words: "Upload your ISO 45001 certificate". */
  title: string;
  /** How to do it. */
  how: string;
  /** Why it counts for this organisation. */
  why: string;
  /** For aggregates: how many of how many are met. */
  progress: { ok: number; total: number } | null;
  /** For a document whose review is overdue. */
  documentId: string | null;
  action: RelyableRaiseAction;
  /** A document in the library that looks like this evidence (ALICE / rules). */
  match: RelyableRaiseMatch | null;
  /** Records behind a partial aggregate, when the caller may read them. */
  gap: { names: string[]; more: number } | null;
  /** In ALICE's plan: what this step adds after the steps before it; null otherwise. */
  planGain: number | null;
};

export type RelyableRaiseState = "missing" | "expired" | "partial";

export type RelyableRaiseAction =
  /** Open the certificate upload with this evidence type chosen. */
  | { kind: "certificate"; evidenceType: string; cta: string }
  | { kind: "link"; href: string; cta: string };

export type RelyableRaiseMatch = {
  documentId: string;
  repositoryId: string;
  name: string;
  confidence: number;
  reason: string;
  /** "alice" when ALICE proposed it, "rules" for a name match. */
  source: "alice" | "rules";
};

/** A record behind a partly met aggregate (a person, asset or supplier name). */
export type RelyableGapDetail = { type: string; names: string[] };

export type RelyableNextRisk = {
  type: string;
  in: number;
  what: "expired" | "expires" | "decays";
  validUntil?: string;
  halfLife?: number;
  label: string;
};

export type RelyableDashboard = {
  rating: number;
  band: RelyableBand;
  bandName: string;
  tier: number;
  verifiedRatio: number;
  domains: Record<string, number | null>;
  caps: RelyableCap[];
  scope: RelyableScope;
  listedCertifications: string[];
  modelVersion: string;
  computedAt: string;
  lastSyncedAt: string | null;
  weekDelta: number | null;
  weekDeltaReason: string | null;
  modules: RelyableModuleContribution[];
  raiseIt: RelyableRaiseItItem[];
  /** The band above the current rating; null at the top. */
  nextBand: { band: RelyableBand; name: string; min: number } | null;
  /**
   * ALICE's plan: the fewest steps (the first `steps` raise items) that reach
   * `nextBand`, tested together. `reaches` false: the best iMS can track.
   */
  plan: { steps: number; from: number; to: number; reaches: boolean } | null;
  nextRisks: RelyableNextRisk[];
  riskIndicators: { clear: number; total: number };
  chainValid: boolean;
};

export type RelyableSyncResult = {
  emitted: number;
  duplicates: number;
  dashboard: RelyableDashboard;
};

/** Rating around a certificate upload; null when the caller cannot read it. */
export type RelyableRefreshResult = {
  rating: {
    before: number;
    after: number;
    band: RelyableBand;
    bandName: string;
  } | null;
};
