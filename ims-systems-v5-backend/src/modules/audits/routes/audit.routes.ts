import type { ActivityNotifier } from "../../../shared/notify/activity-notifier";
import { Router } from "express";
import type { Authorizer } from "../../../security";
import {
  DevAllAuditsListScopeAdapter,
  NoOpAuditCalendarAdapter,
  NoOpAuditCipPromotionAdapter,
  NoOpAuditIncidentPromotionAdapter,
  NoOpAuditNotificationAdapter,
  NoOpAuditReportAdapter,
  NoOpAuditRiskPromotionAdapter,
  NoOpAuditTaskAdapter,
  type AuditCalendarPort,
  type AuditCipPromotionPort,
  type AuditIncidentPromotionPort,
  type AuditListScopePort,
  type AuditNotificationPort,
  type AuditReportPort,
  type AuditRiskPromotionPort,
  type AuditTaskPort,
} from "../ports";
import { createAuditRepository } from "../repositories/audit.repository";
import { getAuditModel } from "../repositories/audit.model";
import { createReferenceSequence } from "../../../shared/sequence/next-reference";
import {
  createFunctionalUnitRepository,
  isComplianceAccessType,
  type AccessType,
} from "../../functional-units";
import {
  createAuditService,
  type AuditService,
} from "../services/audit.service";
import { createAuditController } from "../controllers/audit.controller";

export type AuditRouterDeps = {
  /** Notifications for completed actions (L26). */
  activity?: ActivityNotifier;
  authorizer: Authorizer;
  notifications?: AuditNotificationPort;
  calendar?: AuditCalendarPort;
  tasks?: AuditTaskPort;
  reports?: AuditReportPort;
  listScope?: AuditListScopePort;
  incidents?: AuditIncidentPromotionPort;
  risks?: AuditRiskPromotionPort;
  cips?: AuditCipPromotionPort;
};

/**
 * Compose Audit service for route mounting and cross-module adapters.
 */
export function createAuditModule(deps: AuditRouterDeps): {
  service: AuditService;
  router: Router;
} {
  const repository = createAuditRepository();
  const unitRepository = createFunctionalUnitRepository();
  const service = createAuditService({
    ...(deps.activity ? { activity: deps.activity } : {}),
    repository,
    unitKinds: {
      async kindOf(organizationId, unitId) {
        const unit = await unitRepository.findById(organizationId, unitId);
        if (!unit) return null;
        return isComplianceAccessType(unit.accessType as AccessType) ? "compliance" : "business";
      },
    },
    references: createReferenceSequence({
      prefix: "AUD",
      model: () => getAuditModel() as never,
    }),
    authorizer: deps.authorizer,
    notifications: deps.notifications ?? new NoOpAuditNotificationAdapter(),
    calendar: deps.calendar ?? new NoOpAuditCalendarAdapter(),
    tasks: deps.tasks ?? new NoOpAuditTaskAdapter(),
    reports: deps.reports ?? new NoOpAuditReportAdapter(),
    listScope: deps.listScope ?? new DevAllAuditsListScopeAdapter(),
    incidents: deps.incidents ?? new NoOpAuditIncidentPromotionAdapter(),
    risks: deps.risks ?? new NoOpAuditRiskPromotionAdapter(),
    cips: deps.cips ?? new NoOpAuditCipPromotionAdapter(),
  });
  const controller = createAuditController(service);
  const router = Router();

  router.get("/", controller.list);
  router.get("/stats", controller.stats);
  router.post("/", controller.create);
  router.get("/:id", controller.getById);
  router.patch("/:id", controller.update);
  router.delete("/:id", controller.remove);
  router.post("/:id/complete", controller.complete);
  router.post("/:id/identifications", controller.addIdentification);
  router.patch(
    "/:id/identifications/:identificationId",
    controller.updateIdentification
  );
  router.post(
    "/:id/identifications/:identificationId/status",
    controller.setFindingStatus
  );
  router.delete(
    "/:id/identifications/:identificationId",
    controller.removeIdentification
  );
  router.post("/:id/risks", controller.addRisk);
  router.patch("/:id/risks/:riskId", controller.updateRisk);
  router.delete("/:id/risks/:riskId", controller.removeRisk);
  router.post("/:id/ofis", controller.addOfi);
  router.patch("/:id/ofis/:ofiId", controller.updateOfi);
  router.delete("/:id/ofis/:ofiId", controller.removeOfi);
  router.delete("/:id/attachments/:attachmentId", controller.removeAttachment);
  router.put("/:id/compliance-links", controller.setComplianceLinks);
  router.post("/:id/reports", controller.extractReport);

  return { service, router };
}

/**
 * HTTP routes for Audit.
 * Mounted at /api/v1/audits
 */
export function createAuditRouter(deps: AuditRouterDeps): Router {
  return createAuditModule(deps).router;
}
