/**
 * Live Relyable evidence collectors — repos + pure rules, no identity.
 */
import { buildSchedule } from "../../inventory/lib/inventory-rules";
import { createInventoryAssetRepository } from "../../inventory/repositories/inventory-asset.repository";
import { createInventorySettingsRepository } from "../../inventory/repositories/inventory-settings.repository";
import { createManagementReviewRepository } from "../../management-reviews/repositories/management-review.repository";
import { createAslSupplierRepository } from "../../supplier/repositories/asl-supplier.repository";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../../training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import { createTrainingRoleRepository } from "../../training/repositories/training-role.repository";
import { createTrainingSessionRepository } from "../../training/repositories/training-session.repository";
import { createTrainingSettingsRepository } from "../../training/repositories/training-settings.repository";
import { createTenderCertificateRepository } from "../../tender/repositories/tender-certificate.repository";
import { createDocumentTreeStore } from "../../document-management/repositories/document-tree.repository";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import type { ScheduleRow } from "../../inventory/types";
import type { TrainingModel } from "../../training/types";
import {
  CERTIFICATE_SOURCE,
  DOCUMENT_LIBRARY_SOURCE,
  INCIDENT_SOURCE,
  INCIDENT_WINDOW_DAYS,
  aggregateIncidentEvidence,
  incidentGapNames,
  type IncidentHandlingRow,
  aggregateAslEvidence,
  aggregateCertificateEvidence,
  aggregateDocumentEvidence,
  aggregateInventoryEvidence,
  aggregateManagementReviewEvidence,
  aggregateTrainingEvidence,
  aggregatePolicyReviewEvidence,
  aslGapNames,
  inventoryGapNames,
  policyReviewGapNames,
  trainingGapNames,
} from "../lib/collectors-aggregate";
import { classifyByRules } from "../../document-management/lib/evidence-classify";
import { DOCUMENT_MANAGEMENT_RESOURCE } from "../../document-management/types";
import type { RelyableRaiseMatchRow } from "../ports";
import { createRelyableEvidenceRepository } from "../repositories/relyable-evidence.repository";
import { inventoryLapses, trainingLapses } from "../lib/upcoming-lapses";
import type {
  RelyableDocumentMatchPort,
  RelyableEvidenceCollectorPort,
  RelyableGapPort,
  RelyableLapsePort,
} from "../ports";
import type { EmitEvidenceInput } from "../types";

export async function loadTrainingModel(
  organizationId: string
): Promise<TrainingModel> {
  const settingsRepo = createTrainingSettingsRepository();
  const competenciesRepo = createTrainingCompetencyRepository();
  const rolesRepo = createTrainingRoleRepository();
  const peopleRepo = createTrainingPersonRepository();
  const recordsRepo = createTrainingRecordRepository();
  const sessionsRepo = createTrainingSessionRepository();

  const [settings, competencies, roles, people, records, sessions] =
    await Promise.all([
      settingsRepo.getOrCreate(organizationId),
      competenciesRepo.list(organizationId, { includeArchived: true }),
      rolesRepo.list(organizationId),
      peopleRepo.list(organizationId),
      recordsRepo.list(organizationId),
      sessionsRepo.list(organizationId),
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

export async function loadInventorySchedule(
  organizationId: string,
  today?: Date
): Promise<ScheduleRow[]> {
  const [assets, settings] = await Promise.all([
    createInventoryAssetRepository().listAll(organizationId, {
      includeDisposed: true,
    }),
    createInventorySettingsRepository().getOrCreate(organizationId),
  ]);
  return buildSchedule(assets, {}, today, {
    leadDays: settings.leadDays,
    categoryOverrides: settings.categoryOverrides,
    competentPersons: settings.competentPersons ?? [],
  });
}

/** Lapse sources behind the forecast. Errors are reported by the service. */
export function createLiveRelyableLapses(): RelyableLapsePort[] {
  return [
    {
      key: "training",
      upcoming: async (organizationId, window) =>
        trainingLapses(await loadTrainingModel(organizationId), window),
    },
    {
      key: "inventory",
      upcoming: async (organizationId, window) =>
        inventoryLapses(
          await loadInventorySchedule(
            organizationId,
            new Date(`${window.today}T00:00:00Z`)
          ),
          window
        ),
    },
  ];
}

/**
 * Incidents scored for handling: raised in the last 12 months, or still open
 * (an old open incident is the most overdue of all). Every source counts, so
 * incidents raised against a supplier or audit are included.
 */
export async function loadIncidentHandlingRows(
  organizationId: string,
  now = new Date()
): Promise<IncidentHandlingRow[]> {
  const since = new Date(now.getTime() - INCIDENT_WINDOW_DAYS * 86_400_000);
  const docs = await getIncidentModel()
    .find(
      {
        organizationId,
        deletedAt: null,
        $or: [{ raisedOn: { $gte: since } }, { "resolved.status": { $ne: true } }],
      },
      {
        reference: 1,
        priority: 1,
        incidentType: 1,
        raisedOn: 1,
        resolved: 1,
        investigation: 1,
      }
    )
    .limit(5000)
    .lean()
    .exec();
  return docs.map((d) => {
    const doc = d as unknown as {
      reference?: string;
      priority?: string;
      incidentType?: string | null;
      raisedOn: Date;
      resolved?: { status?: boolean; on?: Date | null } | null;
      investigation?: { status?: string; rootCause?: string | null } | null;
    };
    return {
      reference: doc.reference ?? "Incident",
      priority: doc.priority ?? "P4",
      incidentType: doc.incidentType ?? null,
      raisedOn: new Date(doc.raisedOn),
      resolved: {
        status: Boolean(doc.resolved?.status),
        on: doc.resolved?.on ? new Date(doc.resolved.on) : null,
      },
      investigation: doc.investigation
        ? {
            status: doc.investigation.status ?? "not_started",
            rootCause: doc.investigation.rootCause ?? null,
          }
        : null,
    };
  });
}

export function createIncidentEvidenceCollector(): RelyableEvidenceCollectorPort {
  const ledger = createRelyableEvidenceRepository();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const [rows, current] = await Promise.all([
          loadIncidentHandlingRows(organizationId),
          ledger.current(organizationId),
        ]);
        const recorded = current.some(
          (e) =>
            e.type === "incident.handling" &&
            e.source === INCIDENT_SOURCE &&
            e.payload?.idle !== true
        );
        return aggregateIncidentEvidence(rows, recorded);
      } catch {
        return [];
      }
    },
  };
}

