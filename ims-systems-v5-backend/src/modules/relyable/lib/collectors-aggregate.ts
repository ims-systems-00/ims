/**
 * Pure helpers that map module domain models → Relyable emit payloads.
 * No IO — collectors load data then call these.
 */
import type { ScheduleRow } from "../../inventory/types";
import type { AslSupplier } from "../../supplier/types";
import type { TenderCertificate } from "../../tender/types";
import {
  activePeople,
  daysUntil,
  findCompetency,
  latestRecord,
  matrixRow,
  personSummary,
} from "../../training/lib/training-rules";
import type { TrainingModel } from "../../training/types";
import type { EmitEvidenceInput, RelyableGapDetail } from "../types";

function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export type OkTotal = { ok: number; total: number };

export function ratioStatus(
  ok: number,
  total: number
): "valid" | "partial" {
  if (total <= 0) return "valid";
  return ok >= total ? "valid" : "partial";
}

export function aggregateEmit(
  type: string,
  source: string,
  subjectId: string,
  ratio: OkTotal,
  now = new Date()
): EmitEvidenceInput | null {
  if (ratio.total <= 0) return null;
  return {
    type,
    status: ratioStatus(ratio.ok, ratio.total),
    observedAt: todayIso(now),
    level: 3,
    source,
    payload: { ok: ratio.ok, total: ratio.total },
    subject: { kind: "aggregate", id: subjectId },
  };
}

/** Mandatory competence cells: ok|soon count as held. */
export function aggregateTrainingCompetence(
  model: TrainingModel,
  now = new Date()
): OkTotal {
  let ok = 0;
  let total = 0;
  for (const person of activePeople(model)) {
    const summary = personSummary(model, person, now);
    total += summary.total;
    ok += summary.ok + summary.soon;
  }
  return { ok, total };
}

/** Mandatory cells whose competency evidence is Licence / card. */
export function aggregateTrainingLicence(
  model: TrainingModel,
  now = new Date()
): OkTotal {
  let ok = 0;
  let total = 0;
  for (const person of activePeople(model)) {
    for (const cell of matrixRow(model, person, now)) {
      if (cell.req.level !== "mandatory") continue;
      if (cell.req.comp.evidence !== "Licence / card") continue;
      total += 1;
      if (cell.st === "ok" || cell.st === "soon") ok += 1;
    }
  }
  return { ok, total };
}

/**
 * Starters past induction window who hold an induction record.
 * If no starters past the window, returns total 0 (omit emit).
 */
export function aggregateTrainingInduction(
  model: TrainingModel,
  now = new Date()
): OkTotal {
  const inductionDays = model.settings?.inductionDays ?? 14;
  const inductionComp = findCompetency(model, "induction");
  const starters = activePeople(model).filter(
    (p) => p.start && daysUntil(p.start, now) < -inductionDays
  );
  if (!starters.length) return { ok: 0, total: 0 };
  if (!inductionComp) return { ok: 0, total: starters.length };
  let ok = 0;
  for (const person of starters) {
    if (latestRecord(model, person.id, inductionComp.id)) ok += 1;
  }
  return { ok, total: starters.length };
}

/**
 * Policy acknowledgements: mandatory cells whose competency is evidenced by
 * "Acknowledgement" (read-and-understood), the same cells Live Compliance uses.
 */
export function aggregateTrainingPolicyAck(
  model: TrainingModel,
  now = new Date()
): OkTotal {
  let ok = 0;
  let total = 0;
  for (const person of activePeople(model)) {
    for (const cell of matrixRow(model, person, now)) {
      if (cell.req.level !== "mandatory") continue;
      if (cell.req.comp.evidence !== "Acknowledgement") continue;
      total += 1;
      if (cell.st === "ok" || cell.st === "soon") ok += 1;
    }
  }
  return { ok, total };
}

export function aggregateTrainingEvidence(
  model: TrainingModel,
  now = new Date()
): EmitEvidenceInput[] {
  const out: EmitEvidenceInput[] = [];
  const competence = aggregateEmit(
    "training.competence",
    "module:training",
    "competence",
    aggregateTrainingCompetence(model, now),
    now
  );
  if (competence) out.push(competence);
  const licence = aggregateEmit(
    "training.licence",
    "module:training",
    "licence",
    aggregateTrainingLicence(model, now),
    now
  );
  if (licence) out.push(licence);
  const induction = aggregateEmit(
    "training.induction",
    "module:training",
    "induction",
    aggregateTrainingInduction(model, now),
    now
  );
  if (induction) out.push(induction);
  const ack = aggregateEmit(
    "policy.ack",
    "module:training",
    "policy-ack",
    aggregateTrainingPolicyAck(model, now),
    now
  );
  if (ack) out.push(ack);
  return out;
}

