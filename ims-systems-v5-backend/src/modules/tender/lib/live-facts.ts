/**
 * Answers taken from live iMS records, before the library or ALICE is asked.
 *
 * Pure. Never answers "No" and never guesses "Yes": when a record does not
 * support the answer the result is a gap for a person to fill.
 */
import { parseMoney } from "../../growth/lib/requirements";
import type {
  TenderCertificate,
  TenderFacts,
  TenderQuestion,
  TenderSourceHit,
} from "../types";

export type OkTotal = { ok: number; total: number };
export const INSPECTION_REGIMES = ["LOLER", "PUWER", "PSSR"] as const;
export type InspectionRegime = (typeof INSPECTION_REGIMES)[number];

/** null: the section could not be read, so nothing may be said about it. */
export type LiveEvidence = {
  /** YYYY-MM-DD */
  asOf: string;
  companyNumber: string | null;
  training: OkTotal | null;
  inspections: Record<InspectionRegime, OkTotal> | null;
  incidents: Array<{ date: string; type: string | null }> | null;
  documents: Array<{
    id: string;
    name: string;
    reference: string;
    reviewDate: string | null;
  }> | null;
};

export type LiveResult =
  | { answer: string; key: string; sources: TenderSourceHit[] }
  | { gap: string };

const NARRATIVE =
  /\b(describe|explain|outline|demonstrate|detail how|how (do|does|will|would|are|is) |approach|method statement)\b/i;
const NEGATIVE =
  /enforcement|prosecut|improvement notice|prohibition notice|convict|\bbreach|litigation|insolven|bankrupt|disqualif|blacklist|\bfined?\b|penalt|under investigation/i;
const RATE =
  /riddor|\b(accident|incident|injury)\s+(frequency|incidence)\b|frequency rate|incidence rate|\b(AFR|LTIFR|LTIR|AIR)\b|lost[- ]time/i;
const YES_NO =
  /^\W*(please (confirm|state) (whether|that|if)|confirm (whether|that|if)|do|does|are|is|have|has|can)\b/i;
const HELD = /\b(hold|holds|held|have|has|certifi\w*|accredit\w*|maintain)\b/i;