export function createTrainingEvidenceCollector(): RelyableEvidenceCollectorPort {
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const model = await loadTrainingModel(organizationId);
        return aggregateTrainingEvidence(model);
      } catch {
        return [];
      }
    },
  };
}

export function createInventoryEvidenceCollector(): RelyableEvidenceCollectorPort {
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        return aggregateInventoryEvidence(
          await loadInventorySchedule(organizationId)
        );
      } catch {
        return [];
      }
    },
  };
}

export function createAslEvidenceCollector(): RelyableEvidenceCollectorPort {
  const suppliers = createAslSupplierRepository();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const live = await suppliers.listAllLive(organizationId);
        return aggregateAslEvidence(live);
      } catch {
        return [];
      }
    },
  };
}

export function createManagementReviewEvidenceCollector(): RelyableEvidenceCollectorPort {
  const reviews = createManagementReviewRepository();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const stats = await reviews.stats(organizationId, { mode: "all" });
        return aggregateManagementReviewEvidence({
          completed: stats.completed,
          total: stats.total,
        });
      } catch {
        return [];
      }
    },
  };
}

/** Company certificates uploaded in Documents or the Tender library. */
export function createCertificateEvidenceCollector(): RelyableEvidenceCollectorPort {
  const certificates = createTenderCertificateRepository();
  const ledger = createRelyableEvidenceRepository();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const [held, current] = await Promise.all([
          certificates.list(organizationId),
          ledger.current(organizationId),
        ]);
        return aggregateCertificateEvidence(
          held,
          current
            .filter(
              (e) =>
                e.source === CERTIFICATE_SOURCE &&
                e.subject?.kind === "certificate"
            )
            .map((e) => e.type)
        );
      } catch {
        return [];
      }
    },
  };
}

/** Published documents typed as evidence in Document Management. */
export function createDocumentEvidenceCollector(): RelyableEvidenceCollectorPort {
  const trees = createDocumentTreeStore();
  const ledger = createRelyableEvidenceRepository();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        const [docs, current] = await Promise.all([
          trees.listEvidenceDocuments(organizationId),
          ledger.current(organizationId),
        ]);
        return aggregateDocumentEvidence(
          docs.flatMap((doc) =>
            doc.documentData?.evidenceType
              ? [
                  {
                    id: doc.id,
                    name: doc.name,
                    evidenceType: doc.documentData.evidenceType,
                    reviewDate: doc.documentData.reviewDate,
                  },
                ]
              : []
          ),
          current
            .filter(
              (e) =>
                e.source === DOCUMENT_LIBRARY_SOURCE &&
                e.subject?.kind === "document" &&
                e.status !== "expired"
            )
            .map((e) => e.type)
        );
      } catch {
        return [];
      }
    },
  };
}

