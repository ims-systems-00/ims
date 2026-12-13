/**
 * Relyable Standard v1.1 — pure scope, score, and module contribution rules.
 * Ported from the prototype (product rules only; no storage/IO).
 */
import type {
  RelyableApplicabilityState,
  RelyableAttrs,
  RelyableAttr,
  RelyableBand,
  RelyableCap,
  RelyableCapFacts,
  RelyableEvidenceStatus,
  RelyableExplainRow,
  RelyableFamily,
  RelyableModuleContribution,
  RelyableNextRisk,
  RelyableRaiseItItem,
  RelyableScope,
  RelyableSizeBand,
} from "../types";
import { RELYABLE_ATTRS } from "../types";
import { isActionable } from "./raise-guide";

export const MODEL_VERSION = "2026.12";

export const BANDS: Array<[RelyableBand, number, string]> = [
  ["A", 850, "Assured"],
  ["B", 700, "Strong"],
  ["C", 550, "Developing"],
  ["D", 400, "At risk"],
  ["E", 0, "Unverified"],
];

const VF: Record<number, number> = { 3: 1.0, 2: 0.85, 1: 0.6, 0: 0.85 };
const DAY = 86_400_000;

export type EvidenceTypeDef = {
  dom: string;
  w: number;
  kind: "cert" | "periodic" | "event" | "public";
  halfLife?: number;
  core?: boolean;
  /**
   * No iMS module records this yet. Until one does, the item is optional: it
   * counts only when evidence arrives (e.g. through the API), so a customer is
   * never scored on something the app gives them no way to record.
   */
  unsourced?: boolean;
  /**
   * Scored only once the organisation has records of it. Never suggested as a
   * way to raise the rating while nothing is held (e.g. "record incidents").
   */
  onlyWhenHeld?: boolean;
  rule: (a: RelyableAttrs) => RelyableApplicabilityState;
};

export const DOMAINS = [
  { id: "cert", name: "Certification & accreditation", w: 20 },
  { id: "people", name: "People & competence", w: 15 },
  { id: "safety", name: "Safety performance", w: 15 },
  { id: "assets", name: "Assets & inspections", w: 15 },
  { id: "gov", name: "Policies & governance", w: 10 },
  { id: "supply", name: "Supply chain", w: 10 },
  { id: "fin", name: "Financial & insurance", w: 10 },
  { id: "infosec", name: "Information security", w: 5 },
] as const;

