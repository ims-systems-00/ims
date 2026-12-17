/**
 * Live Compliance snapshot collectors.
 *
 * Read-only aggregation over module repositories + their pure rules, with no
 * identity — the same pattern as Relyable's live evidence collectors. Each
 * collector fails soft (module reported as not tracked) so one broken module
 * never blocks the whole evaluation.
 */

import { getAuditModel } from "../../audits/repositories/audit.model";
import { getControlEvidenceModel } from "../../compliance/repositories/control-evidence.model";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import { listReviewableDocuments } from "../../document-management/lib/review-state";
import {
  daysUntil as aslDaysUntil,
  expiredDocs,
  lastEval,
  missingDocs,
  nextEvalDate,
  soonDocs,
  startOfToday,
} from "../../supplier/lib/asl-rules";
import { createAslSettingsRepository } from "../../supplier/repositories/asl-settings.repository";
import { createAslSupplierRepository } from "../../supplier/repositories/asl-supplier.repository";
import type { AslSettings, AslSupplier } from "../../supplier/types";
import { getTenderCertificateModel } from "../../tender/repositories/tender-certificate.model";
import { getTenderQuestionnaireModel } from "../../tender/repositories/tender-questionnaire.model";
import { getTenderSettingsModel } from "../../tender/repositories/tender-settings.model";
import { resolveTenderRoute, type TenderV2Env } from "../../tender/lib/tender-v2";
import { buildSchedule } from "../../inventory/lib/inventory-rules";
import { createInventoryAssetRepository } from "../../inventory/repositories/inventory-asset.repository";
import { createInventorySettingsRepository } from "../../inventory/repositories/inventory-settings.repository";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { getKpiObjectiveModel } from "../../kpi-objectives/repositories/kpi-objective.model";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { MANAGEMENT_REVIEWS_SOURCE_MODULE, mergeReviewInputs } from "../../management-reviews/types";
import { getRiskModel } from "../../risks/repositories/risk.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getTaskModel } from "../../tasks/repositories/task.model";
import {
  assessmentCheck,
  isTrainingSetUp,
  activePeople,
  findRole,
  gaps,
  matrixRow,
  needsVerification,
} from "../../training/lib/training-rules";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../../training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import { createTrainingRoleRepository } from "../../training/repositories/training-role.repository";
import { createTrainingSessionRepository } from "../../training/repositories/training-session.repository";
import { createTrainingSettingsRepository } from "../../training/repositories/training-settings.repository";
import type { TrainingModel } from "../../training/types";
import { getTrainingAssignmentModel } from "../../training/repositories/training-assignment.model";
import { loadAssessedCourses } from "../../training/repositories/training-content.repository";
import { PATTERN_WINDOW_DAYS } from "../lib/clause-rules";
import { daysUntil, formatDay, isoDay } from "../lib/dates";
import type { SnapshotCollectorPort } from "../ports";
import {
  isLiveStandard,
  type AuditsSnapshot,
  type IncidentsSnapshot,
  type LiveStandard,
  type ReviewsSnapshot,
  type SuppliersSnapshot,
  type TrainingSnapshot,
} from "../types";
import { investigationState, standaloneIncidentClause } from "../../incidents/lib/incident-counts";
import { isCalibrationCheck } from "../../inventory/lib/inventory-rules";

const INTERVAL_MONTHS: Record<string, number> = {
  Monthly: 1,
  Quarterly: 3,
  "Half yearly": 6,
  Yearly: 12,
};

function dayOf(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : isoDay(d);
}

/* ------------------------------ Training ------------------------------ */

