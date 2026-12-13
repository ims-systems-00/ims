/**
 * Action Centre v2: rank open advice by what it puts at stake, explain it in
 * plain English and project what fixing it does to audit readiness.
 *
 * Pure: reads advice items and the current clause health only.
 */

import type {
  AdviceFix,
  AdviceImpact,
  AdviceItem,
  ClauseHealthStatus,
  FixKind,
  ImpactStake,
  IssueClause,
  LiveClause,
  LiveStandard,
  ReadinessEffect,
} from "../types";
import { daysUntil, formatDay } from "./dates";

const SEVERITY_BASE = { high: 60, med: 30, low: 10 } as const;

const STAKE_WEIGHT: Record<ImpactStake, number> = {
  safety: 30,
  certification: 25,
  bid: 25,
  legal: 20,
  supplier: 12,
  housekeeping: 0,
};

/** Per clause of projected readiness gain (or protection). */
const READINESS_WEIGHT = 5;

/** Clause statuses that do not count as compliant today. */
const NOT_COMPLIANT: ReadonlySet<ClauseHealthStatus> = new Set(["lapsed", "not", "prog"]);

export const HANDOFF_FIX: AdviceFix = { kind: "handoff", params: {} };

export function fixOf(item: AdviceItem): AdviceFix {
  return item.fix ?? HANDOFF_FIX;
}

/**
 * Rule family used to keep the top 3 varied: the fix kind, except handoffs
 * and ALICE approvals, which are split by module / task.
 */