export const TYPES: Record<string, EvidenceTypeDef> = {
  "cert.iso45001": {
    dom: "cert",
    w: 10,
    kind: "cert",
    rule: (a) =>
      a.contractor || a.lifting
        ? "required"
        : a.employs
          ? "expected"
          : "optional",
  },
  "cert.iso9001": {
    dom: "cert",
    w: 7,
    kind: "cert",
    rule: (a) =>
      a.contractor || a.food || a.regulated ? "expected" : "optional",
  },
  "cert.iso14001": {
    dom: "cert",
    w: 5,
    kind: "cert",
    rule: (a) => (a.contractor ? "expected" : "optional"),
  },
  "cert.ssip": {
    dom: "cert",
    w: 10,
    kind: "cert",
    rule: (a) => (a.contractor || a.sites ? "required" : "na"),
  },
  "cert.regulator": {
    dom: "cert",
    w: 8,
    kind: "cert",
    rule: (a) => (a.regulated ? "required" : "na"),
  },
  "cert.cyberessentials": {
    dom: "infosec",
    w: 6,
    kind: "cert",
    rule: (a) => (a.data ? "expected" : "optional"),
  },
  "training.competence": {
    dom: "people",
    w: 10,
    kind: "periodic",
    halfLife: 30,
    rule: (a) => (a.employs ? "required" : "na"),
  },
  "training.licence": {
    dom: "people",
    w: 6,
    kind: "periodic",
    halfLife: 30,
    rule: (a) => (a.lifting || a.vehicles ? "required" : "na"),
  },
  "training.induction": {
    dom: "people",
    w: 4,
    kind: "periodic",
    halfLife: 30,
    rule: (a) => (a.employs ? "expected" : "na"),
  },
  "safety.riddor": {
    dom: "safety",
    w: 8,
    kind: "event",
    rule: (a) => (a.employs ? "required" : "na"),
  },
  "safety.inspection": {
    dom: "safety",
    w: 6,
    kind: "periodic",
    halfLife: 30,
    unsourced: true,
    rule: (a) => (a.premises || a.sites ? "expected" : "na"),
  },
  "fire.risk.assessment": {
    dom: "safety",
    w: 8,
    kind: "cert",
    rule: (a) => (a.premises ? "required" : "na"),
  },
  /** Fire & safety equipment checks in Inventory, in date. */
  "fire.test": {
    dom: "safety",
    w: 4,
    kind: "periodic",
    halfLife: 30,
    rule: (a) => (a.premises ? "expected" : "na"),
  },
  /**
   * Incidents from the last 12 months handled within their priority's target
   * time, with investigations for serious ones. Never rewards having no
   * incidents and never penalises reporting: an organisation with none in the
   * window is simply not scored on it.
   */
  "incident.handling": {
    dom: "safety",
    w: 6,
    kind: "periodic",
    halfLife: 30,
    onlyWhenHeld: true,
    rule: () => "optional",
  },
  "food.hygiene": {
    dom: "safety",
    w: 8,
    kind: "cert",
    rule: (a) => (a.food ? "required" : "na"),
  },
  "asset.loler": {
    dom: "assets",
    w: 8,
    kind: "cert",
    rule: (a) => (a.lifting ? "required" : "na"),
  },
  "asset.puwer": {
    dom: "assets",
    w: 5,
    kind: "periodic",
    halfLife: 180,
    rule: (a) => (a.lifting || a.premises ? "expected" : "na"),
  },
  "fleet.olicence": {
    dom: "assets",
    w: 6,
    kind: "cert",
    rule: (a) => (a.vehicles ? "required" : "na"),
  },
  "fleet.driver.checks": {
    dom: "assets",
    w: 5,
    kind: "periodic",
    halfLife: 90,
    unsourced: true,
    rule: (a) => (a.vehicles ? "required" : "na"),
  },
  "asset.calibration": {
    dom: "assets",
    w: 3,
    kind: "cert",
    rule: () => "optional",
  },
  "policy.hs": {
    dom: "gov",
    w: 8,
    kind: "cert",
    rule: (a) => (a.employs ? "required" : "expected"),
  },
  "policy.review": {
    dom: "gov",
    w: 5,
    kind: "periodic",
    halfLife: 365,
    rule: () => "expected",
  },
  "policy.ack": {
    dom: "gov",
    w: 4,
    kind: "periodic",
    halfLife: 365,
    rule: (a) => (a.employs ? "expected" : "na"),
  },
  "gov.management.review": {
    dom: "gov",
    w: 3,
    kind: "periodic",
    halfLife: 365,
    rule: () => "optional",
  },
  "supplier.approved": {
    dom: "supply",
    w: 6,
    kind: "periodic",
    halfLife: 365,
    rule: (a) =>
      a.contractor || a.food || a.lifting || a.sites ? "required" : "na",
  },
  "supplier.modern-slavery": {
    dom: "supply",
    w: 4,
    kind: "cert",
    rule: (a) => (a.contractor || a.food ? "expected" : "optional"),
  },
  "fin.accounts": {
    dom: "fin",
    w: 6,
    kind: "public",
    core: true,
    rule: () => "required",
  },
  "fin.insurance.el": {
    dom: "fin",
    w: 8,
    kind: "cert",
    core: true,
    rule: (a) => (a.employs ? "required" : "na"),
  },
  "fin.insurance.pl": {
    dom: "fin",
    w: 5,
    kind: "cert",
    rule: (a) =>
      a.sites || a.contractor || a.premises ? "required" : "expected",
  },
  "infosec.mfa": {
    dom: "infosec",
    w: 4,
    kind: "periodic",
    halfLife: 90,
    unsourced: true,
    rule: () => "expected",
  },
  "infosec.dpo": {
    dom: "infosec",
    w: 3,
    kind: "cert",
    rule: (a) => (a.data ? "expected" : "optional"),
  },
  "register.companies-house": {
    dom: "fin",
    w: 0,
    kind: "public",
    core: true,
    rule: () => "required",
  },
  "register.directors": {
    dom: "gov",
    w: 0,
    kind: "public",
    core: true,
    rule: () => "required",
  },
  "register.gazette": {
    dom: "fin",
    w: 0,
    kind: "public",
    core: true,
    rule: () => "required",
  },
  "register.hse": {
    dom: "safety",
    w: 0,
    kind: "public",
    core: true,
    rule: () => "required",
  },
};

const TYPE_LABELS: Record<string, string> = {
  "cert.iso45001": "ISO 45001",
  "cert.iso9001": "ISO 9001",
  "cert.iso14001": "ISO 14001",
  "cert.ssip": "SSIP",
  "cert.regulator": "Regulator registration",
  "cert.cyberessentials": "Cyber Essentials",
  "training.competence": "Mandatory competencies in date",
  "training.licence": "Licences (forklift, etc.)",
  "training.induction": "Inductions",
  "safety.riddor": "RIDDOR record",
  "safety.inspection": "Workplace safety inspections",
  "fire.risk.assessment": "Fire risk assessment",
  "fire.test": "Fire safety checks",
  "incident.handling": "Incidents handled on time",
  "food.hygiene": "Food hygiene",
  "asset.loler": "LOLER examinations",
  "asset.puwer": "PUWER inspections",
  "fleet.olicence": "Operator licence",
  "fleet.driver.checks": "Driver checks",
  "asset.calibration": "Calibration",
  "policy.hs": "Health and safety policy",
  "policy.review": "Policy reviews",
  "policy.ack": "Policy acknowledgements",
  "gov.management.review": "Management review",
  "supplier.approved": "Approved suppliers",
  "supplier.modern-slavery": "Modern slavery statement",
  "fin.accounts": "Accounts filed",
  "fin.insurance.el": "Employers' liability insurance",
  "fin.insurance.pl": "Public liability insurance",
  "infosec.mfa": "MFA coverage",
  "infosec.dpo": "Data protection officer",
  "register.companies-house": "Companies House status",
  "register.directors": "Director disqualifications",
  "register.gazette": "Gazette notices",
  "register.hse": "HSE enforcement",
};