async function loadTrainingModel(organizationId: string): Promise<TrainingModel> {
  const [settings, competencies, roles, people, records, sessions] =
    await Promise.all([
      createTrainingSettingsRepository().getOrCreate(organizationId),
      createTrainingCompetencyRepository().list(organizationId, { includeArchived: true }),
      createTrainingRoleRepository().list(organizationId),
      createTrainingPersonRepository().list(organizationId),
      createTrainingRecordRepository().list(organizationId),
      createTrainingSessionRepository().list(organizationId),
    ]);
  return {
    org: settings.orgName || "",
    settings: {
      leadDays: settings.leadDays,
      inductionDays: settings.inductionDays,
      reminderDays: settings.reminderDays,
      inviteSubject: settings.inviteSubject,
      inviteBody: settings.inviteBody,
      organiserEmail: settings.organiserEmail,
      allowSelfUpload: settings.allowSelfUpload,
      requireVerification: settings.requireVerification,
      selfTokenDays: settings.selfTokenDays,
      siteLabel: settings.siteLabel,
      sites: settings.sites,
      providers: settings.providers,
    },
    competencies,
    roles,
    people,
    records,
    sessions,
    log: settings.log,
  };
}

/** Pure: TrainingModel → snapshot slice (exported for tests). */
export function trainingSnapshotFromModel(
  M: TrainingModel,
  today: string
): TrainingSnapshot {
  const now = new Date(`${today}T00:00:00Z`);
  const people = activePeople(M);

  // Earliest planned session per competency + person (declines excluded).
  const booked = new Map<string, string>();
  for (const s of M.sessions || []) {
    if (s.status !== "Planned") continue;
    for (const pid of s.attendees) {
      if (s.rsvp?.[pid]?.status === "declined") continue;
      const key = `${s.cid}:${pid}`;
      const date = String(s.date ?? "").slice(0, 10);
      const current = booked.get(key);
      if (current === undefined || (date && date < current)) booked.set(key, date);
    }
  }

  const gapItems = gaps(M, now).map((g) => ({
    personId: g.person.id,
    personName: g.person.name,
    competencyId: g.comp.id,
    competencyName: g.comp.name,
    state: g.st as TrainingSnapshot["gaps"][number]["state"],
    next: g.next,
    booked: booked.has(`${g.comp.id}:${g.person.id}`),
    bookedFor: booked.get(`${g.comp.id}:${g.person.id}`) || null,
  }));

  const rolesInUse = new Map<string, { id: string; name: string }>();
  for (const p of people) {
    for (const rid of p.roles || []) {
      const role = findRole(M, rid);
      if (role && !(role.mandatory || []).length && role.key !== "all") {
        rolesInUse.set(role.id, { id: role.id, name: role.name });
      }
    }
  }

  const ackComps = (M.competencies || []).filter(
    (c) => c.evidence === "Acknowledgement" && !c.archived
  );
  const acknowledgements = ackComps.map((comp) => {
    let required = 0;
    let acknowledged = 0;
    for (const p of people) {
      const cell = matrixRow(M, p, now).find(
        (c) => c.req.comp.id === comp.id && c.req.level === "mandatory"
      );
      if (!cell) continue;
      required += 1;
      if (cell.st === "ok" || cell.st === "soon") acknowledged += 1;
    }
    return {
      competencyId: comp.id,
      competencyName: comp.name,
      acknowledged,
      required,
    };
  });

  const check = M.assessed ? assessmentCheck(M, now) : null;
  const unscored = (check?.gaps ?? []).filter(
    (g): g is typeof g & { why: "no-score" | "below-pass-mark" } =>
      g.why === "no-score" || g.why === "below-pass-mark"
  );

  return {
    tracked: true,
    peopleCount: people.length,
    setUp: isTrainingSetUp(M),
    gaps: gapItems.filter((g) => g.state !== "grace"),
    rolesWithoutRequirements: [...rolesInUse.values()],
    acknowledgements,
    // R2: results nobody else has verified yet (still counted as in date).
    awaitingVerification: (M.records || []).filter(
      (r) => needsVerification(r) && !r.toVerify
    ).length,
    ...(check && check.need && check.value != null
      ? {
          assessments: {
            need: check.need,
            met: check.met,
            value: check.value,
            unscored: unscored.length,
            examples: unscored.slice(0, 5).map((g) => ({
              personName: g.person,
              competencyName: g.course,
              why: g.why,
            })),
          },
        }
      : {}),
  };
}