export type InventoryScheduleAggregateInput = {
  category?: string;
  checkName?: string;
};

/** Inventory schedule rows behind each evidence type. */
export const INVENTORY_EVIDENCE_SPECS: Array<{
  type: string;
  id: string;
  filter: InventoryScheduleAggregateInput;
}> = [
  { type: "asset.loler", id: "loler", filter: { category: "Lifting equipment" } },
  { type: "asset.puwer", id: "puwer", filter: { category: "Production machinery" } },
  {
    type: "asset.calibration",
    id: "calibration",
    filter: { category: "Measuring & test equipment", checkName: "Calibration" },
  },
  // Every check on fire equipment (monthly visual, annual service, ...).
  { type: "fire.test", id: "fire", filter: { category: "Fire & safety" } },
];

function matchesSpec(
  row: ScheduleRow,
  filter: InventoryScheduleAggregateInput
): boolean {
  if (filter.category && row.category !== filter.category) return false;
  if (filter.checkName && row.checkName !== filter.checkName) return false;
  return true;
}

/** Schedule rows in-date: state ok|soon. */
export function aggregateInventorySchedule(
  rows: ScheduleRow[],
  filter: InventoryScheduleAggregateInput
): OkTotal {
  const matched = rows.filter((row) => matchesSpec(row, filter));
  const total = matched.length;
  const ok = matched.filter(
    (row) => row.state === "ok" || row.state === "soon"
  ).length;
  return { ok, total };
}

export function aggregateInventoryEvidence(
  rows: ScheduleRow[],
  now = new Date()
): EmitEvidenceInput[] {
  const out: EmitEvidenceInput[] = [];
  for (const spec of INVENTORY_EVIDENCE_SPECS) {
    const emit = aggregateEmit(
      spec.type,
      "module:inventory",
      spec.id,
      aggregateInventorySchedule(rows, spec.filter),
      now
    );
    if (emit) out.push(emit);
  }
  return out;
}

/** Critical suppliers that are Approved vs all critical live suppliers. */
export function aggregateAslCriticalApproved(
  suppliers: AslSupplier[]
): OkTotal {
  const critical = suppliers.filter((s) => s.crit === "Critical");
  const total = critical.length;
  const ok = critical.filter((s) => s.status === "Approved").length;
  return { ok, total };
}

export function aggregateAslEvidence(
  suppliers: AslSupplier[],
  now = new Date()
): EmitEvidenceInput[] {
  const emit = aggregateEmit(
    "supplier.approved",
    "module:suppliers",
    "approved",
    aggregateAslCriticalApproved(suppliers),
    now
  );
  return emit ? [emit] : [];
}

export function aggregateManagementReviewEvidence(
  stats: { completed: number; total: number },
  now = new Date()
): EmitEvidenceInput[] {
  if (stats.total <= 0 && stats.completed <= 0) return [];
  const total = Math.max(stats.total, stats.completed, 1);
  const ok = stats.completed;
  const emit = aggregateEmit(
    "gov.management.review",
    "module:management-reviews",
    "mgmt-review",
    { ok, total },
    now
  );
  return emit ? [emit] : [];
}

export const CERTIFICATE_SOURCE = "module:documents";

/**
 * Company certificates with a stored file. The longest-running certificate of
 * each type counts. `recorded` is what the ledger already holds from this
 * collector, so a deleted certificate stops counting.
 */
