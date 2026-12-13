/**
 * Compliance Passport: one live, verifiable record of how an organisation runs,
 * built from records iMS OS already holds.
 *
 *   identity      the organisation (name, company number, passport number)
 *   rating        the Relyable rating
 *   compliance    live compliance per ISO standard
 *   stamps        Trust Centre certificates, insurance and policies
 *   entries       contracts won, certificates added, audits, reviews, rating moves
 *
 * The passport is never edited by hand and never stored as its own copy: it is
 * rebuilt from the source records every time. The organisation only chooses who
 * sees which section (public, shared link, or off). Ported from the handover
 * prototype (iMS-OS-Compliance-Passport.html, NS_pass).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { TYPE, money, status as docStatus, type TrustDocument } from "./trust-documents";

export const PASSPORT_VERSION = "passport/1.0";
const DAY = 864e5;
const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/* ------------------------------------------------------- sections and levels */

export type PassportLevel = "public" | "shared" | "owner";
export type Visibility = "public" | "shared" | "off";
export const VISIBILITY: Visibility[] = ["public", "shared", "off"];

export const SECTIONS = {
  identity: { label: "Identity", default: "public", fixed: true },
  rating: { label: "Relyable rating", default: "public", fixed: false },
  compliance: { label: "Live compliance", default: "public", fixed: false },
  certifications: { label: "Certifications and schemes", default: "public", fixed: false },
  insurance: { label: "Insurance", default: "shared", fixed: false },
  policies: { label: "Policies and statements", default: "public", fixed: false },
  entries: { label: "Entries", default: "shared", fixed: false },
  verification: { label: "Verification", default: "public", fixed: true },
} as const satisfies Record<string, { label: string; default: Visibility; fixed: boolean }>;
export type SectionKey = keyof typeof SECTIONS;
const CONTENT_SECTIONS = ["rating", "compliance", "certifications", "insurance", "policies", "entries"] as const;
type ContentSection = (typeof CONTENT_SECTIONS)[number];

export const ENTRY_TYPES = {
  contractWon: { label: "Contract won", default: true },
  certificateAdded: { label: "Certificate added", default: true },
  ratingChanged: { label: "Rating changed", default: true },
  auditCompleted: { label: "Audit completed", default: true },
  reviewHeld: { label: "Management review held", default: true },
} as const;
export type EntryType = keyof typeof ENTRY_TYPES;

export const AUDIENCES = {
  buyer: "Buyer",
  partner: "Partner",
  investor: "Investor",
  insurer: "Insurer",
  certifier: "Certification body",
} as const;
export type Audience = keyof typeof AUDIENCES;

export type PassportSettings = {
  enabled: boolean;
  slug: string | null;
  sections: Record<SectionKey, Visibility>;
  entryTypes: Record<EntryType, boolean>;
  showCompanyNumber: boolean;
  maxEntries: number;
};

export function defaultSettings(): PassportSettings {
  return {
    enabled: false,
    slug: null,
    sections: Object.fromEntries(Object.entries(SECTIONS).map(([k, s]) => [k, s.default])) as PassportSettings["sections"],
    entryTypes: Object.fromEntries(Object.entries(ENTRY_TYPES).map(([k, t]) => [k, t.default])) as PassportSettings["entryTypes"],
    showCompanyNumber: true,
    maxEntries: 12,
  };
}

/** Saved settings over the defaults, so new sections get their default. */
export function settingsFrom(saved: Partial<PassportSettings> | null | undefined): PassportSettings {
  const d = defaultSettings();
  if (!saved) return d;
  // Only the settings themselves: a stored row also carries ids and timestamps.
  return {
    enabled: saved.enabled ?? d.enabled,
    slug: saved.slug ?? d.slug,
    sections: { ...d.sections, ...(saved.sections ?? {}) },
    entryTypes: { ...d.entryTypes, ...(saved.entryTypes ?? {}) },
    showCompanyNumber: saved.showCompanyNumber ?? d.showCompanyNumber,
    maxEntries: saved.maxEntries ?? d.maxEntries,
  };
}

export type SettingsInput = Partial<{
  enabled: boolean;
  slug: string | null;
  sections: Partial<Record<string, string>>;
  entryTypes: Partial<Record<string, boolean>>;
  showCompanyNumber: boolean;
  maxEntries: number;
}>;

