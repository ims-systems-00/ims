/**
 * Small organisation context block for ALICE's system prompt: who the
 * organisation is, which standards it works to, and the state of its
 * document library as this user can see it. Computed by code, ~150
 * tokens, cached per (org, user) for 10 minutes.
 */

import type { SecurityIdentity } from "../../../security";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import { getOrganisationModel } from "../../organisation/repositories/organisation.model";
import { sectorPromptLines } from "../guidance";
import type { AliceKnowledge } from "../knowledge";
import type { AliceRegisters } from "../registers/service";
import { auditsFor } from "../tools/audit-tools";
import { inventoryFor } from "../tools/inventory-tools";
import { suppliersFor } from "../tools/supplier-tools";
import { legalFor } from "../tools/legal-tools";
import { reviewsFor } from "../tools/review-tools";
import { tasksFor } from "../tools/task-tools";
import { trainingFor } from "../tools/training-tools";

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; text: string }>();
/**
 * One id per register layer (the app builds one; tests and evals build one
 * per permission set), so a line built under one set of permissions is never
 * served under another.
 */
const registerIds = new WeakMap<AliceRegisters, number>();
let nextRegistersId = 1;
const registersKey = (r: AliceRegisters) => {
  let id = registerIds.get(r);
  if (id === undefined) registerIds.set(r, (id = nextRegistersId++));
  return `:r${id}`;
};

function sizeBand(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  if (n < 10) return "micro (under 10 people)";
  if (n < 50) return "small (10–49 people)";
  if (n < 250) return "medium (50–249 people)";
  return "large (250+ people)";
}