export function evidenceLabel(type: string): string {
  return TYPE_LABELS[type] || type;
}

export function fillAttrs(partial: Partial<RelyableAttrs> = {}): RelyableAttrs {
  const out = {} as RelyableAttrs;
  for (const k of RELYABLE_ATTRS) out[k] = partial[k] ? 1 : 0;
  return out;
}

export function sizeBand(
  employees: number | null | undefined,
): RelyableSizeBand {
  if (employees == null) return "unknown";
  if (employees <= 10) return "1-10";
  if (employees <= 50) return "11-50";
  if (employees <= 250) return "51-250";
  return "251+";
}

type SicMapRow = [RegExp, RelyableFamily, Partial<RelyableAttrs>];

const SIC_MAP: SicMapRow[] = [
  [
    /^4[1-3]/,
    "construction",
    { employs: 1, sites: 1, contractor: 1, vehicles: 1, lifting: 1 },
  ],
  [/^(2[4-9]|3[0-3])/, "engineering", { employs: 1, premises: 1, lifting: 1 }],
  [
    /^(49|52|53)/,
    "transport",
    { employs: 1, premises: 1, vehicles: 1, lifting: 1, regulated: 1 },
  ],
  [
    /^(81|80)/,
    "facilities",
    { employs: 1, sites: 1, contractor: 1, vehicles: 1 },
  ],
  [
    /^8[6-8]/,
    "care",
    { employs: 1, premises: 1, lifting: 1, food: 1, regulated: 1, data: 1 },
  ],
  [
    /^(10|11)/,
    "food",
    { employs: 1, premises: 1, vehicles: 1, lifting: 1, food: 1, regulated: 1 },
  ],
  [/^5[5-6]/, "hospitality", { employs: 1, premises: 1, food: 1 }],
  [/^(6[2-9]|7[0-4])/, "professional", { employs: 1, premises: 1, data: 1 }],
  [/^85/, "education", { employs: 1, premises: 1, regulated: 1, data: 1 }],
  [/^(94|88)/, "charity", { employs: 1, premises: 1 }],
];

export function fromSic(sics: string[] = []): {
  family: RelyableFamily;
  attrs: RelyableAttrs;
} {
  for (const code of sics) {
    for (const [re, fam, attrs] of SIC_MAP) {
      if (re.test(String(code)))
        return { family: fam, attrs: fillAttrs(attrs) };
    }
  }
  return { family: "other", attrs: fillAttrs({ employs: 1, premises: 1 }) };
}

/** Keyword → family, for the free-text industry chosen at sign-up. First match wins. */
const INDUSTRY_MAP: Array<[RegExp, RelyableFamily]> = [
  [/security|investigat/i, "security"],
  [/construct|civil eng|building|architect|real estate|plumb/i, "construction"],
  [/facilit|cleaning|environmental services/i, "facilities"],
  [/restaurant|hospitality|leisure|travel|catering|events/i, "hospitality"],
  [
    /hospital|health|medical|medicine|care|nursing|pharma|veterinar|mental/i,
    "care",
  ],
  [/food|beverage|dairy|farming|fishery|wine|tobacco/i, "food"],
  [
    /logistic|transport|trucking|railroad|maritime|airline|aviation|warehous|courier|package/i,
    "transport",
  ],
  [
    /manufactur|engineer|machinery|automotive|chemical|plastic|metal|mining|oil|energy|utilities|semiconductor|electronic|aerospace|textile|paper|glass|industrial/i,
    "engineering",
  ],
  [/education|school|e-learning|training|research|librar/i, "education"],
  [
    /non-profit|nonprofit|charit|philanthrop|religious|civic|fund-raising|volunteer/i,
    "charity",
  ],
  [
    /software|computer|internet|information|telecom|consult|accounting|legal|law|financ|bank|insurance|marketing|advertis|design|media|publish|staffing|recruit|human resources|management|professional|outsourc|investment|capital/i,
    "professional",
  ],
];

export function familyFromIndustry(
  industry: string | null | undefined,
): RelyableFamily | null {
  const text = industry?.trim();
  if (!text) return null;
  for (const [re, family] of INDUSTRY_MAP) {
    if (re.test(text)) return family;
  }
  return null;
}

/** The attributes a family implies before anything is declared. */
export function familyAttrs(family: RelyableFamily): RelyableAttrs {
  const row = SIC_MAP.find(([, fam]) => fam === family);
  return fillAttrs(row ? row[2] : { employs: 1, premises: 1 });
}

/** Counts read from the organisation's own records. */
export type RelyableScopeFacts = {
  industry?: string | null;
  /** Size entered at sign-up; a fallback only. */
  sizeOfOrganisation?: number | null;
  /** People register: status Active, not external. */
  activePeople?: number | null;
  premises?: number | null;
  businessUnits?: number | null;
};