/** Published policies with an in-date review date. */
export function createPolicyReviewEvidenceCollector(): RelyableEvidenceCollectorPort {
  const trees = createDocumentTreeStore();
  return {
    async collect(organizationId: string): Promise<EmitEvidenceInput[]> {
      try {
        return aggregatePolicyReviewEvidence(
          await trees.listPolicyReviewDates(organizationId)
        );
      } catch {
        return [];
      }
    },
  };
}

/** All live collectors used by production Sync. */
export function createLiveRelyableCollectors(): RelyableEvidenceCollectorPort[] {
  return [
    createPolicyReviewEvidenceCollector(),
    createTrainingEvidenceCollector(),
    createInventoryEvidenceCollector(),
    createAslEvidenceCollector(),
    createManagementReviewEvidenceCollector(),
    createCertificateEvidenceCollector(),
    createDocumentEvidenceCollector(),
    createIncidentEvidenceCollector(),
  ];
}

/**
 * Library documents that look like missing evidence. ALICE's pending
 * suggestion wins; otherwise the same name rules publishing uses. Only a
 * match on the document's own name is offered, never a folder-only guess.
 */
export function createLiveDocumentMatches(): RelyableDocumentMatchPort {
  const trees = createDocumentTreeStore();
  return {
    resource: DOCUMENT_MANAGEMENT_RESOURCE,
    async matches(organizationId, types) {
      const wanted = new Set(types);
      const rows = await trees.listEvidenceMatchCandidates(organizationId, types);
      const best = new Map<string, RelyableRaiseMatchRow>();
      const offer = (row: RelyableRaiseMatchRow) => {
        const held = best.get(row.type);
        const rank = (m: RelyableRaiseMatchRow) =>
          m.confidence + (m.source === "alice" ? 0.01 : 0);
        if (!held || rank(row) > rank(held)) best.set(row.type, row);
      };
      for (const doc of rows) {
        const base = {
          documentId: doc.id,
          repositoryId: doc.repositoryId,
          name: doc.name,
        };
        if (doc.suggestion) {
          if (!wanted.has(doc.suggestion.type)) continue;
          offer({
            ...base,
            type: doc.suggestion.type,
            confidence: doc.suggestion.confidence,
            reason: doc.suggestion.reason,
            source: doc.suggestion.source === "alice" ? "alice" : "rules",
          });
          continue;
        }
        const rule = classifyByRules({
          id: doc.id,
          name: doc.name,
          path: "",
          repositoryName: "",
          purpose: "Document",
        });
        if (!rule || !wanted.has(rule.type)) continue;
        offer({
          ...base,
          type: rule.type,
          confidence: rule.confidence,
          reason: rule.reason,
          source: "rules",
        });
      }
      return [...best.values()];
    },
    async locate(organizationId, ids) {
      const found = await Promise.all(
        ids.map((id) => trees.findById(organizationId, id).catch(() => null))
      );
      return found.flatMap((node) =>
        node && !node.deletedAt
          ? [{ id: node.id, repositoryId: node.repositoryId, name: node.name }]
          : []
      );
    },
  };
}

/** Who or what is behind each partly met aggregate. */
export function createLiveGapPorts(): RelyableGapPort[] {
  const suppliers = createAslSupplierRepository();
  const trees = createDocumentTreeStore();
  return [
    {
      resource: DOCUMENT_MANAGEMENT_RESOURCE,
      types: ["policy.review"],
      gaps: async (organizationId) =>
        policyReviewGapNames(await trees.listPolicyReviewDates(organizationId)),
    },
    {
      resource: "training",
      types: [
        "training.competence",
        "training.licence",
        "training.induction",
        "policy.ack",
      ],
      gaps: async (organizationId) =>
        trainingGapNames(await loadTrainingModel(organizationId)),
    },
    {
      resource: "inventory",
      types: [
        "asset.loler",
        "asset.puwer",
        "asset.calibration",
        "fire.test",
      ],
      gaps: async (organizationId) =>
        inventoryGapNames(await loadInventorySchedule(organizationId)),
    },
    {
      resource: "incidents",
      types: ["incident.handling"],
      gaps: async (organizationId) =>
        incidentGapNames(await loadIncidentHandlingRows(organizationId)),
    },
    {
      resource: "suppliers",
      types: ["supplier.approved"],
      gaps: async (organizationId) =>
        aslGapNames(await suppliers.listAllLive(organizationId)),
    },
  ];
}