export function aggregateCertificateEvidence(
  certificates: TenderCertificate[],
  recorded: string[],
  now = new Date()
): EmitEvidenceInput[] {
  const today = todayIso(now);
  const best = new Map<string, TenderCertificate>();
  for (const cert of certificates) {
    if (!cert.evidenceType || !cert.expires) continue;
    if (!cert.fileMeta && !cert.fileId) continue;
    const held = best.get(cert.evidenceType);
    if (!held || cert.expires > held.expires!) best.set(cert.evidenceType, cert);
  }
  const base = (type: string) => ({
    type,
    observedAt: today,
    level: 3 as const,
    source: CERTIFICATE_SOURCE,
    subject: { kind: "certificate", id: type },
  });
  const out: EmitEvidenceInput[] = [];
  for (const [type, cert] of best) {
    out.push({
      ...base(type),
      status: cert.expires! < today ? "expired" : "valid",
      validUntil: `${cert.expires}T23:59:59.999Z`,
      payload: { certificateId: cert.id },
    });
  }
  for (const type of recorded) {
    if (best.has(type)) continue;
    out.push({
      ...base(type),
      status: "expired",
      validUntil: null,
      payload: { removed: true },
    });
  }
  return out;
}

export const DOCUMENT_LIBRARY_SOURCE = "module:document-library";

export type EvidenceDocument = {
  id: string;
  name: string;
  evidenceType: string;
  /** Document review date; past = review overdue. */
  reviewDate: Date | null;
};

/**
 * Published documents an admin has typed as Relyable evidence. One row per
 * type (the document with the latest review date wins; no date beats a past
 * one). Subject kind "document" keeps these apart from certificate rows of
 * the same type, so neither source overwrites the other.
 *
 * An overdue review counts as partial (half weight), not expired: a review
 * date is not an expiry date. A type no longer held is written as expired.
 */
export function aggregateDocumentEvidence(
  documents: EvidenceDocument[],
  recorded: string[],
  now = new Date()
): EmitEvidenceInput[] {
  const today = todayIso(now);
  const rank = (d: EvidenceDocument) =>
    d.reviewDate ? d.reviewDate.getTime() : now.getTime() - 1;
  const best = new Map<string, EvidenceDocument>();
  for (const doc of documents) {
    if (!doc.evidenceType || doc.evidenceType === "none") continue;
    const held = best.get(doc.evidenceType);
    if (!held || rank(doc) > rank(held)) best.set(doc.evidenceType, doc);
  }
  const base = (type: string) => ({
    type,
    observedAt: today,
    level: 3 as const,
    source: DOCUMENT_LIBRARY_SOURCE,
    subject: { kind: "document", id: type },
  });
  const out: EmitEvidenceInput[] = [];
  for (const [type, doc] of best) {
    const reviewIso = doc.reviewDate ? doc.reviewDate.toISOString() : null;
    const overdue = Boolean(doc.reviewDate && doc.reviewDate < now);
    out.push({
      ...base(type),
      status: overdue ? "partial" : "valid",
      validUntil: null,
      payload: {
        documentId: doc.id,
        name: doc.name,
        reviewDate: reviewIso,
        ...(overdue ? { reviewOverdue: true } : {}),
      },
    });
  }
  for (const type of recorded) {
    if (best.has(type)) continue;
    out.push({
      ...base(type),
      status: "expired",
      validUntil: null,
      payload: { removed: true },
    });
  }
  return out;
}

/* ---------------- incident handling ---------------- */

export const INCIDENT_SOURCE = "module:incidents";
export const INCIDENT_WINDOW_DAYS = 365;

/** Days from raising to resolution, by priority. */
export const INCIDENT_TARGET_DAYS: Record<string, number> = {
  P1: 7,
  P2: 14,
  P3: 30,
  P4: 60,
};

/** Incident types that need an investigation with a root cause (ISO 45001 10.2). */
export const INCIDENT_TYPES_NEEDING_INVESTIGATION = [
  "Major injury",
  "Dangerous occurrence",
  "Ill health",
];

export type IncidentHandlingRow = {
  reference: string;
  priority: string;
  incidentType?: string | null;
  raisedOn: Date;
  resolved: { status: boolean; on: Date | null };
  investigation?: { status: string; rootCause?: string | null } | null;
};

const DAY_MS = 86_400_000;

/**
 * Where an incident stands for scoring.
 * - pending: open and still inside its target time. Not scored yet, so
 *   raising an incident neither helps nor hurts; resolving it is what counts.
 * - onTime: resolved inside its target (full credit).
 * - late: resolved after its target (half credit), so closing an overdue
 *   incident still raises the score.
 * - overdue: open past its target (no credit).
 * - investigation: a serious incident resolved, or past its target, with no
 *   finished investigation and root cause (no credit until recorded).
 */
