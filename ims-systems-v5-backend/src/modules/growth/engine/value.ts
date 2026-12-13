/**
 * Business value: how live compliance, revenue quality and the evidence iMS OS
 * holds look to an investor or a buyer. A readiness model, not a valuation, a
 * credit rating or investment advice. The multiple range always comes from the
 * owner or their adviser. Ported from growth/value/value.js.
 */

import { publicProof, recordRev, validity, type Dates } from "./citations";
import type { ValueContract } from "./contracts";

export const MODEL = "iMS OS business value model v0.1 (illustrative)";
export const DISCLAIMER =
  "An indicative readiness view for discussion with your advisers. Not a valuation, a credit rating or investment advice.";
const DAY = 864e5;
const d = (x: string | Date) => (x instanceof Date ? x : new Date(x));
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const gbp = (v: number) =>
  v >= 995000 ? `£${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}m` : `£${Math.round(v / 1000)}k`;
const sum = (a: number[]) => a.reduce((s, x) => s + (+x || 0), 0);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export type FinancialYear = { year: string; revenue: number; ebitda: number | null };
export type Customer = { name: string; revenue: number; recurring?: boolean; aggregate?: boolean; count?: number };
export type Financials = {
  years: FinancialYear[];
  customers: Customer[];
  contracts: ValueContract[];
  multiple: { low: number; high: number; source: string } | null;
};

/** Evidence a buyer's diligence relies on; one per checklist key. */
export type ValueEvidence = {
  key: string;
  id: string;
  label: string;
  module?: string;
  validTo?: string | null;
  reviewDate?: string | null;
  status?: string | null;
  verified?: boolean;
  renewalBooked?: boolean;
  open?: number;
};

export const RENEWAL_WINDOW_DAYS = 90;

type Dependency = {
  key: string;
  label: string;
  annualValue: number;
  contracts: string[];
  lapses: Array<{ contract: string; on: string | null; why: string }>;
};

export function revenueQuality(f: Partial<Financials> = {}, { now = new Date(), evidence = [] as ValueEvidence[] } = {}) {
  const years = f.years || [];
  const last: Partial<FinancialYear> = years.at(-1) || {};
  const prev = years.at(-2);
  const all = f.customers || [];
  const ttm = Number(last.revenue) || sum(all.map((c) => c.revenue));
  const ebitda = last.ebitda == null ? null : Number(last.ebitda);
  const custTotal = sum(all.map((c) => c.revenue)) || ttm;
  const cust = all.filter((c) => !c.aggregate).sort((a, b) => b.revenue - a.revenue);
  const live = (f.contracts || []).filter((c) => d(c.end) > now);
  const ahead = (months: number) =>
    sum(
      live.map((c) => {
        const from = Math.max(+now, +d(c.start));
        const to = Math.min(+d(c.end), +now + months * 30.44 * DAY);
        return to > from ? (c.annualValue * (to - from)) / (365.25 * DAY) : 0;
      })
    );
  const backlog = { m12: Math.round(ahead(12)), m24: Math.round(ahead(24)), m36: Math.round(ahead(36)), total: Math.round(ahead(1200)) };
  const ev = new Map(evidence.map((e) => [e.key, e]));
  const dep = new Map<string, Dependency>();
  for (const c of live)
    for (const k of c.requires || []) {
      const e = ev.get(k);
      const x = dep.get(k) || { key: k, label: e?.label || LABEL[k] || k, annualValue: 0, contracts: [], lapses: [] };
      x.annualValue += c.annualValue;
      x.contracts.push(c.id);
      if (!e) x.lapses.push({ contract: c.id, on: null, why: "Not held" });
      else if (e.validTo && d(e.validTo) < now) x.lapses.push({ contract: c.id, on: e.validTo, why: "Expired" });
      else if (e.validTo && !e.renewalBooked && (+d(e.validTo) - +now) / DAY <= RENEWAL_WINDOW_DAYS)
        x.lapses.push({
          contract: c.id,
          on: e.validTo,
          why: `Expires in ${Math.ceil((+d(e.validTo) - +now) / DAY)} days, no renewal booked`,
        });
      dep.set(k, x);
    }
  const depends = [...dep.values()].sort((a, b) => b.annualValue - a.annualValue);
  const growthPct =
    prev && prev.revenue ? Math.round(((Number(last.revenue) - prev.revenue) / prev.revenue) * 1000) / 10 : null;
  return {
    ttm,
    ebitda,
    margin: ebitda != null && ttm ? Math.round((ebitda / ttm) * 1000) / 10 : null,
    growthPct,
    years,
    recurringPct: pct(sum(all.filter((c) => c.recurring).map((c) => c.revenue)), custTotal),
    contractedPct: pct(backlog.m12, ttm),
    backlog,
    topCustomer: cust[0] ? { name: cust[0].name, pct: pct(cust[0].revenue, custTotal) } : null,
    top5Pct: pct(sum(cust.slice(0, 5).map((c) => c.revenue)), custTotal),
    customers: cust.length + sum(all.filter((c) => c.aggregate).map((c) => c.count || 0)),
    depends,
    atRisk: depends
      .filter((x) => x.lapses.length)
      .map((x) => ({
        ...x,
        why: x.lapses[0]!.why,
        renewBy: x.lapses.map((l) => l.on).filter((v): v is string => !!v).sort()[0] || null,
      })),
    atRiskValue: sum(depends.filter((x) => x.lapses.length).map((x) => x.annualValue)),
    fromGrowthEngine: {
      contracts: live.filter((c) => c.source === "growth").length,
      annualValue: sum(live.filter((c) => c.source === "growth").map((c) => c.annualValue)),
    },
  };
}

