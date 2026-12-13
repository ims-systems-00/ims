/**
 * Action Centre v2 wording: stake labels, due text and readiness hints.
 */
import {
  Award,
  BadgeCheck,
  HardHat,
  ListChecks,
  Scale,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type {
  ClauseHealthStatus,
  ImpactStake,
  IssueClause,
  ReadinessEffect,
  ReadinessRow,
  TopIssue,
  VerifyFixResponse,
} from "../types";

export const STAKE_META: Record<ImpactStake, { label: string; icon: LucideIcon; className: string }> = {
  certification: { label: "Certification", icon: BadgeCheck, className: "bg-primary/10 text-primary" },
  bid: { label: "Bid", icon: Award, className: "bg-info/10 text-info" },
  legal: { label: "Legal", icon: Scale, className: "bg-warning/18 text-warning-foreground" },
  safety: { label: "Safety", icon: HardHat, className: "bg-destructive/10 text-destructive" },
  supplier: { label: "Supply chain", icon: Truck, className: "bg-info/10 text-info" },
  housekeeping: { label: "Follow-up", icon: ListChecks, className: "bg-muted text-muted-foreground" },
};

const DAY_MS = 86_400_000;

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

export function todayIso(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** "Overdue 6 days", "Due today", "Due in 3 days", or null. */
export function dueText(due: string | null, today = todayIso()): string | null {
  if (!due) return null;
  const n = dayNumber(due) - dayNumber(today);
  if (n < 0) return `Overdue ${-n} ${-n === 1 ? "day" : "days"}`;
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  return `Due in ${n} days`;
}

/** "+3.4% ISO 9001" / "Protects 3.4% ISO 9001" (best case across standards). */
export function readinessHint(effects: ReadinessEffect[]): string | null {
  const gain = effects.filter((e) => e.effect === "gain");
  const list = gain.length ? gain : effects;
  if (!list.length) return null;
  const names = list.map((e) => e.standard.replace("ISO ", "")).join(", ");
  const pct = Math.max(...list.map((e) => e.percent));
  return gain.length ? `+${pct}% ISO ${names}` : `Protects ${pct}% ISO ${names}`;
}

const COMPLIANT: ReadonlySet<ClauseHealthStatus> = new Set(["sus", "impl", "risk"]);

export function isCompliant(status: ClauseHealthStatus): boolean {
  return COMPLIANT.has(status);
}

export type ClauseChange = { standard: string; clause: string; title: string; from: ClauseHealthStatus; to: ClauseHealthStatus };

/** Clause health before (from the issue) and after (from verify), per standard. */
export function clauseChanges(before: IssueClause[], after: IssueClause[]): ClauseChange[] {
  return after.flatMap((a) => {
    const b = before.find((x) => x.standard === a.standard && x.clause === a.clause);
    return b ? [{ standard: a.standard, clause: a.clause, title: a.title, from: b.status, to: a.status }] : [];
  });
}

export type ReadinessChange = {
  standard: string;
  from: number;
  to: number;
  compliantFrom: number | null;
  compliantTo: number | null;
  total: number | null;
};

/** Readiness for the standards the issue touches, before and after. */
export function readinessChanges(
  issue: Pick<TopIssue, "standards">,
  before: ReadinessRow[] | null,
  after: ReadinessRow[]
): ReadinessChange[] {
  return after
    .filter((a) => issue.standards.includes(a.standard))
    .map((a) => {
      const b = before?.find((x) => x.standard === a.standard);
      return {
        standard: a.standard,
        from: b?.percentage ?? a.percentage,
        to: a.percentage,
        compliantFrom: b?.compliant ?? null,
        compliantTo: a.compliant ?? null,
        total: a.total ?? null,
      };
    });
}

/** Standards whose readiness moved; all of them when none did. */
export function changedFirst(changes: ReadinessChange[]): ReadinessChange[] {
  const moved = changes.filter(
    (c) => c.to !== c.from || (c.compliantFrom !== null && c.compliantTo !== c.compliantFrom)
  );
  return moved.length ? moved : changes;
}

export function impactMeaning(
  issue: TopIssue,
  result: VerifyFixResponse,
  clauses: ClauseChange[]
): string {
  const fixedClauses = clauses.filter((c) => !isCompliant(c.from) && isCompliant(c.to));
  if (fixedClauses.length) {
    const c = fixedClauses[0]!;
    return `An auditor sampling clause ${c.clause} ${c.title} would now find it in order.`;
  }
  if (result.outcome === "progressed") {
    return result.item
      ? `Next step: ${result.item.title}. iMS keeps it on your list until it is complete.`
      : "iMS keeps it on your list until it is complete.";
  }
  if (result.outcome === "unchanged" && issue.fix.kind === "supplier.request") {
    return "This clears once they upload it. If they do not, iMS chases them on your follow-up schedule.";
  }
  if (result.outcome === "unchanged") {
    return "iMS has not picked up the change yet. It checks again within a minute, and this issue clears once it does.";
  }
  const stillOpen = clauses.filter((c) => !isCompliant(c.to));
  if (stillOpen.length) {
    const c = stillOpen[0]!;
    return `This issue is closed. Clause ${c.clause} still has other open items, so it is not compliant yet.`;
  }
  switch (issue.impact.stake) {
    case "bid":
      return "One less reason for a buyer to mark you down.";
    case "legal":
      return "Your legal register is one step more defensible.";
    case "safety":
      return "A safety risk is under control.";
    case "supplier":
      return "Your supply chain record is up to date for this supplier.";
    case "housekeeping":
      return "Off your list, and the record behind it can move on.";
    default:
      return issue.clause
        ? `Clause ${issue.clause} stays in order for your next audit.`
        : "Your next audit has one less thing to find.";
  }
}

/** "Fixed" / "Good progress" / "Requested" / "Saved". */
export function impactTitle(issue: TopIssue, result: VerifyFixResponse): string {
  if (result.outcome === "resolved") return "Fixed";
  if (result.outcome === "progressed") return "Good progress";
  return issue.fix.kind === "supplier.request" ? "Requested" : "Saved";
}

export function impactTone(result: VerifyFixResponse | null): "success" | "progress" | "neutral" {
  if (!result || result.outcome === "resolved") return "success";
  return result.outcome === "progressed" ? "progress" : "neutral";
}