export function createTrainingSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const [model, needsSupport, assessed] = await Promise.all([
        loadTrainingModel(organizationId),
        getTrainingAssignmentModel().countDocuments({ organizationId, status: "needs-support" }),
        loadAssessedCourses(organizationId),
      ]);
      return {
        training: { ...trainingSnapshotFromModel({ ...model, assessed }, today), needsSupport },
      };
    },
  };
}

/* ------------------------------ Inventory ----------------------------- */

export function createInventorySnapshotCollector(): SnapshotCollectorPort {
  const assets = createInventoryAssetRepository();
  const settingsRepo = createInventorySettingsRepository();
  return {
    async collect(organizationId, today) {
      const [all, settings] = await Promise.all([
        assets.listAll(organizationId, { includeDisposed: false }),
        settingsRepo.getOrCreate(organizationId),
      ]);
      const rows = buildSchedule(all, {}, new Date(`${today}T00:00:00Z`), {
        leadDays: settings.leadDays,
        categoryOverrides: settings.categoryOverrides,
        competentPersons: settings.competentPersons ?? [],
      });
      return {
        inventory: {
          tracked: true,
          assetCount: all.length,
          checks: rows.map((r) => ({
            assetId: r.assetId,
            tag: r.tag,
            name: r.name,
            category: r.category,
            // A calibration check makes it measuring equipment (L11).
            measuring: isCalibrationCheck(r.checkName),
            stage: r.stage,
            checkName: r.checkName,
            basis: r.basis,
            nextDue: r.nextDue ?? null,
            lastResult: r.lastResult ?? null,
          })),
        },
      };
    },
  };
}

/* ------------------------------- Audits ------------------------------- */

type AuditLean = {
  _id: unknown;
  reference: string;
  type: string;
  startDate: Date;
  completed?: { status?: boolean; on?: Date | null } | null;
  complianceLinks?: Array<{ toolkitId: string; clauseIds?: string[] }>;
  identifications?: Array<{
    id: string;
    nonConformity: string;
    clause?: string | null;
    dueDate?: Date | null;
    status?: string | null;
    evidenceIds?: string[];
  }>;
};

/** Pure: audit docs → snapshot slice (exported for tests). */
export function auditsSnapshotFromDocs(
  docs: AuditLean[],
  today: string
): AuditsSnapshot {
  const internal = docs.filter((d) => d.type === "Internal");
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const audited: Partial<Record<LiveStandard, Set<string>>> = {};
  const planned: Partial<Record<LiveStandard, Set<string>>> = {};
  let lastCompletedOn: string | null = null;
  const booked: AuditsSnapshot["booked"] = [];

  for (const audit of internal) {
    const done = Boolean(audit.completed?.status);
    const when = dayOf(done ? audit.completed?.on ?? audit.startDate : audit.startDate);
    if (done && when && (!lastCompletedOn || when > lastCompletedOn)) {
      lastCompletedOn = when;
    }
    if (!done && when) {
      booked.push({ id: String(audit._id), reference: audit.reference, date: when });
    }
    const bucket = done ? audited : planned;
    if (done && when && when < yearAgo) continue;
    for (const link of audit.complianceLinks ?? []) {
      if (!isLiveStandard(link.toolkitId)) continue;
      const set = (bucket[link.toolkitId] ??= new Set());
      for (const clause of link.clauseIds ?? []) set.add(clause.trim());
    }
  }

  const findingsTracked = docs.some((d) =>
    (d.identifications ?? []).some((f) => f.status != null || f.dueDate != null)
  );
  const findings = docs.flatMap((d) =>
    (d.identifications ?? [])
      .map((f, index) => ({ f, index }))
      .filter(({ f }) => f.status != null || f.dueDate != null)
      .map(({ f, index }) => ({
        id: f.id,
        auditId: String(d._id),
        reference: `${d.reference} NC-${index + 1}`,
        text: f.nonConformity,
        clause: f.clause ?? null,
        dueDate: dayOf(f.dueDate),
        open: f.status !== "closed",
        hasEvidence: (f.evidenceIds ?? []).length > 0,
      }))
  );

  const toRecord = (src: Partial<Record<LiveStandard, Set<string>>>) =>
    Object.fromEntries(
      Object.entries(src).map(([k, v]) => [k, [...(v as Set<string>)]])
    ) as Partial<Record<LiveStandard, string[]>>;

  return {
    tracked: true,
    auditCount: internal.length,
    lastCompletedOn,
    programme: null,
    audited: toRecord(audited),
    planned: toRecord(planned),
    findings,
    findingsTracked,
    booked: booked.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function createAuditsSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const docs = (await getAuditModel()
        .find(
          { organizationId, deletedAt: null },
          {
            reference: 1,
            type: 1,
            startDate: 1,
            completed: 1,
            complianceLinks: 1,
            identifications: 1,
          }
        )
        .lean()
        .exec()) as unknown as AuditLean[];
      return { audits: auditsSnapshotFromDocs(docs, today) };
    },
  };
}