export type RevenueQuality = ReturnType<typeof revenueQuality>;

type Deal = "price" | "retention" | "indemnity" | "condition" | "fix";
type AreaItem = { key: string; label: string; deal: Deal; weight: number; optional: boolean; alt?: string[] };
const I = (key: string, label: string, deal: Deal, o: Partial<AreaItem> = {}): AreaItem => ({
  key,
  label,
  deal,
  weight: 1,
  optional: false,
  ...o,
});

export const AREAS: Array<{ key: string; label: string; items: AreaItem[] }> = [
  { key: "corporate", label: "Corporate and ownership", items: [I("incorporation", "Certificate of incorporation and constitution", "fix"), I("orgChart", "Organisation chart and key people", "fix")] },
  { key: "financial", label: "Financial", items: [I("accounts", "Filed accounts, last two years", "price", { weight: 2 }), I("financials", "Revenue and EBITDA by year", "price", { weight: 2 }), I("vat", "VAT registration", "fix"), I("bankReference", "Bank reference", "fix", { optional: true })] },
  { key: "commercial", label: "Customers and contracts", items: [I("contracts", "Contract register with values and end dates", "price", { weight: 2 }), I("references", "Client references and case studies", "fix")] },
  { key: "people", label: "People", items: [I("training", "Training and competence records", "indemnity"), I("equalityPolicy", "Equality, diversity and inclusion policy", "fix"), I("dbs", "DBS checks", "condition", { optional: true })] },
  { key: "safety", label: "Health and safety", items: [I("healthSafetyPolicy", "Health and safety policy", "indemnity", { weight: 2 }), I("incidents", "Incident and RIDDOR history", "indemnity", { weight: 2 }), I("risks", "Risk assessments in date", "indemnity"), I("iso45001", "ISO 45001 certificate", "fix", { optional: true }), I("loler", "LOLER and statutory inspections", "indemnity", { optional: true })] },
  { key: "insurance", label: "Insurance", items: [I("employersLiability", "Employers' liability insurance", "condition", { weight: 2 }), I("publicLiability", "Public liability insurance", "condition", { weight: 2 }), I("professionalIndemnity", "Professional indemnity insurance", "condition", { optional: true }), I("productLiability", "Product liability insurance", "condition", { optional: true })] },
  { key: "data", label: "Data protection and cyber", items: [I("gdpr", "Data protection (UK GDPR) policy", "indemnity"), I("cyberEssentials", "Cyber Essentials (or ISO 27001)", "indemnity", { alt: ["cyberEssentialsPlus", "iso27001"] })] },
  { key: "environment", label: "Environment and carbon", items: [I("environmentalPolicy", "Environmental policy", "fix"), I("carbonReductionPlan", "Carbon reduction plan", "fix"), I("iso14001", "ISO 14001 certificate", "fix", { optional: true })] },
  { key: "quality", label: "Quality and accreditations", items: [I("iso9001", "ISO 9001 certificate", "fix"), I("ssip", "SSIP accreditation", "fix", { optional: true })] },
  { key: "governance", label: "Governance and ethics", items: [I("antiBribery", "Anti-bribery and corruption policy", "indemnity"), I("modernSlavery", "Modern slavery statement", "fix"), I("businessContinuity", "Business continuity plan", "fix")] },
];
export const OPTIONAL_KEYS = AREAS.flatMap((a) => a.items.filter((i) => i.optional).map((i) => i.key));
export const LABEL: Record<string, string> = Object.fromEntries(AREAS.flatMap((a) => a.items.map((i) => [i.key, i.label])));
export const DEAL: Record<Deal, string> = {
  price: "Price reduction",
  retention: "Retention or escrow",
  indemnity: "Specific indemnity",
  condition: "Condition to completion",
  fix: "Fix before completion",
};
const FIX: Record<string, string> = {
  incidents: "Incidents",
  risks: "Risk Register",
  training: "Training (Org Matrix)",
  contracts: "Growth › Won work",
  financials: "Growth › Business value",
  loler: "Inventory",
};
const order = (k: Deal) => ["condition", "price", "indemnity", "retention", "fix"].indexOf(k);

