export type GrowthReason = {
  state: "met" | "partial" | "missing" | "unknown";
  level: "mandatory" | "desirable";
  text: string;
  quote: string;
  evidence: { label: string; href: string } | null;
};

export const PASS_REASONS = [
  ["not-our-work", "Not our work"],
  ["too-small", "Too small"],
  ["too-large", "Too large"],
  ["wrong-region", "Wrong region"],
  ["cannot-meet", "Cannot meet the requirements"],
  ["other", "Other"],
] as const;
export type PassReason = (typeof PASS_REASONS)[number][0];

export type GrowthBid = {
  questionnaireId: string | null;
  state: "importing" | "ready" | "needs-pack" | "failed";
  files: Array<{
    name: string;
    state: "pending" | "added" | "failed";
    error?: string;
    url?: string;
  }>;
  drafted: number;
  questions: number;
  error: string | null;
};

export type GrowthOpportunity = {
  id: string;
  status: "open" | "passed" | "bidding" | "closed";
  source: string;
  title: string;
  buyer: string;
  description: string;
  workType: string;
  value: number | null;
  deadline: string | null;
  deadlineChangedFrom: string | null;
  regions: string[];
  noticeUrl: string;
  portalUrl: string;
  downloadableFiles: number;
  relevance: number;
  matchReasons: string[];
  fit: {
    score: number | null;
    known: number;
    total: number;
    reasons: GrowthReason[];
  };
  why: string;
  whySource: "alice" | "template";
  pass: { reason: PassReason; note: string; by: string; at: string } | null;
  bid: GrowthBid | null;
};

export type GrowthProfile = {
  enabled: boolean;
  cpv: string[];
  keywords: string[];
  regions: string[];
  minValue: number | null;
  maxValue: number | null;
  minDays: number;
  excludeKeywords: string[];
  competences: Array<{ term: string; competencyKey: string }>;
};

export type GrowthSuggestion = {
  id: string;
  text: string;
  patch: Partial<Pick<GrowthProfile, "minValue" | "maxValue" | "cpv">>;
};

export type GrowthOverview = {
  canManage: boolean;
  enabled: boolean;
  feedEnabled: boolean;
  feeds: Array<{
    source: string;
    lastSuccessAt: string | null;
    readUpTo?: string | null;
    stale: boolean;
    failing: boolean;
  }>;
  scannedLastDay: number;
  kpis: {
    pipeline: number;
    inProgress: number;
    withoutValue: number;
    won: number;
    lost: number;
    winRate: number | null;
  };
  suggestions: GrowthSuggestion[];
  opportunities: GrowthOpportunity[];
};

export type GrowthSettingsResponse = {
  settings: GrowthProfile & { confirmedBy: string | null };
  suggestedKeywords: string[];
  competencies: Array<{ key: string; name: string }>;
  regions: Array<{ code: string; name: string }>;
};
