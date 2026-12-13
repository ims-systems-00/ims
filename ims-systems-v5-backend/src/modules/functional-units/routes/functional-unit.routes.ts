import { Router } from "express";
import type { Authorizer } from "../../../security";
import {
  createFunctionalUnitUsersAdapter,
  createUserRepository,
  createUnitMembershipRepository,
  DevAllActiveUsersMembershipAdapter,
  NoOpUserNotificationAdapter,
  type FunctionalUnitUsersPort,
  type MembershipLookupPort,
} from "../../users";
import {
  AlwaysAllowGroupLicenceAdapter,
  NoOpDashboardInitAdapter,
  UnavailableInvitationAdapter,
  type DashboardInitPort,
  type GroupLicencePort,
  type InvitationPort,
} from "../ports";
import { createFunctionalUnitRepository } from "../repositories/functional-unit.repository";
import {
  createFunctionalUnitService,
  type FunctionalUnitService,
  type FunctionalUnitServiceDeps,
} from "../services/functional-unit.service";
import { createFunctionalUnitController } from "../controllers/functional-unit.controller";

export type FunctionalUnitRouterDeps = {
  authorizer: Authorizer;
  groupLicence?: GroupLicencePort;
  dashboardInit?: DashboardInitPort;
  unitUsers?: FunctionalUnitUsersPort;
  invitations?: InvitationPort;
  /** When set, replaces DevAllActiveUsersMembershipAdapter for unit user flows. */
  memberships?: MembershipLookupPort;
  /** Resolves `scope=mine` on the unit list (see FunctionalUnitServiceDeps). */
  recordScope?: FunctionalUnitServiceDeps["recordScope"];
};

/**
 * Compose Functional Units service for route mounting and cross-module adapters.
 */
export function createFunctionalUnitModule(
  deps: FunctionalUnitRouterDeps
): {
  service: FunctionalUnitService;
  unitUsers: FunctionalUnitUsersPort;
  router: Router;
} {
  const repository = createFunctionalUnitRepository();
  const userRepository = createUserRepository();
  const unitMemberships = createUnitMembershipRepository();
  const membershipLookup =
    deps.memberships ??
    new DevAllActiveUsersMembershipAdapter(() =>
      userRepository.listAllActiveIds()
    );

  const unitUsers =
    deps.unitUsers ??
    createFunctionalUnitUsersAdapter({
      users: userRepository,
      unitMemberships,
      memberships: membershipLookup,
      notifications: new NoOpUserNotificationAdapter(),
      resolveUnitName: async (organizationId, functionalUnitId) => {
        const unit = await repository.findById(
          organizationId,
          functionalUnitId
        );
        return unit?.name ?? null;
      },
    });

  const service = createFunctionalUnitService({
    repository,
    authorizer: deps.authorizer,
    groupLicence: deps.groupLicence ?? new AlwaysAllowGroupLicenceAdapter(),
    dashboardInit: deps.dashboardInit ?? new NoOpDashboardInitAdapter(),
    unitUsers,
    invitations: deps.invitations ?? new UnavailableInvitationAdapter(),
    ...(deps.recordScope ? { recordScope: deps.recordScope } : {}),
  });
  const controller = createFunctionalUnitController(service);
  const router = Router();

  router.get("/", controller.list);
  router.post("/", controller.create);
  router.get("/:id/members", controller.listMembers);
  router.get("/:id/members/eligible", controller.listEligibleMembers);
  router.post("/:id/members", controller.addMembers);
  router.delete("/:id/members/:userId", controller.removeMember);
  router.get("/:id", controller.getById);
  router.patch("/:id", controller.update);
  router.delete("/:id", controller.remove);
  router.post("/:id/policy", controller.attachPolicy);
  router.put("/:id/compliance-toolkits", controller.assignToolkits);

  return { service, unitUsers, router };
}

/**
 * HTTP routes for Functional Units.
 * Mounted at /api/v1/functional-units
 */
export function createFunctionalUnitRouter(
  deps: FunctionalUnitRouterDeps
): Router {
  return createFunctionalUnitModule(deps).router;
}
