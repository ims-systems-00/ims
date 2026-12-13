/**
 * One definition of the incident numbers (L12 / L23, release 4 Dec 2026).
 *
 * Before, the sidebar, the incidents page, the dashboard pulse and clause
 * 9.1 each counted differently: the sidebar counted escalated incidents as
 * "open", the page did not; the clause counted incidents raised from other
 * modules, which the register hides; and an incident with no investigation
 * status was "not investigated" in the sidebar but "in progress" in the
 * clause, so an old P1 never reached the brief.
 *
 *   in the register  standalone incidents only (no source, or source = incidents)
 *   open             unresolved and not escalated (the page's "Open" card)
 *   escalated        unresolved and escalated
 *   unresolved       open + escalated
 *   investigation    resolved -> done; otherwise the recorded status, and
 *                    "not_started" when none is recorded
 */
import { STANDALONE_SOURCE_MODULE } from "../types";

/** Mongo clause: incidents that belong in the main register. */
export function standaloneIncidentClause(): Record<string, unknown> {
  return {
    $or: [
      { source: { $exists: false } },
      { source: null },
      { "source.moduleType": STANDALONE_SOURCE_MODULE },
    ],
  };
}

export type InvestigationState = "not_started" | "in_progress" | "done";

export function investigationState(input: {
  resolved: boolean;
  status?: string | null;
}): InvestigationState {
  if (input.resolved) return "done";
  const s = input.status;
  return s === "done" || s === "in_progress" || s === "not_started" ? s : "not_started";
}

export type IncidentCountInput = {
  resolved: boolean;
  escalated: boolean;
  priority?: string | null;
  investigationStatus?: string | null;
};

export type IncidentCounts = {
  total: number;
  open: number;
  escalated: number;
  unresolved: number;
  resolved: number;
  /** Unresolved P1s (escalated included). */
  p1: number;
  /** Unresolved and not yet investigated. */
  notInvestigated: number;
};

export function countIncidents(items: readonly IncidentCountInput[]): IncidentCounts {
  const counts: IncidentCounts = {
    total: items.length,
    open: 0,
    escalated: 0,
    unresolved: 0,
    resolved: 0,
    p1: 0,
    notInvestigated: 0,
  };
  for (const item of items) {
    if (item.resolved) {
      counts.resolved += 1;
      continue;
    }
    counts.unresolved += 1;
    if (item.escalated) counts.escalated += 1;
    else counts.open += 1;
    if (item.priority === "P1") counts.p1 += 1;
    if (investigationState({ resolved: false, status: item.investigationStatus }) === "not_started") {
      counts.notInvestigated += 1;
    }
  }
  return counts;
}