export type RelyableScopeBasis = {
  family: "sic" | "industry" | "default";
  sizeBand: "people" | "filed-accounts" | "sign-up" | "unknown";
  industry: string | null;
  activePeople: number | null;
  premises: number | null;
  businessUnits: number | null;
};

/**
 * D6 · Scope from the organisation's records: sector from SIC codes, else the
 * industry chosen at sign-up; size from active people in the People register,
 * else filed accounts, else the sign-up size. A count of zero means "not
 * recorded yet", so it never switches an attribute off.
 */
export function deriveScope(input: {
  sic?: string[];
  employees?: number | null;
  facts?: RelyableScopeFacts | null;
}): { scope: RelyableScope; basis: RelyableScopeBasis } {
  const facts = input.facts ?? {};
  const fromCodes = fromSic(input.sic ?? []);
  const industryFamily = familyFromIndustry(facts.industry);

  let family: RelyableFamily = "other";
  let familyBasis: RelyableScopeBasis["family"] = "default";
  if (fromCodes.family !== "other") {
    family = fromCodes.family;
    familyBasis = "sic";
  } else if (industryFamily) {
    family = industryFamily;
    familyBasis = "industry";
  }

  const people = facts.activePeople ?? 0;
  const premises = facts.premises ?? 0;
  let headcount: number | null = null;
  let sizeBasis: RelyableScopeBasis["sizeBand"] = "unknown";
  if (people > 0) {
    headcount = people;
    sizeBasis = "people";
  } else if ((input.employees ?? 0) > 0) {
    headcount = input.employees as number;
    sizeBasis = "filed-accounts";
  } else if ((facts.sizeOfOrganisation ?? 0) > 0) {
    headcount = facts.sizeOfOrganisation as number;
    sizeBasis = "sign-up";
  }

  const attrs = familyAttrs(family);
  if ((headcount ?? 0) > 0) attrs.employs = 1;
  if (premises > 0) attrs.premises = 1;

  return {
    scope: {
      family,
      sizeBand: sizeBand(headcount),
      attrs,
      confirmed: false,
      declarations: [],
    },
    basis: {
      family: familyBasis,
      sizeBand: sizeBasis,
      industry: facts.industry?.trim() || null,
      activePeople: facts.activePeople ?? null,
      premises: facts.premises ?? null,
      businessUnits: facts.businessUnits ?? null,
    },
  };
}

export function defaultScope(input?: {
  sic?: string[];
  employees?: number | null;
}): RelyableScope {
  const base = fromSic(input?.sic ?? []);
  return {
    family: base.family,
    sizeBand: sizeBand(input?.employees),
    attrs: base.attrs,
    confirmed: false,
    declarations: [],
  };
}

export type Applicability = {
  items: Record<string, RelyableApplicabilityState>;
  domains: Record<string, boolean>;
};

export function applicability(scope: RelyableScope): Applicability {
  const a = scope.attrs || fillAttrs();
  const items: Record<string, RelyableApplicabilityState> = {};
  for (const [t, def] of Object.entries(TYPES)) {
    const state = def.rule(a);
    items[t] =
      def.unsourced && (state === "required" || state === "expected")
        ? "optional"
        : def.core && state === "required"
          ? "required"
          : state;
  }
  const domains: Record<string, boolean> = {};
  for (const d of DOMAINS) {
    domains[d.id] = Object.entries(TYPES).some(
      ([t, def]) =>
        def.dom === d.id &&
        def.w > 0 &&
        (items[t] === "required" || items[t] === "expected"),
    );
  }
  return { items, domains };
}

export function checkDeclaration(
  declared: RelyableAttrs,
  evidence: {
    olicence?: boolean;
    vehicleSic?: boolean;
    vehicleRiddor?: boolean;
    ssip?: boolean;
    employees?: number;
    regulator?: string | null;
  } = {},
): Array<{ attr: RelyableAttr; reason: string }> {
  const contradictions: Array<{ attr: RelyableAttr; reason: string }> = [];
  if (
    !declared.vehicles &&
    (evidence.olicence || evidence.vehicleSic || evidence.vehicleRiddor)
  ) {
    contradictions.push({
      attr: "vehicles",
      reason: evidence.olicence
        ? "O-licence on the Traffic Commissioner register"
        : evidence.vehicleSic
          ? "vehicle-related SIC code"
          : "vehicle RIDDOR entry",
    });
  }
  if (!declared.contractor && evidence.ssip) {
    contradictions.push({
      attr: "contractor",
      reason: "SSIP membership on the public register",
    });
  }
  if (!declared.employs && (evidence.employees ?? 0) > 0) {
    contradictions.push({
      attr: "employs",
      reason: `${evidence.employees} employees in filed accounts`,
    });
  }
  if (!declared.regulated && evidence.regulator) {
    contradictions.push({
      attr: "regulated",
      reason: `${evidence.regulator} registration found`,
    });
  }
  return contradictions;
}

export type ScoreEvidenceItem = {
  type: string;
  status: RelyableEvidenceStatus;
  observedAt: string;
  validUntil?: string | null;
  payload?: { ok?: number; total?: number; [k: string]: unknown };
  level: 0 | 1 | 2 | 3;
  disputed?: boolean;
};

