/**
 * Answers linked to their source record. Each factual sentence in a bid answer
 * points to the live iMS OS record behind it; the link is re-checked at
 * sign-off and export; buyers can check a reference on a public proof page
 * without seeing the file.
 *
 * Ported from growth/bids/citations.js.
 */

const DAY = 864e5;
const d = (x: string | Date) => (x instanceof Date ? x : new Date(x));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtDay = (x: string | Date) => {
  const t = d(x);
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
};

/** A record an answer can cite: a certificate, policy, register, metric or library answer. */
export type EvidenceRecord = {
  id: string;
  label: string;
  kind?: string;
  source?: string;
  module?: string;
  issuer?: string | null;
  validTo?: string | null;
  reviewDate?: string | null;
  status?: string | null;
  verified?: boolean;
  verifiedBy?: string | null;
  amount?: number | null;
  statement?: string | null;
  text?: string | null;
  hash?: string | null;
  version?: string | null;
  archived?: boolean;
  href?: string | null;
};

export type Dates = {
  deadline?: string | Date | null;
  contractStart?: string | Date | null;
  now?: Date;
};

export type Validity = {
  usable: boolean;
  level: "ok" | "warn" | "expired" | "stale";
  note: string;
};

export function validity(rec: EvidenceRecord, { deadline, contractStart, now = new Date() }: Dates = {}): Validity {
  if (rec.validTo) {
    if (d(rec.validTo) < d(now)) return { usable: false, level: "expired", note: `Expired ${fmtDay(rec.validTo)}` };
    if (deadline && d(rec.validTo) < d(deadline))
      return { usable: false, level: "expired", note: `Expires ${fmtDay(rec.validTo)}, before the deadline` };
    if (contractStart && d(rec.validTo) < d(contractStart))
      return { usable: true, level: "warn", note: `Expires ${fmtDay(rec.validTo)}, before the contract starts` };
  }
  if (rec.reviewDate && d(rec.reviewDate) < d(now))
    return { usable: false, level: "stale", note: `Review overdue since ${fmtDay(rec.reviewDate)}` };
  if (rec.status && /draft|superseded|archived/i.test(rec.status))
    return { usable: false, level: "stale", note: `Not the approved version (${rec.status})` };
  return { usable: true, level: "ok", note: rec.verified === false ? "Self-declared, not yet verified" : "" };
}

/** FNV-1a fingerprint of a string. */
export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Changes whenever anything a buyer relies on changes. */
export function recordRev(rec: Partial<EvidenceRecord> = {}): string {
  return fnv(
    [rec.hash, rec.version, rec.validTo, rec.reviewDate, rec.status, rec.amount, rec.label, rec.statement]
      .map((v) => v ?? "")
      .join("|")
  );
}

const FIG =
  /£\s?[\d,.]+\s*(?:m|k|million)?|\d[\d,.]*\s?%|\b\d+\.\d+\b|\b[A-Z]{1,4}-\d{3,}\b|\b\d{2,}(?:[.,]\d+)*\b|\b\d+\b(?=\s+(?:staff|employees|engineers|people|days|years|months|sites|audits|records|suppliers|risks))/g;
const SPECIFIC = /\b(ISO\s?\d{4,5}|Cyber Essentials|SSIP|CHAS|Constructionline|SafeContractor|Gas Safe|NICEIC|NAPIT|RIDDOR|LOLER)\b/i;
const ASSERT =
  /\b(certified|accredited|certificate|ISO\s?\d{4,5}|insur|cover|liability|trained|competen|inspect|audit|policy|statement|register|approved|verified|RIDDOR|non-conformit|corrective|scheme|registered|Cyber Essentials|SSIP|CHAS|Constructionline|Gas Safe|NICEIC)/i;