export type IncidentStanding =
  | "pending"
  | "onTime"
  | "late"
  | "overdue"
  | "investigation";

/** Credit per standing; pending is left out of the ratio. */
export const INCIDENT_CREDIT: Record<Exclude<IncidentStanding, "pending">, number> = {
  onTime: 1,
  late: 0.5,
  overdue: 0,
  investigation: 0,
};

export function incidentStanding(
  row: IncidentHandlingRow,
  now = new Date()
): IncidentStanding {
  const days = INCIDENT_TARGET_DAYS[row.priority] ?? INCIDENT_TARGET_DAYS.P4!;
  const due = row.raisedOn.getTime() + days * DAY_MS;
  const resolved = row.resolved.status;
  const past = now.getTime() > due;
  const needsInvestigation =
    !!row.incidentType &&
    INCIDENT_TYPES_NEEDING_INVESTIGATION.includes(row.incidentType);
  const investigated =
    row.investigation?.status === "done" &&
    Boolean(row.investigation.rootCause?.trim());
  if (!resolved) {
    if (!past) return "pending";
    return needsInvestigation && !investigated ? "investigation" : "overdue";
  }
  if (needsInvestigation && !investigated) return "investigation";
  // A resolution with no date is taken as on time: nothing says otherwise.
  const resolvedAt = row.resolved.on?.getTime() ?? null;
  return resolvedAt != null && resolvedAt > due ? "late" : "onTime";
}

/** Incidents in the scoring window: raised in the last 12 months, or still open. */
export function incidentsInWindow(
  rows: IncidentHandlingRow[],
  now = new Date()
): IncidentHandlingRow[] {
  const since = now.getTime() - INCIDENT_WINDOW_DAYS * DAY_MS;
  return rows.filter((r) => !r.resolved.status || r.raisedOn.getTime() >= since);
}

export type IncidentHandling = {
  /** Resolved on time. */
  ok: number;
  /** Scored incidents (pending ones left out). */
  total: number;
  /** Credit 0..1: on time 1, late 0.5, overdue or uninvestigated 0. */
  score: number;
  late: number;
  overdue: number;
  investigation: number;
  pending: number;
};

export function aggregateIncidentHandling(
  rows: IncidentHandlingRow[],
  now = new Date()
): IncidentHandling {
  const out: IncidentHandling = {
    ok: 0,
    total: 0,
    score: 0,
    late: 0,
    overdue: 0,
    investigation: 0,
    pending: 0,
  };
  let credit = 0;
  for (const row of incidentsInWindow(rows, now)) {
    const standing = incidentStanding(row, now);
    if (standing === "pending") {
      out.pending += 1;
      continue;
    }
    out.total += 1;
    credit += INCIDENT_CREDIT[standing];
    if (standing === "onTime") out.ok += 1;
    else out[standing] += 1;
  }
  out.score = out.total ? Math.round((credit / out.total) * 10_000) / 10_000 : 0;
  return out;
}

/**
 * One aggregate row. With nothing scored yet (no incidents, or only ones still
 * inside their target) nothing is emitted; if the ledger still holds an
 * earlier row (`recorded`), an idle row supersedes it so an old ratio does
 * not linger.
 */
export function aggregateIncidentEvidence(
  rows: IncidentHandlingRow[],
  recorded: boolean,
  now = new Date()
): EmitEvidenceInput[] {
  const h = aggregateIncidentHandling(rows, now);
  const base = {
    type: "incident.handling",
    observedAt: todayIso(now),
    level: 3 as const,
    source: INCIDENT_SOURCE,
    subject: { kind: "aggregate", id: "incident-handling" },
  };
  if (h.total > 0) {
    return [
      {
        ...base,
        status: h.ok >= h.total ? "valid" : "partial",
        payload: { ...h },
      },
    ];
  }
  if (!recorded) return [];
  return [{ ...base, status: "valid", payload: { ok: 0, total: 0, idle: true } }];
}

/** Incidents to act on, overdue first. Late-but-resolved ones are left out. */
export function incidentGapNames(
  rows: IncidentHandlingRow[],
  now = new Date()
): RelyableGapDetail[] {
  const named = incidentsInWindow(rows, now).flatMap((row) => {
    const standing = incidentStanding(row, now);
    if (standing === "overdue") return [{ rank: 0, name: `${row.reference} (overdue)` }];
    if (standing === "investigation") {
      return [{ rank: 1, name: `${row.reference} (needs investigation)` }];
    }
    return [];
  });
  return [
    {
      type: "incident.handling",
      names: uniq(named.sort((a, b) => a.rank - b.rank).map((n) => n.name)),
    },
  ];
}

