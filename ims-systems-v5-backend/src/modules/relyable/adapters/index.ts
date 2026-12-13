import { getBusinessPremiseModel } from "../../business-premise/repositories/business-premise.model";
import { getFunctionalUnitModel } from "../../functional-units/repositories/functional-unit.model";
import { createOrganisationRepository } from "../../organisation/repositories/organisation.repository";
import { getTrainingPersonModel } from "../../training/repositories/training-person.model";
import type { RelyableOrgPort } from "../ports";

async function countOrNull(run: () => Promise<number>): Promise<number | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

export function createRelyableOrgAdapter(): RelyableOrgPort {
  const organisations = createOrganisationRepository();
  return {
    async getLegalName(organizationId: string) {
      try {
        const org = await organisations.findById(organizationId);
        return org?.name?.trim() || null;
      } catch {
        return null;
      }
    },

    async getScopeFacts(organizationId: string) {
      const [org, activePeople, premises, businessUnits] = await Promise.all([
        organisations.findById(organizationId).catch(() => null),
        countOrNull(() =>
          getTrainingPersonModel().countDocuments({
            organizationId,
            status: "Active",
            external: { $ne: true },
          })
        ),
        countOrNull(() =>
          getBusinessPremiseModel().countDocuments({ organizationId })
        ),
        countOrNull(() =>
          getFunctionalUnitModel().countDocuments({
            organizationId,
            deletedAt: null,
          })
        ),
      ]);
      return {
        industry: org?.industry ?? null,
        sizeOfOrganisation: org?.sizeOfOrganisation ?? null,
        activePeople,
        premises,
        businessUnits,
      };
    },
  };
}

export {
  createAslEvidenceCollector,
  createIncidentEvidenceCollector,
  createInventoryEvidenceCollector,
  createLiveDocumentMatches,
  createLiveGapPorts,
  createLiveRelyableCollectors,
  createLiveRelyableLapses,
  createManagementReviewEvidenceCollector,
  createTrainingEvidenceCollector,
} from "./live-collectors";
