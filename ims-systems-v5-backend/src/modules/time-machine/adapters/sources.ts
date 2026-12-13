/**
 * Timeline sources over module repositories. Record-level visibility comes
 * from each module's own list-scope filter (same wiring as its list page).
 */
import type { createListScopePorts } from "../../../security/list-scope/create-list-scope.adapter";
import { createAuditRepository } from "../../audits/repositories/audit.repository";
import { createDocumentTreeStore } from "../../document-management/repositories/document-tree.repository";
import { createIncidentRepository } from "../../incidents/repositories/incident.repository";
import { createManagementReviewRepository } from "../../management-reviews/repositories/management-review.repository";
import type { RelyableService } from "../../relyable";
import { createRiskRepository } from "../../risks/repositories/risk.repository";
import { createTenderCertificateRepository } from "../../tender/repositories/tender-certificate.repository";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import {
  auditEvents,
  certificateEvents,
  documentEvents,
  incidentEvents,
  managementReviewEvents,
  ratingEvents,
  riskEvents,
  scheduledEvents,
  trainingEvents,
} from "../lib/events";
import type { TimelineSource } from "../ports";
import type { TimelineRange } from "../types";

function bounds(range: TimelineRange) {
  const start = new Date(`${range.from}T00:00:00.000Z`);
  const end = new Date(`${range.to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

const today = () => new Date().toISOString().slice(0, 10);

export function createTimelineSources(deps: {
  relyable: Pick<RelyableService, "getHistory">;
  /** Undefined only for the development stub, as in the module routes. */
  listScopes?: ReturnType<typeof createListScopePorts>;
}): TimelineSource[] {
  const audits = createAuditRepository();
  const incidents = createIncidentRepository();
  const risks = createRiskRepository();
  const reviews = createManagementReviewRepository();
  const documents = createDocumentTreeStore();
  const certificates = createTenderCertificateRepository();
  const records = createTrainingRecordRepository();
  const competencies = createTrainingCompetencyRepository();

  const all = { mode: "all" as const };
  const unitScope = deps.listScopes?.businessUnitsWithUnassigned();
  const reviewScope = deps.listScopes?.withOrganisational();

  return [
    {
      key: "audits",
      resource: "audits",
      async collect({ organizationId, subjectId, range }) {
        const scope =
          (await unitScope?.resolveScope({ organizationId, subjectId })) ?? all;
        return auditEvents(
          await audits.listForTimeline(organizationId, bounds(range), scope),
          range
        );
      },
      async upcoming({ organizationId, subjectId, range }) {
        const scope =
          (await unitScope?.resolveScope({ organizationId, subjectId })) ?? all;
        const rows = await audits.listUpcoming(organizationId, bounds(range), scope);
        return scheduledEvents(
          rows.map((row) => ({ ...row, due: row.startDate })),
          range,
          {
            kind: "review",
            module: "audits",
            label: "Audit scheduled",
            href: (id) => `/audits?audit=${id}`,
          }
        );
      },
    },
    {
      key: "incidents",
      resource: "incidents",
      async collect({ organizationId, subjectId, range }) {
        const scope =
          (await unitScope?.resolveScope({ organizationId, subjectId })) ?? all;
        return incidentEvents(
          await incidents.listForTimeline(organizationId, bounds(range), scope),
          range
        );
      },
    },
    {
      key: "risks",
      resource: "risks",
      async collect({ organizationId, subjectId, range }) {
        const scope =
          (await unitScope?.resolveScope({ organizationId, subjectId })) ?? all;
        return riskEvents(
          await risks.listForTimeline(organizationId, bounds(range), scope),
          range
        );
      },
      async upcoming({ organizationId, subjectId, range }) {
        const scope =
          (await unitScope?.resolveScope({ organizationId, subjectId })) ?? all;
        const rows = await risks.listUpcoming(organizationId, bounds(range), scope);
        return scheduledEvents(
          rows.map((row) => ({ ...row, due: row.nextReviewDate })),
          range,
          {
            kind: "risk",
            module: "risks",
            label: "Risk review due",
            href: (id) => `/risks?risk=${id}`,
          }
        );
      },
    },
    {
      key: "management-reviews",
      resource: "management-reviews",
      async collect({ organizationId, subjectId, range }) {
        const scope =
          (await reviewScope?.resolveScope({ organizationId, subjectId })) ?? all;
        return managementReviewEvents(
          await reviews.listForTimeline(organizationId, bounds(range), scope),
          range
        );
      },
      async upcoming({ organizationId, subjectId, range }) {
        const scope =
          (await reviewScope?.resolveScope({ organizationId, subjectId })) ?? all;
        const rows = await reviews.listUpcoming(organizationId, bounds(range), scope);
        return scheduledEvents(
          rows.map((row) => ({ ...row, due: row.date })),
          range,
          {
            kind: "review",
            module: "management-reviews",
            label: "Management review scheduled",
            href: (id) => `/management-reviews?review=${id}`,
          }
        );
      },
    },
    {
      key: "document-management",
      resource: "document-management",
      async collect({ organizationId, range }) {
        return documentEvents(
          await documents.listForTimeline(organizationId),
          range,
          today()
        );
      },
      async upcoming({ organizationId, range }) {
        const docs = await documents.listForTimeline(organizationId);
        const byId = new Map(docs.map((doc) => [doc.id, doc]));
        return scheduledEvents(
          docs
            .filter((doc) => doc.status === "Published")
            .map((doc) => ({
              id: doc.id,
              reference: doc.reference,
              title: doc.name,
              due: doc.documentData?.reviewDate,
            })),
          range,
          {
            kind: "lapse",
            module: "document-management",
            label: "Document review due",
            href: (id) =>
              `/documents/repositories/${byId.get(id)?.repositoryId}/nodes/${id}`,
          }
        );
      },
    },
    {
      key: "tender",
      resource: "tender",
      async collect({ organizationId, range }) {
        return certificateEvents(
          await certificates.list(organizationId),
          range,
          today()
        );
      },
      async upcoming({ organizationId, range }) {
        const rows = await certificates.list(organizationId);
        return scheduledEvents(
          rows.map((row) => ({
            id: row.id,
            reference: row.number ?? "",
            title: row.name,
            due: row.expires,
          })),
          range,
          {
            kind: "lapse",
            module: "tender",
            label: "Certificate expires",
            href: () => "/tender?view=evidence",
          }
        );
      },
    },
    {
      key: "training",
      resource: "training",
      async collect({ organizationId, range }) {
        const [rows, names] = await Promise.all([
          records.list(organizationId),
          competencies.list(organizationId, { includeArchived: true }),
        ]);
        return trainingEvents(rows, names, range);
      },
    },
    {
      key: "relyable",
      resource: "relyable",
      async collect({ identity, range }) {
        return ratingEvents(await deps.relyable.getHistory(identity, range));
      },
    },
  ];
}