/**
 * A row that only clears an earlier one and is not evidence itself: an
 * aggregate with nothing to score (e.g. no incidents in the window), or a
 * certificate/document that was removed. It supersedes the last real row on
 * the ledger, then drops out of scoring, so removing something optional never
 * scores worse than never having had it. A missing required item still counts
 * as missing.
 */
export function isIdle(e: { payload?: Record<string, unknown> | null }): boolean {
  return e.payload?.idle === true || e.payload?.removed === true;
}

function validity(
  def: EvidenceTypeDef,
  e: ScoreEvidenceItem,
  now: Date,
): number {
  if (e.status === "fail" || e.status === "expired" || e.status === "adverse") {
    return 0;
  }
  if (e.validUntil && new Date(e.validUntil) < now) return 0;
  let v = 1;
  if (def.kind === "periodic") {
    const age = (now.getTime() - new Date(e.observedAt).getTime()) / DAY;
    const h = def.halfLife || 30;
    v = age <= h ? 1 : Math.max(0, 1 - (age - h) / h);
  }
  if (e.status === "partial") {
    // An aggregate may state its own credit (e.g. incidents: resolved late
    // counts half). It is used as is, so every change moves the score.
    const stated = e.payload?.score;
    if (typeof stated === "number" && Number.isFinite(stated)) {
      v *= Math.min(1, Math.max(0, stated));
    } else {
      const total = e.payload?.total;
      const ok = e.payload?.ok || 0;
      v *= total ? Math.max(0.25, ok / total) : 0.5;
    }
  }
  return v;
}

export type ScoreResult = {
  score: number;
  raw: number;
  band: RelyableBand;
  bandName: string;
  tier: number;
  verifiedRatio: number;
  domains: Record<string, number | null>;
  caps: RelyableCap[];
  applicability: Applicability;
  explain: RelyableExplainRow[];
  modelVersion: string;
  computedAt: string;
};

export function compute(args: {
  scope: RelyableScope;
  items: ScoreEvidenceItem[];
  now?: Date;
  facts?: RelyableCapFacts;
}): ScoreResult {
  const now = args.now ?? new Date();
  const facts = args.facts ?? {};
  const ap = applicability(args.scope);
  const byType: Record<string, ScoreEvidenceItem[]> = {};
  for (const e of args.items) {
    if (e.disputed || isIdle(e)) continue;
    (byType[e.type] = byType[e.type] || []).push(e);
  }

  const domains: Record<string, number | null> = {};
  /** Unrounded domain scores: the rating is rounded once, at the end. */
  const exact: Record<string, number> = {};
  const explain: RelyableExplainRow[] = [];
  let wVerified = 0;
  let wAll = 0;
  const missingRequired: string[] = [];

  for (const d of DOMAINS) {
    let num = 0;
    let den = 0;
    for (const [t, def] of Object.entries(TYPES)) {
      if (def.dom !== d.id || def.w === 0) continue;
      const st = ap.items[t] ?? "optional";
      if (st === "na") continue;
      const es = byType[t] || [];
      let best = 0;
      let lvl: number | null = null;
      for (const e of es) {
        const v = validity(def, e, now) * (VF[e.level] ?? 0);
        if (v > best) {
          best = v;
          lvl = e.level;
        }
      }
      // Optional items count only while they score: held and in date. Lapsed
      // optional evidence is treated like never having it, not as a zero.
      // Items scored only once held (incident handling) count while held,
      // even at 0, or a first on-time incident could lower the rating.
      if (st === "optional" && best === 0 && !(def.onlyWhenHeld && es.length)) {
        continue;
      }
      den += def.w;
      num += def.w * best;
      wAll += def.w;
      if (lvl != null && (lvl >= 2 || lvl === 0) && best > 0)
        wVerified += def.w;
      if (st === "required" && best === 0) missingRequired.push(t);
      explain.push({
        type: t,
        domain: d.id,
        state: st,
        weight: def.w,
        score: Math.round(best * 100),
        level: lvl,
        count: es.length,
      });
    }
    // A domain counts when something is required or expected in it, or when
    // optional evidence is held there ("counts once added").
    if (!ap.domains[d.id] && den === 0) {
      domains[d.id] = null;
      continue;
    }
    exact[d.id] = den ? (num / den) * 100 : 0;
    domains[d.id] = Math.round(exact[d.id]!);
  }

  // RIDDOR: an open specified-injury investigation holds Safety at 40. Applied
  // before the rating is summed, so it limits the score and not only the display.
  const riddorHold = Boolean(facts.riddorOpen && domains.safety != null);
  if (riddorHold) {
    exact.safety = Math.min(exact.safety ?? 0, 40);
    domains.safety = Math.min(domains.safety as number, 40);
  }

  const appl = DOMAINS.filter((d) => domains[d.id] != null);
  const ws = appl.reduce((a, d) => a + d.w, 0) || 1;
  let raw = Math.round(
    appl.reduce((s, d) => s + (d.w / ws) * (exact[d.id] ?? 0), 0) * 10,
  );
  const verifiedRatio = wAll ? Math.round((wVerified / wAll) * 100) : 0;
  const caps: RelyableCap[] = [];
  let score = raw;
  const cap = (n: number, why: string, items?: string[]) => {
    caps.push(
      items?.length
        ? { limit: n, reason: why, items }
        : { limit: n, reason: why },
    );
    score = Math.min(score, n);
  };
  if (facts.accountsOverdue) cap(399, "Accounts overdue at Companies House");
  if (facts.insolvency)
    cap(399, "Insolvency or strike-off notice in The Gazette");
  if (facts.enforcement)
    cap(549, "Open HSE enforcement notice or prosecution within 5 years");
  if (facts.disqualifiedDirector) cap(549, "Disqualified director");
  if (missingRequired.length) {
    cap(
      699,
      "Missing or expired mandatory evidence",
      missingRequired.map(evidenceLabel),
    );
  }
  if (verifiedRatio < 50) cap(749, "Verified-evidence ratio below 50%");
  if (riddorHold) {
    caps.push({
      limit: null,
      reason:
        "RIDDOR specified injury, investigation open: Safety domain ≤ 40 for 90 days",
    });
  }

  const tierW: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const x of explain) {
    if (x.level != null && x.score > 0) {
      for (let l = 0; l <= x.level; l++) {
        tierW[l] = (tierW[l] ?? 0) + x.weight;
      }
    }
  }
  let tier = 0;
  for (const l of [3, 2, 1] as const) {
    if (wAll && (tierW[l] ?? 0) / wAll >= 0.5) {
      tier = l;
      break;
    }
  }
  const b = BANDS.find((row) => score >= row[1]) ?? BANDS[BANDS.length - 1]!;
  return {
    score,
    raw,
    band: b[0],
    bandName: b[2],
    tier,
    verifiedRatio,
    domains,
    caps,
    applicability: ap,
    explain,
    modelVersion: MODEL_VERSION,
    computedAt: now.toISOString(),
  };
}

