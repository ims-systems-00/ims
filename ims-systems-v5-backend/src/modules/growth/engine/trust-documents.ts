/**
 * Trust Centre: the documents a business needs to win tenders, kept current in
 * one place. The same records feed Opportunities, bid answers, questionnaires
 * and the public trust page.
 *
 * Ported from the Growth Engine handover (growth/trust/documents.js).
 */

export type TrustGroup =
  | "insurance"
  | "certification"
  | "policy"
  | "company"
  | "capability";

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
  typicalMin?: number;
  hint?: string;
};

const T = (
  key: string,
  label: string,
  group: TrustGroup,
  o: Partial<TrustType> = {}
): TrustType => ({
  key,
  label,
  group,
  expires: false,
  amount: false,
  pack: null,
  share: true,
  ...o,
});

export const GROUPS: Record<TrustGroup, string> = {
  insurance: "Insurance",
  certification: "Certifications and schemes",
  policy: "Policies and statements",
  company: "Company and finance",
  capability: "Capability and track record",
};

export const TYPES: TrustType[] = [
  T("publicLiability", "Public liability insurance", "insurance", { expires: true, amount: true, pack: "core", typicalMin: 5e6, hint: "Most public contracts ask for £5m–£10m" }),
  T("employersLiability", "Employers' liability insurance", "insurance", { expires: true, amount: true, pack: "core", typicalMin: 5e6, hint: "A legal requirement if you employ staff; £5m minimum by law" }),
  T("professionalIndemnity", "Professional indemnity insurance", "insurance", { expires: true, amount: true, pack: "recommended", typicalMin: 1e6 }),
  T("productLiability", "Product liability insurance", "insurance", { expires: true, amount: true, pack: "recommended" }),
  T("iso9001", "ISO 9001 certificate", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("iso14001", "ISO 14001 certificate", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("iso45001", "ISO 45001 certificate", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("iso27001", "ISO 27001 certificate", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("cyberEssentials", "Cyber Essentials certificate", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("cyberEssentialsPlus", "Cyber Essentials Plus certificate", "certification", { expires: true, issuer: true }),
  T("ssip", "SSIP accreditation (CHAS, Constructionline, SafeContractor, SMAS)", "certification", { expires: true, pack: "recommended", issuer: true }),
  T("gasSafe", "Gas Safe registration", "certification", { expires: true, issuer: true }),
  T("niceic", "NICEIC or NAPIT registration", "certification", { expires: true, issuer: true }),
  T("healthSafetyPolicy", "Health and safety policy", "policy", { review: 12, pack: "core" }),
  T("qualityPolicy", "Quality policy", "policy", { review: 12, pack: "recommended" }),
  T("environmentalPolicy", "Environmental policy", "policy", { review: 12, pack: "recommended" }),
  T("carbonReductionPlan", "Carbon reduction plan (PPN 06/21)", "policy", { review: 12, pack: "core" }),
  T("modernSlavery", "Modern slavery statement", "policy", { review: 12, pack: "core" }),
  T("equalityPolicy", "Equality, diversity and inclusion policy", "policy", { review: 12, pack: "core" }),
  T("gdpr", "Data protection (GDPR) policy", "policy", { review: 12, pack: "core" }),
  T("antiBribery", "Anti-bribery and corruption policy", "policy", { review: 12, pack: "recommended" }),
  T("safeguarding", "Safeguarding policy", "policy", { review: 12 }),
  T("businessContinuity", "Business continuity plan", "policy", { review: 12, pack: "recommended" }),
  T("socialValue", "Social value statement", "policy", { review: 12, pack: "recommended" }),
  T("dbs", "DBS checks policy", "policy", { review: 12 }),
  T("incorporation", "Certificate of incorporation", "company", { pack: "core" }),
  T("accounts", "Financial accounts (last 2 years)", "company", { review: 12, pack: "core", share: false }),
  T("vat", "VAT registration", "company"),
  T("bankReference", "Bank reference", "company", { share: false }),
  T("references", "Client references and case studies", "capability", { pack: "core" }),
  T("loler", "LOLER inspection records", "capability", { review: 6 }),
  T("methodStatements", "Method statements", "capability"),
  T("orgChart", "Organisation chart", "capability"),
];

export const TYPE: Record<string, TrustType> = Object.fromEntries(
  TYPES.map((t) => [t.key, t])
);

export type TrustDocument = {
  id: string;
  type: string;
  fileId?: string | null;
  fileName?: string | null;
  sourceModule?: string | null;
  issuer?: string | null;
  amount?: number | null;
  scope?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  reviewedAt?: string | null;
  uploadedAt?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string | null;
  sha256?: string | null;
  archived?: boolean;
};

export type TrustStatus =
  | "valid"
  | "expiring"
  | "expired"
  | "review-due"
  | "review-soon"
  | "archived";

const GUESS: Array<[RegExp, string]> = [
  [/public[\s_-]*liab|\bPL\b/i, "publicLiability"],
  [/employers?'?[\s_-]*liab|\bEL\b/i, "employersLiability"],
  [/professional[\s_-]*indem|\bPI\b/i, "professionalIndemnity"],
  [/product[\s_-]*liab/i, "productLiability"],
  [/9001/, "iso9001"],
  [/14001/, "iso14001"],
  [/45001|18001/, "iso45001"],
  [/27001/, "iso27001"],
  [/cyber[\s_-]*essentials[\s_-]*(plus|\+)|CE\+/i, "cyberEssentialsPlus"],
  [/cyber[\s_-]*essentials/i, "cyberEssentials"],
  [/\bchas\b|constructionline|safecontractor|\bsmas\b|ssip/i, "ssip"],
  [/gas[\s_-]*safe/i, "gasSafe"],
  [/niceic|napit/i, "niceic"],
  [/carbon|net[\s_-]*zero|ppn[\s_-]*0?6/i, "carbonReductionPlan"],
  [/modern[\s_-]*slavery/i, "modernSlavery"],
  [/health[\s_-]*(and|&)?[\s_-]*safety|h&s|\bhs[\s_-]policy/i, "healthSafetyPolicy"],
  [/quality[\s_-]*policy/i, "qualityPolicy"],
  [/environment/i, "environmentalPolicy"],
  [/equality|diversity|\bedi\b/i, "equalityPolicy"],
  [/gdpr|data[\s_-]*protection|privacy/i, "gdpr"],
  [/bribery|corruption/i, "antiBribery"],
  [/safeguard/i, "safeguarding"],
  [/continuity|\bbcp\b/i, "businessContinuity"],
  [/social[\s_-]*value/i, "socialValue"],
  [/\bdbs\b/i, "dbs"],
  [/incorporat/i, "incorporation"],
  [/accounts|financial[\s_-]*statement/i, "accounts"],
  [/\bvat\b/i, "vat"],
  [/bank[\s_-]*ref/i, "bankReference"],
  [/reference|case[\s_-]*stud/i, "references"],
  [/loler|thorough[\s_-]*exam/i, "loler"],
  [/method[\s_-]*statement|\brams\b/i, "methodStatements"],
  [/org(anisation|anization)?[\s_-]*chart/i, "orgChart"],
];

/** Guess the type from the file name (and text when available). */
export function suggestType(
  filename = "",
  text = ""
): { key: string | null; confidence: "high" | "medium" | "none" } {
  const s = `${filename} ${String(text).slice(0, 2000)}`;
  for (const [re, key] of GUESS) if (re.test(filename)) return { key, confidence: "high" };
  for (const [re, key] of GUESS) if (re.test(s)) return { key, confidence: "medium" };
  return { key: null, confidence: "none" };
}

const DAY = 864e5;
const addMonths = (d: string, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
};

export function validate(doc: Partial<TrustDocument> = {}): Record<string, string> {
  const t = doc.type ? TYPE[doc.type] : undefined;
  const e: Record<string, string> = {};
  if (!t) e.type = "Choose what this document is";
  if (!doc.fileId && !doc.sourceModule) e.file = "Upload the document";
  if (t?.expires && !doc.validTo)
    e.validTo = "Add the expiry date so we can remind you before it runs out";
  if (t?.amount && !(Number(doc.amount) > 0))
    e.amount = "Add the level of cover, e.g. 10000000 for £10m";
  if (t?.issuer && !doc.issuer)
    e.issuer = "Add who issued it (certification body or scheme)";
  if (doc.validFrom && doc.validTo && new Date(doc.validTo) < new Date(doc.validFrom))
    e.validTo = "Expiry is before the start date";
  return e;
}

export function status(doc: TrustDocument, now = new Date()): TrustStatus {
  if (doc.archived) return "archived";
  const t = TYPE[doc.type];
  const base = doc.reviewedAt || doc.uploadedAt;
  const end = doc.validTo
    ? new Date(doc.validTo)
    : t?.review && base
      ? addMonths(base, t.review)
      : null;
  if (!end) return "valid";
  const d = (+end - +now) / DAY;
  if (d < 0) return t?.expires ? "expired" : "review-due";
  if (d <= 60) return t?.expires ? "expiring" : "review-soon";
  return "valid";
}

const RANK: Record<string, number> = {
  valid: 4,
  "review-soon": 3,
  expiring: 3,
  "review-due": 2,
  expired: 1,
};

function current(docs: TrustDocument[], now: Date) {
  const m = new Map<string, { d: TrustDocument; s: TrustStatus }>();
  for (const d of docs) {
    if (d.archived) continue;
    const s = status(d, now);
    const p = m.get(d.type);
    const r = RANK[s] ?? 0;
    const pr = p ? (RANK[p.s] ?? 0) : -1;
    if (!p || r > pr || (r === pr && String(d.validTo || "") > String(p.d.validTo || "")))
      m.set(d.type, { d, s });
  }
  return m;
}

export type Readiness = {
  score: number;
  have: string[];
  missing: Array<{ key: string; label: string; pack: string; hint: string | null }>;
  attention: Array<{ key: string; label: string; status: TrustStatus; docId: string }>;
};

/** Tender-ready pack: core documents count double. */
export function readiness(docs: TrustDocument[] = [], now = new Date()): Readiness {
  const cur = current(docs, now);
  let got = 0;
  let max = 0;
  const have: string[] = [];
  const missing: Readiness["missing"] = [];
  const attention: Readiness["attention"] = [];
  for (const t of TYPES.filter((x) => x.pack)) {
    const w = t.pack === "core" ? 2 : 1;
    max += w;
    const c = cur.get(t.key);
    if (c && ["valid", "review-soon", "expiring"].includes(c.s)) {
      got += w;
      have.push(t.key);
      if (c.s !== "valid") attention.push({ key: t.key, label: t.label, status: c.s, docId: c.d.id });
    } else if (c) {
      got += w * 0.25;
      attention.push({ key: t.key, label: t.label, status: c.s, docId: c.d.id });
    } else missing.push({ key: t.key, label: t.label, pack: t.pack!, hint: t.hint ?? null });
  }
  missing.sort((a, b) => (a.pack === "core" ? 0 : 1) - (b.pack === "core" ? 0 : 1));
  return { score: Math.round((got / max) * 100), have, missing, attention };
}

export type EvidenceEntry = {
  status: TrustStatus | string;
  amount: number | null;
  validTo: string | null;
  docId?: string;
  issuer?: string | null;
  via?: string;
  source?: string;
};

/** What matching and bid answers can rely on, keyed by document type. */
export function toEvidence(
  docs: TrustDocument[] = [],
  now = new Date(),
  fromModules: Record<string, EvidenceEntry> = {}
): Record<string, EvidenceEntry> {
  const ev: Record<string, EvidenceEntry> = {};
  for (const [k, { d, s }] of current(docs, now))
    ev[k] = {
      status: s,
      amount: Number(d.amount) || null,
      validTo: d.validTo || null,
      docId: d.id,
      issuer: d.issuer || null,
    };
  if (ev.cyberEssentialsPlus && !ev.cyberEssentials)
    ev.cyberEssentials = { ...ev.cyberEssentialsPlus, via: "cyberEssentialsPlus" };
  for (const [k, v] of Object.entries(fromModules))
    if (!ev[k] || ev[k].status !== "valid") ev[k] = { ...v, source: "module" };
  return ev;
}

export const money = (v: number) =>
  v >= 1e6 ? `£${+(v / 1e6).toFixed(1)}m` : `£${Math.round(v / 1e3)}k`;

export type TrustSettings = {
  slug: string | null;
  enabled: boolean;
  share: Record<string, boolean>;
  downloads: Record<string, boolean>;
  requestAccess: boolean;
  showRating: boolean;
};

export type PublicTrustItem = {
  type: string;
  label: string;
  group: string;
  issuer: string | null;
  validTo: string | null;
  cover: string | null;
  verified: boolean;
  verifiedBy: string | null;
  downloadable: boolean;
  status: "valid" | "renewal due";
};

/** Public trust page: shared, current documents only; no files or numbers. */
export function publicView(
  org: { name: string; slug: string | null; rating?: number | null },
  docs: TrustDocument[] = [],
  settings: Partial<TrustSettings> = {},
  now = new Date()
) {
  const cur = current(docs, now);
  const items: PublicTrustItem[] = [];
  for (const [k, { d, s }] of cur) {
    const t = TYPE[k];
    if (!t) continue;
    const share = settings.share?.[k] ?? t.share;
    if (!share || !["valid", "review-soon", "expiring"].includes(s)) continue;
    items.push({
      type: k,
      label: t.label,
      group: GROUPS[t.group],
      issuer: d.issuer || null,
      validTo: d.validTo || null,
      cover: t.amount && d.amount ? money(Number(d.amount)) : null,
      verified: !!d.verifiedAt,
      verifiedBy: d.verifiedBy || null,
      downloadable: !!settings.downloads?.[k],
      status: s === "valid" ? "valid" : "renewal due",
    });
  }
  const order = Object.values(GROUPS);
  items.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  return {
    name: org.name,
    slug: org.slug,
    rating: settings.showRating === false ? null : (org.rating ?? null),
    updatedAt: now.toISOString(),
    items,
    requestAccess: settings.requestAccess !== false,
  };
}

/** Reminder dates before expiry (60, 30 and 7 days). */
export function reminders(docs: TrustDocument[] = [], now = new Date()) {
  const out: Array<{ docId: string; type: string; at: string; daysBefore: number }> = [];
  for (const d of docs) {
    if (d.archived || !d.validTo) continue;
    for (const n of [60, 30, 7]) {
      const at = new Date(+new Date(d.validTo) - n * DAY);
      if (at >= now)
        out.push({ docId: d.id, type: d.type, at: at.toISOString().slice(0, 10), daysBefore: n });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