export const figuresIn = (s: string) => [
  ...new Set(
    (String(s).replace(/\[\d+\]/g, "").match(FIG) || []).map((f) => f.trim().replace(/[.,]$/, ""))
  ),
];
const norm = (s: string) => String(s).replace(/,/g, "").replace(/\s+/g, " ").toLowerCase();
const splitSentences = (text: string) =>
  String(text)
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?](?:\s?\[\d+\])*)\s+(?=[A-Z0-9£"'(])/)
    .filter(Boolean);

export type Claim = {
  i: number;
  text: string;
  refs: number[];
  figures: string[];
  specific: boolean;
  commitment: boolean;
  factual: boolean;
};

export function claimsOf(text: string): Claim[] {
  return splitSentences(text).map((s, i) => {
    const refs = [...s.matchAll(/\[(\d+)\]/g)].map((m) => +m[1]!);
    const figures = figuresIn(s);
    const plain = s.replace(/\[\d+\]/g, "");
    const commitment = /\b(will|shall|commit to|undertake to)\b/i.test(plain);
    const specific = !commitment && (figures.length > 0 || SPECIFIC.test(plain));
    return {
      i,
      text: s.replace(/\s?\[\d+\]/g, "").trim(),
      refs,
      figures,
      specific,
      commitment: commitment && (figures.length > 0 || SPECIFIC.test(plain)),
      factual: specific || ASSERT.test(plain),
    };
  });
}

export type Citation = {
  n: number;
  id: string;
  label: string;
  missing?: boolean;
  module?: string;
  source?: string;
  kind?: string;
  issuer?: string | null;
  validTo?: string | null;
  reviewDate?: string | null;
  verified?: boolean;
  usable: boolean;
  level: string;
  note: string;
  rev?: string;
  href?: string | null;
  proof?: string | null;
  checkedAt?: string;
  used?: boolean;
};

export type CiteIssue = {
  kind:
    | "broken-ref"
    | "commitment"
    | "uncited"
    | "general"
    | "unusable-source"
    | "missing-source"
    | "figure-not-in-source";
  claim: number;
  text: string;
  message: string;
  ref?: number;
  figures?: string[];
};

export type CiteResult = {
  text: string;
  claims: Claim[];
  citations: Citation[];
  issues: CiteIssue[];
  coverage: { claims: number; cited: number; pct: number; sources: number; verified: number; verifiedPct: number };
};

export const BLOCKING = ["uncited", "figure-not-in-source", "broken-ref", "missing-source", "unusable-source"];

function parseMoney(f: string): number | null {
  const m = String(f).match(/£\s?([\d,.]+)\s*(m|million|k)?/i);
  if (!m) return null;
  let v = parseFloat(m[1]!.replace(/,/g, ""));
  if (/^m/i.test(m[2] || "")) v *= 1e6;
  else if (/^k/i.test(m[2] || "")) v *= 1e3;
  return v;
}

export function cite(
  answer: { text?: string; sources?: string[] } = {},
  records: EvidenceRecord[] = [],
  {
    deadline,
    contractStart,
    now = new Date(),
    proofUrl = null,
  }: Dates & { proofUrl?: ((x: { recordId: string; rev: string }) => string) | null } = {}
): CiteResult {
  const byId = new Map(records.map((r) => [r.id, r]));
  const dates = { deadline, contractStart, now };
  const citations: Citation[] = (answer.sources || []).map((id, k) => {
    const r = byId.get(id);
    const n = k + 1;
    if (!r)
      return { n, id, missing: true, label: "Record not found", level: "missing", usable: false, note: "This record is no longer in iMS OS" };
    const v = validity(r, dates);
    return {
      n,
      id,
      label: r.label,
      module: r.module,
      source: r.source,
      kind: r.kind,
      issuer: r.issuer || null,
      validTo: r.validTo || null,
      reviewDate: r.reviewDate || null,
      verified: r.verified !== false,
      usable: v.usable,
      level: v.level,
      note: v.note,
      rev: recordRev(r),
      href: r.href ?? null,
      proof: proofUrl && r.kind !== "answer" ? proofUrl({ recordId: r.id, rev: recordRev(r) }) : null,
      checkedAt: d(now).toISOString(),
    };
  });
  const claims = claimsOf(answer.text || "");
  const issues: CiteIssue[] = [];
  for (const c of claims) {
    const bad = c.refs.filter((n) => !citations[n - 1]);
    if (bad.length)
      issues.push({ kind: "broken-ref", claim: c.i, text: c.text, message: `[${bad.join("], [")}] does not point to a record` });
    if (c.commitment && !c.refs.length) {
      issues.push({ kind: "commitment", claim: c.i, text: c.text, message: "A commitment to the buyer. Check you can deliver it" });
      continue;
    }
    if (c.factual && !c.refs.length) {
      issues.push(
        c.specific
          ? { kind: "uncited", claim: c.i, text: c.text, message: "States a specific fact with no source. Link a record or remove the claim" }
          : { kind: "general", claim: c.i, text: c.text, message: "General claim with no source. Fine as an opening line if the next sentence proves it" }
      );
      continue;
    }
    const cited = c.refs.map((n) => citations[n - 1]).filter((x): x is Citation => !!x);
    for (const x of cited)
      if (!x.missing && !x.usable)
        issues.push({ kind: "unusable-source", claim: c.i, ref: x.n, text: c.text, message: `[${x.n}] ${x.label}: ${x.note}` });
    for (const x of cited)
      if (x.missing) issues.push({ kind: "missing-source", claim: c.i, ref: x.n, text: c.text, message: `[${x.n}] ${x.note}` });
    const ctx = norm(
      cited
        .map((x) => {
          const r = byId.get(x.id);
          return `${r?.label || ""} ${r?.statement || r?.text || ""} ${r?.amount || ""}`;
        })
        .join(" ")
    );
    const lost = c.figures.filter(
      (f) =>
        !ctx.includes(norm(f)) &&
        !ctx.includes(norm(f).replace(/\s/g, "")) &&
        !ctx.includes(String(parseMoney(f) ?? "\u0000"))
    );
    if (cited.length && lost.length)
      issues.push({
        kind: "figure-not-in-source",
        claim: c.i,
        text: c.text,
        figures: lost,
        message: `${lost.join(", ")} not found in the cited record${cited.length > 1 ? "s" : ""}`,
      });
  }
  const used = new Set(claims.flatMap((c) => c.refs));
  citations.forEach((x) => {
    x.used = used.has(x.n);
  });
  const factual = claims.filter((c) => c.specific || (c.factual && c.refs.length));
  const citedClaims = factual.filter(
    (c) => c.refs.length && !issues.some((i) => i.claim === c.i && i.kind !== "uncited")
  );
  const live = citations.filter((x) => !x.missing);
  return {
    text: answer.text || "",
    claims,
    citations,
    issues,
    coverage: {
      claims: factual.length,
      cited: citedClaims.length,
      pct: factual.length ? Math.round((citedClaims.length / factual.length) * 100) : 100,
      sources: live.length,
      verified: live.filter((x) => x.verified).length,
      verifiedPct: live.length ? Math.round((live.filter((x) => x.verified).length / live.length) * 100) : 0,
    },
  };
}

export type RecheckChange = {
  n: number;
  id: string;
  label: string;
  kind: "removed" | "lapsed" | "changed";
  message: string;
};

/** Run at sign-off and export: what changed since the answer was written. */
export function recheck(citations: Citation[] = [], records: EvidenceRecord[] = [], dates: Dates = {}) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const changes: RecheckChange[] = [];
  for (const c of citations) {
    if (c.missing || String(c.id).startsWith("library:")) continue;
    const r = byId.get(c.id);
    if (!r || r.archived) {
      changes.push({ n: c.n, id: c.id, label: c.label, kind: "removed", message: `${c.label} has been removed from iMS OS` });
      continue;
    }
    const v = validity(r, dates);
    if (!v.usable) changes.push({ n: c.n, id: c.id, label: r.label, kind: "lapsed", message: `${r.label}: ${v.note}` });
    else if (c.rev && recordRev(r) !== c.rev)
      changes.push({
        n: c.n,
        id: c.id,
        label: r.label,
        kind: "changed",
        message: `${r.label} has changed since this answer was written. Check the wording still matches`,
      });
  }
  return { ok: !changes.some((x) => x.kind !== "changed"), changes, checkedAt: d(dates.now || new Date()).toISOString() };
}

export type AppendixRow = {
  key: number;
  id: string;
  label: string;
  module?: string;
  issuer?: string | null;
  status: string;
  verified: string;
  proof?: string | null;
  answers: string[];
};

/** The "Evidence references" page in an exported bid. */
export function appendix(results: Array<{ ref: string; cite: CiteResult }> = []): AppendixRow[] {
  const rows: AppendixRow[] = [];
  const seen = new Map<string, number>();
  for (const r of results)
    for (const c of r.cite.citations) {
      if (c.missing || !c.used) continue;
      if (!seen.has(c.id)) {
        seen.set(c.id, rows.length + 1);
        rows.push({
          key: rows.length + 1,
          id: c.id,
          label: c.label,
          module: c.module,
          issuer: c.issuer,
          status: c.validTo ? `Valid to ${fmtDay(c.validTo)}` : c.reviewDate ? `Next review ${fmtDay(c.reviewDate)}` : "Current",
          verified: c.verified ? "Verified" : "Self-declared",
          proof: c.proof,
          answers: [],
        });
      }
      rows[seen.get(c.id)! - 1]!.answers.push(`${r.ref}[${c.n}]`);
    }
  return rows;
}

/* ---------- buyer proof link ---------- */

const b64u = (s: string) =>
  Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();

export function proofPayload(
  { orgId, recordId, rev, tenderId = null }: { orgId: string; recordId: string; rev: string; tenderId?: string | null },
  sign: (body: string) => string
): string {
  const body = b64u(JSON.stringify({ o: orgId, r: recordId, v: rev, t: tenderId }));
  return `${body}.${sign(body)}`;
}

export function readProof(
  token: string,
  sign: (body: string) => string,
  safeEqual: (a: string, b: string) => boolean = (a, b) => a === b
): { orgId: string; recordId: string; rev: string; tenderId: string | null } | null {
  const [body, sig] = String(token).split(".");
  if (!body || !sig || !/^[\w-]+$/.test(body + sig)) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const p = JSON.parse(unb64u(body)) as { o?: string; r?: string; v?: string; t?: string | null };
    return p && p.o && p.r ? { orgId: p.o, recordId: p.r, rev: p.v ?? "", tenderId: p.t || null } : null;
  } catch {
    return null;
  }
}

/** What a buyer sees: never the file, statement text or certificate numbers. */
export function publicProof(rec: EvidenceRecord | null | undefined, citedRev: string, dates: Dates = {}) {
  if (!rec || rec.archived)
    return { status: "withdrawn" as const, message: "This evidence is no longer held by the supplier" };
  const v = validity(rec, dates);
  return {
    label: String(rec.label || "")
      .replace(/\b[A-Z]{2,4}-\d{3,}\b/g, "")
      .replace(/\s{2,}/g, " ")
      .trim(),
    kind: rec.kind,
    module: rec.module,
    issuer: rec.issuer || null,
    validTo: rec.validTo || null,
    reviewDate: rec.reviewDate || null,
    status: v.usable ? (v.level === "warn" ? "current, renewal due" : "current") : v.level,
    verified: rec.verified !== false,
    verifiedBy: rec.verifiedBy || null,
    unchangedSinceBid: recordRev(rec) === citedRev,
    checkedAt: d(dates.now || new Date()).toISOString(),
  };
}

export { DAY };
