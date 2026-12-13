/** Growth Engine API shapes (backend: modules/growth/engine and services). */

export type TrustGroup = "insurance" | "certification" | "policy" | "company" | "capability";

export type TrustType = {
  key: string;
  label: string;
  group: TrustGroup;
  expires: boolean;
  amount: boolean;
  pack: "core" | "recommended" | null;
  share: boolean;
  issuer?: boolean;
  review?: number;
  hint?: string;
};

export type TrustStatus = "valid" | "expiring" | "expired" | "review-due" | "review-soon" | "archived";

export type FileMeta = { Name: string; Key: string; Bucket: string; Size?: number };

export type TrustDocument = {
  id: string;
  type: string;
  label: string;
  group: TrustGroup | null;
  fileName: string | null;
  fileMeta: FileMeta | null;
  issuer: string | null;
  amount: number | null;
  scope: string | null;
  validFrom: string | null;
  validTo: string | null;
  reviewedAt: string | null;
  uploadedAt: string;
  uploadedBy: string;
  verifiedAt: string | null;
  status: TrustStatus;
  daysLeft: number | null;
};

export type TrustSettings = {
  slug: string | null;
  enabled: boolean;
  share: Record<string, boolean>;
  downloads: Record<string, boolean>;
  requestAccess: boolean;
  showRating: boolean;
};

export type Readiness = {
  score: number;
  have: string[];
  missing: Array<{ key: string; label: string; pack: string; hint: string | null }>;
  attention: Array<{ key: string; label: string; status: TrustStatus; docId: string }>;
};

export type TrustOverview = {
  readiness: Readiness;
  documents: TrustDocument[];
  settings: TrustSettings;
  types: TrustType[];
  groups: Record<TrustGroup, string>;
};

export type TrustActivity = {
  viewers: Array<{ ref: string; kind: "trust" | "proof" | "investor"; views: number; last: string }>;
  total: number;
  requests: Array<{ id: string; name: string; email: string; company: string; types: string[]; message: string; status: "open" | "sent" | "declined"; createdAt?: string }>;
};

export type TrustDocumentInput = {
  type: string;
  fileName?: string | null;
  fileMeta?: FileMeta | null;
  issuer?: string | null;
  amount?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  reviewedAt?: string | null;
  share?: boolean;
};

export type PublicTrustItem = {
  type: string;
  label: string;
  group: string;
  issuer: string | null;
  validTo: string | null;
  cover: string | null;
  verified: boolean;
  status: "valid" | "renewal due";
};
export type PublicTrustPage = {
  name: string;
  slug: string;
  rating: number | null;
  updatedAt: string;
  items: PublicTrustItem[];
  requestAccess: boolean;
};

/* ------------------------------------------------------------------ Won work */

export type HowWon = "tender" | "framework" | "direct" | "renewal" | "questionnaire" | "private";

export type WonContract = {
  id: string;
  buyer: string;
  title: string;
  how: HowWon;
  source: "tender" | "manual";
  start: string;
  end: string;
  wonOn: string;
  totalValue: number;
  annualValue: number;
  requires: string[];
  otherRequirements: string[];
  tenderId: string | null;
};

export type WonOverview = {
  summary: {
    thisYear: { count: number; totalValue: number; viaIMS: number; added: number };
    live: { count: number; annualValue: number };
    wonIt: Array<{ key: string; label: string; contracts: number; totalValue: number; annualValue: number }>;
    renewals: Array<{ id: string; buyer: string; title: string; end: string; annualValue: number; daysLeft: number }>;
  };
  contracts: WonContract[];
  how: Record<HowWon, string>;
  bids: { total: number; won: number; lost: number; inPlay: number; inPlayValue: number; winRate: number | null };
  open: Array<{ id: string; buyer: string; title: string; due: string | null; value: number | null; total: number; approved: number; needs: number; pct: number }>;
  questionnaires: { answeredThisYear: number; waiting: number };
  unregistered: Array<{ id: string; buyer: string; title: string; value: number | null; date: string | null }>;
};