export function familyOf(item: AdviceItem): string {
  const fix = fixOf(item);
  if (fix.kind === "handoff") return `handoff:${item.module}:${item.id.split("-")[0]}`;
  if (fix.kind === "alice.approve") return `alice:${String(fix.params.task ?? "")}`;
  return fix.kind;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/* ------------------------------------------------------------------ */
/* Stake                                                               */
/* ------------------------------------------------------------------ */

const SAFETY_PREFIXES = ["fail-", "q-", "pat-", "inc-p1-"];

export function stakeOf(item: AdviceItem): ImpactStake {
  const fix = fixOf(item);
  if (SAFETY_PREFIXES.some((p) => item.id.startsWith(p))) return "safety";
  if (item.module === "incidents" && fix.params.priority === "P1") return "safety";
  if (item.module === "tender") return "bid";
  if (item.module === "certificates") {
    // An expiring ISO certificate is the certificate itself.
    return str(fix.params.standard).startsWith("ISO") ? "certification" : "bid";
  }
  if (item.clause === "6.1.3" || item.clause === "9.1.2") return "legal";
  if (item.module === "suppliers") return "supplier";
  if (item.module === "tasks") return "housekeeping";
  if (item.id.startsWith("ofi-stale-") || item.id === "training-verify") return "housekeeping";
  if (item.module === "inventory" && item.clause === "8.1") return "safety";
  return "certification";
}

/* ------------------------------------------------------------------ */
/* Readiness projection                                                */
/* ------------------------------------------------------------------ */

function clausesFor(item: AdviceItem, clauses: LiveClause[]): LiveClause[] {
  if (!item.clause) return [];
  return clauses.filter(
    (c) => c.clause === item.clause && item.standards.includes(c.standard)
  );
}

/**
 * gain: the clause is not compliant today and this is the only open item on
 * it, so fixing it should make it compliant. protect: the clause still
 * counts but is at risk; fixing the item keeps it from lapsing.
 */
export function projectReadiness(
  item: AdviceItem,
  clauses: LiveClause[],
  advice: AdviceItem[]
): ReadinessEffect[] {
  const totals = new Map<LiveStandard, number>();
  for (const c of clauses) totals.set(c.standard, (totals.get(c.standard) ?? 0) + 1);
  const out: ReadinessEffect[] = [];
  for (const c of clausesFor(item, clauses)) {
    const total = totals.get(c.standard) ?? 0;
    if (!total) continue;
    const others = advice.some(
      (a) => a.id !== item.id && a.clause === item.clause && a.standards.includes(c.standard)
    );
    const percent = Math.round(1000 / total) / 10;
    if (NOT_COMPLIANT.has(c.status) && !others) {
      out.push({ standard: c.standard, effect: "gain", clauses: 1, percent });
    } else if (c.status === "risk") {
      out.push({ standard: c.standard, effect: "protect", clauses: 1, percent });
    }
  }
  return out;
}

/** Current health of one clause in the given standards. */
export function clauseHealth(
  clause: string,
  standards: LiveStandard[],
  clauses: LiveClause[]
): IssueClause[] {
  if (!clause) return [];
  return clauses
    .filter((c) => c.clause === clause && standards.includes(c.standard))
    .map((c) => ({ standard: c.standard, clause: c.clause, title: c.title, status: c.status }));
}

export function issueClauses(item: AdviceItem, clauses: LiveClause[]): IssueClause[] {
  return clauseHealth(item.clause, item.standards, clauses);
}

/* ------------------------------------------------------------------ */
/* Wording                                                             */
/* ------------------------------------------------------------------ */

function clauseName(item: AdviceItem, clauses: LiveClause[]): string {
  const title = clausesFor(item, clauses)[0]?.title;
  return title ? `clause ${item.clause} (${title})` : `clause ${item.clause}`;
}

function standardsText(item: AdviceItem): string {
  return item.standards.length === 3
    ? "ISO 9001, 14001 and 45001"
    : item.standards.join(" and ");
}

function whenText(item: AdviceItem, today: string): { past: boolean; text: string } {
  if (!item.due) return { past: true, text: "" };
  const n = daysUntil(item.due, today);
  if (n < 0) return { past: true, text: `since ${formatDay(item.due)}` };
  if (n === 0) return { past: false, text: "today" };
  return { past: false, text: `on ${formatDay(item.due)}` };
}

/** What happens if nobody acts, per fix kind (falls back to the stake). */
const IF_IGNORED: Partial<Record<FixKind, (item: AdviceItem, today: string) => string>> = {
  "training.book": (item, today) => {
    const p = fixOf(item).params;
    const w = whenText(item, today);
    return w.text && !w.past
      ? `From ${formatDay(item.due!)} ${str(p.personName)} has no valid ${str(p.competencyName)}, and must stop work that needs it.`
      : `${str(p.personName)} should not do work that needs ${str(p.competencyName)} until they are retrained.`;
  },
  "training.result": (item) => {
    const p = fixOf(item).params;
    return `Without a recorded result there is no evidence ${str(p.personName)} is competent, even if the course went ahead.`;
  },
  "inventory.check": (item) => {
    const p = fixOf(item).params;
    return p.measuring
      ? `Every measurement taken with ${str(p.assetName)} can be challenged, and product checked with it may need re-inspecting.`
      : `${str(p.assetName)} must not be used while its check is overdue. Using it is a legal and insurance exposure.`;
  },
  "inventory.quarantine": (item) =>
    `Someone could use ${str(fixOf(item).params.assetName)} while it is unsafe. That is the kind of failure that ends in an injury.`,
  "risk.review": () =>
    "Controls nobody has checked drift. An auditor sampling this risk would see a missed review.",
  "incident.investigate": () =>
    "Without an investigation the cause stays in place, and the same incident can happen again.",
  "legal.review": () =>
    "A change in the law can go unnoticed. You may already be missing a duty and not know it.",
  "legal.evidence": () =>
    "You cannot show you comply with this duty. An auditor or regulator would treat it as not met.",
  "document.review": (item) =>
    `Staff may be working to an out-of-date ${str(fixOf(item).params.purpose).toLowerCase() || "document"}, and auditors will see the missed review date.`,
  "audit.finding.close": () =>
    "Open findings past their date are one of the first things a certification auditor checks.",
  "audit.schedule": () =>
    "No internal audit in the cycle is a major nonconformity at certification and surveillance audits.",
  "review.schedule": () =>
    "No management review is a major nonconformity: it shows leadership is not running the system.",
  "review.reschedule": () =>
    "An overdue review suggests the system is not being steered. Hold it or set a new date.",
  "supplier.request": (item) =>
    `You are relying on ${str(fixOf(item).params.supplierName)} with no proof they meet your requirements.`,
  "supplier.upload": (item) =>
    `If ${str(fixOf(item).params.supplierName)}'s certificate lapses, their work for you is uncovered.`,
  "supplier.evaluate": (item) =>
    `Nobody has checked ${str(fixOf(item).params.supplierName)} is still good enough. Auditors sample supplier evaluations.`,
  "certificate.renew": (item) => {
    const p = fixOf(item).params;
    return p.bidId
      ? `${str(p.buyer) || "The buyer"} can reject the bid if ${str(p.name)} has lapsed by the deadline.`
      : `Once ${str(p.name)} lapses you cannot show it to customers, and tenders asking for it will fail.`;
  },
  "evidence.add": () =>
    "Implemented with no evidence looks the same as not implemented to an auditor.",
  "objective.create": () =>
    "With no objectives you cannot show the system is improving. It is a common stage 1 finding.",
  "ofi.assign": () => "Improvements with no owner do not get done.",
  "task.complete": () => "The record that raised this task cannot be closed until it is done.",
  "tender.requirements": (item) =>
    `${str(fixOf(item).params.buyer) || "The buyer"} can fail the bid at the first sift if a mandatory requirement is not met.`,
};

const STAKE_IF_IGNORED: Record<ImpactStake, string> = {
  certification: "An auditor would raise this as a nonconformity.",
  bid: "It can cost you the bid.",
  legal: "It leaves you exposed if a regulator asks.",
  safety: "Someone could get hurt.",
  supplier: "A supplier problem becomes your problem with customers.",
  housekeeping: "It will keep coming back until it is closed.",
};

function headlineFor(
  item: AdviceItem,
  stake: ImpactStake,
  clauses: LiveClause[],
  today: string
): string {
  const w = whenText(item, today);
  switch (stake) {
    case "certification": {
      if (!item.clause) return `Your ${standardsText(item)} certificate depends on this.`;
      const name = clauseName(item, clauses);
      const status = clausesFor(item, clauses).map((c) => c.status);
      if (status.includes("lapsed") || (w.past && item.due)) {
        return `An auditor would raise a finding against ${name} today.`;
      }
      if (w.text) return `${capitalise(name)} slips out of compliance ${w.text} unless this is done.`;
      return `${capitalise(name)} is not fully in place for ${standardsText(item)}.`;
    }
    case "bid":
      return item.module === "tender"
        ? "This bid is at risk of being rejected."
        : "Buyers and auditors ask for this certificate. Bids that rely on it are at risk.";
    case "legal":
      return "This is about meeting the law, not just the standard.";
    case "safety":
      return "This is a safety issue: it could lead to someone getting hurt.";
    case "supplier":
      return `Your supply chain is part of your ${item.standards.includes("ISO 9001") ? "ISO 9001 8.4" : "certification"} obligations.`;
    case "housekeeping":
      return "Left open, it holds up other work.";
  }
}

function capitalise(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

export function impactOf(
  item: AdviceItem,
  clauses: LiveClause[],
  advice: AdviceItem[],
  today: string
): AdviceImpact {
  const stake = stakeOf(item);
  const ignored = IF_IGNORED[fixOf(item).kind]?.(item, today) ?? STAKE_IF_IGNORED[stake];
  return {
    stake,
    headline: headlineFor(item, stake, clauses, today),
    ifIgnored: ignored,
    readiness: projectReadiness(item, clauses, advice),
  };
}

/* ------------------------------------------------------------------ */
/* Score                                                               */
/* ------------------------------------------------------------------ */

export function priorityOf(item: AdviceItem, impact: AdviceImpact, today: string): number {
  let score = SEVERITY_BASE[item.severity] + STAKE_WEIGHT[impact.stake];
  if (item.due) {
    const n = daysUntil(item.due, today);
    if (n < 0) score += Math.min(30, -n * 2);
    else if (n <= 7) score += 10;
  }
  // A bid deadline is fixed: the closer it is, the more it matters.
  if (impact.stake === "bid" && item.due) {
    const n = daysUntil(item.due, today);
    if (n >= 0 && n <= 3) score += 15;
  }
  const gain = impact.readiness.filter((r) => r.effect === "gain").length;
  const protect = impact.readiness.filter((r) => r.effect === "protect").length;
  score += (gain * 2 + protect) * READINESS_WEIGHT;
  return score;
}

export type RankedAdvice = {
  item: AdviceItem;
  priority: number;
  impact: AdviceImpact;
  family: string;
};

export function rankAdvice(
  items: AdviceItem[],
  clauses: LiveClause[],
  advice: AdviceItem[],
  today: string
): RankedAdvice[] {
  return items
    .map((item) => {
      const impact = impactOf(item, clauses, advice, today);
      return { item, impact, priority: priorityOf(item, impact, today), family: familyOf(item) };
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (a.item.due ?? "9999-12-31").localeCompare(b.item.due ?? "9999-12-31") ||
        a.item.id.localeCompare(b.item.id)
    );
}

/**
 * The top `limit` issues, at most one per family; the others of the same
 * family are counted as `similar`.
 */
export function pickTop(
  ranked: RankedAdvice[],
  limit = 3
): Array<RankedAdvice & { similar: number }> {
  const families = new Map<string, number>();
  for (const r of ranked) families.set(r.family, (families.get(r.family) ?? 0) + 1);
  const out: Array<RankedAdvice & { similar: number }> = [];
  const used = new Set<string>();
  for (const r of ranked) {
    if (out.length >= limit) break;
    if (used.has(r.family)) continue;
    used.add(r.family);
    out.push({ ...r, similar: (families.get(r.family) ?? 1) - 1 });
  }
  return out;
}