export function whatIf(
  args: {
    scope: RelyableScope;
    items: ScoreEvidenceItem[];
    now?: Date;
    facts?: RelyableCapFacts;
  },
  type: string,
  level: 0 | 1 | 2 | 3 = 2,
): RelyableRaiseItItem {
  const now = args.now ?? new Date();
  const base = compute(args);
  const items = args.items.concat([
    {
      type,
      status: "valid",
      observedAt: now.toISOString(),
      level,
      validUntil: null,
    },
  ]);
  const after = compute({ ...args, items, now });
  const limits = (caps: RelyableCap[]) =>
    caps.flatMap((c) => (c.limit != null ? [c.limit] : []));
  const afterLimits = new Set(limits(after.caps));
  const lifted = limits(base.caps).filter((l) => !afterLimits.has(l));
  const label = evidenceLabel(type);
  const holding = base.caps.find(
    (c) => c.limit != null && (c.items ?? []).includes(label)
  );
  const requirement = applicability(args.scope).items[type] ?? "optional";
  return {
    type,
    level,
    from: base.score,
    to: after.score,
    delta: after.score - base.score,
    afterCap: lifted.length > 0,
    label,
    assumption:
      level === 3
        ? "if sealed by an auditor"
        : level === 2
          ? "if verified by the issuer or certification body"
          : "if uploaded",
    optional: requirement === "optional",
    requirement,
    holdsCap: holding?.limit ?? null,
    liftsCap: lifted.length ? Math.min(...lifted) : null,
    state: "missing",
    title: label,
    how: "",
    why: "",
    progress: null,
    documentId: null,
    action: { kind: "link", href: "/", cta: "Open" },
    match: null,
    gap: null,
    planGain: null,
  };
}

export function nextRisks(args: {
  scope: RelyableScope;
  items: ScoreEvidenceItem[];
  now?: Date;
}): RelyableNextRisk[] {
  const now = args.now ?? new Date();
  const out: RelyableNextRisk[] = [];
  for (const e of args.items) {
    const def = TYPES[e.type];
    if (!def) continue;
    if (e.validUntil) {
      const d = Math.round(
        (new Date(e.validUntil).getTime() - now.getTime()) / DAY,
      );
      if (d <= 90) {
        out.push({
          type: e.type,
          in: d,
          what: d < 0 ? "expired" : "expires",
          validUntil: e.validUntil,
          label: evidenceLabel(e.type),
        });
      }
    } else if (def.kind === "periodic") {
      const age = (now.getTime() - new Date(e.observedAt).getTime()) / DAY;
      const left = Math.round((def.halfLife || 30) - age);
      if (left <= 14) {
        out.push({
          type: e.type,
          in: left,
          what: "decays",
          halfLife: def.halfLife,
          label: evidenceLabel(e.type),
        });
      }
    }
  }
  return out.sort((a, b) => a.in - b.in);
}