/* -------------------------------- Risks ------------------------------- */

export function createRisksSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const docs = (await getRiskModel()
        .find(
          { organizationId, deletedAt: null },
          { reference: 1, title: 1, currentScore: 1, nextReviewDate: 1, lastReviewedOn: 1, area: 1 }
        )
        .lean()
        .exec()) as unknown as Array<{
        _id: unknown;
        reference: string;
        title: string;
        currentScore?: { total?: number } | null;
        nextReviewDate?: Date | null;
        lastReviewedOn?: Date | null;
        area?: string | null;
      }>;
      const items = docs.map((d) => ({
        id: String(d._id),
        reference: d.reference,
        title: d.title,
        nextReviewDate: dayOf(d.nextReviewDate),
        area: d.area?.trim() || null,
        score: d.currentScore?.total ?? 0,
      }));
      return {
        risks: {
          tracked: true,
          reviewTracked: items.some((i) => i.nextReviewDate),
          items,
          // A near-miss pattern counts as reviewed once a risk in that area
          // has been reviewed within the pattern window.
          reviewedPatternAreas: [
            ...new Set(
              docs
                .filter((d) => {
                  const reviewed = dayOf(d.lastReviewedOn);
                  return (
                    d.area?.trim() &&
                    reviewed &&
                    daysUntil(reviewed, today) >= -PATTERN_WINDOW_DAYS
                  );
                })
                .map((d) => d.area!.trim())
            ),
          ],
        },
      };
    },
  };
}

/* ------------------------------ Incidents ----------------------------- */

type IncidentLean = {
  _id: unknown;
  reference: string;
  title: string;
  raisedOn?: Date | null;
  createdOn?: Date | null;
  occurredOn?: Date | null;
  incidentType?: string | null;
  area?: string | null;
  resolved?: { status?: boolean } | null;
  investigation?: { status?: string | null; startedOn?: Date | null } | null;
  priority?: string | null;
  ownerId?: unknown;
};

/** Pure: incident docs → snapshot slice (exported for tests). */
export function incidentsSnapshotFromDocs(docs: IncidentLean[]): IncidentsSnapshot {
  const detailTracked = docs.some((d) => d.investigation?.status != null);
  return {
    tracked: true,
    detailTracked,
    items: docs.map((d) => {
      // Same rule as the sidebar and the incidents page (L23): resolved is
      // investigated; no recorded status on an open incident is not.
      const investigation = investigationState({
        resolved: Boolean(d.resolved?.status),
        status: d.investigation?.status,
      });
      return {
        id: String(d._id),
        reference: d.reference,
        title: d.title,
        type: d.incidentType ?? null,
        occurredOn: dayOf(d.occurredOn ?? d.raisedOn ?? d.createdOn) ?? isoDay(),
        area: d.area?.trim() || null,
        investigation,
        investigationStartedOn: dayOf(d.investigation?.startedOn ?? null),
        priority: d.priority ?? null,
        resolved: Boolean(d.resolved?.status),
        ownerId: d.ownerId ? String(d.ownerId) : null,
      };
    }),
  };
}

export function createIncidentsSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const docs = (await getIncidentModel()
        .find(
          // The register's incidents only (L23): not those raised inside
          // other modules, which the incidents page and sidebar leave out.
          { organizationId, deletedAt: null, ...standaloneIncidentClause() },
          {
            reference: 1,
            title: 1,
            priority: 1,
            ownerId: 1,
            raisedOn: 1,
            createdOn: 1,
            occurredOn: 1,
            incidentType: 1,
            area: 1,
            resolved: 1,
            investigation: 1,
          }
        )
        .lean()
        .exec()) as unknown as IncidentLean[];
      return { incidents: incidentsSnapshotFromDocs(docs) };
    },
  };
}