const COVERS: Array<[string, RegExp]> = [
  ["Employers' liability", /employer[s'’]*\s+liability/i],
  ["Public liability", /public\s+liability/i],
  ["Product liability", /products?\s+liability/i],
  ["Professional indemnity", /professional\s+indemnity/i],
];

const squash = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const day = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const gbp = (n: number): string => `£${Math.round(n).toLocaleString("en-GB")}`;

const cite = (
  kind: string,
  id: string,
  label: string,
  href: string,
  asOf: string
): TenderSourceHit => ({ kind, id, label, score: 1, href, asOf });

const certSource = (c: TenderCertificate, asOf: string) =>
  cite("certificate", c.id, c.name, "/tender?view=evidence", asOf);

export function resolveLive(
  q: Pick<TenderQuestion, "text" | "type">,
  input: {
    evidence: LiveEvidence;
    certificates: TenderCertificate[];
    facts: TenderFacts;
    /** Certificates must be valid on this day (the later of today and due). */
    onDay: string;
  }
): LiveResult | null {
  const { evidence: ev, certificates, facts, onDay } = input;
  const text = q.text;
  const isUpload =
    q.type === "upload" ||
    /\b(attach|upload|enclose|provide (a )?cop(y|ies))\b/i.test(text);

  // People only: no record in iMS can answer these.
  if (NEGATIVE.test(text))
    return { gap: "Legal and enforcement history must be answered by a person" };
  if (/\b(client|customer|trade|contact(able)?)\s+references?\b|\breferees?\b/i.test(text))
    return { gap: "References must be given by a person" };
  if (NARRATIVE.test(text)) return null;
  if (RATE.test(text))
    return {
      gap: "RIDDOR reports and hours worked are not recorded, so rates cannot be calculated",
    };
  if (/\bturnover\b|annual revenue/i.test(text)) {
    const value = facts.turnover?.trim();
    const years = /\b(last|past|previous)\s+(two|three|four|five|[2-9])\b|\byears\b/i;
    if (!value) return { gap: "Turnover is not in your records" };
    if (years.test(text) || YES_NO.test(text))
      return { gap: "Your records hold one turnover figure only" };
    return {
      answer: `Our turnover in the last financial year was ${value}.`,
      key: `turnover:${value}`,
      sources: [
        cite("fact", "turnover", "Company facts", "/tender?view=facts", ev.asOf),
      ],
    };
  }

  // Several questions in one: a single record cannot answer them all.
  if ((text.match(/\?/g) ?? []).length > 1 || text.length > 320) {
    return /\bISO[\s/]?(IEC )?\d{4,5}/i.test(text) && YES_NO.test(text)
      ? { gap: "Asks several things: answer by hand" }
      : null;
  }

  if (/\b(company|registration|registered)\b[^?]{0,30}\bnumber\b/i.test(text) && !/vat/i.test(text)) {
    return ev.companyNumber
      ? {
          answer: ev.companyNumber,
          key: `company:${ev.companyNumber}`,
          sources: [
            cite("organisation", "company", "Organisation details", "/organisation", ev.asOf),
          ],
        }
      : { gap: "Company number is not in your organisation details" };
  }

  const valid = (c: TenderCertificate) => Boolean(c.expires && c.expires >= onDay);

  // ISO certificates. Any ISO question of this shape is settled here, so a
  // similar certificate can never answer for a different standard.
  const isos = [
    ...new Set(
      [...text.matchAll(/\bISO(?:\s*\/\s*IEC)?[\s-]*(\d{4,5})\b/gi)].map((m) => m[1]!)
    ),
  ];
  if (isos.length && HELD.test(text)) {
    if (isUpload) return null;
    const found: TenderCertificate[] = [];
    for (const n of isos) {
      const held = certificates.filter(
        (c) =>
          (c.kind ?? "certificate") === "certificate" &&
          new RegExp(`\\b${n}\\b`).test(`${c.name} ${c.standard ?? ""}`)
      );
      const ok = held.find(valid);
      if (!ok)
        return {
          gap: !held.length
            ? `ISO ${n} is not in your certificates`
            : held.some((c) => !c.expires)
              ? `Your ISO ${n} certificate has no expiry date recorded`
              : `Your ISO ${n} certificate is not valid on ${day(onDay)}`,
        };
      found.push(ok);
    }
    const list = found.map((c) =>
      [
        c.name,
        c.body && `issued by ${c.body}`,
        c.number && `certificate ${c.number}`,
        `valid to ${day(c.expires!)}`,
      ]
        .filter(Boolean)
        .join(", ")
    );
    return {
      answer: `${YES_NO.test(text) ? "Yes. " : ""}${list.join("; ")}.`,
      key: `iso:${list.join("|")}`,
      sources: found.map((c) => certSource(c, ev.asOf)),
    };
  }

  const covers = COVERS.filter(([, re]) => re.test(text));
  if (covers.length) {
    if (isUpload) return null;
    const asked = parseMoney(text);
    // One amount beside several covers is ambiguous.
    if (covers.length > 1 && asked)
      return { gap: "Asks for several covers: answer by hand" };
    const found: Array<[string, TenderCertificate]> = [];
    for (const [label] of covers) {
      const held = certificates.filter(
        (c) =>
          c.kind === "insurance" &&
          squash(c.coverType || c.name).includes(squash(label))
      );
      const ok = held
        .filter(valid)
        .sort((a, b) => (b.coverAmount ?? -1) - (a.coverAmount ?? -1))[0];
      if (!ok)
        return {
          gap: held.length
            ? `Your ${label} policy is not valid on ${day(onDay)}`
            : `${label} insurance is not in your records`,
        };
      if (ok.coverAmount == null)
        return { gap: `Your ${label} cover amount is not recorded` };
      if (asked && ok.coverAmount < asked)
        return {
          gap: `${label}: ${gbp(asked)} asked, you hold ${gbp(ok.coverAmount)}`,
        };
      found.push([label, ok]);
    }
    const list = found.map(([label, c]) =>
      [
        `${label} ${gbp(c.coverAmount!)}`,
        c.body && `insurer ${c.body}`,
        c.number && `policy ${c.number}`,
        `valid to ${day(c.expires!)}`,
      ]
        .filter(Boolean)
        .join(", ")
    );
    return {
      answer: `${YES_NO.test(text) ? "Yes. " : ""}${list.join("; ")}.`,
      key: `cover:${list.join("|")}`,
      sources: found.map(([, c]) => certSource(c, ev.asOf)),
    };
  }

  const wantsFigure = /\b(percentage|proportion|how many|number of|what %|%)/i.test(text);
  const inDate = /\b(up to date|up-to-date|in date|current|overdue)\b/i.test(text);
  const ratio = (
    name: string,
    what: string,
    r: OkTotal | null,
    href: string
  ): LiveResult => {
    if (!r || !r.total) return { gap: `${name} is not in your records` };
    const pct = Math.floor((100 * r.ok) / r.total);
    const figure = `${pct}% of ${what} are in date (${r.ok} of ${r.total})`;
    if (YES_NO.test(text) && r.ok < r.total)
      return { gap: `${figure}, so a plain "Yes" is not supported` };
    return {
      answer: `${YES_NO.test(text) ? "Yes. " : ""}${figure}, as at ${day(ev.asOf)}.`,
      key: `${name}:${r.ok}/${r.total}`,
      sources: [cite("live", name, name, href, ev.asOf)],
    };
  };
  const regime = INSPECTION_REGIMES.filter((r) =>
    new RegExp(`\\b${r}\\b`, "i").test(text)
  );
  if (regime.length && (wantsFigure || inDate)) {
    if (regime.length > 1) return { gap: "Asks about several regimes: answer by hand" };
    return ratio(
      "Inspection register",
      `${regime[0]} inspections`,
      ev.inspections?.[regime[0]!] ?? null,
      "/inventory"
    );
  }
  // A named topic ("first aid trained staff") is not the overall figure.
  if (
    /\b(training|competenc\w+)\b/i.test(text) &&
    (/\b(percentage|proportion|what %)/i.test(text) || (inDate && YES_NO.test(text))) &&
    !/\b(first aid|fire|asbestos|manual handling|gas|electric\w*|height|data protection|safeguarding|equality|apprentice\w*)\b/i.test(text)
  )
    return ratio(
      "Training matrix",
      "required training items",
      ev.training,
      "/training"
    );

  if (
    /\b(how many|number of|total)\b/i.test(text) &&
    /\b(accidents?|incidents?|injur(y|ies)|near[- ]miss(es)?)\b/i.test(text)
  ) {
    if (!ev.incidents) return { gap: "Incident records could not be read" };
    const m = text.match(
      /\b(?:last|past|previous)\s+(?:(\d{1,2}|one|two|three|four|five)\s+)?(years?|months?|12 months)\b/i
    );
    if (!m) return { gap: "Say which period the incident count should cover" };
    const n =
      Number(m[1]) ||
      { one: 1, two: 2, three: 3, four: 4, five: 5 }[(m[1] ?? "one").toLowerCase()] ||
      1;
    const from = new Date(`${ev.asOf}T00:00:00Z`);
    if (/^month/i.test(m[2]!)) from.setUTCMonth(from.getUTCMonth() - n);
    else from.setUTCFullYear(from.getUTCFullYear() - n);
    const start = from.toISOString().slice(0, 10);
    const first = ev.incidents.map((i) => i.date).sort()[0];
    if (!first || first > start)
      return { gap: `Incident records do not go back to ${day(start)}` };
    const rows = ev.incidents.filter((i) => i.date >= start && i.date <= ev.asOf);
    const injuries = /\b(accidents?|injur(y|ies))\b/i.test(text);
    const near = /near[- ]miss/i.test(text);
    if (injuries && near)
      return { gap: "Asks for several counts: answer by hand" };
    if ((injuries || near) && rows.some((i) => !i.type))
      return { gap: "Some incidents in this period have no type recorded" };
    const count = rows.filter((i) =>
      injuries
        ? i.type === "Minor injury" || i.type === "Major injury"
        : near
          ? i.type === "Near miss"
          : true
    ).length;
    const what = injuries ? "injury incident" : near ? "near miss" : "incident";
    const plural =
      count === 1 ? what : near ? "near misses" : `${what}s`;
    return {
      answer: `${count} ${plural} recorded between ${day(start)} and ${day(ev.asOf)}.`,
      key: `incidents:${what}:${count}`,
      sources: [cite("live", "incidents", "Incident register", "/incidents", ev.asOf)],
    };
  }

  if (!isUpload && YES_NO.test(text) && /\b(policy|procedure)\b/i.test(text)) {
    if (!ev.documents) return null;
    const words = new Set(squash(text).split(" "));
    const NOISE = /^(policy|procedure|statement|company|our|the|and|of|a|for|v|\d+)$/;
    const hits = ev.documents.filter((d) => {
      const own = squash(d.name).split(" ").filter((w) => w && !NOISE.test(w));
      return own.length > 0 && own.every((w) => words.has(w));
    });
    if (hits.length !== 1) return null;
    const d = hits[0]!;
    if (d.reviewDate && d.reviewDate < ev.asOf)
      return { gap: `${d.name} was due for review on ${day(d.reviewDate)}` };
    return {
      answer: `Yes. ${d.name}${d.reference ? ` (${d.reference})` : ""} is published${
        d.reviewDate ? ` and next due for review on ${day(d.reviewDate)}` : ""
      }.`,
      key: `doc:${d.id}:${d.reviewDate ?? ""}`,
      sources: [cite("document", d.id, d.name, "/documents", ev.asOf)],
    };
  }
  return null;
}

/** Figures in an answer that none of its sources contain. */
export function unsupportedNumbers(answer: string, sources: string[]): string[] {
  const nums = (s: string) => s.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(\.\d+)?/g) ?? [];
  const allowed = new Set(sources.flatMap(nums));
  return [...new Set(nums(answer))].filter((n) => !allowed.has(n));
}

/** Text a person was asked to complete. */
export const hasPlaceholder = (answer: string): boolean =>
  /\[[^\]]*\b(confirm|complete|insert|tbc|to be confirmed|check)\b[^\]]*\]/i.test(answer) ||
  /\{\{\w+\}\}/.test(answer);