export type DdStatus = "ready" | "self" | "stale" | "gap" | "issue";

export function diligence(evidence: ValueEvidence[] = [], { now = new Date(), applies = [] as string[] } = {}) {
  const ev = new Map<string, ValueEvidence>();
  for (const e of evidence)
    if (!ev.has(e.key) || (e.validTo || "") > (ev.get(e.key)!.validTo || "")) ev.set(e.key, e);
  const areas = AREAS.map((a) => {
    const items = a.items
      .filter((i) => !i.optional || applies.includes(i.key))
      .map((i) => {
        const e = [i.key, ...(i.alt || [])].map((k) => ev.get(k)).find(Boolean);
        let status: DdStatus = "gap";
        let note = "Not in iMS OS";
        if (e) {
          const v = validity(e, { now });
          status = !v.usable ? "stale" : e.open ? "issue" : e.verified === false ? "self" : "ready";
          note = !v.usable
            ? v.note
            : e.open
              ? `${e.open} open ${e.open === 1 ? "item" : "items"}`
              : e.verified === false
                ? "Self-declared, not verified"
                : v.note || "Current";
        }
        return {
          ...i,
          status,
          note,
          record: e
            ? { id: e.id, label: e.label, module: e.module, validTo: e.validTo || null, verified: e.verified !== false, rev: recordRev(e) }
            : null,
          fixIn:
            FIX[i.key] ||
            (["incorporation", "accounts", "vat", "bankReference", "references", "orgChart"].includes(i.key)
              ? "Trust Centre"
              : "Trust Centre or Documents"),
        };
      });
    const w = sum(items.map((i) => i.weight));
    const got = sum(items.map((i) => i.weight * (i.status === "ready" ? 1 : i.status === "self" ? 0.6 : 0)));
    return { key: a.key, label: a.label, items, readiness: w ? Math.round((got / w) * 100) : 100 };
  });
  const all = areas.flatMap((a) => a.items.map((i) => ({ ...i, area: a.label })));
  const W = sum(all.map((i) => i.weight));
  const G = sum(all.map((i) => i.weight * (i.status === "ready" ? 1 : i.status === "self" ? 0.6 : 0)));
  const findings = all
    .filter((i) => i.status !== "ready")
    .map((i) => {
      const deal: Deal = i.status === "self" ? "fix" : i.deal;
      return { key: i.key, area: i.area, label: i.label, status: i.status, note: i.note, deal, treatment: DEAL[deal], fixIn: i.fixIn, weight: i.weight };
    })
    .sort((a, b) => order(a.deal) - order(b.deal) || b.weight - a.weight);
  const dataroom = areas.map((a, n) => ({
    folder: `${n + 1} ${a.label}`,
    items: a.items.map((i, k) => ({ ref: `${n + 1}.${k + 1}`, key: i.key, label: i.label, status: i.status, record: i.record })),
  }));
  return {
    readiness: W ? Math.round((G / W) * 100) : 100,
    areas,
    findings,
    dataroom,
    counts: { items: all.length, ready: all.filter((i) => i.status === "ready").length, open: findings.length },
  };
}