export type ContractInput = {
  buyer: string;
  title: string;
  how: HowWon;
  start: string;
  end: string;
  totalValue: string;
  requires: string[];
  otherRequirements: string[];
};

/* ------------------------------------------------------------ Business value */

export type Factor = { key: string; label: string; value: string; effect: number; note: string };
export type DdStatus = "ready" | "self" | "stale" | "gap" | "issue";

export type ValueRange =
  | { ready: false; message: string; position: number }
  | { ready: true; ebitda: number; multiple: { low: number; high: number; source: string }; low: number; high: number; indicative: number; impliedMultiple: number; position: number };

export type Assessment = {
  quality: {
    ttm: number;
    ebitda: number | null;
    margin: number | null;
    growthPct: number | null;
    years: Array<{ year: string; revenue: number; ebitda: number | null }>;
    recurringPct: number;
    contractedPct: number;
    backlog: { m12: number; m24: number; m36: number; total: number };
    topCustomer: { name: string; pct: number } | null;
    depends: Array<{ key: string; label: string; annualValue: number; contracts: string[] }>;
    atRisk: Array<{ key: string; label: string; annualValue: number; why: string }>;
    atRiskValue: number;
    fromGrowthEngine: { contracts: number; annualValue: number };
  };
  dd: {
    readiness: number;
    areas: Array<{ key: string; label: string; readiness: number }>;
    findings: Array<{ key: string; area: string; label: string; status: DdStatus; deal: string; treatment: string; fixIn: string }>;
    dataroom: Array<{ folder: string; items: Array<{ ref: string; key: string; label: string; status: DdStatus; record: { id: string; label: string; module?: string } | null }> }>;
    counts: { items: number; ready: number; open: number };
  };
  profile: { level: "Low" | "Moderate" | "Elevated"; position: number; factors: Factor[] };
  range: ValueRange;
};

export type LeverFix = { kind: "upload"; type: string } | { kind: "figures" } | { kind: "link"; href: string; label: string };
export type Lever = { kind: "finding" | "dependency"; key: string; label: string; removes: string; fixIn: string; move: number; valueMove: number | null; protects: number; fix?: LeverFix };
export type ComplianceScore = { value: number; band: string; tier: number | null } | null;

export type Financials = {
  years: Array<{ year: string; revenue: number; ebitda: number | null }>;
  customers: Array<{ name: string; revenue: number; recurring?: boolean; aggregate?: boolean; count?: number }>;
  multiple: { low: number; high: number; source: string } | null;
  applies: string[];
  /** Month the financial year ends (1-12). */
  yearEndMonth?: number;
};

export type ValueOverview = {
  assessment: Assessment;
  levers: Lever[];
  financials: Financials;
  optionalKeys: string[];
  deal: Record<string, string>;
  model: string;
  disclaimer: string;
  hasFigures: boolean;
  /** Live iMS score, when the organisation has one. */
  score?: ComplianceScore;
  /** Where the saved figures came from: imported unchanged from accounts, or typed in. */
  source?: "manual" | "xero" | "quickbooks";
  yearEndMonth?: number;
};

export type AccountingProvider = "xero" | "quickbooks";
export type AccountingStatus = Record<AccountingProvider, { available: boolean; connected: boolean; name: string | null; connectedAt: string | null }>;
export type AccountingImport = { provider: AccountingProvider; name: string; years: Array<{ year: string; revenue: number; ebitda: number | null }> };

export type GrowthFeatures = { files: boolean; proofLinks: boolean; email: boolean; alerts: boolean; inbound: boolean; xero: boolean; quickbooks: boolean; score: boolean; feed?: boolean };
export type GrowthSetup = {
  canManage: boolean;
  features: GrowthFeatures;
  items: Array<{ key: string; label: string; ok: boolean; detail: string; webhookUrl?: string }>;
  accounting: AccountingStatus;
};
export type GrowthInbox = { enabled: false; address: null } | { enabled: true; address: string; received: number };

export type ValueShare = {
  id: string;
  recipient: string;
  financials: boolean;
  range: boolean;
  expiresAt: string;
  revokedAt: string | null;
  views: number;
  lastViewedAt: string | null;
  active: boolean;
  path?: string;
};

