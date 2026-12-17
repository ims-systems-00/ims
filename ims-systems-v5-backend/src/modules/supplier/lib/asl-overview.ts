/**
 * The ASL hub's overview (totals, attention list, audit readiness) and the
 * daily chase's per-supplier rules, as pure functions.
 *
 * Moved out of asl-supplier.service.ts without changing behaviour, so the
 * service and ALICE compute the same numbers from the same code.
 */
import {
  collectIssues,
  daysUntil,
  expiredDocs,
  missingDocs,
  soonDocs,
  startOfToday,
  toIsoDate,
} from "./asl-rules";
import type { AslDocument, AslOverview, AslSettings, AslSupplier } from "../types";

type OverviewSettings = Pick<AslSettings, "lead" | "interval" | "criteria">;

/** A readiness row plus the ids of the live suppliers that fail it. */
export type AslReadinessRow = AslOverview["readiness"][number] & { failing: string[] };

/** Attention order used by the hub (most serious first). */
export const ASL_ISSUE_ORDER: Record<string, number> = {
  expired: 0,
  missing: 1,
  eval: 2,
  score: 3,
  reqs: 4,
  soon: 5,
  evalsoon: 6,
};

/** Comm types the app counts as a chase. */
export const CHASE_COMM_TYPE = /chase|request|notif|follow/i;
/** Comm types the readiness row "Expiries chased" accepts (escalations count too). */
export const CHASE_LOGGED_TYPE = /chase|request|notif|follow|escal/i;

/** The hub's 9 audit-readiness rows, with which live suppliers fail each. */
export function aslReadinessRows(
  suppliers: AslSupplier[],
  settings: OverviewSettings,
  today = startOfToday()
): AslReadinessRow[] {
  const live = suppliers.filter((s) => s.status !== "Removed");
  const critical = live.filter((s) => s.crit === "Critical");
  const ids = (list: AslSupplier[]) => list.map((s) => s.id);
  const evalOverdue = (s: AslSupplier) => collectIssues(s, settings, today).some((i) => i.k === "eval");
  const mandatoryGap = (s: AslSupplier) =>
    expiredDocs(s, settings.lead, today).filter((d) => d.req).length > 0 ||
    missingDocs(s, settings.lead, today).length > 0;
  const noApprovalRecord = live.filter((s) => s.status === "Approved" && !(s.appby && s.appon));
  const criticalOverdue = critical.filter(evalOverdue);
  const approvedGap = live.filter((s) => s.status === "Approved" && mandatoryGap(s));
  const noCrit = live.filter((s) => !s.crit);
  const noReqs = live.filter((s) => s.status !== "Prospective" && !s.reqs);
  const contractorGap = live.filter(
    (s) => s.cat === "Contractor on site" && missingDocs(s, settings.lead, today).length > 0
  );
  const processorGap = live.filter(
    (s) => s.cat === "IT / data processor" && missingDocs(s, settings.lead, today).length > 0
  );
  const unchased = live.filter(
    (s) =>
      soonDocs(s, settings.lead, today).length + expiredDocs(s, settings.lead, today).length > 0 &&
      !s.comms.some((c) => CHASE_LOGGED_TYPE.test(c.type))
  );

  return [
    {
      label: "Criteria for selection, evaluation and re-evaluation are documented",
      pass: settings.criteria.length >= 3,
      detail: "Criteria & settings",
      clause: "8.4.1",
      failing: [],
    },
    {
      label: "Every approved supplier has an approval record (who, when)",
      pass: noApprovalRecord.length === 0,
      detail: "Approval recorded on each supplier",
      clause: "8.4.1",
      failing: ids(noApprovalRecord),
    },
    {
      label: "Every critical supplier evaluated within interval",
      pass: criticalOverdue.length === 0,
      detail: `${criticalOverdue.length} critical supplier(s) overdue`,
      clause: "8.4.1",
      failing: ids(criticalOverdue),
    },
    {
      label: "No approved supplier with an expired or missing mandatory document",
      pass: approvedGap.length === 0,
      detail: "Rule moves them to Conditional automatically",
      clause: "8.4.2",
      failing: ids(approvedGap),
    },
    {
      label: "Controls proportionate to risk (criticality set on every supplier)",
      pass: noCrit.length === 0,
      detail: "Criticality drives required documents and interval",
      clause: "8.4.2",
      failing: ids(noCrit),
    },
    {
      label: "Requirements communicated to each supplier are recorded",
      pass: noReqs.length === 0,
      detail: `${noReqs.length} supplier(s) without recorded requirements`,
      clause: "8.4.3",
      failing: ids(noReqs),
    },
    {
      label: "Contractors on site: RAMS and SSIP/competence on file",
      pass: contractorGap.length === 0,
      detail: "ISO 45001 8.1.4.2",
      clause: "45001",
      failing: ids(contractorGap),
    },
    {
      label: "Data processors: DPA and security assurance on file",
      pass: processorGap.length === 0,
      detail: "ISO 27001 A.5.19–5.22",
      clause: "27001",
      failing: ids(processorGap),
    },
    {
      label: "Expiries chased and chases logged",
      pass: unchased.length === 0,
      detail: "Communications log",
      clause: "Records",
      failing: ids(unchased),
    },
  ];
}