export async function buildOrgContextBlock(input: {
  organizationId: string;
  identity: SecurityIdentity;
  knowledge: AliceKnowledge | null;
  /** Risk + incident query layer: adds sector guidance and a register snapshot. */
  registers?: AliceRegisters | null;
}): Promise<string> {
  const key = `${input.organizationId}:${input.identity.subjectId}${input.registers ? registersKey(input.registers) : ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.text;

  const lines: string[] = [];
  const org = (await getOrganisationModel()
    .findById(input.organizationId, {
      name: 1,
      industry: 1,
      sizeOfOrganisation: 1,
      "address.city": 1,
      "country.name": 1,
    })
    .lean()
    .catch(() => null)) as {
    name?: string;
    industry?: string;
    sizeOfOrganisation?: number;
    address?: { city?: string };
    country?: { name?: string };
  } | null;
  if (org?.name) {
    lines.push(
      `Organisation: ${org.name}` +
        [org.industry ? `; industry: ${org.industry}` : "", sizeBand(org.sizeOfOrganisation) ? `; size: ${sizeBand(org.sizeOfOrganisation)}` : "", org.address?.city || org.country?.name ? `; location: ${[org.address?.city, org.country?.name].filter(Boolean).join(", ")}` : ""].join("")
    );
  }

  const standards = (await getControlStatusModel()
    .distinct("name", { organizationId: input.organizationId, deletedAt: null, selected: "Selected" })
    .catch(() => [])) as string[];
  if (standards.length) lines.push(`Standards in use: ${standards.slice(0, 8).join(", ")}`);

  if (input.knowledge) {
    const [overview, health] = await Promise.all([
      input.knowledge.facts.analytics(input.identity, input.organizationId, "overview").catch(() => null),
      input.knowledge.facts.analytics(input.identity, input.organizationId, "review_health").catch(() => null),
    ]);
    if (
      overview?.status === "ok" &&
      "byStatus" in overview &&
      overview.byStatus &&
      overview.publishedByPurpose &&
      overview.aliceCanRead
    ) {
      const published = overview.byStatus.Published ?? 0;
      const byPurpose = Object.entries(overview.publishedByPurpose)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${v} ${k}`)
        .join(", ");
      const counts = overview.aliceCanRead.counts;
      const unreadable =
        (counts.scan_unreadable ?? 0) + (counts.unsupported ?? 0) + (counts.too_large ?? 0) + (counts.failed ?? 0);
      lines.push(
        `Document library (visible to this user): ${published} published${byPurpose ? ` (${byPurpose})` : ""}; ` +
          `${overview.byStatus.Pending ?? 0} awaiting approval` +
          (health?.status === "ok" && "overdueCount" in health ? `; ${health.overdueCount} overdue for review` : "") +
          `; ALICE can read ${counts.indexed ?? 0} files` +
          (unreadable ? `, cannot read ${unreadable} (scans or unsupported formats)` : "") +
          (counts.pending ? `, ${counts.pending} still being read` : "")
      );
    }
  }

  if (input.registers) {
    lines.push(...sectorPromptLines(org?.industry));
    const [risks, highRisks, incidents, p1p2] = await Promise.all([
      input.registers.queryRisks(input.identity, input.organizationId, { status: ["Open", "Escalated", "Accepted"], limit: 1 }).catch(() => null),
      input.registers.queryRisks(input.identity, input.organizationId, { status: ["Open", "Escalated"], scoreBand: "high", limit: 1 }).catch(() => null),
      input.registers.queryIncidents(input.identity, input.organizationId, { status: ["Open", "Escalated"], limit: 1 }).catch(() => null),
      input.registers.queryIncidents(input.identity, input.organizationId, { status: ["Open", "Escalated"], priority: ["P1", "P2"], limit: 1 }).catch(() => null),
    ]);
    const n = (r: { status: string; payload: Record<string, unknown> } | null) =>
      r && (r.status === "ok" || r.status === "zero_results") ? Number(r.payload.total ?? 0) : null;
    const parts = [
      n(risks) != null ? `${n(risks)} open risks (${n(highRisks) ?? 0} high, not mitigated)` : null,
      n(incidents) != null ? `${n(incidents)} unresolved incidents (${n(p1p2) ?? 0} P1/P2)` : null,
    ].filter(Boolean);
    if (parts.length) lines.push(`Registers (visible to this user): ${parts.join("; ")}`);

    const audits = auditsFor(input.registers);
    const id = input.identity;
    const orgId = input.organizationId;
    const [overdueAudits, upcoming, openNcs, overdueNcs, openOfis, staleOfis] = await Promise.all([
      audits.queryAudits(id, orgId, { status: ["Overdue"], limit: 1 }).catch(() => null),
      audits.queryAudits(id, orgId, { status: ["Upcoming"], startsWithinDays: 90, limit: 1 }).catch(() => null),
      audits.queryFindings(id, orgId, { kind: "nc", status: ["open", "overdue"], limit: 1 }).catch(() => null),
      audits.queryFindings(id, orgId, { kind: "nc", status: ["overdue"], limit: 1 }).catch(() => null),
      audits.queryOfis(id, orgId, { status: ["Open"], limit: 1 }).catch(() => null),
      audits.queryOfis(id, orgId, { status: ["Open"], staleDays: 90, limit: 1 }).catch(() => null),
    ]);
    const auditParts = [
      n(overdueAudits) != null ? `${n(overdueAudits)} overdue audits, ${n(upcoming) ?? 0} due in the next 90 days` : null,
      n(openNcs) != null ? `${n(openNcs)} open NCs (${n(overdueNcs) ?? 0} overdue)` : null,
      n(openOfis) != null ? `${n(openOfis)} open OFIs (${n(staleOfis) ?? 0} with no progress in 90 days)` : null,
    ].filter(Boolean);
    if (auditParts.length) lines.push(`Audits and improvements (visible to this user): ${auditParts.join("; ")}`);

    // Only for users who can read inventory (snapshot is null otherwise).
    const inv = await inventoryFor(input.registers).snapshot(id, orgId).catch(() => null);
    if (inv) {
      lines.push(
        `Inventory: ${inv.assets} assets; ${inv.overdueChecks} overdue checks, ${inv.dueSoonChecks} due within ${inv.leadDays} days, ` +
          `${inv.neverRecorded} never recorded, ${inv.quarantined} quarantined; ` +
          `${inv.stockItems} stock items: ${inv.lowStock} low, ${inv.expiredStock} expired, ${inv.expiringStock} expiring within ${inv.leadDays} days`
      );
    }

    // Only for users who can read the supplier list: the hub's overview totals.
    const sup = await suppliersFor(input.registers).snapshot(id, orgId).catch(() => null);
    if (sup) {
      lines.push(
        `Approved supplier list: ${sup.live} live suppliers (${sup.critical} critical); ${sup.approved} Approved, ${sup.conditional} Conditional, ` +
          `${sup.prospective} Prospective, ${sup.suspended} Suspended; documents: ${sup.docsExpired} expired, ` +
          `${sup.docsSoon} expiring within ${sup.leadDays} days, ${sup.docsMissing} required but missing; ` +
          `evaluations: ${sup.evaluationsOverdue} overdue, ${sup.evaluationsDue - sup.evaluationsOverdue} due within 30 days; ` +
          `audit checklist: ${sup.readinessGaps} of ${sup.readinessChecks} checks show a gap` +
          (sup.capped ? " (first 2000 suppliers only)" : "")
      );
    }

    // Only for users who can read Training: the hub's overview cards.
    const tr = await trainingFor(input.registers).snapshot(id, orgId).catch(() => null);
    if (tr) {
      lines.push(
        tr.setUp
          ? `Training matrix: ${tr.active} active people, ${tr.fullyCompliant} fully compliant; gaps: ${tr.neverRecorded + tr.inductionWindow} missing ` +
              `(${tr.neverRecorded} never recorded, ${tr.inductionWindow} in the induction window), ${tr.expired} expired, ` +
              `${tr.dueSoon} due within ${tr.leadDays} days; ${tr.sessionsPlanned} sessions planned; ` +
              `readiness: ${tr.checksPassing}/${tr.checks} live checks passing` +
              (tr.courses
                ? `; online courses: ${tr.courses.toDo} to do (${tr.courses.overdue} overdue), ${tr.courses.needsSupport} need support`
                : "") +
              (tr.capped ? " (partial: the data was capped)" : "")
          : `Training matrix: not set up yet (no roles or no courses); ${tr.active} active people`
      );
    }
  }

  if (input.registers) {
    // Only for users who can read the legal register (compliance): the page's own line.
    const lg = await legalFor(input.registers).snapshot(input.identity, input.organizationId).catch(() => null);
    if (lg) {
      lines.push(
        lg.duties
          ? `Legal register: ${lg.pageText}; compliance strip: ${lg.clauses.join(", ")}` +
              (lg.capped ? " (first 2000 duties only)" : "")
          : `Legal register: no duties recorded yet; compliance strip: ${lg.clauses.join(", ")}`
      );
    }
  }

  if (input.registers) {
    // Only for users who can read management reviews or objectives: the pages' own figures.
    const rv = await reviewsFor(input.registers).snapshot(input.identity, input.organizationId).catch(() => null);
    if (rv?.reviews) {
      const r = rv.reviews;
      lines.push(
        (r.total
          ? `Management reviews (visible to this user): Total ${r.total} · Upcoming ${r.upcoming} · Overdue ${r.overdue} · Completed ${r.completed}` +
            `; next ${r.next ?? "none scheduled"}; last held ${r.lastHeld ?? "never"}`
          : "Management reviews: none recorded yet") +
          `; compliance strip: ${r.clause93}` +
          (rv.capped ? " (first 2000 reviews only)" : "")
      );
    }
    if (rv?.objectives) {
      lines.push(
        `KPIs & objectives (visible to this user): ${rv.objectives.total} recorded; compliance strip: ${rv.objectives.clause62}`
      );
    }
  }

  if (input.registers) {
    // Only for users who can open the Tasks page, and only the tasks they can see there.
    const tk = await tasksFor(input.registers).snapshot(input.identity, input.organizationId).catch(() => null);
    if (tk) {
      lines.push(
        `Tasks (${tk.manage ? "every task: this user manages tasks" : "visible to this user: ones they created or are assigned to"}): ` +
          `${tk.open} open · ${tk.overdue} overdue · ${tk.dueInNext7Days} due in the next 7 days; ` +
          `assigned to this user: ${tk.assignedToMe} open (${tk.assignedToMeOverdue} overdue), ${tk.awaitingMyAcceptance} awaiting their acceptance` +
          (tk.capped ? " (first 2000 tasks only)" : "")
      );
    }
  }

  const text = lines.length ? `ORGANISATION CONTEXT (from the system, not the user):\n- ${lines.join("\n- ")}` : "";
  cache.set(key, { at: Date.now(), text });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return text;
}