export type InvestorView = {
  organisation: string;
  disclaimer: string;
  compliance: { band: string; value: number; tier: number | null } | null;
  risk: { level: "Low" | "Moderate" | "Elevated"; factors: Array<{ key: string; label: string; value: string; direction: "supports" | "weighs on" | "neutral" }> };
  diligence: { readiness: number; ready: number; items: number };
  dataroom: Array<{ folder: string; items: Array<{ ref: string; label: string; status: DdStatus; proof: string | null }> }>;
  revenue: { ttm: number; growthPct: number | null; margin: number | null; recurringPct: number; contractedPct: number } | null;
  range: { low: number; high: number; multiple: { low: number; high: number } } | null;
  recipient?: string;
  expiresAt?: string;
};

/* --------------------------------------------------------------- Bid review */

export type Citation = {
  n: number;
  id: string;
  label: string;
  missing?: boolean;
  module?: string;
  issuer?: string | null;
  validTo?: string | null;
  verified?: boolean;
  usable: boolean;
  level: string;
  note: string;
  href?: string | null;
  proof?: string | null;
};

export type ReviewStatus = "approved" | "draft" | "edited" | "needs-you" | "n/a";
export type LimitState = { state: "none" } | { state: "ok" | "near" | "over"; used: number; max: number; kind: string };

export type ReviewItem = {
  ref: string;
  section: { key: string; title: string };
  question: string;
  type: string;
  weight: number | null;
  mandatory: boolean;
  text: string;
  words: number;
  limit: LimitState;
  status: ReviewStatus;
  why: string;
  approvedBy: string | null;
  citations: Citation[];
  issues: Array<{ kind: string; message: string }>;
  engine: string | null;
};

export type ReviewModel = {
  tenderId: string;
  title: string;
  buyer: string;
  deadline: string | null;
  daysLeft: number | null;
  sections: Array<{ key: string; title: string; items: ReviewItem[]; approved: number; total: number; needsYou: number }>;
  items: ReviewItem[];
  progress: { total: number; approved: number; needsYou: number; toReview: number; words: number };
  blockers: Array<{ ref: string | null; kind: string; message: string }>;
  canSignOff: boolean;
  signoff: { by: string; at: string; contentHash: string; valid: boolean } | null;
  contentHash: string;
  status: "signed-off" | "in-review" | "ready-to-sign";
};

export type BidRequirement = { ref: string; text: string; level: "mandatory" | "desirable"; status: "comply" | "partial" | "no" | "unassessed"; evidence: Array<{ kind: string; id: string; label?: string }>; note: string };

export type ReviewPayload = {
  bid: {
    id: string;
    kind: string;
    buyer: string;
    title: string;
    reference: string;
    due: string | null;
    status: string;
    outcome: { result: string; date: string } | null;
    contractValue: number | null;
    portalUrl: string;
    documents: number;
    requirements: BidRequirement[];
  };
  model: ReviewModel;
  appendix: Array<{ key: number; id: string; label: string; module?: string; status: string; verified: string; proof?: string | null; answers: string[] }>;
  coverage: { claims: number; cited: number; pct: number; sources: number };
  approved?: string[];
  skipped?: string[];
};

export type BidSummary = {
  id: string;
  buyer: string;
  title: string;
  due: string | null;
  status: string;
  outcome: { result: string; date: string } | null;
  contractValue: number | null;
  progress: ReviewModel["progress"];
  signedOff: boolean;
  requirements: { total: number; met: number; failing: number; unassessed: number };
  verdict: "bid" | "review" | "no-bid-risk";
};

export type SourceView = {
  record: { id: string; label: string; module?: string; issuer?: string | null; validTo?: string | null; reviewDate?: string | null; verified?: boolean; verifiedBy?: string | null; href?: string | null; kind?: string };
  used: string[];
  proof: string | null;
  buyerSees: { label?: string; issuer?: string | null; validTo?: string | null; status: string; verified?: boolean; unchangedSinceBid?: boolean };
};