/** The hub's overview: totals, the attention list (first 50) and readiness. */
export function buildAslOverview(
  suppliers: AslSupplier[],
  settings: OverviewSettings,
  today = startOfToday()
): AslOverview {
  const live = suppliers.filter((s) => s.status !== "Removed");
  const attention: AslOverview["attention"] = [];
  for (const s of live) {
    for (const issue of collectIssues(s, settings, today)) {
      attention.push({
        supplierId: s.id,
        name: s.name,
        crit: s.crit,
        cat: s.cat,
        status: s.status,
        issue,
      });
    }
  }
  attention.sort((a, b) => (ASL_ISSUE_ORDER[a.issue.k] ?? 9) - (ASL_ISSUE_ORDER[b.issue.k] ?? 9));

  const critical = live.filter((s) => s.crit === "Critical");
  const sum = (count: (s: (typeof live)[number]) => number) => live.reduce((n, s) => n + count(s), 0);
  const docsExpired = sum((s) => expiredDocs(s, settings.lead, today).length);
  const docsSoon = sum((s) => soonDocs(s, settings.lead, today).length);
  const evalIssues = live.map((s) => collectIssues(s, settings, today).map((i) => i.k));
  const evaluationsDue = evalIssues.filter((ks) => ks.some((k) => k === "eval" || k === "evalsoon")).length;
  const evaluationsOverdue = evalIssues.filter((ks) => ks.includes("eval")).length;
  const chasedThisMonth = suppliers.reduce(
    (n, s) => n + s.comms.filter((c) => daysUntil(c.date, today) > -31).length,
    0
  );

  return {
    asOf: toIsoDate(today),
    totals: {
      live: live.length,
      critical: critical.length,
      approved: live.filter((s) => s.status === "Approved").length,
      conditional: live.filter((s) => s.status === "Conditional").length,
      docsExpiring: docsExpired + docsSoon,
      docsExpired,
      docsSoon,
      docsMissing: sum((s) => missingDocs(s, settings.lead, today).length),
      evaluationsOverdue,
      evaluationsDue,
      chasedThisMonth,
    },
    attention: attention.slice(0, 50),
    readiness: aslReadinessRows(suppliers, settings, today).map(({ failing: _failing, ...row }) => row),
  };
}

// ── Daily chase rules (runDailyChase) ───────────────────────────────────────

/** Whether a supplier has expiring, expired or missing documents (the chase skips it otherwise). */
export function hasOutstandingDocs(supplier: AslSupplier, lead: number, today = startOfToday()): boolean {
  return (
    soonDocs(supplier, lead, today).length +
      expiredDocs(supplier, lead, today).length +
      missingDocs(supplier, lead, today).length >
    0
  );
}

/** The supplier's most recent chase in the communications log, or undefined. */
export function lastChaseComm(supplier: Pick<AslSupplier, "comms">) {
  return supplier.comms
    .filter((c) => CHASE_COMM_TYPE.test(c.type))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
}

/**
 * Expired documents the daily chase will email about: never chased, or only
 * chased on or before the expiry date (while the document was still valid).
 */
export function newlyExpiredDocs(supplier: AslSupplier, lead: number, today = startOfToday()): AslDocument[] {
  return expiredDocs(supplier, lead, today).filter((d) => d.exp && (!d.chased || d.chased <= d.exp));
}

/** An escalation already logged within the last `esc` days. */
export function recentlyEscalated(supplier: Pick<AslSupplier, "comms">, esc: number, today = startOfToday()): boolean {
  return supplier.comms.some((c) => /escalation/i.test(c.type) && daysUntil(c.date, today) > -esc);
}