/* ------------------------- Management reviews ------------------------- */

type ReviewLean = {
  _id: unknown;
  title?: string;
  reference?: string;
  date: Date;
  interval: string;
  completed?: { status?: boolean; on?: Date | null } | null;
  inputs?: Array<{ key: string; ready?: boolean; note?: string }>;
};

/** A task linked to a review (the review sheet's "Linked tasks"). */
export type ReviewTaskLean = {
  _id: unknown;
  name?: string;
  reference?: string;
  dueDate?: Date | null;
  status?: string;
  source?: { moduleType?: string; moduleId?: string } | null;
};

/**
 * Actions from previous reviews: tasks linked to a held (completed) review,
 * soonest due first. A review keeps no action list of its own; its actions
 * are these tasks.
 */
export function reviewActionsFromTasks(
  docs: ReviewLean[],
  tasks: ReviewTaskLean[]
): ReviewsSnapshot["actions"] {
  const held = new Set(docs.filter((d) => d.completed?.status).map((d) => String(d._id)));
  return tasks
    .filter((t) => t.source?.moduleId && held.has(String(t.source.moduleId)))
    .map((t) => ({
      id: String(t._id),
      title: t.name || t.reference || "Review action",
      due: dayOf(t.dueDate),
      open: t.status !== "Complete",
    }))
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
}

/** Pure: review docs → snapshot slice (exported for tests). */
export function reviewsSnapshotFromDocs(
  docs: ReviewLean[],
  today: string,
  tasks: ReviewTaskLean[] = []
): ReviewsSnapshot {
  // Held on the day it was completed, when recorded (L22).
  const completed = docs
    .filter((d) => d.completed?.status)
    .map((d) => ({ d, day: dayOf(d.completed?.on ?? d.date)! }))
    .filter((c) => c.day)
    .sort((a, b) => b.day.localeCompare(a.day));
  const upcoming = docs
    .filter((d) => !d.completed?.status)
    .map((d) => ({ d, day: dayOf(d.date)! }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const last = completed[0] ?? null;
  const next = upcoming.find((u) => u.day >= today) ?? upcoming[0] ?? null;
  const overdue = upcoming
    .filter((u) => u.day && u.day < today)
    .map((u) => ({
      id: String(u.d._id),
      title: u.d.title || u.d.reference || "Management review",
      date: u.day,
    }));
  // The 9.3.2 inputs checklist of the next scheduled review.
  const inputs = next ? mergeReviewInputs(next.d.inputs) : [];
  return {
    tracked: true,
    lastHeld: last?.day ?? null,
    intervalMonths: INTERVAL_MONTHS[(last ?? next)?.d.interval ?? ""] ?? 12,
    scheduled: next ? { id: String(next.d._id), date: next.day } : null,
    inputsTracked: inputs.length > 0,
    inputs: inputs.map((i) => ({ key: i.key, label: i.label, ready: i.ready })),
    actions: reviewActionsFromTasks(docs, tasks),
    overdue,
  };
}

export function createReviewsSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const [docs, objectives, tasks] = await Promise.all([
        getManagementReviewModel()
          .find(
            { organizationId, deletedAt: null },
            { date: 1, interval: 1, completed: 1, inputs: 1, title: 1, reference: 1 }
          )
          .lean()
          .exec() as unknown as Promise<ReviewLean[]>,
        getKpiObjectiveModel().countDocuments({ organizationId }).exec(),
        // Previous review actions are tasks linked to a review.
        getTaskModel()
          .find(
            { organizationId, deletedAt: null, "source.moduleType": MANAGEMENT_REVIEWS_SOURCE_MODULE },
            { name: 1, reference: 1, dueDate: 1, status: 1, source: 1 }
          )
          .limit(2_000)
          .lean()
          .exec() as unknown as Promise<ReviewTaskLean[]>,
      ]);
      return {
        reviews: reviewsSnapshotFromDocs(docs, today, tasks),
        objectives: { tracked: true, count: objectives },
      };
    },
  };
}