/** Owner edits: only known keys and values pass. Fixed sections cannot change. */
export function cleanSettings(input: SettingsInput, prev: PassportSettings): { settings?: PassportSettings; errors?: Record<string, string> } {
  const e: Record<string, string> = {};
  const out = settingsFrom(prev);
  if (input.enabled !== undefined) out.enabled = !!input.enabled;
  if (input.slug !== undefined) {
    const s = String(input.slug ?? "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(s)) e.slug = "Use 3 to 40 letters, numbers or dashes";
    else out.slug = s;
  }
  for (const [k, v] of Object.entries(input.sections ?? {})) {
    const sec = SECTIONS[k as SectionKey];
    if (!sec) e.sections = `Unknown section ${k}`;
    else if (sec.fixed) continue;
    else if (!VISIBILITY.includes(v as Visibility)) e.sections = "Each section is public, shared or off";
    else out.sections[k as SectionKey] = v as Visibility;
  }
  for (const [k, v] of Object.entries(input.entryTypes ?? {})) {
    if (!(k in ENTRY_TYPES)) e.entryTypes = `Unknown entry type ${k}`;
    else out.entryTypes[k as EntryType] = !!v;
  }
  if (input.showCompanyNumber !== undefined) out.showCompanyNumber = !!input.showCompanyNumber;
  if (input.maxEntries !== undefined) {
    const n = Number(input.maxEntries);
    if (!(n >= 0 && n <= 50)) e.maxEntries = "Between 0 and 50";
    else out.maxEntries = Math.round(n);
  }
  if (out.enabled && !out.slug) e.slug = "Choose the page address before switching the passport on";
  return Object.keys(e).length ? { errors: e } : { settings: out };
}

export const slugify = (name: string) =>
  String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/\b(ltd|limited|plc|llp)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "company";

/* ------------------------------------------------------------------- stamps */

export type StampState = "valid" | "renewing" | "lapsed";
export type Stamp = {
  id: string;
  kind: "certification" | "insurance" | "policy";
  type: string;
  label: string;
  state: StampState;
  validTo: string | null;
  reviewBy: string | null;
  issuer: string | null;
  cover: string | null;
  checked: "register" | "insurer" | "module" | "checked" | "document";
  checkedLabel: string;
  daysLeft: number | null;
  sourceId?: string;
};

const KIND: Record<string, Stamp["kind"]> = { certification: "certification", insurance: "insurance", policy: "policy" };

export function stampState(doc: TrustDocument, now: Date): StampState | "archived" {
  const s = docStatus(doc, now);
  if (s === "valid") return "valid";
  if (s === "expiring" || s === "review-soon") return "renewing";
  if (s === "expired" || s === "review-due") return "lapsed";
  return "archived";
}

/** How the stamp was checked, strongest first. */
function checkedAgainst(doc: TrustDocument): Pick<Stamp, "checked" | "checkedLabel"> {
  const group = TYPE[doc.type]?.group;
  const by = doc.verifiedBy ?? "";
  if (by === "register" || /register|certsearch|ukas/i.test(by))
    return { checked: "register", checkedLabel: group === "insurance" ? "Insurer register" : "Certification register" };
  if (by === "insurer" || (doc.verifiedAt && group === "insurance")) return { checked: "insurer", checkedLabel: "Insurer schedule" };
  if (doc.sourceModule) return { checked: "module", checkedLabel: `From ${doc.sourceModule}` };
  if (doc.verifiedAt) return { checked: "checked", checkedLabel: "Checked by iMS OS" };
  return { checked: "document", checkedLabel: "Document on file" };
}

/** The best current document per type becomes one stamp. */
export function stampsFrom(docs: Array<TrustDocument & { share?: boolean }>, now: Date): Stamp[] {
  const rank: Record<StampState, number> = { valid: 3, renewing: 2, lapsed: 1 };
  const best = new Map<string, { d: TrustDocument; st: StampState }>();
  for (const d of docs) {
    if (d.archived || d.share === false) continue;
    const t = TYPE[d.type];
    if (!t || !KIND[t.group] || t.share === false) continue;
    const st = stampState(d, now);
    if (st === "archived") continue;
    const p = best.get(d.type);
    if (!p || rank[st] > rank[p.st] || (rank[st] === rank[p.st] && String(d.validTo ?? "") > String(p.d.validTo ?? ""))) best.set(d.type, { d, st });
  }
  const out: Stamp[] = [];
  for (const [type, { d, st }] of best) {
    const t = TYPE[type]!;
    const base = d.reviewedAt || d.uploadedAt;
    let reviewBy: string | null = null;
    if (!d.validTo && t.review && base) {
      const r = new Date(base);
      r.setUTCMonth(r.getUTCMonth() + t.review);
      reviewBy = ymd(r);
    }
    out.push({
      id: `stamp:${type}`,
      kind: KIND[t.group]!,
      type,
      label: t.label.replace(/ certificate$/i, ""),
      state: st,
      validTo: d.validTo ? ymd(d.validTo) : null,
      reviewBy,
      issuer: d.issuer ?? null,
      cover: t.amount && d.amount ? money(Number(d.amount)) : null,
      ...checkedAgainst(d),
      daysLeft: d.validTo ? Math.ceil((+new Date(d.validTo) - +now) / DAY) : null,
      sourceId: d.id,
    });
  }
  const order = { certification: 0, insurance: 1, policy: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));
}

