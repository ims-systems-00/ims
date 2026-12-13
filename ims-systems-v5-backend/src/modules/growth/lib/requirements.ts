/** Structured requirements stated in notice text. */
import type { NoticeRequirement } from "../types";

const ACCREDITATIONS = [
  "Constructionline",
  "SafeContractor",
  "CHAS",
  "Cyber Essentials Plus",
  "Cyber Essentials",
  "NICEIC",
  "Gas Safe",
  "Achilles",
];

const COVERS: Array<[string, RegExp]> = [
  ["Employers' liability", /employer[s'’]*(?:\s*\([^)]*\))?\s+liability/gi],
  ["Public liability", /public\s+liability/gi],
  ["Product liability", /products?\s+liability/gi],
  ["Professional indemnity", /professional\s+indemnity/gi],
];

/** "£10m", "10,000,000 GBP", "£5 million" → pounds. */
export function parseMoney(text: string): number | null {
  const m = text.match(
    /(?:£|GBP)\s*([\d,]+(?:\.\d+)?)\s*(m\b|mn\b|million|k\b)?|([\d,]+(?:\.\d+)?)\s*(m\b|mn\b|million|k\b)?\s*(?:\([^)]{0,30}\)\s*)?GBP/i
  );
  if (!m) return null;
  const n = Number((m[1] ?? m[3] ?? "").replace(/,/g, ""));
  const unit = (m[2] ?? m[4] ?? "").toLowerCase();
  if (!Number.isFinite(n) || n <= 0) return null;
  return n * (unit.startsWith("m") ? 1e6 : unit.startsWith("k") ? 1e3 : 1);
}

const DESIRABLE =
  /\b(desirable|preferred|preferably|ideally|would be an advantage|advantageous|not mandatory)\b/i;
const MANDATORY = /\b(must|shall|required|requires|minimum|mandatory)\b/i;
const EQUIVALENT = /\b(or equivalent|equivalent|or similar)\b/i;
const NEGATED = /\b(not required|no requirement|is not necessary)\b/i;

const sentences = (text: string): string[] =>
  text
    .split(/\n+|(?<=[.;])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);

export function extractNoticeRequirements(input: {
  criteriaText: string;
  description: string;
}): NoticeRequirement[] {
  const out = new Map<string, NoticeRequirement>();
  const add = (r: NoticeRequirement) => {
    const key = `${r.type}|${r.label}`;
    const old = out.get(key);
    // Same item twice: keep the stricter statement.
    if (
      !old ||
      (r.amount ?? 0) > (old.amount ?? 0) ||
      (old.level === "desirable" && r.level === "mandatory")
    ) {
      out.set(key, {
        ...r,
        ...(old?.level === "mandatory" ? { level: "mandatory" as const } : {}),
        ...(old?.orEquivalent || r.orEquivalent ? { orEquivalent: true } : {}),
      });
    } else if (r.orEquivalent) old.orEquivalent = true;
  };

  const scan = (text: string, inCriteria: boolean) => {
    for (const s of sentences(text)) {
      if (NEGATED.test(s)) continue;
      // Descriptions mention standards in passing: require a demand word.
      if (!inCriteria && !MANDATORY.test(s) && !DESIRABLE.test(s)) continue;
      const level = DESIRABLE.test(s)
        ? ("desirable" as const)
        : ("mandatory" as const);
      const base = {
        level,
        quote: s.slice(0, 400),
        ...(EQUIVALENT.test(s) ? { orEquivalent: true } : {}),
      };
      for (const m of s.matchAll(/\bISO(?:\s*\/\s*IEC)?[\s-]*(\d{4,5})\b/gi)) {
        add({ ...base, type: "certificate", label: `ISO ${m[1]}` });
      }
      let rest = s;
      for (const name of ACCREDITATIONS) {
        const re = new RegExp(`\\b${name.replace(/ /g, "\\s+")}\\b`, "i");
        if (!re.test(rest)) continue;
        rest = rest.replace(re, " ");
        const grade = s.match(
          new RegExp(
            `${name.replace(/ /g, "\\s+")}\\W{1,3}(?:level\\s+)?(bronze|silver|gold|platinum)\\b`,
            "i"
          )
        )?.[1];
        add({
          ...base,
          type: "accreditation",
          label: name,
          ...(grade
            ? { grade: grade[0]!.toUpperCase() + grade.slice(1).toLowerCase() }
            : {}),
        });
      }
      // Each cover's amount is the money before the next cover is named.
      const hits = COVERS.flatMap(([label, re]) =>
        [...s.matchAll(re)].map((m) => ({ label, at: m.index }))
      ).sort((a, b) => a.at - b.at);
      hits.forEach((h, i) => {
        const after = s.slice(h.at, hits[i + 1]?.at);
        const before = i === 0 ? s.slice(0, h.at) : "";
        const amount = parseMoney(after) ?? parseMoney(before);
        add({
          ...base,
          type: "insurance",
          label: h.label,
          ...(amount ? { amount } : {}),
        });
      });
      if (/\b(annual|minimum|yearly)\b[^.]{0,40}\bturnover\b/i.test(s)) {
        const amount = parseMoney(s);
        if (amount)
          add({ ...base, type: "turnover", label: "Annual turnover", amount });
      }
    }
  };
  scan(input.criteriaText, true);
  scan(input.description, false);
  return [...out.values()].slice(0, 40);
}

const squash = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9£]+/g, " ").trim();

/** Drops ALICE items whose quote is not in the notice. */
export function verifyQuotes(
  items: NoticeRequirement[],
  text: string
): NoticeRequirement[] {
  const hay = squash(text);
  return items.filter((r) => {
    const q = squash(r.quote);
    if (q.length < 8 || !hay.includes(q)) return false;
    // Numbers must come from the quote, not from the model.
    return (
      r.amount === undefined ||
      parseMoney(r.quote) === r.amount ||
      new RegExp(`\\b${r.amount}\\b`).test(r.quote.replace(/,/g, ""))
    );
  });
}
