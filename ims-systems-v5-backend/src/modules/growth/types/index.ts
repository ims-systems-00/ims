/**
 * ALICE Growth domain types.
 * Spec: docs/module-specifications/alice-growth.md
 */

export const GROWTH_RESOURCE = "growth" as const;

export const NOTICE_SOURCES = ["find-a-tender", "contracts-finder"] as const;
export type NoticeSourceId = (typeof NOTICE_SOURCES)[number];

export const SOURCE_NAMES: Record<NoticeSourceId, string> = {
  "find-a-tender": "Find a Tender",
  "contracts-finder": "Contracts Finder",
};

export type NoticeDocument = {
  title: string;
  url: string;
  format: string | null;
  /** Hosted by a government site we are allowed to download from. */
  downloadable: boolean;
};

/** A public notice, normalised from OCDS. Holds no personal contact data. */
export type Notice = {
  id: string;
  source: NoticeSourceId;
  ocid: string;
  releaseId: string;
  /** ISO timestamp of the release this row was built from. */
  releasedAt: string;
  title: string;
  buyer: string;
  description: string;
  reference: string;
  /** GBP excluding VAT, null when not published. */
  value: number | null;
  deadline: string | null;
  contractStart: string | null;
  cpv: Array<{ id: string; description: string }>;
  /** UK regions, see lib/regions. Empty: UK-wide or not stated. */
  regions: string[];
  /** Text of the selection criteria and lots, for requirement extraction. */
  criteriaText: string;
  noticeUrl: string;
  portalUrl: string;
  documents: NoticeDocument[];
  status: "open" | "closed";
  /** Same notice published on another source. */
  dedupeKey: string;
  contentHash: string;
  requirements: NoticeRequirement[] | null;
  requirementsHash: string | null;
};

export type NoticeUpdate =
  | { kind: "upsert"; notice: Omit<Notice, "id" | "requirements" | "requirementsHash"> }
  | { kind: "close"; source: NoticeSourceId; ocid: string; releasedAt: string };

export const REQUIREMENT_TYPES = [
  "certificate",
  "insurance",
  "accreditation",
  "competence",
  "experience",
  "turnover",
] as const;
export type RequirementType = (typeof REQUIREMENT_TYPES)[number];

export type NoticeRequirement = {
  type: RequirementType;
  /** "ISO 9001", "Public liability", "Constructionline"… */
  label: string;
  level: "mandatory" | "desirable";
  /** Cover in GBP, people, or turnover in GBP. */
  amount?: number;
  /** Accreditation level asked for, e.g. "Gold". */
  grade?: string;
  orEquivalent?: boolean;
  /** Text of the notice that states this. */
  quote: string;
};

export type ReasonState = "met" | "partial" | "missing" | "unknown";

export type FitReason = {
  state: ReasonState;
  level: "mandatory" | "desirable";
  text: string;
  quote: string;
  /** Record in iMS the reason rests on. */
  evidence: { label: string; href: string } | null;
};

export type FitResult = {
  version: string;
  /** null: too few requirements are known to give a number. */
  score: number | null;
  known: number;
  total: number;
  reasons: FitReason[];
};

export type MatchResult = {
  pass: boolean;
  /** 0–100 relevance used for ordering. Not a fit score. */
  relevance: number;
  reasons: string[];
  excludedBy: string | null;
};

export type GrowthSettings = {
  organizationId: string;
  enabled: boolean;
  cpv: string[];
  keywords: string[];
  regions: string[];
  minValue: number | null;
  maxValue: number | null;
  minDays: number;
  excludeKeywords: string[];
  /** Person-confirmed link from a phrase in notices to a training competency. */
  competences: Array<{ term: string; competencyKey: string }>;
  confirmedBy: string | null;
  confirmedAt: string | null;
};

export const PASS_REASONS = [
  "too-small",
  "too-large",
  "wrong-region",
  "not-our-work",
  "cannot-meet",
  "other",
] as const;
export type PassReason = (typeof PASS_REASONS)[number];

export type BidFileState = {
  url: string;
  name: string;
  state: "pending" | "added" | "failed";
  error?: string;
};

export type Opportunity = {
  id: string;
  organizationId: string;
  noticeId: string;
  status: "open" | "passed" | "bidding" | "closed";
  relevance: number;
  matchReasons: string[];
  fit: FitResult;
  why: string;
  whySource: "alice" | "template";
  whyHash: string;
  pass: { reason: PassReason; note: string; by: string; at: string } | null;
  deadlineChangedFrom: string | null;
  seenDeadline: string | null;
  bid: {
    questionnaireId: string | null;
    state: "importing" | "ready" | "needs-pack" | "failed";
    files: BidFileState[];
    drafted: number;
    questions: number;
    error: string | null;
  } | null;
  updatedAt: string;
};

export type FeedState = {
  source: NoticeSourceId;
  watermark: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  imported: number;
};

/** Live records a fit score is calculated from. */
export type EvidenceModel = {
  certificates: Array<{
    id: string;
    name: string;
    standard: string;
    kind: string;
    coverType: string;
    coverAmount: number | null;
    grade: string;
    expires: string | null;
  }>;
  cases: Array<{ id: string; text: string }>;
  /** People with a verified, in-date record per competency key. */
  competentPeople: (competencyKey: string, onDay: string) => number;
  competences: GrowthSettings["competences"];
};