/* ------------------------------------------------------------------ entries */

export type EntryEvent = { type: EntryType; at: string; head: string; title: string; note?: string | null; sourceId: string };
export type Entry = { id: string; type: EntryType; date: string; head: string; title: string; note: string | null; sourceId?: string };

export function entriesFrom(events: EntryEvent[], settings: PassportSettings): Entry[] {
  const out: Entry[] = [];
  const seen = new Set<string>();
  for (const e of [...events].sort((a, b) => String(b.at).localeCompare(String(a.at)))) {
    if (!settings.entryTypes[e.type]) continue;
    const key = `${e.type}:${e.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `entry:${key}`,
      type: e.type,
      date: ymd(e.at),
      head: e.head.slice(0, 30),
      title: String(e.title || "").slice(0, 48),
      note: e.note ? String(e.note).slice(0, 80) : null,
      sourceId: e.sourceId,
    });
    if (out.length >= settings.maxEntries) break;
  }
  return out;
}

/* -------------------------------------------------------------------- build */

export type PassportRating = { value: number; band: string; label: string | null; tier: number | null; tierLabel: string | null };
export type PassportCompliance = { standard: string; auditReady: number };

export type Passport = {
  version: string;
  issuedAt: string;
  identity: { name: string; passportNo: string; slug: string | null; companyNumber: string | null; sector: string | null; issuer: "iMS OS" };
  rating: PassportRating | null;
  compliance: PassportCompliance[];
  certifications: Stamp[];
  insurance: Stamp[];
  policies: Stamp[];
  entries: Entry[];
  summary: Summary;
  contentHash: string;
  mrz: [string, string];
};

export type Summary = {
  stamps: number;
  valid: number;
  renewing: number;
  lapsed: number;
  nextRenewal: { label: string; validTo: string; daysLeft: number | null } | null;
};

const TIER_LABELS = ["Public record", "Self-declared", "Document-checked", "System-verified"];

export type BuildInput = {
  org: { id: string; name: string; companyNumber?: string | null; sector?: string | null };
  rating?: { value: number; band: string; label?: string | null; tier?: number | null } | null;
  compliance?: PassportCompliance[];
  docs?: Array<TrustDocument & { share?: boolean }>;
  events?: EntryEvent[];
  settings: PassportSettings;
  now: Date;
};

export function buildPassport(input: BuildInput): Passport {
  const { org, settings, now } = input;
  const stamps = stampsFrom(input.docs ?? [], now);
  const r = input.rating;
  const base = {
    version: PASSPORT_VERSION,
    issuedAt: now.toISOString(),
    identity: {
      name: String(org.name || "Organisation").slice(0, 120),
      passportNo: passportNumber(org.id),
      slug: settings.slug,
      companyNumber: org.companyNumber?.trim() || null,
      sector: org.sector?.trim() || null,
      issuer: "iMS OS" as const,
    },
    rating:
      r && Number.isFinite(Number(r.value))
        ? {
            value: Math.round(Number(r.value)),
            band: r.band,
            label: r.label ?? null,
            tier: r.tier ?? null,
            tierLabel: r.tier == null ? null : TIER_LABELS[r.tier] ?? null,
          }
        : null,
    compliance: (input.compliance ?? [])
      .filter((c) => c?.standard && Number.isFinite(Number(c.auditReady)))
      .map((c) => ({ standard: String(c.standard).slice(0, 40), auditReady: Math.max(0, Math.min(100, Math.round(Number(c.auditReady)))) })),
    certifications: stamps.filter((s) => s.kind === "certification"),
    insurance: stamps.filter((s) => s.kind === "insurance"),
    policies: stamps.filter((s) => s.kind === "policy"),
    entries: entriesFrom(input.events ?? [], settings),
  };
  const summary = summarise(base);
  const contentHash = hashContent(base);
  return { ...base, summary, contentHash, mrz: mrz(base) };
}

export function summarise(p: { certifications?: Stamp[]; insurance?: Stamp[]; policies?: Stamp[] }): Summary {
  const all = [...(p.certifications ?? []), ...(p.insurance ?? []), ...(p.policies ?? [])];
  const next = all.filter((s) => s.validTo && s.state !== "lapsed").sort((a, b) => a.validTo!.localeCompare(b.validTo!))[0];
  return {
    stamps: all.length,
    valid: all.filter((s) => s.state === "valid").length,
    renewing: all.filter((s) => s.state === "renewing").length,
    lapsed: all.filter((s) => s.state === "lapsed").length,
    nextRenewal: next ? { label: next.label, validTo: next.validTo!, daysLeft: next.daysLeft } : null,
  };
}

/* -------------------------------------------------------------------- views */

export type PassportView = Omit<Passport, ContentSection> &
  Partial<Pick<Passport, ContentSection>> & {
    level: PassportLevel;
    /** Sections not in this view. */
    hidden: ContentSection[];
    /** Hidden sections a shared link would unlock. */
    sharedOnly: ContentSection[];
  };

/** What a viewer sees. Sections above the viewer's level, and internal references, are removed. */
export function viewFor(p: Passport, level: PassportLevel, settings: PassportSettings): PassportView {
  const rank = { public: 0, shared: 1, owner: 2 }[level];
  const need = { public: 0, shared: 1, off: 3 };
  const setting = (k: ContentSection) => settings.sections[k] ?? SECTIONS[k].default;
  const strip = <T extends { sourceId?: string }>(x: T): T => {
    if (level === "owner") return x;
    const { sourceId, ...rest } = x;
    void sourceId;
    return rest as T;
  };
  const v: PassportView = {
    version: p.version,
    issuedAt: p.issuedAt,
    identity: { ...p.identity, companyNumber: level === "owner" || settings.showCompanyNumber ? p.identity.companyNumber : null },
    summary: p.summary,
    contentHash: p.contentHash,
    mrz: p.mrz,
    level,
    hidden: [],
    sharedOnly: [],
  };
  for (const k of CONTENT_SECTIONS) {
    // The owner sees every section, including those switched off.
    const show = level === "owner" || rank >= need[setting(k)];
    if (!show) {
      v.hidden.push(k);
      if (setting(k) === "shared") v.sharedOnly.push(k);
      continue;
    }
    const val = p[k];
    (v as Record<string, unknown>)[k] = Array.isArray(val) ? (val as Array<{ sourceId?: string }>).map(strip) : val;
  }
  // Cover amounts are never public, even when the insurance section is.
  if (v.insurance && level === "public") v.insurance = v.insurance.map((s) => ({ ...s, cover: null }));
  v.summary = summarise(v);
  return v;
}

/* ---------------------------------------------- passport number, MRZ, hashing */

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export const passportNumber = (seed: string) => `IMS${sha256(String(seed)).toUpperCase().slice(0, 6)}`;

const mrzValue = (c: string) => (c === "<" ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
export function checkDigit(s: string) {
  const w = [7, 3, 1];
  let t = 0;
  [...s].forEach((c, i) => {
    t += mrzValue(c) * w[i % 3]!;
  });
  return String(t % 10);
}
const mrzText = (s: string) =>
  String(s)
    .toUpperCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Z0-9]+/g, "<")
    .replace(/^<|<$/g, "");

/** Two machine-readable lines, in the style of a travel passport. */
export function mrz(p: Pick<Passport, "identity" | "issuedAt" | "rating">): [string, string] {
  const pad = (s: string, n: number) => (s + "<".repeat(n)).slice(0, n);
  const l1 = pad(`P<IMS${mrzText(p.identity.name)}`, 44);
  const no = pad(p.identity.passportNo, 9);
  const d = p.issuedAt.slice(2, 10).replace(/-/g, "");
  const r = p.rating ? `${mrzText(p.rating.band).slice(0, 1) || "<"}${String(p.rating.value).padStart(3, "0")}` : "<<<<";
  const t = p.rating?.tier != null ? `T${p.rating.tier}` : "<<";
  const core = pad(`${no}${checkDigit(no)}IMS${r}${t}${d}${checkDigit(d)}`, 43);
  return [l1, core + checkDigit(core)];
}

function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object")
    return `{${Object.keys(x)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((x as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(x ?? null);
}

/**
 * Hash of the evidence, not of the moment it was built: a copy stays current
 * until something real changes. Day counts move daily, so they are left out.
 */
function hashContent(p: Omit<Passport, "summary" | "contentHash" | "mrz">): string {
  const { issuedAt, ...rest } = p;
  void issuedAt;
  const stable = JSON.parse(JSON.stringify(rest), (k, v) => (k === "daysLeft" ? undefined : v));
  return sha256(canonical(stable));
}

/* ------------------------------------------------ signed copies, verification */

export type Report = { v: 1; no: string; at: string; h: string; r: string | null };

const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");

export function signReport(p: Passport, key: Buffer): string {
  const payload: Report = { v: 1, no: p.identity.passportNo, at: p.issuedAt, h: p.contentHash, r: p.rating ? `${p.rating.band}${p.rating.value}` : null };
  const body = b64u(JSON.stringify(payload));
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

export function readReport(token: string, key: Buffer): Report | null {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(createHmac("sha256", key).update(body).digest("base64url"));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const r = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Report;
    return r && r.v === 1 && typeof r.no === "string" && typeof r.h === "string" ? r : null;
  } catch {
    return null;
  }
}

export type Verdict =
  | { genuine: false; message: string }
  | {
      genuine: true;
      current: boolean;
      passportNo: string;
      name: string;
      slug: string | null;
      issuedAt: string;
      ratingThen: string | null;
      ratingNow: string | null;
      message: string;
    };

export function verifyReport(r: Report | null, live: Passport | null, publicSlug: string | null): Verdict {
  if (!r) return { genuine: false, message: "This passport could not be verified. Do not rely on it." };
  if (!live || live.identity.passportNo !== r.no) return { genuine: false, message: "No live passport matches this number." };
  const current = live.contentHash === r.h;
  return {
    genuine: true,
    current,
    passportNo: r.no,
    name: live.identity.name,
    slug: publicSlug,
    issuedAt: r.at,
    ratingThen: r.r,
    ratingNow: live.rating ? `${live.rating.band}${live.rating.value}` : null,
    message: current
      ? "Genuine, and it matches the live passport today."
      : "Genuine, but the passport has changed since this copy was made. See the live version.",
  };
}

/* -------------------------------------------------------------------- badge */

/** A small SVG for websites and email signatures. Always shows the live passport. */
export function badgeSvg(v: PassportView, theme: "dark" | "light" = "dark"): string {
  const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const dark = theme !== "light";
  const bg = dark ? "#0b1530" : "#ffffff";
  const fg = dark ? "#f4f6fb" : "#0b1530";
  const sub = dark ? "#a9b4d0" : "#5b6785";
  const edge = dark ? "#26345e" : "#d9dfeb";
  const rating = v.rating ? `Relyable ${v.rating.band} · ${v.rating.value}` : "Proven live";
  const stamps = `${v.summary.valid} valid stamp${v.summary.valid === 1 ? "" : "s"}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="72" viewBox="0 0 320 72" role="img" aria-label="${esc(v.identity.name)} compliance passport, ${esc(rating)}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b6cff"/><stop offset="1" stop-color="#0f9d6b"/></linearGradient></defs>` +
    `<rect x=".5" y=".5" width="319" height="71" rx="14" fill="${bg}" stroke="${edge}"/>` +
    `<circle cx="36" cy="36" r="19" fill="none" stroke="url(#g)" stroke-width="3"/>` +
    `<path d="M28 36.5l5.5 5.5L45 30.5" fill="none" stroke="url(#g)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<text x="68" y="27" font-family="Inter, Arial, sans-serif" font-size="10" font-weight="700" letter-spacing="1.4" fill="${sub}">COMPLIANCE PASSPORT</text>` +
    `<text x="68" y="46" font-family="Inter, Arial, sans-serif" font-size="15" font-weight="700" fill="${fg}">${esc(String(v.identity.name).slice(0, 28))}</text>` +
    `<text x="68" y="61" font-family="Inter, Arial, sans-serif" font-size="11" fill="${sub}">${esc(rating)} · ${esc(stamps)}</text></svg>`
  );
}
