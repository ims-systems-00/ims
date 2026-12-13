import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { createDocumentTreeStore } from "../../document-management/repositories/document-tree.repository";
import { createOrganisationRepository } from "../../organisation/repositories/organisation.repository";
import {
  loadInventorySchedule,
  loadTrainingModel,
} from "../../relyable/adapters/live-collectors";
import { aggregateTrainingCompetence } from "../../relyable/lib/collectors-aggregate";
import { INSPECTION_REGIMES, type LiveEvidence } from "../lib/live-facts";
import type { TenderLiveEvidencePort } from "../ports";

const day = (d: Date | string): string => new Date(d).toISOString().slice(0, 10);

/**
 * Organisation-wide figures only, never records or people. A section the user
 * may not read, or that fails, is null: nothing is said about it.
 */
export function createTenderLiveEvidenceAdapter(deps: {
  onError?: (error: unknown, section: string) => void;
}): TenderLiveEvidencePort {
  return {
    async load(organizationId, canRead): Promise<LiveEvidence> {
      const section = async <T>(
        name: string,
        resource: string | null,
        run: () => Promise<T>
      ): Promise<T | null> => {
        try {
          if (resource && !(await canRead(resource))) return null;
          return await run();
        } catch (error) {
          deps.onError?.(error, name);
          return null;
        }
      };
      const [companyNumber, training, inspections, incidents, documents] =
        await Promise.all([
          section("organisation", null, async () => {
            const org = await createOrganisationRepository().findById(organizationId);
            return org?.companyNumber?.trim() || null;
          }),
          section("training", "training", async () => {
            const { ok, total } = aggregateTrainingCompetence(
              await loadTrainingModel(organizationId)
            );
            return { ok, total };
          }),
          section("inspections", "inventory", async () => {
            const rows = await loadInventorySchedule(organizationId);
            return Object.fromEntries(
              INSPECTION_REGIMES.map((r) => {
                const own = rows.filter((x) => (x.basis ?? "").includes(r));
                return [
                  r,
                  {
                    ok: own.filter((x) => x.state === "ok" || x.state === "soon").length,
                    total: own.length,
                  },
                ];
              })
            ) as NonNullable<LiveEvidence["inspections"]>;
          }),
          section("incidents", "incidents", async () => {
            const rows = await getIncidentModel()
              .find({ organizationId, deletedAt: null })
              .select({ occurredOn: 1, raisedOn: 1, incidentType: 1 })
              .lean();
            return rows.map((r) => ({
              date: day((r.occurredOn ?? r.raisedOn) as Date),
              type: r.incidentType ?? null,
            }));
          }),
          section("documents", "document-management", async () => {
            const rows = await createDocumentTreeStore().listForTimeline(organizationId);
            return rows
              .filter(
                (d) =>
                  d.status === "Published" &&
                  d.documentData &&
                  ["Policy", "Standard operating procedure"].includes(
                    d.documentData.purpose
                  )
              )
              .map((d) => ({
                id: d.id,
                name: d.name.replace(/\.[a-z0-9]{2,5}$/i, ""),
                reference: d.reference ?? "",
                reviewDate: d.documentData!.reviewDate
                  ? day(d.documentData!.reviewDate)
                  : null,
              }));
          }),
        ]);
      return {
        asOf: day(new Date()),
        companyNumber,
        training,
        inspections,
        incidents,
        documents,
      };
    },
  };
}