/* ---------------------------- Legal register --------------------------- */

/** Reads through the Legal register service (identity-free read). */
export function createLegalSnapshotCollector(source: {
  registerForOrganization(organizationId: string): Promise<{
    settings: { lastReviewedOn: Date | null; reviewIntervalMonths: number };
    duties: Array<{ id: string; name: string; evidence: unknown[] }>;
  }>;
}): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const register = await source.registerForOrganization(organizationId);
      return {
        legal: {
          tracked: true,
          lastReviewedOn: dayOf(register.settings.lastReviewedOn),
          reviewIntervalMonths: register.settings.reviewIntervalMonths,
          duties: register.duties.map((d) => ({
            id: d.id,
            name: d.name,
            hasEvidence: d.evidence.length > 0,
          })),
        },
      };
    },
  };
}

/* ------------------------------------------------------------------ */
/* Phase 2.5: documents, suppliers, certificates, clause evidence      */
/* ------------------------------------------------------------------ */

export function createDocumentsSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      // R13: a document without its own date inherits its folder's.
      const docs = await listReviewableDocuments(organizationId);
      return {
        documents: {
          tracked: true,
          items: docs.flatMap((d) => {
            const reviewDate = dayOf(d.effectiveReviewDate);
            if (!reviewDate) return [];
            return [
              {
                id: String(d._id),
                repositoryId: d.repositoryId,
                name: d.name,
                purpose: d.documentData?.purpose ?? "Document",
                reviewDate,
                ownerUserIds: [...(d.documentData?.owners ?? [])],
              },
            ];
          }),
        },
      };
    },
  };
}

/** Certificates and evaluations per supplier (ASL rules, dated). */
export function suppliersSnapshotFromAsl(
  suppliers: AslSupplier[],
  settings: Pick<AslSettings, "lead" | "interval">,
  today: string
): SuppliersSnapshot {
  const day = startOfToday(new Date(`${today}T00:00:00Z`));
  return {
    tracked: true,
    items: suppliers.map((sup) => {
      const issues: SuppliersSnapshot["items"][number]["issues"] = [];
      for (const d of expiredDocs(sup, settings.lead, day)) {
        issues.push({ kind: "expired", text: `${d.type} expired ${formatIso(d.exp)}`, docType: d.type, docId: d.id, due: d.exp });
      }
      for (const d of soonDocs(sup, settings.lead, day)) {
        issues.push({ kind: "soon", text: `${d.type} expires ${formatIso(d.exp)}`, docType: d.type, docId: d.id, due: d.exp });
      }
      for (const r of missingDocs(sup, settings.lead, day)) {
        issues.push({ kind: "missing", text: `${r.replace(/\|/g, " or ")} not on file`, docType: r, docId: null, due: null });
      }
      if (sup.status !== "Prospective") {
        const next = nextEvalDate(sup, settings.interval);
        if (!lastEval(sup)) {
          issues.push({ kind: "eval", text: "No evaluation recorded", docType: null, docId: null, due: null });
        } else if (next && aslDaysUntil(next, day) < 0) {
          issues.push({ kind: "eval", text: `Re-evaluation overdue since ${formatIso(next)}`, docType: null, docId: null, due: next });
        } else if (next && aslDaysUntil(next, day) <= 30) {
          issues.push({ kind: "evalsoon", text: `Re-evaluation due ${formatIso(next)}`, docType: null, docId: null, due: next });
        }
        // v2: the two ASL issues the brief did not show yet (asl-rules collectIssues).
        const last = lastEval(sup);
        if (last && last.score < 3) {
          issues.push({ kind: "score", text: `Last evaluation scored ${last.score}, below 3.0`, docType: null, docId: null, due: null });
        }
        if (!sup.reqs) {
          issues.push({ kind: "reqs", text: "Requirements to the supplier not recorded", docType: null, docId: null, due: null });
        }
      }
      return {
        id: sup.id,
        name: sup.name,
        approved: sup.status === "Approved" || sup.status === "Conditional",
        issues,
      };
    }),
  };
}