export type Diligence = ReturnType<typeof diligence>;

type Linear = { pivot: number; per: number; min: number; max: number };
export const WEIGHTS = {
  band: { A: 0.15, B: 0.08, C: -0.05, D: -0.15, E: -0.25 } as Record<string, number>,
  verifiedTier: 0.05,
  readiness: { pivot: 75, per: 0.005, min: -0.15, max: 0.12 } as Linear,
  blockingFinding: -0.04,
  blockingCap: -0.2,
  topCustomer: { pivot: 15, per: -0.012, min: -0.2, max: 0.05 } as Linear,
  contracted: { pivot: 30, per: 0.003, min: -0.08, max: 0.1 } as Linear,
  recurring: { pivot: 40, per: 0.002, min: -0.05, max: 0.06 } as Linear,
  growth: { pivot: 3, per: 0.006, min: -0.1, max: 0.06 } as Linear,
  lapsingDependency: -0.04,
  lapsingCap: -0.15,
};
const step = (w: Linear, x: number) => clamp((x - w.pivot) * w.per, w.min, w.max);

export type ComplianceScore = { value: number; band: string; tier: number | null } | null;
export type Factor = { key: string; label: string; value: string; effect: number; note: string };

export function profile({ quality: q, dd, score = null }: { quality: RevenueQuality; dd: Diligence; score?: ComplianceScore }) {
  const W = WEIGHTS;
  const f: Factor[] = [];
  const add = (key: string, label: string, value: string, effect: number, note: string) =>
    f.push({ key, label, value, effect: Math.round(effect * 100) / 100, note });
  if (score?.band)
    add(
      "compliance",
      "Live compliance",
      `${score.band} · ${score.value}${score.tier != null ? ` · Tier ${score.tier}` : ""}`,
      (W.band[score.band] || 0) + ((score.tier ?? 0) >= 2 ? W.verifiedTier : 0),
      (score.tier ?? 0) >= 2 ? "Verified evidence, refreshed from systems of record" : "Mostly self-declared evidence"
    );
  add("diligence", "Due diligence readiness", `${dd.readiness}%`, step(W.readiness, dd.readiness), `${dd.counts.ready} of ${dd.counts.items} items ready`);
  const blocking = dd.findings.filter((x) => ["condition", "price", "indemnity"].includes(x.deal));
  if (blocking.length)
    add(
      "findings",
      "Open findings a buyer would price or protect against",
      String(blocking.length),
      Math.max(W.blockingCap, blocking.length * W.blockingFinding),
      blocking.slice(0, 3).map((x) => x.label).join(", ")
    );
  if (q.topCustomer)
    add(
      "concentration",
      "Largest customer",
      `${q.topCustomer.pct}% of revenue`,
      step(W.topCustomer, q.topCustomer.pct),
      q.topCustomer.pct > 20 ? "Buyers usually discount or ask for an earn-out above 20%" : "Spread across customers"
    );
  add("contracted", "Contracted revenue, next 12 months", `${q.contractedPct}% of revenue`, step(W.contracted, q.contractedPct), `${gbp(q.backlog.m12)} already under contract`);
  add("recurring", "Recurring revenue", `${q.recurringPct}%`, step(W.recurring, q.recurringPct), "");
  if (q.growthPct != null) add("growth", "Revenue growth", `${q.growthPct > 0 ? "+" : ""}${q.growthPct}%`, step(W.growth, q.growthPct), "");
  if (q.atRisk.length)
    add(
      "dependency",
      "Contracted revenue resting on expired or lapsing evidence",
      `${gbp(q.atRiskValue)} a year`,
      Math.max(W.lapsingCap, q.atRisk.length * W.lapsingDependency),
      q.atRisk.map((x) => `${x.label} (${x.why.toLowerCase()})`).join("; ")
    );
  const position = clamp(0.5 + sum(f.map((x) => x.effect)), 0.05, 0.95);
  return {
    level: (position >= 0.65 ? "Low" : position >= 0.4 ? "Moderate" : "Elevated") as "Low" | "Moderate" | "Elevated",
    position: Math.round(position * 100) / 100,
    factors: f,
    model: MODEL,
    disclaimer: DISCLAIMER,
  };
}

