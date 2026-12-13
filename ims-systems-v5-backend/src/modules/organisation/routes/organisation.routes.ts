import { organisationParamGuard } from "../adapters/organisation-pause";
import { Router } from "express";
import type { Authorizer } from "../../../security";
import type { MembershipProjection } from "../../../security/openfga/membership-projection";
import type { OrganisationBillingPort } from "../../payments/ports";
import { createOrganisationController } from "../controllers/organisation.controller";
import type {
  OrganisationComposeMailEmailPort,
  OrganisationGoLiveSideEffectsPort,
  OrganisationUsersLookupPort,
} from "../ports";
import { createOrganisationMembershipRepository } from "../repositories/organisation-membership.repository";
import { createOrganisationRepository } from "../repositories/organisation.repository";
import {
  createOrganisationService,
  type OrganisationService,
  type OrganisationServiceDeps,
} from "../services/organisation.service";

export type OrganisationRouterDeps = {
  authorizer: Authorizer;
  membershipProjection?: MembershipProjection;
  goLiveSideEffects?: OrganisationGoLiveSideEffectsPort;
  billing?: OrganisationBillingPort;
  /** Only true for SECURITY_PROVIDER=development-stub. */
  allowStubOrganisationAutoProvision?: boolean;
  /** Optional — enables Compose Mail for org members. */
  composeMailEmail?: OrganisationComposeMailEmailPort;
  usersLookup?: OrganisationUsersLookupPort;
  resolveEmailBranding?: OrganisationServiceDeps["resolveEmailBranding"];
};

/**
 * Compose Organisation module.
 * Mounted at /api/v1/organisations
 */
export function createOrganisationModule(deps: OrganisationRouterDeps): {
  service: OrganisationService;
  router: Router;
} {
  const organisations = createOrganisationRepository();
  const memberships = createOrganisationMembershipRepository();
  const service = createOrganisationService({
    organisations,
    memberships,
    authorizer: deps.authorizer,
    membershipProjection: deps.membershipProjection,
    goLiveSideEffects: deps.goLiveSideEffects,
    billing: deps.billing,
    allowStubOrganisationAutoProvision:
      deps.allowStubOrganisationAutoProvision === true,
    composeMailEmail: deps.composeMailEmail,
    usersLookup: deps.usersLookup,
    resolveEmailBranding: deps.resolveEmailBranding,
  });
  const controller = createOrganisationController(service);
  const router = Router();

  router.param("id", organisationParamGuard);

  router.post("/", controller.create);
  router.get("/", controller.listMine);
  router.get("/current", controller.getCurrent);
  // Licence requests live in the licence-requests module
  // (POST /api/v1/licence-requests) so every request gets a record.
  router.put("/current/profile", controller.updateProfile);
  router.put("/current/logo", controller.updateLogo);
  router.put("/current/email-branding", controller.updateEmailBranding);
  router.post(
    "/current/email-branding/preview",
    controller.previewEmailBranding
  );
  router.put(
    "/current/document-review-reminders",
    controller.updateDocumentReviewReminders
  );
  router.put(
    "/current/incident-resolution-targets",
    controller.updateIncidentResolutionTargets
  );
  router.post("/current/compose-mail", controller.composeMail);
  router.post("/:id/go-live", controller.goLive);
  router.post("/:id/ensure-auth0-link", controller.ensureAuth0Link);
  // Caller's own preference: which org opens after login.
  router.put("/:id/default", controller.setDefault);
  router.get("/:id/card-payment-session", controller.createCardPaymentSession);
  router.get(
    "/:id/sme-licence-checkout",
    controller.createSmeLicenceCheckoutSession
  );
  router.post(
    "/:id/sme-licence-confirm",
    controller.confirmSmeLicenceCheckoutSession
  );
  router.get("/:id/billing-session", controller.createBillingPortalSession);
  router.get("/:id", controller.getById);

  return { service, router };
}

export function createOrganisationRouter(deps: OrganisationRouterDeps): Router {
  return createOrganisationModule(deps).router;
}
