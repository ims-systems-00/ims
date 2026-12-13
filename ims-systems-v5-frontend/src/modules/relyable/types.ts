export type RelyableBand = "A" | "B" | "C" | "D" | "E";

export type RelyableCap = {
  limit: number | null;
  reason: string;
  /** Named items behind the limit, e.g. missing evidence labels. */
  items?: string[];
};

export type RelyableScope = {
  family: string;
  sizeBand: string;
  attrs: Record<string, 0 | 1>;
  confirmed: boolean;
  declarations: Array<{
    attr: string;
    contradicted: boolean;
    reason?: string;
  }>;
};

export type RelyableScopeView = {
  scope: RelyableScope;
  suggested: RelyableScope;
  basis: {
    family: "sic" | "industry" | "default";
    sizeBand: "people" | "filed-accounts" | "sign-up" | "unknown";
    industry: string | null;
    activePeople: number | null;
    premises: number | null;
    businessUnits: number | null;
  };
  evidence: { required: number; expected: number };
  suggestedEvidence: { required: number; expected: number };
};

export type UpdateRelyableScopeInput = {
  family?: string;
  sizeBand?: string;
  attrs?: Partial<Record<string, 0 | 1>>;
  confirmed?: boolean;
};

export type RelyableModuleContributionItem = {
  type: string;
  label: string;
  state: "required" | "expected" | "optional" | "na";
  /** False when no iMS module records this yet: shown, never counted. */
  available: boolean;
  /** For aggregates: how many records meet the rule. */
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
  /** Live dashboard only: what the row is made of. */
  items?: RelyableModuleContributionItem[];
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
  requirement: "required" | "expected" | "optional" | "na";
  /** The cap this missing item holds the rating under, if any. */
  holdsCap: number | null;
  /** The cap that disappears once this item is in place. */
  liftsCap: number | null;
  state: RelyableRaiseState;
  /** The task in plain words: "Upload your ISO 45001 certificate". */
  title: string;
  how: string;
  why: string;
  progress: { ok: number; total: number } | null;
  documentId: string | null;
  action: RelyableRaiseAction;
  /** A library document that looks like this evidence. */
  match: RelyableRaiseMatch | null;
  /** Records behind a partly met aggregate. */
  gap: { names: string[]; more: number } | null;
  /** In ALICE's plan: what this step adds after the ones before it. */
  planGain: number | null;
};

export type RelyableRaiseState = "missing" | "expired" | "partial";

export type RelyableRaiseAction =
  | { kind: "certificate"; evidenceType: string; cta: string }
  | { kind: "link"; href: string; cta: string };

export type RelyableRaiseMatch = {
  documentId: string;
  repositoryId: string;
  name: string;
  confidence: number;
  reason: string;
  source: "alice" | "rules";
};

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
  /** The first `steps` raise items reach `nextBand` together (or get closest). */
  plan: { steps: number; from: number; to: number; reaches: boolean } | null;
  nextRisks: RelyableNextRisk[];
  riskIndicators: { clear: number; total: number };
  chainValid: boolean;
};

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
  baseline: RelyableHistoryPoint | null;
  points: RelyableHistoryPoint[];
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
  href: string | null;
  /** Points lost, by day. */
  steps: Array<{ day: string; points: number }>;
};

/** Rating on each coming day if nothing changes. */
export type RelyableForecast = {
  from: string;
  to: string;
  baseline: RelyableForecastPoint;
  points: RelyableForecastPoint[];
  events: RelyableForecastEvent[];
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
  modules: Array<Omit<RelyableModuleContribution, "emits">>;
  modelVersion: string;
  contributionsEstimated: boolean;
};

export type RelyableSyncResult = {
  emitted: number;
  duplicates: number;
  dashboard: RelyableDashboard;
};

/** Rating around a certificate upload; null when the user cannot read it. */
export type RelyableRefreshResult = {
  rating: {
    before: number;
    after: number;
    band: RelyableBand;
    bandName: string;
  } | null;
};