function formatIso(value: string | null | undefined): string {
  return value ? formatDay(value.slice(0, 10)) : "";
}

export function createSuppliersSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const suppliers = (await createAslSupplierRepository().listAllLive(organizationId)).filter(
        (s) => s.status !== "Suspended"
      );
      // Only touch settings (getOrCreate) when the organisation uses the ASL.
      if (!suppliers.length) return { suppliers: { tracked: true, items: [] } };
      const settings = await createAslSettingsRepository("").getOrCreate(organizationId);
      return { suppliers: suppliersSnapshotFromAsl(suppliers, settings, today) };
    },
  };
}

export function createCertificatesSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const certs = await getTenderCertificateModel()
        .find({ organizationId }, { entityId: 1, name: 1, standard: 1, expires: 1 })
        .lean()
        .exec();
      return {
        certificates: {
          tracked: true,
          items: certs.map((c) => ({
            id: String(c._id),
            entityId: c.entityId,
            name: c.name,
            standard: c.standard?.trim() || null,
            expires: dayOf(c.expires),
          })),
        },
      };
    },
  };
}

/** Leaf clauses marked Implemented with no attachment and no linked evidence. */
export function createEvidenceSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const rows = await getControlStatusModel()
        .find(
          {
            organizationId,
            name: { $in: ["ISO 9001", "ISO 14001", "ISO 45001"] },
            state: "Implemented",
            deletedAt: null,
            $or: [{ childrenClauses: { $size: 0 } }, { childrenClauses: { $exists: false } }],
            $and: [{ $or: [{ evidences: { $size: 0 } }, { evidences: { $exists: false } }] }],
          },
          { name: 1, clause: 1, title: 1 }
        )
        .lean()
        .exec();
      if (!rows.length) return { evidence: { tracked: true, missing: [] } };
      const linked = new Set(
        (
          await getControlEvidenceModel().distinct("controlStatusId", {
            organizationId,
            deletedAt: null,
            controlStatusId: { $in: rows.map((r) => String(r._id)) },
          })
        ).map(String)
      );
      return {
        evidence: {
          tracked: true,
          missing: rows
            .filter((r) => !linked.has(String(r._id)))
            .map((r) => ({
              id: String(r._id),
              standard: r.name as LiveStandard,
              clause: r.clause,
              title: r.title,
            })),
        },
      };
    },
  };
}

/** Open (not implemented) OFIs with owner and last change (L31). */
export function createOfiSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const rows = (await getOfiModel()
        .find(
          { organizationId, deletedAt: null, "implemented.status": { $ne: "Implemented" } },
          { reference: 1, title: 1, ownerId: 1, updatedOn: 1, updatedAt: 1, createdOn: 1 }
        )
        .lean()
        .exec()) as Array<{
        _id: unknown;
        reference?: string;
        title?: string;
        ownerId?: string | null;
        updatedOn?: Date | null;
        updatedAt?: Date | null;
        createdOn?: Date | null;
      }>;
      return {
        ofi: {
          tracked: true,
          items: rows.map((r) => ({
            id: String(r._id),
            reference: r.reference ?? "",
            title: r.title ?? "",
            ownerId: r.ownerId?.trim() || null,
            lastUpdated: dayOf(r.updatedOn ?? r.updatedAt ?? r.createdOn ?? null),
          })),
        },
      };
    },
  };
}

/**
 * Tender v2 (N4): open bids, only for organisations on Tender v2. Others stay
 * untracked, so the brief shows nothing new for the classic Tender Hub.
 */