export type Profile = ReturnType<typeof profile>;

export type ValueRange =
  | { ready: false; message: string; position: number }
  | {
      ready: true;
      ebitda: number;
      multiple: { low: number; high: number; source: string };
      low: number;
      high: number;
      indicative: number;
      impliedMultiple: number;
      position: number;
      disclaimer: string;
    };

export function valueRange(f: Partial<Financials>, prof: Profile, q: RevenueQuality): ValueRange {
  const e = q?.ebitda ?? f.years?.at(-1)?.ebitda ?? null;
  const m = f.multiple;
  if (!(e != null && e > 0) || !m || !(m.low > 0) || !(m.high >= m.low))
    return {
      ready: false,
      position: prof.position,
      message: "Add EBITDA and the multiple range your adviser uses to see an indicative range",
    };
  const low = e * m.low;
  const high = e * m.high;
  const at = low + (high - low) * prof.position;
  return {
    ready: true,
    ebitda: e,
    multiple: m,
    low: Math.round(low),
    high: Math.round(high),
    indicative: Math.round(at),
    impliedMultiple: Math.round((m.low + (m.high - m.low) * prof.position) * 100) / 100,
    position: prof.position,
    disclaimer: DISCLAIMER,
  };
}

export type AssessInput = {
  financials: Partial<Financials>;
  evidence: ValueEvidence[];
  score?: ComplianceScore;
  now?: Date;
  applies?: string[];
};

export function assess({ financials = {}, evidence = [], score = null, now = new Date(), applies = [] }: AssessInput) {
  const quality = revenueQuality(financials, { now, evidence });
  const dd = diligence(evidence, { now, applies });
  const prof = profile({ quality, dd, score });
  return { quality, dd, profile: prof, range: valueRange(financials, prof, quality), model: MODEL, disclaimer: DISCLAIMER, at: now.toISOString() };
}

export type Assessment = ReturnType<typeof assess>;

const round2 = (x: number) => Math.round(x * 100) / 100;
const indicative = (a: Assessment) => (a.range.ready ? a.range.indicative : null);