/** Types still worth adding: in scope, weighted, not held, and producible. */
export function raiseCandidates(args: {
  scope: RelyableScope;
  items: ScoreEvidenceItem[];
}): string[] {
  const ap = applicability(args.scope);
  const have = new Set(
    args.items.filter((e) => e.status === "valid").map((e) => e.type),
  );
  const held = new Set(
    args.items.filter((e) => !e.disputed && !isIdle(e)).map((e) => e.type),
  );
  return Object.keys(TYPES).filter(
    (t) =>
      (TYPES[t]?.w ?? 0) > 0 &&
      ap.items[t] !== "na" &&
      !have.has(t) &&
      // "Record more incidents" is never advice: only improve what is held.
      (!TYPES[t]?.onlyWhenHeld || held.has(t)) &&
      // Only what some module can produce: anything else is a dead end.
      isActionable(t),
  );
}

export function raiseIt(args: {
  scope: RelyableScope;
  items: ScoreEvidenceItem[];
  now?: Date;
  facts?: RelyableCapFacts;
  /** Most items returned; default 5. */
  limit?: number;
}): RelyableRaiseItItem[] {
  return raiseCandidates(args)
    .map((t) => whatIf(args, t, 2))
    .filter((w) => w.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, args.limit ?? 5);
}

export type RaisePlan = {
  /** Steps in the order to take them, each with what it adds after the ones before. */
  steps: Array<{ type: string; gain: number }>;
  from: number;
  /** Rating with every step done (tested together, not summed). */
  to: number;
  /** True when the steps reach the target. */
  reaches: boolean;
};

/**
 * The fewest steps from `candidates` that take the rating to `target`.
 * Greedy: each round adds the step that raises the combined rating most, so
 * caps that only lift once several items are in place are handled. Gains are
 * never summed: every round recomputes with all chosen steps added.
 */
export function raisePlan(
  args: {
    scope: RelyableScope;
    items: ScoreEvidenceItem[];
    now?: Date;
    facts?: RelyableCapFacts;
  },
  candidates: string[],
  target: number,
  maxSteps = 6,
): RaisePlan {
  const now = args.now ?? new Date();
  const added = (type: string): ScoreEvidenceItem => ({
    type,
    status: "valid",
    observedAt: now.toISOString(),
    level: 2,
    validUntil: null,
  });
  const scoreWith = (types: string[]) =>
    compute({ ...args, now, items: args.items.concat(types.map(added)) })
      .score;

  const from = scoreWith([]);
  const steps: Array<{ type: string; gain: number }> = [];
  let score = from;
  const left = [...new Set(candidates)];
  while (score < target && steps.length < maxSteps && left.length) {
    let bestIndex = -1;
    let bestScore = score;
    left.forEach((type, index) => {
      const next = scoreWith([...steps.map((x) => x.type), type]);
      if (next > bestScore) {
        bestScore = next;
        bestIndex = index;
      }
    });
    if (bestIndex < 0) break;
    steps.push({ type: left.splice(bestIndex, 1)[0]!, gain: bestScore - score });
    score = bestScore;
  }
  return { steps, from, to: score, reaches: score >= target };
}

export const MODULES: Record<
  string,
  { name: string; types: string[]; emits: string }
> = {
  documents: {
    name: "Document Management",
    types: [
      "policy.hs",
      "policy.review",
      "fire.risk.assessment",
      "cert.iso45001",
      "cert.iso9001",
      "cert.iso14001",
      "cert.cyberessentials",
      "cert.regulator",
      "fin.insurance.el",
      "fin.insurance.pl",
      "supplier.modern-slavery",
      "infosec.dpo",
      "food.hygiene",
    ],
    emits:
      "on publish, on acknowledgement, on review date, on certificate upload",
  },
  training: {
    name: "Training & Competency",
    types: [
      "training.competence",
      "training.licence",
      "training.induction",
      "policy.ack",
    ],
    emits: "on record save, on session completion, nightly matrix aggregate",
  },
  inventory: {
    name: "Inventory & Assets",
    types: [
      "asset.loler",
      "asset.puwer",
      "asset.calibration",
      "fire.test",
      "safety.inspection",
      "fleet.olicence",
      "fleet.driver.checks",
    ],
    emits: "on inspection result, on QR sighting, nightly aggregate",
  },
  suppliers: {
    name: "Supplier Management",
    types: ["supplier.approved", "cert.ssip"],
    emits: "on approval, on certificate update",
  },
  // Only incident records. Food hygiene (a certificate) sits with Documents;
  // fire checks and inspections with Inventory, where they are recorded.
  incidents: {
    name: "Incident management",
    types: ["incident.handling"],
    emits: "on incident raised, resolved or investigated, nightly aggregate",
  },
  audits: {
    name: "Audits & Management Review",
    types: ["gov.management.review", "infosec.mfa"],
    emits: "on audit closed, security posture nightly",
  },
  registry: {
    name: "Public record",
    types: [
      "fin.accounts",
      "register.companies-house",
      "register.directors",
      "register.gazette",
      "register.hse",
      "safety.riddor",
    ],
    emits: "public-record ingest jobs",
  },
};