/** Split counts are optional so an older server still renders. */
export type GrowthNav = {
  won: { totalValue: number; count: number; renewingSoon?: number };
  tenders: {
    open: number;
    /** Due today or late. */
    dueNow?: number;
    /** Due in the next 7 days (not today). */
    dueSoon?: number;
    next: { buyer: string; due: string } | null;
  };
  questionnaires: { waiting: number; dueNow?: number; dueSoon?: number };
  trust: {
    score: number;
    attention: number;
    /** Expired or past review. */
    late?: number;
    /** Expiring or review due soon. */
    soon?: number;
    /** Core pack documents not uploaded. */
    missingCore?: number;
  };
};

/* ------------------------------------------------------- Compliance Passport */

export type PassportVisibility = "public" | "shared" | "off";
export type PassportSection = "rating" | "compliance" | "certifications" | "insurance" | "policies" | "entries";
export type PassportLevel = "public" | "shared" | "owner";

export type PassportStamp = {
  id: string;
  kind: "certification" | "insurance" | "policy";
  type: string;
  label: string;
  state: "valid" | "renewing" | "lapsed";
  validTo: string | null;
  reviewBy: string | null;
  issuer: string | null;
  cover: string | null;
  checked: "register" | "insurer" | "module" | "checked" | "document";
  checkedLabel: string;
  daysLeft: number | null;
  sourceId?: string;
};

export type PassportEntry = { id: string; type: string; date: string; head: string; title: string; note: string | null; sourceId?: string };

export type PassportView = {
  version: string;
  issuedAt: string;
  identity: { name: string; passportNo: string; slug: string | null; companyNumber: string | null; sector: string | null; issuer: string };
  /** Absent when hidden from this viewer; null when there is no rating yet. */
  rating?: { value: number; band: string; label: string | null; tier: number | null; tierLabel: string | null } | null;
  compliance?: Array<{ standard: string; auditReady: number }>;
  certifications?: PassportStamp[];
  insurance?: PassportStamp[];
  policies?: PassportStamp[];
  entries?: PassportEntry[];
  summary: { stamps: number; valid: number; renewing: number; lapsed: number; nextRenewal: { label: string; validTo: string; daysLeft: number | null } | null };
  contentHash: string;
  mrz: [string, string];
  level: PassportLevel;
  hidden: PassportSection[];
  sharedOnly: PassportSection[];
};

export type PassportSettings = {
  enabled: boolean;
  slug: string | null;
  sections: Record<string, PassportVisibility>;
  entryTypes: Record<string, boolean>;
  showCompanyNumber: boolean;
  maxEntries: number;
};

export type PassportAudience = "buyer" | "partner" | "investor" | "insurer" | "certifier";

export type PassportShare = {
  id: string;
  name: string;
  audience: PassportAudience;
  audienceLabel: string;
  expiresAt: string;
  views: number;
  createdBy: string;
  createdAt: string | null;
  state: "active" | "expired" | "withdrawn";
  url: string | null;
};

export type PassportRequest = {
  id: string;
  name: string;
  email: string;
  company: string;
  audience: PassportAudience;
  message: string;
  status: "open" | "sent" | "declined";
  createdAt?: string;
};

export type PassportOwner = {
  settings: PassportSettings;
  sections: Record<string, { label: string; default: PassportVisibility; fixed: boolean }>;
  entryTypes: Record<string, { label: string; default: boolean }>;
  audiences: Record<PassportAudience, string>;
  /** Private links and signed copies need PROOF_LINK_SECRET on the server. */
  linksOn: boolean;
  url: string | null;
  badgeUrl: string | null;
  views: Record<PassportLevel, PassportView>;
  shares: PassportShare[];
  requests: PassportRequest[];
  activity: {
    total: number;
    visitors: number;
    counts: { public: number; shared: number; verify: number };
    weeks: number[];
    who: Array<{ name: string; audience: string | null; kind: "public" | "shared" | "verify"; views: number; last: string }>;
  };
};

export type PassportVerdict =
  | { genuine: false; message: string }
  | { genuine: true; current: boolean; passportNo: string; name: string; slug: string | null; issuedAt: string; ratingThen: string | null; ratingNow: string | null; message: string };