/** Re-runs the model as if each fix were done; ranks fixes by how far they move. */
export function levers(input: AssessInput) {
  const { evidence, now = new Date() } = input;
  const base = assess(input);
  const out: Array<{
    kind: "finding" | "dependency";
    key: string;
    label: string;
    removes: string;
    fixIn: string;
    move: number;
    valueMove: number | null;
    protects: number;
  }> = [];
  const yearOn = new Date(+now + 365 * DAY).toISOString().slice(0, 10);
  for (const fd of base.dd.findings) {
    const ev2 = [...evidence.filter((e) => e.key !== fd.key), { key: fd.key, label: fd.label, id: "what-if", validTo: yearOn, verified: true }];
    const p = assess({ ...input, evidence: ev2 });
    const dep = base.quality.atRisk.find(
      (x) => x.key === fd.key || (fd.key === "cyberEssentials" && ["cyberEssentialsPlus", "iso27001"].includes(x.key))
    );
    const bi = indicative(base);
    const pi = indicative(p);
    out.push({
      kind: "finding",
      protects: dep ? dep.annualValue : 0,
      key: fd.key,
      label: fd.status === "stale" ? `Renew: ${fd.label}` : fd.status === "self" ? `Verify: ${fd.label}` : `Add: ${fd.label}`,
      removes: fd.treatment,
      fixIn: fd.fixIn,
      move: round2(p.profile.position - base.profile.position),
      valueMove: bi != null && pi != null ? pi - bi : null,
    });
  }
  for (const x of base.quality.atRisk) {
    if (base.dd.findings.some((f) => f.key === x.key)) continue;
    const held = evidence.some((e) => e.key === x.key);
    const ev2 = held
      ? evidence.map((e) => (e.key === x.key ? { ...e, renewalBooked: true, validTo: yearOn } : e))
      : [...evidence, { key: x.key, label: x.label, id: "what-if", verified: true }];
    const p = assess({ ...input, evidence: ev2 });
    const bi = indicative(base);
    const pi = indicative(p);
    out.push({
      kind: "dependency",
      key: x.key,
      label: held ? `Renew ${x.label}` : `Add ${x.label}`,
      removes: `${gbp(x.annualValue)} a year of contracted revenue protected`,
      fixIn: "Trust Centre",
      move: round2(p.profile.position - base.profile.position),
      valueMove: bi != null && pi != null ? pi - bi : null,
      protects: x.annualValue,
    });
  }
  return out.filter((x) => x.move > 0).sort((a, b) => b.move - a.move);
}

/** What a shared investor link shows: no customer names, files or numbers. */
export function investorView(
  a: Assessment,
  {
    org = { name: "Organisation", score: null as ComplianceScore },
    share = { financials: false, range: false },
    proofUrl = null as ((x: { recordId: string; rev: string }) => string) | null,
    now = new Date(),
  } = {}
) {
  const q = a.quality;
  return {
    organisation: org.name || "Organisation",
    preparedAt: now.toISOString(),
    model: MODEL,
    disclaimer: DISCLAIMER,
    compliance: org.score ? { band: org.score.band, value: org.score.value, tier: org.score.tier } : null,
    risk: {
      level: a.profile.level,
      factors: a.profile.factors.map(({ key, label, value, effect }) => ({
        key,
        label,
        value,
        direction: effect > 0 ? "supports" : effect < 0 ? "weighs on" : "neutral",
      })),
    },
    diligence: {
      readiness: a.dd.readiness,
      ready: a.dd.counts.ready,
      items: a.dd.counts.items,
      open: a.dd.findings.map((f) => ({ area: f.area, label: f.label, status: f.status })),
    },
    dataroom: a.dd.dataroom.map((f) => ({
      folder: f.folder,
      items: f.items.map((i) => ({
        ref: i.ref,
        label: i.label,
        status: i.status,
        proof: i.record && proofUrl ? proofUrl({ recordId: i.record.id, rev: i.record.rev }) : null,
      })),
    })),
    revenue: share.financials
      ? {
          ttm: q.ttm,
          growthPct: q.growthPct,
          margin: q.margin,
          recurringPct: q.recurringPct,
          contractedPct: q.contractedPct,
          backlog: q.backlog,
          topCustomerPct: q.topCustomer?.pct ?? null,
          customers: q.customers,
        }
      : null,
    range: share.range && a.range.ready ? { low: a.range.low, high: a.range.high, multiple: a.range.multiple } : null,
  };
}

export const dataroomProof = (rec: Parameters<typeof publicProof>[0], rev: string, dates: Dates) => publicProof(rec, rev, dates);