export function createTendersSnapshotCollector(env: TenderV2Env): SnapshotCollectorPort {
  return {
    async collect(organizationId) {
      const settings = await getTenderSettingsModel()
        .findOne({ organizationId }, { v2: 1 })
        .lean()
        .exec();
      const route = resolveTenderRoute({
        env,
        organizationId,
        orgSetting: Boolean((settings as { v2?: boolean } | null)?.v2),
      });
      if (!route.v2) return { tenders: { tracked: false, items: [] } };
      const [rows, certs] = await Promise.all([
        getTenderQuestionnaireModel()
          .find(
            { organizationId, status: { $ne: "submitted" } },
            { entityId: 1, buyer: 1, title: 1, due: 1, dates: 1, questions: 1, signoff: 1, requirements: 1 }
          )
          .lean()
          .exec(),
        getTenderCertificateModel()
          .find({ organizationId }, { entityId: 1, name: 1, expires: 1 })
          .lean()
          .exec(),
      ]);
      const certDates = certs.flatMap((c) => {
        const expires = dayOf(c.expires);
        return expires ? [{ id: String(c._id), entityId: c.entityId, name: c.name, expires }] : [];
      });
      return {
        tenders: {
          tracked: true,
          items: rows.map((r) => {
            const questions = (r.questions ?? []) as Array<{ status?: string }>;
            const dates = (r.dates ?? {}) as { deadline?: string | null };
            const due = dayOf(r.due ?? dates.deadline ?? null);
            const requirements = ((r as { requirements?: unknown[] }).requirements ?? []) as Array<{
              level?: string;
              status?: string;
            }>;
            return {
              id: String(r.entityId),
              buyer: r.buyer ?? "",
              title: r.title ?? "",
              due,
              // v2 (tender-v2 tenderGaps): blockers ahead of the deadline.
              cannotComply: requirements.filter((q) => q.level === "mandatory" && q.status === "no").length,
              certificatesExpiring: due ? certDates.filter((c) => c.expires < due) : [],
              blank: questions.filter((q) => q.status === "blank" || q.status === "needs-input").length,
              allApproved: questions.length > 0 && questions.every((q) => q.status === "approved"),
              signedOff: Boolean((r as { signoff?: unknown }).signoff),
            };
          }),
        },
      };
    },
  };
}

/* -------------------------------- Tasks ------------------------------- */

/** At most this many overdue tasks feed the brief (most overdue first). */
const TASK_LIMIT = 200;

/** Open tasks past their due date, with their assignees (Action Centre v2). */
export function createTasksSnapshotCollector(): SnapshotCollectorPort {
  return {
    async collect(organizationId, today) {
      const rows = (await getTaskModel()
        .find(
          {
            organizationId,
            deletedAt: null,
            status: { $ne: "Complete" },
            dueDate: { $lt: new Date(`${today}T00:00:00Z`) },
          },
          { reference: 1, name: 1, dueDate: 1, assignees: 1, source: 1 }
        )
        .sort({ dueDate: 1 })
        .limit(TASK_LIMIT)
        .lean()
        .exec()) as Array<{
        _id: unknown;
        reference?: string;
        name?: string;
        dueDate?: Date | null;
        assignees?: Array<{ userId: string }>;
        source?: { moduleType?: string } | null;
      }>;
      return {
        tasks: {
          tracked: true,
          items: rows.flatMap((r) => {
            const due = dayOf(r.dueDate ?? null);
            if (!due) return [];
            return [
              {
                id: String(r._id),
                reference: r.reference ?? "",
                name: r.name ?? "",
                due,
                assigneeIds: (r.assignees ?? []).map((a) => a.userId),
                sourceModule: r.source?.moduleType ?? null,
              },
            ];
          }),
        },
      };
    },
  };
}

/** Production collectors for module data (legal register is wired separately). */
export function createLiveSnapshotCollectors(
  options: { tenderV2?: TenderV2Env } = {}
): SnapshotCollectorPort[] {
  return [
    createTendersSnapshotCollector(options.tenderV2 ?? { orgs: "", kill: false }),
    createDocumentsSnapshotCollector(),
    createSuppliersSnapshotCollector(),
    createCertificatesSnapshotCollector(),
    createEvidenceSnapshotCollector(),
    createTrainingSnapshotCollector(),
    createInventorySnapshotCollector(),
    createAuditsSnapshotCollector(),
    createRisksSnapshotCollector(),
    createIncidentsSnapshotCollector(),
    createReviewsSnapshotCollector(),
    createOfiSnapshotCollector(),
    createTasksSnapshotCollector(),
  ];
}