export function contributions(
  snapshot: Pick<
    ScoreResult,
    "score" | "band" | "tier" | "caps" | "domains" | "explain"
  >,
  scope: RelyableScope,
): {
  rating: number;
  band: RelyableBand;
  tier: number;
  caps: RelyableCap[];
  modules: RelyableModuleContribution[];
} {
  const ap = applicability(scope);
  const appl = DOMAINS.filter((d) => snapshot.domains[d.id] != null);
  const ws = appl.reduce((a, d) => a + d.w, 0) || 1;
  const den: Record<string, number> = {};
  for (const x of snapshot.explain) {
    den[x.domain] = (den[x.domain] || 0) + x.weight;
  }
  const byType: Record<string, RelyableExplainRow> = {};
  for (const x of snapshot.explain) byType[x.type] = x;

  const out: RelyableModuleContribution[] = [];
  let totalMax = 0;
  const rawPts: number[] = [];

  for (const [id, m] of Object.entries(MODULES)) {
    let nowPts = 0;
    let max = 0;
    const items: RelyableModuleContribution["items"] = [];
    for (const t of m.types) {
      const def = TYPES[t];
      if (!def || def.w === 0) continue;
      const st = ap.items[t] ?? "optional";
      if (st === "na") {
        items.push({
          type: t,
          label: evidenceLabel(t),
          state: "na",
          available: !def.unsourced,
          points: 0,
          max: 0,
          score: null,
          tier: null,
          count: 0,
        });
        continue;
      }
      const x = byType[t];
      const domain = DOMAINS.find((d) => d.id === def.dom);
      const dw = (domain?.w ?? 0) / ws;
      const domainDen = den[def.dom] || 1;
      const maxPts = x
        ? Math.round(((dw * def.w) / domainDen) * 1000 * 10) / 10
        : 0;
      const pts = x ? Math.round(((maxPts * x.score) / 100) * 10) / 10 : 0;
      if (x) {
        nowPts += pts;
        max += maxPts;
      }
      items.push({
        type: t,
        label: evidenceLabel(t),
        state: st,
        // Held evidence counts whatever its source; otherwise only if some
        // module can record it.
        available: Boolean(x) || !def.unsourced,
        points: pts,
        max: maxPts,
        score: x ? x.score : null,
        tier: x ? x.level : null,
        count: x ? x.count : 0,
      });
    }
    totalMax += max;
    rawPts.push(nowPts);
    out.push({
      id,
      name: m.name,
      emits: m.emits,
      points: Math.round(nowPts),
      max: Math.round(max),
      share: 0,
      gap: Math.round(max - nowPts),
      items: items.sort((a, b) => b.max - b.points - (a.max - a.points)),
    });
  }
  for (const m of out) {
    m.share = totalMax ? Math.round((m.max / totalMax) * 100) : 0;
  }
  // Integer module points that sum exactly to the rating (largest remainder).
  const rawSum = rawPts.reduce((a, v) => a + v, 0);
  const exact = rawPts.map((v) => (rawSum ? (v / rawSum) * snapshot.score : 0));
  const ints = exact.map(Math.floor);
  let left = (rawSum ? snapshot.score : 0) - ints.reduce((a, v) => a + v, 0);
  exact
    .map((v, i) => ({ i, r: v - Math.floor(v) }))
    .sort((x, y) => y.r - x.r)
    .forEach(({ i }) => {
      if (left > 0) {
        ints[i]! += 1;
        left--;
      }
    });
  out.forEach((m, i) => {
    m.points = ints[i]!;
    m.gap = Math.max(0, m.max - m.points);
  });
  return {
    rating: snapshot.score,
    band: snapshot.band,
    tier: snapshot.tier,
    caps: snapshot.caps,
    modules: out,
  };
}

/** Register-fact evidence derived from settings facts (Tier 0). */
export function registerEvidenceFromFacts(
  facts: RelyableCapFacts,
  observedAt: string,
): ScoreEvidenceItem[] {
  const items: ScoreEvidenceItem[] = [
    {
      type: "register.companies-house",
      status: facts.accountsOverdue ? "adverse" : "clear",
      observedAt,
      level: 0,
      payload: { accountsOverdue: !!facts.accountsOverdue },
    },
    {
      type: "register.directors",
      status: facts.disqualifiedDirector ? "adverse" : "clear",
      observedAt,
      level: 0,
      payload: { disqualified: !!facts.disqualifiedDirector },
    },
    {
      type: "register.gazette",
      status: facts.insolvency ? "adverse" : "clear",
      observedAt,
      level: 0,
      payload: { insolvency: !!facts.insolvency },
    },
    {
      type: "register.hse",
      status: facts.enforcement ? "adverse" : "clear",
      observedAt,
      level: 0,
      payload: { enforcement: !!facts.enforcement },
    },
    {
      type: "fin.accounts",
      status: facts.accountsOverdue ? "fail" : "valid",
      observedAt,
      level: 0,
      payload: {},
    },
  ];
  if (facts.riddorOpen) {
    items.push({
      type: "safety.riddor",
      status: "adverse",
      observedAt,
      level: 0,
      payload: { open: 1 },
    });
  } else {
    items.push({
      type: "safety.riddor",
      status: "clear",
      observedAt,
      level: 0,
      payload: { open: 0 },
    });
  }
  return items;
}