/* ---------------- named gaps (same rules as the aggregates above) ---------------- */

function uniq(names: string[]): string[] {
  return [...new Set(names.filter(Boolean))];
}

/** People behind the training aggregates' shortfall, most gaps first. */
export function trainingGapNames(
  model: TrainingModel,
  now = new Date()
): RelyableGapDetail[] {
  const competence: Array<{ name: string; gaps: number }> = [];
  const licence: Array<{ name: string; gaps: number }> = [];
  const acks: Array<{ name: string; gaps: number }> = [];
  for (const person of activePeople(model)) {
    let mandatoryGaps = 0;
    let licenceGaps = 0;
    let ackGaps = 0;
    for (const cell of matrixRow(model, person, now)) {
      if (cell.req.level !== "mandatory") continue;
      const held = cell.st === "ok" || cell.st === "soon";
      if (held) continue;
      mandatoryGaps += 1;
      if (cell.req.comp.evidence === "Licence / card") licenceGaps += 1;
      if (cell.req.comp.evidence === "Acknowledgement") ackGaps += 1;
    }
    if (ackGaps) acks.push({ name: person.name, gaps: ackGaps });
    if (mandatoryGaps) competence.push({ name: person.name, gaps: mandatoryGaps });
    if (licenceGaps) licence.push({ name: person.name, gaps: licenceGaps });
  }
  const byGaps = (rows: Array<{ name: string; gaps: number }>) =>
    uniq(rows.sort((a, b) => b.gaps - a.gaps).map((r) => r.name));

  const inductionDays = model.settings?.inductionDays ?? 14;
  const inductionComp = findCompetency(model, "induction");
  const starters = activePeople(model).filter(
    (p) =>
      p.start &&
      daysUntil(p.start, now) < -inductionDays &&
      !(inductionComp && latestRecord(model, p.id, inductionComp.id))
  );
  return [
    { type: "training.competence", names: byGaps(competence) },
    { type: "training.licence", names: byGaps(licence) },
    { type: "training.induction", names: uniq(starters.map((p) => p.name)) },
    { type: "policy.ack", names: byGaps(acks) },
  ];
}

/** Assets with an overdue or missing check, per inventory aggregate. */
export function inventoryGapNames(rows: ScheduleRow[]): RelyableGapDetail[] {
  return INVENTORY_EVIDENCE_SPECS.map(({ type, filter }) => ({
    type,
    names: uniq(
      rows
        .filter(
          (row) =>
            matchesSpec(row, filter) && row.state !== "ok" && row.state !== "soon"
        )
        .map((row) => row.name)
    ),
  }));
}

/** Critical suppliers not yet approved. */
export function aslGapNames(suppliers: AslSupplier[]): RelyableGapDetail[] {
  return [
    {
      type: "supplier.approved",
      names: uniq(
        suppliers
          .filter((s) => s.crit === "Critical" && s.status !== "Approved")
          .map((s) => s.name)
      ),
    },
  ];
}

/* ---------------- policies ---------------- */

export type PolicyReviewRow = { name: string; reviewDate: Date | null };

/** A published policy is in review when its review date is set and not past. */
function policyInReview(row: PolicyReviewRow, now: Date): boolean {
  return row.reviewDate != null && row.reviewDate.getTime() >= now.getTime();
}

export function aggregatePolicyReviewEvidence(
  policies: PolicyReviewRow[],
  now = new Date()
): EmitEvidenceInput[] {
  const emit = aggregateEmit(
    "policy.review",
    "module:document-library",
    "policy-review",
    {
      ok: policies.filter((p) => policyInReview(p, now)).length,
      total: policies.length,
    },
    now
  );
  return emit ? [emit] : [];
}

export function policyReviewGapNames(
  policies: PolicyReviewRow[],
  now = new Date()
): RelyableGapDetail[] {
  return [
    {
      type: "policy.review",
      names: uniq(policies.filter((p) => !policyInReview(p, now)).map((p) => p.name)),
    },
  ];
}
