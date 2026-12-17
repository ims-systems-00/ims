import { createActivityNotifier } from "../../../modules/notifications";
import { noopActivityNotifier, type ActivityNotifier } from "../../../shared/notify/activity-notifier";
import { withoutPausedOrganisations } from "../../../modules/organisation/adapters/organisation-pause";
import {
  createNotificationDigestService,
  createNotificationOutbox,
} from "../../../infrastructure/notification-digest";
import { Router } from "express";
import { NotFoundError, ValidationAppError } from "../../../shared";
import {
  resolveClientAppUrl,
  resolveClientAppUrlOrDevFallback,
  type AppConfig,
} from "../../../config";
import {
  createLogger,
  type Logger,
} from "../../../infrastructure/logging/logger";
import type { MongoConnection } from "../../../infrastructure/mongodb/connection";
import type { EmailSystem } from "../../../infrastructure/queue";
import { createObjectStorageFromConfig } from "../../../infrastructure/s3/object-storage";
import type { ObjectStoragePort } from "../../../infrastructure/s3/object-storage";
import type { SecurityPorts } from "../../../security";
import {
  createNavFactsProviders,
  createNavSummaryModule,
  NAV_ONLY_RECORD_MODULES,
} from "../../../modules/nav-summary";
import { createFilesModule } from "../../../modules/files";
import {
  createDocumentManagementModule,
  createDocumentActivityAdapter,
  createDocumentFilesAdapter,
  createDocumentNotificationAdapter,
  createDocumentEmailAdapter,
  createDocumentMembershipAdapter,
  createDocumentUsersAdapter,
  createDocumentReviewReminderOrgAdapter,
  createDocumentEvidenceClassifierAdapter,
  startDocumentReviewReminderSchedule,
  NoOpDocumentComplianceLinkAdapter,
  NoOpDocumentModuleLibraryAdapter,
  type DocumentComplianceLinkPort,
  type DocumentModuleLibraryPort,
} from "../../../modules/document-management";
import { createReportBugModule } from "../../../modules/report-bug";
import { createContactImsModule } from "../../../modules/contact-ims";
import { createRegisterPublicInterestModule } from "../../../modules/register-public-interest";
import {
  composeGoLiveSideEffects,
  createOrganisationEmailBrandingResolver,
  createOrganisationModule,
  NoOpOrganisationGoLiveSideEffectsAdapter,
  type OrganisationGoLiveSideEffectsPort,
} from "../../../modules/organisation";
import {
  createLicenceRequestModule,
  createLicenceRequestRecipientsAdapter,
} from "../../../modules/licence-requests";
import { createPartnershipModule } from "../../../modules/partnerships";
import type { OrganisationBillingPort } from "../../../modules/payments";
import {
  createAssetsModule,
  createAssetBusinessUnitLookupAdapter,
  createAssetCategoryLookupAdapter,
  createAssetUserLookupAdapter,
} from "../../../modules/assets";
import {
  createInventoryIncidentAdapter,
  createInventoryModule,
  createInventorySupplierAdapter,
  createInventoryTaskAdapter,
} from "../../../modules/inventory";
import {
  createTrainingChaseService,
  createTrainingEmailAdapter,
  createTrainingFilesAdapter,
  createTrainingModule,
  createTrainingNotificationAdapter,
  createTrainingOrgAdapter,
  createTrainingUsersAdapter,
  startTrainingChaseSchedule,
} from "../../../modules/training";
import {
  createTenderAliceAdapter,
  createTenderLiveEvidenceAdapter,
  createTenderEmailAdapter,
  createTenderFilesAdapter,
  createTenderModule,
  createTenderNotificationAdapter,
  createTenderOrgAdapter,
  createTenderUsersAdapter,
} from "../../../modules/tender";
import {
  createLiveRelyableCollectors,
  createLiveDocumentMatches,
  createLiveGapPorts,
  createLiveRelyableLapses,
  createRelyableModule,
  createRelyableNightly,
  subscribeRelyableEvidence,
  createRelyableOrgAdapter,
} from "../../../modules/relyable";
import { createRelyableSnapshotRepository } from "../../../modules/relyable/repositories/relyable-snapshot.repository";
import {
  createTimeMachineModule,
  createTimelineSources,
} from "../../../modules/time-machine";
import {
  createGrowthAliceAdapter,
  createGrowthPassportAdapter,
  type PassportComplianceSource,
  createGrowthModule,
  createGrowthEngineTenderAdapter,
  createGrowthTenderAdapter,
} from "../../../modules/growth";
import { createAslSupplierRepository } from "../../../modules/supplier/repositories/asl-supplier.repository";
import { isApprovedCalibrationLab } from "../../../modules/supplier/lib/calibration-labs";
import {
  createAuditModule,
  createAuditNotificationAdapter,
  createAuditReportAdapter,
  type AuditCipPromotionPort,
  type AuditIncidentPromotionPort,
  type AuditRiskPromotionPort,
  type AuditTaskPort,
} from "../../../modules/audits";
import { createBusinessPremiseModule } from "../../../modules/business-premise";
import {
  createCalendarModule,
  createAuditCalendarAdapter,
  createIncidentCalendarAdapter,
  createLeaveCalendarAdapter,
  createManagementReviewCalendarAdapter,
  createSupplierCalendarAdapter,
  createTaskCalendarAdapter,
} from "../../../modules/calendar";
import {
  createDashboardModule,
  createDashboardPortsFromModules,
  createLiveDashboardInitAdapter,
} from "../../../modules/dashboard";
import {
  createStatsModule,
  createStatsPortsFromModules,
} from "../../../modules/stats";
import {
  createFunctionalUnitModule,
  createOrganisationGroupLicenceAdapter,
} from "../../../modules/functional-units";
import {
  createIncidentModule,
  createIncidentNotificationAdapter,
  NoOpIncidentComplianceLinkAdapter,
  type IncidentComplianceLinkPort,
  type IncidentTaskPort,
} from "../../../modules/incidents";
import {
  createManagementReviewModule,
  createManagementReviewNotificationAdapter,
  MANAGEMENT_REVIEWS_SOURCE_MODULE,
  type ManagementReviewTaskPort,
} from "../../../modules/management-reviews";
import {
  createOfiModule,
  createOfiNotificationAdapter,
  NoOpOfiComplianceLinkAdapter,
  OFI_SOURCE_MODULE,
  type OfiComplianceLinkPort,
  type OfiTaskPort,
} from "../../../modules/ofi";
import {
  createSupplierModule,
  createSupplierNotificationAdapter,
  SUPPLIERS_SOURCE_MODULE,
  type SupplierIncidentStatsPort,
  type SupplierTaskPort,
} from "../../../modules/suppliers";
import {
  createAslChaseService,
  createAslEmailAdapter,
  createAslFilesAdapter,
  createAslIncidentAdapter,
  createAslNotificationAdapter,
  createAslOrgAdapter,
  createAslSupplierModule,
  createAslTaskAdapter,
  createAslUsersAdapter,
  startAslChaseSchedule,
} from "../../../modules/supplier";
import {
  createTaskRepository,
  newActivityEntry as newTaskActivityEntry,
} from "../../../modules/tasks/repositories/task.repository";
import {
  createIncidentRepository,
  newActivityEntry as newIncidentActivityEntry,
} from "../../../modules/incidents/repositories/incident.repository";
import { getIncidentModel } from "../../../modules/incidents/repositories/incident.model";
import { createReferenceSequence } from "../../../shared/sequence/next-reference";
import { createOrganisationRepository } from "../../../modules/organisation/repositories/organisation.repository";
import { isMembershipAccessActive } from "../../../modules/organisation/types";
import { createFormsModule } from "../../../modules/forms";
import {
  createCustomerModule,
  createCustomerInteractionStatsAdapter,
  createCustomerInvoiceStatsAdapter,
  createCustomerNotificationAdapter,
  createOrganisationCrmLicenceAdapter,
  CUSTOMERS_SOURCE_MODULE,
  type CustomerIncidentStatsPort,
  type CustomerTaskPort,
} from "../../../modules/customers";
import {
  createCampaignOrganisationAdapter,
  createEmailCampaignModule,
  createCustomerCampaignStatsAdapter,
} from "../../../modules/email-campaign";
import {
  createRiskModule,
  createRiskNotificationAdapter,
  NoOpRiskComplianceLinkAdapter,
  type RiskComplianceLinkPort,
  type RiskTaskPort,
} from "../../../modules/risks";
import {
  createTaskModule,
  createTaskNotificationAdapter,
  createTasksSourceCleanupAdapter,
} from "../../../modules/tasks";
import {
  createComplianceToolkitAdapter,
  createAuth0SessionAdapter,
  createOrganisationMembershipLookupAdapter,
  createOwnershipIntegrityAdapter,
  createUserNotificationAdapter,
  createUserRepository,
  createUsersModule,
} from "../../../modules/users";
import { createInvitationModule } from "../../../modules/invitations";
import { createSearchModule } from "../../../modules/search";
import { createListScopePorts } from "../../../security/list-scope/create-list-scope.adapter";
import {
  ADMIN_ROLES,
  createActivityCaptureMiddleware,
  createActivityLogRouter,
  createActivityLogService,
  createActivityLogStore,
  type ActivityLogAccessPort,
} from "../../../modules/activity-log";
import { createDisplayNameResolver } from "../../../modules/users";
import { createOrganisationMembershipRepository } from "../../../modules/organisation/repositories/organisation-membership.repository";
import {
  createLeavesModule,
  createLeavesMembershipAdapter,
  createLeavesNotificationAdapter,
} from "../../../modules/leaves";
import {
  createAiModule,
  createAiActivityAdapter,
  createAiActorDirectoryAdapter,
  createAiContextAdapter,
  createAliceRegisters,
  createAliceKnowledge,
  createKnowledgeFileReader,
  extractDocumentText,
  createHashingEmbedder,
  createOpenAiEmbedder,
  createOpenAiGptAdapter,
  createOpenAiResponsesAdapter,
  needsResponsesApi,
  modelShutdownDate,
  createAiBudget,
  createMeteredGpt,
  aiUsageContextMiddleware,
  GROQ_OPENAI_COMPAT_BASE_URL,
  NoOpAiGptAdapter,
} from "../../../modules/ai";
import { getOrganisationModel } from "../../../modules/organisation/repositories/organisation.model";
import { createInvoiceModule } from "../../../modules/invoices";
import { createInvoiceNotificationAdapter } from "../../../modules/invoices/adapters/notification.adapter";
import { createAuth0ManagementApiFromConfig } from "../../../security/auth0/auth0-management-api";
import { createComplianceAutomationQueue } from "../../../infrastructure/queue/automation-queue";
import { createDocumentRenditionQueue } from "../../../infrastructure/queue/document-rendition-queue";
import { createDataImportQueue } from "../../../infrastructure/queue/data-import-queue";
import {
  createDataImportModule,
  createDataImportMigrator,
  createDataImportNotificationAdapter,
  createDataImportTargetWriterAdapter,
  InlineDataImportQueueAdapter,
} from "../../../modules/data-import";
import {
  createNotificationsModule,
  createNotificationsUsersAdapter,
} from "../../../modules/notifications";
import { createChartsModule } from "../../../modules/charts";
import {
  createKpiObjectivesModule,
  createKpiBusinessUnitAdapter,
  createKpiObjectiveNotificationAdapter,
} from "../../../modules/kpi-objectives";
import { createTagsAndCategoriesModule } from "../../../modules/tags-and-categories";
import {
  createActivitiesModule,
  createActivityOfiFollowUpAdapter,
} from "../../../modules/activities";
import {
  createLegalSnapshotCollector,
  createLiveComplianceModule,
  createLiveSnapshotCollectors,
} from "../../../modules/live-compliance";
import {
  createLiveComplianceEmailAdapter,
  createLiveComplianceNotificationsAdapter,
  createLiveCompliancePeopleAdapter,
  createLiveComplianceRecipientsAdapter,
} from "../../../modules/live-compliance/adapters/notify.adapters";
import {
  createEventBus,
  createRecordChangeMiddleware,
} from "../../../infrastructure/events/event-bus";
import { createLegalRegisterModule } from "../../../modules/legal-register";
import {
  createComplianceModule,
  createComplianceActivityAdapter,
  createComplianceEvidenceLinkAdapter,
  createComplianceIamGrantAdapter,
  createAutomationRunRepository,
  createComplianceAutomationAdapter,
  createComplianceAutomationRunner,
  createComplianceIncidentMirrorAdapter,
  createComplianceNotificationAdapter,
  createComplianceGoLiveProvisionAdapter,
  createComplianceOfiMirrorAdapter,
  createComplianceRiskMirrorAdapter,
  createIncidentComplianceLinkAdapter,
  createOfiComplianceLinkAdapter,
  createDocumentComplianceLinkAdapter,
  createOrganisationComplianceLicenceAdapter,
  createRiskComplianceLinkAdapter,
} from "../../../modules/compliance";
import { createHealthRouter } from "./health";
import { createSecurityRouter } from "./security";
import { createAuthRouter } from "./auth";
import type { Auth0AuthenticationApi } from "../../../security/auth0/auth0-authentication-api";


export type V1RouterDeps = {
  mongo: MongoConnection;
  security: SecurityPorts;
  email?: EmailSystem;
  config?: AppConfig;
  logger?: Logger;
  /** Test injection for Auth0 BFF client. */
  auth0Api?: Auth0AuthenticationApi;
  /** Stripe Go Live checkout when STRIPE_ENABLED. */
  goLiveSideEffects?: OrganisationGoLiveSideEffectsPort;
  /** Stripe card/portal/upgrade when STRIPE_ENABLED. */
  billing?: OrganisationBillingPort;
};

export type CreatedV1Router = {
  router: Router;
  /** Optional background jobs (document review reminders). */
  startBackgroundJobs?: () => () => void;
};

/**
 * Centralized /api/v1 route registration (D-03).
 * Business modules mount here; keep this as the single version root.
 */
export function createV1Router(deps: V1RouterDeps): CreatedV1Router {
  const {
    mongo,
    security,
    email,
    config,
    logger,
    auth0Api,
    goLiveSideEffects,
    billing,
  } = deps;
  const router = Router();
  // Every AI call in a request counts towards its user and organisation.
  router.use(aiUsageContextMiddleware());
  router.use(createHealthRouter(mongo));
  router.use(
    "/security",
    createSecurityRouter(security.authorizer, {
      extraCapabilities: async ({ subjectId, organizationId }) =>
        (await activityAccess.canView(organizationId, subjectId))
          ? ["activity-log:read", "activity-log:export"]
          : [],
    })
  );

  // Live compliance (Phase 2): successful writes to these modules emit
  // `record.changed`, which recalculates the organisation's clause health.
  const eventBus = createEventBus({
    onHandlerError: (err, name) =>
      logger?.warn({ err, event: name }, "Domain event handler failed"),
  });
  router.use(
    createRecordChangeMiddleware({
      bus: eventBus,
      modules: [
        "training",
        "assets",
        "inventory",
        "audits",
        "risks",
        "incidents",
        "management-reviews",
        "kpi-objectives",
        "legal-register",
        "compliance",
        "users",
        "document-management",
        "document-trees",
        "document-repositories",
        "supplier",
        "suppliers",
        "tender",
        // Release 4 Dec 2026 (L2): signatures, shares and files are document
        // evidence; calendar and organisation settings feed clause checks.
        "files",
        "document-signatures",
        "document-shares",
        "calendar",
        "organisations",
        ...NAV_ONLY_RECORD_MODULES,
      ],
    })
  );

  // Activity Log (N1): every successful write, hash-chained per
  // organisation. Admins (Super Admin, Auditor) read and export it.
  const activityNames = createDisplayNameResolver();
  const activityMemberships = createOrganisationMembershipRepository();
  let publishActivity: ((organizationId: string, seq: number) => void) | null = null;
  const activityAccess: ActivityLogAccessPort =
    config?.SECURITY_PROVIDER === "auth0-openfga"
      ? {
          async canView(organizationId, userId) {
            const row = await activityMemberships.findByUserAndOrg(userId, organizationId);
            return Boolean(row && ADMIN_ROLES.has(row.role));
          },
        }
      : { canView: async () => true };
  const activityLog = createActivityLogService({
    store: createActivityLogStore(),
    access: activityAccess,
    onLogged: (entry) => publishActivity?.(entry.organizationId, entry.seq),
    resolveName: activityNames,
  });
  router.use(
    createActivityCaptureMiddleware({
      log: activityLog.log,
      onError: (err) => logger?.warn({ err }, "Activity Log entry failed"),
    })
  );
  router.use("/activity-log", createActivityLogRouter(activityLog));
  if (config) {
    router.use(
      "/auth",
      createAuthRouter({
        config,
        auth0Api,
        onSignedIn: async (user) => {
          const organizationIds = await activityMemberships.listOrganizationIdsForUser(user.id);
          const name = (await activityNames(user.id)) ?? user.email;
          await Promise.all(
            organizationIds.map((organizationId) =>
              activityLog.log({
                organizationId,
                actor: { id: user.id, name },
                source: "web",
                module: "users",
                action: "signed_in",
                record: null,
                detail: "",
                changes: [],
              })
            )
          );
        },
        notifications: createUserNotificationAdapter(
          email,
          undefined,
          logger
        ),
        logger,
      })
    );
  }

  // Public marketing endpoints (no authorizer): email-only enquiries and
  // persisted product-interest registrations.
  const contactIms = createContactImsModule({
    email,
    supportEmails: config?.CONTACT_IMS_SUPPORT_EMAILS ?? [
      "support@imssystems.tech",
    ],
    confirmationDelayMs: config?.NODE_ENV === "test" ? 0 : 1_200,
  });
  router.use("/contact-ims", contactIms.router);

  const registerPublicInterest = createRegisterPublicInterestModule({ email });
  router.use("/register-public-interest", registerPublicInterest.router);

  // N-06: wire object storage whenever config is present (silent logger fallback).
  let objectStorage: ObjectStoragePort | undefined;
  if (config) {
    const filesLogger =
      logger ?? createLogger({ level: "silent", name: "files" });
    objectStorage = createObjectStorageFromConfig({
      config,
      logger: filesLogger,
    });
    const files = createFilesModule({
      storage: objectStorage,
      config: {
        enabled: config.FILES_ENABLED,
        provider: config.FILES_PROVIDER,
        nodeEnv: config.NODE_ENV,
        privateBucket: config.AWS_PRIVATE_BUCKET,
        bucketSuffix: config.AWS_BUCKET_SUFFIX,
        publicBucket: config.AWS_PUBLIC_BUCKET,
        legacyBucketSuffixes: config.AWS_LEGACY_BUCKET_SUFFIXES,
        uploadUrlTtlSeconds: config.FILES_UPLOAD_URL_TTL_SECONDS,
        viewUrlTtlSeconds: config.FILES_VIEW_URL_TTL_SECONDS,
        allowedPaths: config.ALLOWED_FILE_PATHS,
        maxUploadBytes: config.FILES_MAX_UPLOAD_BYTES,
      },
    });
    router.use("/files", files.router);
  }

  const resolveEmailBranding = createOrganisationEmailBrandingResolver({
    files: objectStorage,
  });

  // Org-scoped transactional mail (report-bug) must resolve branding after
  // the logo storage port is available.
  const reportBug = createReportBugModule({
    email,
    supportEmails: config?.REPORT_BUG_SUPPORT_EMAILS ?? [
      "support@imssystems.tech",
    ],
    // Mailtrap free testing limits ~1 msg/sec; skip delay in automated tests.
    confirmationDelayMs: config?.NODE_ENV === "test" ? 0 : 1_200,
    resolveEmailBranding,
  });
  router.use("/report-bug", reportBug.router);

  const organisationMembershipLookup =
    config?.SECURITY_PROVIDER === "auth0-openfga"
      ? createOrganisationMembershipLookupAdapter()
      : undefined;

  // L-01…L-10: real role/BU list scopes in auth0-openfga mode;
  // development-stub keeps the DevAll route defaults.
  const listScopes =
    config?.SECURITY_PROVIDER === "auth0-openfga"
      ? createListScopePorts()
      : undefined;

  // Auth0 Management API (N-13/N-09) — null until the M2M app is configured.
  const auth0Mgmt = config ? createAuth0ManagementApiFromConfig(config) : null;

  // Compliance is composed after Organisations, so Go Live toolkit
  // provisioning goes through a late-bound holder (set below once the
  // compliance service exists).
  const complianceProvisionHolder: {
    current: OrganisationGoLiveSideEffectsPort;
  } = { current: new NoOpOrganisationGoLiveSideEffectsAdapter() };
  const complianceProvisionDelegatingAdapter: OrganisationGoLiveSideEffectsPort =
    {
      provisionComplianceToolkits: (input) =>
        complianceProvisionHolder.current.provisionComplianceToolkits(input),
      createCardCheckoutSession: () => Promise.resolve(null),
      notifyGoLive: () => Promise.resolve(),
    };

  const organisationUsersLookup = createUserRepository();
  const organisations = createOrganisationModule({
    authorizer: security.authorizer,
    membershipProjection: security.membershipProjection,
    goLiveSideEffects: composeGoLiveSideEffects([
      goLiveSideEffects,
      complianceProvisionDelegatingAdapter,
    ]),
    billing,
    resolveEmailBranding,
    allowStubOrganisationAutoProvision:
      config?.SECURITY_PROVIDER === "development-stub",
    composeMailEmail: email
      ? { sendBulk: (input) => email.sendBulk(input) }
      : undefined,
    usersLookup: {
      findIdentitySummariesByIds: (ids) =>
        organisationUsersLookup.findIdentitySummariesByIds(ids),
    },
  });
  router.use("/organisations", organisations.router);

  const licenceRequests = createLicenceRequestModule({
    allocation: {
      allocateLicences: (identity, input) =>
        organisations.service.requestLicence(identity, input),
    },
    email,
    supportEmails: config?.REPORT_BUG_SUPPORT_EMAILS ?? [
      "support@imssystems.tech",
    ],
    recipients: createLicenceRequestRecipientsAdapter({
      resolveEmailBranding,
    }),
    logger,
  });
  router.use("/licence-requests", licenceRequests.router);

  const clientAppUrl = resolveClientAppUrlOrDevFallback(config?.CLIENT_URL);

  const partnerships = createPartnershipModule({
    email,
    clientUrl: clientAppUrl,
    logger,
    resolveEmailBranding,
  });
  router.use("/partnerships", partnerships.router);

  const functionalUnits = createFunctionalUnitModule({
    authorizer: security.authorizer,
    dashboardInit: createLiveDashboardInitAdapter(),
    // FU-01: enforce group licences in auth0-openfga only.
    ...(config?.SECURITY_PROVIDER === "auth0-openfga"
      ? { groupLicence: createOrganisationGroupLicenceAdapter() }
      : {}),
    ...(organisationMembershipLookup
      ? { memberships: organisationMembershipLookup }
      : {}),
    // Units a user may file incidents and risks into: the ones they can see.
    ...(listScopes
      ? { recordScope: listScopes.businessUnitsWithUnassigned() }
      : {}),
  });
  // A-01: real org-scoped lookups in auth0-openfga; AcceptAny stays
  // for development-stub (same pattern as membership lookup above).
  const assets =
    config?.SECURITY_PROVIDER === "auth0-openfga"
      ? createAssetsModule({
          authorizer: security.authorizer,
          users: createAssetUserLookupAdapter(),
          businessUnits: createAssetBusinessUnitLookupAdapter(),
          categories: createAssetCategoryLookupAdapter(),
        })
      : createAssetsModule({ authorizer: security.authorizer });
  const inventoryTaskRepository = createTaskRepository();
  const inventoryIncidentRepository = createIncidentRepository();
  // Incidents raised from other modules share the register's INC-0001 series
  // (R4); before, they got INC-INV-<random>.
  const crossModuleIncidentReferences = createReferenceSequence({
    prefix: "INC",
    model: () => getIncidentModel() as never,
  });
  const inventoryAslSuppliers = createAslSupplierRepository();
  /** Filled after Document Management boots (inventory/training/tender create earlier). */
  const documentLibraryHolder: { current: DocumentModuleLibraryPort } = {
    current: new NoOpDocumentModuleLibraryAdapter(),
  };
  const documentLibraryPort: DocumentModuleLibraryPort = {
    registerDocument: (input) =>
      documentLibraryHolder.current.registerDocument(input),
  };
  // L26: completed actions notify the people who care. Inventory is built
  // before the notifications module, so it gets a forwarder wired below.
  const activityTarget: { current: ActivityNotifier } = { current: noopActivityNotifier };
  const activity: ActivityNotifier = { notify: (notice) => activityTarget.current.notify(notice) };
  const inventory = createInventoryModule({
    activity,
    authorizer: security.authorizer,
    clientUrl: clientAppUrl,
    documents: documentLibraryPort,
    orgNameResolver: async (organizationId) => {
      const org =
        await createOrganisationRepository().findById(organizationId);
      return org?.name ?? null;
    },
    tasks: createInventoryTaskAdapter({
      createTask: async (input) => {
        const created = await inventoryTaskRepository.create(
          input.organizationId,
          {
            reference: `TSK-INV-${Date.now().toString(36).toUpperCase()}`,
            name: input.title,
            description: input.description,
            dueDate: new Date(),
            priority: "High",
            teamPriority: false,
            assignees: [],
            status: "Pending",
            attachments: [],
            source: {
              moduleType: input.moduleType,
              moduleId: input.moduleId,
            },
            activity: [
              newTaskActivityEntry(
                "created",
                "Inventory purchase task",
                input.createdBy
              ),
            ],
            createdBy: input.createdBy,
            createdOn: new Date(),
          }
        );
        return { id: created.id };
      },
    }),
    incidents: createInventoryIncidentAdapter({
      createIncident: async (input) => {
        const created = await inventoryIncidentRepository.create(
          input.organizationId,
          {
            reference: await crossModuleIncidentReferences.next(input.organizationId),
            title: input.title,
            description: input.description,
            priority: "P3",
            privacy: "Business unit",
            attachments: [],
            activity: [
              newIncidentActivityEntry(
                "raised",
                "Raised from inventory Fail / fault",
                input.createdBy
              ),
            ],
            source: {
              moduleType: input.moduleType,
              moduleId: input.moduleId,
            },
            raisedBy: input.createdBy,
            raisedOn: new Date(),
          }
        );
        return { id: created.id };
      },
    }),
    suppliers: createInventorySupplierAdapter({
      listCalibrationLabs: async (organizationId) => {
        const page = await inventoryAslSuppliers.list(organizationId, {
          page: 1,
          pageSize: 100,
        });
        const today = new Date().toISOString().slice(0, 10);
        return page.items
          .filter((s) => isApprovedCalibrationLab(s, today))
          .map((s) => ({ id: s.id, name: s.name }));
      },
    }),
  });
  const businessPremises = createBusinessPremiseModule({
    authorizer: security.authorizer,
  });
  const users = createUsersModule({
    authorizer: security.authorizer,
    // N-12: account lifecycle emails via EmailSystem (NoOp only if absent).
    notifications: createUserNotificationAdapter(
      email,
      resolveEmailBranding,
      logger
    ),
    // N-13: revoke Auth0 grants/sessions on access revoke/delete when
    // the Management API M2M app is configured (else NoOp + preflight warn).
    ...(auth0Mgmt
      ? {
          sessions: createAuth0SessionAdapter({
            mgmt: auth0Mgmt,
            logger,
          }),
        }
      : {}),
    ...(organisationMembershipLookup
      ? { memberships: organisationMembershipLookup }
      : {}),
    // U-07: real per-member toolkit assignment in auth0-openfga only.
    ...(config?.SECURITY_PROVIDER === "auth0-openfga"
      ? { toolkits: createComplianceToolkitAdapter() }
      : {}),
    // U-06: real cross-module ownership check/transfer in auth0-openfga.
    ...(config?.SECURITY_PROVIDER === "auth0-openfga"
      ? { ownership: createOwnershipIntegrityAdapter() }
      : {}),
    membershipProjection: security.membershipProjection,
  });

  const invitations = createInvitationModule({
    authorizer: security.authorizer,
    email,
    membershipProjection: security.membershipProjection,
    clientUrl: clientAppUrl,
    resolveEmailBranding,
  });
  router.use("/invitations", invitations.router);

  // F-07: global search (org-scoped, authorizer-checked per resource).
  const search = createSearchModule({
    authorizer: security.authorizer,
    useScopedVisibility: config?.SECURITY_PROVIDER === "auth0-openfga",
  });
  router.use("/search", search.router);

  const notificationsUsers = createNotificationsUsersAdapter(users.service);

  const notifications = createNotificationsModule({
    authorizer: security.authorizer,
    users: notificationsUsers,
  });
  activityTarget.current = createActivityNotifier(notifications.application, {
    onError: (err, notice) =>
      logger?.warn({ err, title: notice.title }, "Activity notification failed"),
  });

  // CRM Invoices (spec: docs/module-specifications/invoice.md).
  const invoices = createInvoiceModule({
    authorizer: security.authorizer,
    email,
    notifications: createInvoiceNotificationAdapter(notifications.application),
    issuerName: async (organizationId) => {
      const org = await createOrganisationRepository().findById(organizationId);
      return org?.name ?? "iMS OS";
    },
    resolveEmailBranding,
  });
  router.use("/invoices", invoices.router);

  const charts = createChartsModule({
    authorizer: security.authorizer,
  });

  const kpiObjectives = createKpiObjectivesModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.withOrganisational() } : {}),
    businessUnits: createKpiBusinessUnitAdapter(functionalUnits.service),
    notifications: createKpiObjectiveNotificationAdapter({
      notifications: notifications.application,
      unitUsers: functionalUnits.unitUsers,
    }),
  });

  const tagsAndCategories = createTagsAndCategoriesModule({
    authorizer: security.authorizer,
  });

  router.use("/functional-units", functionalUnits.router);
  router.use("/assets", assets.router);
  router.use("/inventory", inventory.router);

  /** The organisation's private bucket for training uploads (same rule as uploads). */
  const trainingBucket = (organizationId: string) => {
    if (config?.NODE_ENV === "production" && config.AWS_BUCKET_SUFFIX) {
      return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
    }
    if (config?.AWS_PRIVATE_BUCKET?.trim()) {
      return config.AWS_PRIVATE_BUCKET.trim();
    }
    if (config?.AWS_BUCKET_SUFFIX) {
      return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
    }
    return `ims-v5-${organizationId}`;
  };
  const trainingFileReader = objectStorage ? createKnowledgeFileReader(objectStorage, config) : null;
  const training = createTrainingModule({
    activity,
    // ALICE drafts course questions (Phase 5). aiGpt is created further down;
    // these run per request, after it exists.
    ai: {
      generate: ({ system, prompt }) =>
        meteredGpt("training").generateText({
          prompt,
          systemInstructions: [{ role: "system", content: system }],
          conversation: [],
          maxTokens: 2_500,
        }),
      readFileText: async ({ organizationId, bucket, key, fileName }) => {
        if (!trainingFileReader) return { ok: false, reason: "File storage is not configured." };
        const own = trainingBucket(organizationId);
        if (bucket && bucket !== own) {
          return { ok: false, reason: "This file is not in your organisation's storage." };
        }
        try {
          const buffer = await trainingFileReader.read({ organizationId, bucket: own, key, fileName });
          const res = await extractDocumentText(fileName, buffer);
          if (res.status !== "ok") return { ok: false, reason: res.reason };
          return { ok: true, text: res.blocks.map((b) => b.text).join("\n") };
        } catch {
          return { ok: false, reason: "The file could not be read." };
        }
      },
    },
    authorizer: security.authorizer,
    clientUrl: clientAppUrl,
    documents: documentLibraryPort,
    libraryPreview: Boolean(config?.TRAINING_LIBRARY_PREVIEW) && config?.NODE_ENV !== "production",
    tokenSecret:
      config?.TRAINING_TOKEN_SECRET?.trim() ||
      config?.ONLYOFFICE_JWT_SECRET?.trim() ||
      "dev-training-token-secret",
    email: email ? createTrainingEmailAdapter(email) : undefined,
    files: objectStorage
      ? createTrainingFilesAdapter(objectStorage, { resolveBucket: trainingBucket })
      : undefined,
    org: createTrainingOrgAdapter({
      getName: async (organizationId) => {
        const org =
          await createOrganisationRepository().findById(organizationId);
        return org?.name ?? null;
      },
    }),
    users: createTrainingUsersAdapter({
      listMembers: async (organizationId) => {
        const memberships =
          await users.memberships.listByOrganization(organizationId);
        const activeIds = memberships
          .filter((m) => isMembershipAccessActive(m))
          .map((m) => m.userId);
        if (!activeIds.length) return [];
        const membershipByUser = new Map(
          memberships.map((m) => [m.userId, m])
        );
        const { items } = await createUserRepository().listActiveByIds(
          activeIds,
          { page: 1, pageSize: Math.max(activeIds.length, 1) }
        );
        return items.map((user) => ({
          userId: user.id,
          name: user.name?.trim() || user.email,
          email: user.email,
          jobTitle: membershipByUser.get(user.id)?.jobTitle ?? null,
        }));
      },
    }),
    notifications: createTrainingNotificationAdapter({
      notify: async (input) => {
        if (!input.userId) return;
        await notifications.application.createForRecipients({
          organizationId: input.organizationId,
          createdBy: "system",
          recipients: [
            {
              recipientUserId: input.userId,
              title: input.title,
              message: input.body,
              referenceType: "notifications",
              referenceModuleId: input.organizationId,
              screenIdentifier: "training",
              params: { id: input.organizationId },
            },
          ],
        });
      },
    }),
  });
  const trainingChase = createTrainingChaseService({
    service: {
      ...training.service,
      listOrganizationIds: async () =>
        withoutPausedOrganisations(await training.service.listOrganizationIds()),
    },
    logger:
      logger ?? createLogger({ level: "silent", name: "training-chase" }),
    autoAssign: (organizationId) =>
      training.assignmentService.runDailyAutoAssign(organizationId),
  });
  router.use("/training", training.router);
  router.use("/business-premises", businessPremises.router);
  router.use("/users", users.router);
  router.use("/notifications", notifications.router);
  router.use("/charts", charts.router);
  router.use("/kpi-objectives", kpiObjectives.router);
  router.use("/tags-and-categories", tagsAndCategories.router);

  const calendar = createCalendarModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsStrict() } : {}),
  });

  const tasks = createTaskModule({
    authorizer: security.authorizer,
    calendar: createTaskCalendarAdapter(calendar.service),
    notifications: createTaskNotificationAdapter(notifications.application),
    ...(organisationMembershipLookup
      ? { memberships: organisationMembershipLookup }
      : {}),
  });
  const leaves = createLeavesModule({
    authorizer: security.authorizer,
    notifications: createLeavesNotificationAdapter(notifications.application),
    calendar: createLeaveCalendarAdapter(calendar.service),
    memberships: createLeavesMembershipAdapter({
      membershipLookup: users.memberships,
    }),
  });
  const tasksCleanup = createTasksSourceCleanupAdapter(tasks.service);

  const riskTasksAdapter: RiskTaskPort = {
    async removeTasksSourcedFromRisk(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: "risks",
        moduleId: input.riskId,
      });
    },
  };

  const incidentTasksAdapter: IncidentTaskPort = {
    async removeTasksSourcedFromIncident(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: "incidents",
        moduleId: input.incidentId,
      });
    },
  };

  const auditTasksAdapter: AuditTaskPort = {
    async removeTasksSourcedFromAudit(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: "audits",
        moduleId: input.auditId,
      });
    },
  };

  const managementReviewTasksAdapter: ManagementReviewTaskPort = {
    async removeTasksSourcedFromReview(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: MANAGEMENT_REVIEWS_SOURCE_MODULE,
        moduleId: input.reviewId,
      });
    },
  };

  const ofiTasksAdapter: OfiTaskPort = {
    async removeTasksSourcedFromOfi(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: OFI_SOURCE_MODULE,
        moduleId: input.ofiId,
      });
    },
  };

  const supplierTasksAdapter: SupplierTaskPort = {
    async removeTasksSourcedFromSupplier(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: SUPPLIERS_SOURCE_MODULE,
        moduleId: input.supplierId,
      });
    },
  };

  const customerTasksAdapter: CustomerTaskPort = {
    async removeTasksSourcedFromCustomer(input) {
      await tasksCleanup.removeTasksSourcedFrom({
        organizationId: input.organizationId,
        moduleType: CUSTOMERS_SOURCE_MODULE,
        moduleId: input.customerId,
      });
    },
  };

  const riskComplianceLinkHolder: { current: RiskComplianceLinkPort } = {
    current: new NoOpRiskComplianceLinkAdapter(),
  };

  const incidentComplianceLinkHolder: {
    current: IncidentComplianceLinkPort;
  } = {
    current: new NoOpIncidentComplianceLinkAdapter(),
  };

  const risks = createRiskModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsWithUnassigned() } : {}),
    tasks: riskTasksAdapter,
    notifications: createRiskNotificationAdapter({
      notifications: notifications.application,
      users: notificationsUsers,
    }),
    complianceLinks: {
      syncRiskLinks: (input) =>
        riskComplianceLinkHolder.current.syncRiskLinks(input),
      clearRiskLinks: (input) =>
        riskComplianceLinkHolder.current.clearRiskLinks(input),
    },
  });

  const incidents = createIncidentModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsWithUnassigned() } : {}),
    tasks: incidentTasksAdapter,
    calendar: createIncidentCalendarAdapter(calendar.service),
    notifications: createIncidentNotificationAdapter({
      notifications: notifications.application,
      users: notificationsUsers,
    }),
    complianceLinks: {
      syncIncidentLinks: (input) =>
        incidentComplianceLinkHolder.current.syncIncidentLinks(input),
      clearIncidentLinks: (input) =>
        incidentComplianceLinkHolder.current.clearIncidentLinks(input),
    },
  });

  const supplierIncidentStatsAdapter: SupplierIncidentStatsPort = {
    async countLinkedIncidents({ identity }) {
      let page = 1;
      let totalPages = 1;
      let totalIncidents = 0;
      let openIncidents = 0;
      let resolvedIncidents = 0;

      do {
        const listed = await incidents.service.list(identity, {
          page,
          pageSize: 100,
          sourceModuleType: SUPPLIERS_SOURCE_MODULE,
          sort: "raisedOn",
          sortDir: "desc",
        });
        totalIncidents = listed.total;
        totalPages = listed.totalPages;
        for (const incident of listed.items) {
          if (incident.resolved.status) resolvedIncidents += 1;
          else openIncidents += 1;
        }
        page += 1;
      } while (page <= totalPages);

      return { totalIncidents, openIncidents, resolvedIncidents };
    },
  };

  const customerIncidentStatsAdapter: CustomerIncidentStatsPort = {
    async countLinkedIncidents({ customerId, identity }) {
      let page = 1;
      let totalPages = 1;
      let open = 0;
      let resolved = 0;

      do {
        const listed = await incidents.service.list(identity, {
          page,
          pageSize: 100,
          sourceModuleType: CUSTOMERS_SOURCE_MODULE,
          sourceModuleId: customerId,
          sort: "raisedOn",
          sortDir: "desc",
        });
        totalPages = listed.totalPages;
        for (const incident of listed.items) {
          if (incident.resolved.status) resolved += 1;
          else open += 1;
        }
        page += 1;
      } while (page <= totalPages);

      const buckets = [];
      if (open > 0) buckets.push({ resolved: false, count: open });
      if (resolved > 0) buckets.push({ resolved: true, count: resolved });
      return buckets;
    },
  };

  const ofiComplianceLinkHolder: { current: OfiComplianceLinkPort } = {
    current: new NoOpOfiComplianceLinkAdapter(),
  };

  const ofis = createOfiModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsStrict() } : {}),
    tasks: ofiTasksAdapter,
    notifications: createOfiNotificationAdapter({
      notifications: notifications.application,
      users: notificationsUsers,
    }),
    complianceLinks: {
      syncOfiLinks: (input) =>
        ofiComplianceLinkHolder.current.syncOfiLinks(input),
      clearOfiLinks: (input) =>
        ofiComplianceLinkHolder.current.clearOfiLinks(input),
    },
  });

  const aiProvider = config?.AI_PROVIDER ?? "openai";
  const groqKey = config?.GROQ_API_KEY?.trim() ?? "";
  const openAiKey = config?.OPEN_AI_API_KEY?.trim() ?? "";
  const aiGpt =
    aiProvider === "groq" && groqKey
      ? createOpenAiGptAdapter({
          apiKey: groqKey,
          model: config?.GROQ_MODEL,
          baseURL: GROQ_OPENAI_COMPAT_BASE_URL,
          providerLabel: "groq",
        })
      : aiProvider === "openai" && openAiKey
        ? createOpenAiGptAdapter({
            apiKey: openAiKey,
            model: config?.OPEN_AI_MODEL,
            providerLabel: "openai",
          })
        : new NoOpAiGptAdapter();
  const chatModelId =
    aiProvider === "groq"
      ? config?.GROQ_MODEL?.trim() || undefined
      : config?.OPEN_AI_CHAT_MODEL?.trim() ||
        config?.OPEN_AI_MODEL?.trim() ||
        undefined;
  const aiChatGpt =
    aiProvider === "openai" && openAiKey && chatModelId
      ? needsResponsesApi(chatModelId)
        ? createOpenAiResponsesAdapter({
            apiKey: openAiKey,
            model: chatModelId,
            reasoningEffort: config?.OPEN_AI_CHAT_REASONING,
          })
        : createOpenAiGptAdapter({
            apiKey: openAiKey,
            model: chatModelId,
            providerLabel: "openai",
          })
      : aiGpt;
  if (aiProvider === "openai" && openAiKey) {
    for (const model of new Set([chatModelId, config?.OPEN_AI_MODEL])) {
      const shutdown = modelShutdownDate(model);
      if (shutdown) logger?.warn({ model, shutdown }, "OpenAI switches this ALICE model off; set a newer one");
    }
  }

  // Daily spending limits: every ALICE feature goes through meteredGpt.
  const budgetAlertEmail = config?.ALICE_BUDGET_ALERT_EMAIL ?? "";
  const aiBudget = createAiBudget({
    limits: {
      user: config?.ALICE_DAILY_USD_USER ?? 0,
      org: config?.ALICE_DAILY_USD_ORG ?? 0,
      global: config?.ALICE_DAILY_USD_GLOBAL ?? 0,
    },
    ...(logger ? { logger: { warn: (obj: Record<string, unknown>, msg?: string) => logger.warn(obj, msg) } } : {}),
    onAlert: async (alert) => {
      if (!email || !budgetAlertEmail) return;
      const who =
        alert.scope === "global" ? "the whole platform" : `${alert.scope === "org" ? "organisation" : "user"} ${alert.scopeId}`;
      const text =
        `ALICE has used $${alert.spentUsd.toFixed(2)} of the $${alert.limitUsd.toFixed(2)} daily limit for ${who} on ${alert.day} (UTC). ` +
        (alert.level === "blocked"
          ? "New requests are refused until tomorrow."
          : "New requests will be refused when it reaches 100%.");
      await email.sendTransactional({
        to: budgetAlertEmail,
        subject: alert.level === "blocked" ? "ALICE daily limit reached" : "ALICE daily limit at 80%",
        html: `<p>${text}</p>`,
        text,
        category: "transactional",
      });
    },
  });
  const aiModelId = aiProvider === "groq" ? config?.GROQ_MODEL : config?.OPEN_AI_MODEL;
  const meteredGpt = (feature: string, options: { background?: boolean } = {}) =>
    createMeteredGpt(aiGpt, { budget: aiBudget, model: aiModelId, feature, ...options });

  // Tender and Growth store files the same way, in the organisation bucket.
  const tenderFiles = objectStorage
    ? createTenderFilesAdapter(objectStorage, {
        resolveBucket: (organizationId) => {
          if (config?.NODE_ENV === "production" && config.AWS_BUCKET_SUFFIX) {
            return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
          }
          if (config?.AWS_PRIVATE_BUCKET?.trim()) {
            return config.AWS_PRIVATE_BUCKET.trim();
          }
          if (config?.AWS_BUCKET_SUFFIX) {
            return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
          }
          return `ims-v5-${organizationId}`;
        },
      })
    : undefined;

  const tender = createTenderModule({
    authorizer: security.authorizer,
    // Tender v2 (N4).
    v2Env: {
      orgs: config?.TENDER_V2_ORGS ?? "",
      kill: config?.TENDER_V2_KILL ?? false,
    },
    tasks: {
      create: async (identity, input) => {
        const task = await tasks.service.create(identity, {
          name: input.name,
          description: input.description,
          dueDate: input.dueDate,
          teamPriority: false,
          assigneeIds: input.assigneeIds,
          source: input.source,
        });
        return { id: task.id, reference: task.reference };
      },
    },
    onExported: async ({ organizationId, actor, questionnaire, file }) => {
      await activityLog.log({
        organizationId,
        actor,
        source: "web",
        module: "tender",
        action: "exported",
        record: { id: questionnaire.id, ref: null, title: `${questionnaire.buyer} · ${questionnaire.title}` },
        detail: `${file.name} (SHA-256 ${file.sha256.slice(0, 12)}…)`,
        changes: [{ field: "sha256", from: null, to: file.sha256 }],
      });
    },
    onAliceFallback: ({ organizationId, task, why }) =>
      logger?.warn({ organizationId, task, why }, "Tender ALICE fell back to the rules"),
    liveEvidence: createTenderLiveEvidenceAdapter({
      onError: (err, section) =>
        logger?.warn({ err, section }, "Tender live evidence unavailable"),
    }),
    documents: documentLibraryPort,
    email: email ? createTenderEmailAdapter(email) : undefined,
    files: tenderFiles,
    org: createTenderOrgAdapter({
      getName: async (organizationId) => {
        const org =
          await createOrganisationRepository().findById(organizationId);
        return org?.name ?? null;
      },
    }),
    users: createTenderUsersAdapter({
      listMembers: async (organizationId) => {
        const memberships =
          await users.memberships.listByOrganization(organizationId);
        const activeIds = memberships
          .filter((m) => isMembershipAccessActive(m))
          .map((m) => m.userId);
        if (!activeIds.length) return [];
        const membershipByUser = new Map(
          memberships.map((m) => [m.userId, m])
        );
        const { items } = await createUserRepository().listActiveByIds(
          activeIds,
          { page: 1, pageSize: Math.max(activeIds.length, 1) }
        );
        return items.map((user) => ({
          userId: user.id,
          name: user.name?.trim() || user.email,
          email: user.email,
          jobTitle: membershipByUser.get(user.id)?.jobTitle ?? null,
        }));
      },
    }),
    notifications: createTenderNotificationAdapter({
      notify: async (input) => {
        if (!input.userId) return;
        await notifications.application.createForRecipients({
          organizationId: input.organizationId,
          createdBy: "system",
          recipients: [
            {
              recipientUserId: input.userId,
              title: input.title,
              message: input.body,
              referenceType: "notifications",
              referenceModuleId: input.organizationId,
              screenIdentifier: "tender",
              params: { id: input.organizationId },
            },
          ],
        });
      },
    }),
    alice: createTenderAliceAdapter({
      generateText: async ({ prompt, systemInstructions }) =>
        meteredGpt("tender").generateText({
          prompt,
          systemInstructions: systemInstructions
            ? [{ role: "system", content: systemInstructions }]
            : [],
          conversation: [],
        }),
    }),
  });
  router.use("/tender", tender.router);

  const growthTaskRepository = createTaskRepository();
  // Live compliance is created further down; the passport reads it when asked.
  let passportCompliance: PassportComplianceSource | null = null;
  const growth = createGrowthModule({
    authorizer: security.authorizer,
    tender: createGrowthTenderAdapter(tender.service),
    alice: createGrowthAliceAdapter(({ prompt, systemInstructions }) =>
      meteredGpt("growth", { background: true }).generateText({
        prompt,
        systemInstructions: [{ role: "system", content: systemInstructions }],
        conversation: [],
      })
    ),
    bus: eventBus,
    feedEnabled: config?.GROWTH_FEED_ENABLED ?? false,
    aiDailyCap: config?.GROWTH_AI_DAILY_CAP ?? 0,
    engine: {
      tender: createGrowthEngineTenderAdapter(tender.service),
      files: tenderFiles,
      alerts: {
        members: async (organizationId) => {
          const memberships = (
            await users.memberships.listByOrganization(organizationId)
          ).filter((m) => isMembershipAccessActive(m));
          if (!memberships.length) return [];
          const roleOf = new Map(memberships.map((m) => [m.userId, m.role]));
          const { items } = await createUserRepository().listActiveByIds(
            memberships.map((m) => m.userId),
            { page: 1, pageSize: memberships.length }
          );
          return items.map((user) => ({
            userId: user.id,
            name: user.name?.trim() || user.email,
            email: user.email?.trim() ?? "",
            role: roleOf.get(user.id) ?? "",
          }));
        },
        notify: async ({ organizationId, userIds, title, body, link }) => {
          if (!userIds.length) return;
          await notifications.application.createForRecipients({
            organizationId,
            createdBy: "system",
            recipients: userIds.map((recipientUserId) => ({
              recipientUserId,
              title,
              message: body,
              referenceType: "notifications",
              referenceModuleId: organizationId,
              screenIdentifier: "growth",
              // The Growth page to open (resolved on the client).
              params: { id: link },
            })),
          });
        },
        email:
          email && config?.EMAIL_ENABLED
            ? async ({ organizationId, to, subject, html, text }) => {
                const recipients = [...new Set(to.filter(Boolean))];
                if (!recipients.length) return false;
                const { mode } = await email.sendTransactional({
                  to: recipients,
                  subject,
                  html,
                  text,
                  category: "notification",
                  organizationId,
                });
                return mode !== "disabled" && mode !== "suppressed";
              }
            : null,
        createTask: async ({ organizationId, title, description, dueDate, sourceId, assignees }) => {
          const created = await growthTaskRepository.create(organizationId, {
            reference: `TSK-GRW-${Date.now().toString(36).toUpperCase()}`,
            name: title,
            description,
            dueDate,
            priority: "High",
            teamPriority: false,
            assignees: assignees.map((userId) => ({ userId, acceptance: "Pending" as const })),
            status: "Pending",
            attachments: [],
            source: { moduleType: "growth", moduleId: sourceId },
            activity: [newTaskActivityEntry("created", "Growth Engine reminder", "system")],
            createdBy: "system",
            createdOn: new Date(),
          });
          return { id: created.id };
        },
        completeTask: async (organizationId, taskId) => {
          const at = new Date();
          await growthTaskRepository.update(organizationId, taskId, {
            status: "Complete",
            completedBy: "system",
            completedOn: at,
            nextNudgeAt: null,
            updatedBy: "system",
            updatedOn: at,
            activityEntry: newTaskActivityEntry("updated", "Completed by Growth Engine: the work is done", "system"),
          });
        },
      },
      score: async (organizationId) => {
        const snap = await createRelyableSnapshotRepository()
          .latest(organizationId)
          .catch(() => null);
        return snap
          ? { value: snap.score, band: snap.band, tier: snap.tier }
          : null;
      },
      setup: {
        appUrl: config?.CLIENT_URL?.trim().replace(/\/+$/, "") ?? "",
        inboundDomain: config?.GROWTH_INBOUND_DOMAIN ?? "",
        feed: config?.GROWTH_FEED_ENABLED ?? false,
        xero:
          config?.XERO_CLIENT_ID && config.XERO_CLIENT_SECRET
            ? {
                clientId: config.XERO_CLIENT_ID,
                clientSecret: config.XERO_CLIENT_SECRET,
                scopes: config.XERO_SCOPES,
              }
            : null,
        quickbooks:
          config?.QUICKBOOKS_CLIENT_ID && config.QUICKBOOKS_CLIENT_SECRET
            ? {
                clientId: config.QUICKBOOKS_CLIENT_ID,
                clientSecret: config.QUICKBOOKS_CLIENT_SECRET,
                environment: config.QUICKBOOKS_ENVIRONMENT,
              }
            : null,
      },
      liveEvidence: createTenderLiveEvidenceAdapter({
        onError: (err, section) =>
          logger?.warn({ err, section }, "Growth live evidence unavailable"),
      }),
      passport: createGrowthPassportAdapter({
        compliance: () => passportCompliance,
        onError: (err, section) =>
          logger?.warn({ err, section }, "Compliance Passport source unavailable"),
      }),
      orgName: async (organizationId) =>
        (await createOrganisationRepository().findById(organizationId))?.name ??
        "Organisation",
      proofSecret: config?.PROOF_LINK_SECRET ?? "",
      logger,
    },
    logger: logger ?? createLogger({ level: "info", name: "growth" }),
  });
  router.use("/growth", growth.router);
  // Trust pages, buyer proof links and investor links: no sign-in.
  router.use("/public/growth", growth.publicRouter);

  const relyable = createRelyableModule({
    authorizer: security.authorizer,
    collectors: createLiveRelyableCollectors(),
    lapses: createLiveRelyableLapses(),
    org: createRelyableOrgAdapter(),
    documentMatches: createLiveDocumentMatches(),
    gaps: createLiveGapPorts(),
  });
  router.use("/relyable", relyable.router);
  const relyableNightly = createRelyableNightly({
    service: relyable.service,
    logger: logger ?? createLogger({ level: "info", name: "relyable-nightly" }),
    onWritten: (organizationId, at) => {
      void activityLog
        .log({
          organizationId,
          actor: null,
          source: "system",
          module: "system",
          action: "recalculated",
          record: null,
          detail: "Nightly Relyable rating snapshot",
          changes: [],
          at,
        })
        .catch((err) => logger?.warn({ err }, "Activity Log entry failed"));
    },
  });
  subscribeRelyableEvidence({
    bus: eventBus,
    service: relyable.service,
    logger: logger ?? createLogger({ level: "info", name: "relyable-events" }),
  });

  const activities = createActivitiesModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.groups() } : {}),
    ofiFollowUp: createActivityOfiFollowUpAdapter({
      markInProgressIfPending: (organizationId, ofiId) =>
        ofis.service.markInProgressIfPending(organizationId, ofiId),
    }),
  });

  // ALICE document knowledge: reads Document Management files and record
  // attachments so ALICE answers from their content (permission-scoped).
  // Embeddings: OpenAI in production; a lexical hashing embedder in dev
  // when no OpenAI key is set (never in production).
  const knowledgeEmbedder =
    !config?.ALICE_DOC_INDEX_ENABLED
      ? null
      : aiProvider === "openai" && openAiKey
        ? createOpenAiEmbedder({
            apiKey: openAiKey,
            model: config.OPEN_AI_EMBEDDING_MODEL,
          })
        : config.NODE_ENV !== "production"
          ? createHashingEmbedder(256)
          : null;
  const knowledgeFiles = objectStorage ? createKnowledgeFileReader(objectStorage, config) : null;
  const aliceKnowledge = createAliceKnowledge({
    authorizer: security.authorizer,
    embedder: knowledgeEmbedder,
    files: knowledgeFiles,
    profileGpt: aiProvider === "openai" && openAiKey ? meteredGpt("document_profiles", { background: true }) : null,
    profileModel: config?.OPEN_AI_MODEL,
    listOrganizationIds: async () =>
      (await getOrganisationModel().find({}, { _id: 1 }).lean()).map((o) => String(o._id)),
    ...(listScopes ? { recordScope: listScopes.businessUnitsWithUnassigned() } : {}),
    config: {
      enabled: Boolean(config?.ALICE_DOC_INDEX_ENABLED),
      dailyEmbedTokenCap: config?.ALICE_DOC_EMBED_DAILY_TOKENS ?? 3_000_000,
      dailyProfileCap: config?.ALICE_DOC_PROFILE_DAILY_CAP ?? 200,
      vectorCacheMb: config?.ALICE_VECTOR_CACHE_MB ?? 256,
    },
    ...(logger
      ? {
          logger: {
            info: (obj: Record<string, unknown>, msg?: string) => logger.info(obj, msg),
            warn: (obj: Record<string, unknown>, msg?: string) => logger.warn(obj, msg),
          },
        }
      : {}),
  });
  eventBus.on("record.changed", (event) => aliceKnowledge.recordChanged(event));

  const ai = createAiModule({
    authorizer: security.authorizer,
    knowledge: aliceKnowledge,
    // Risk + incident queries, inside the user's units.
    registers: createAliceRegisters({
      authorizer: security.authorizer,
      ...(listScopes ? { recordScope: listScopes.businessUnitsWithUnassigned() } : {}),
    }),
    gpt: meteredGpt("analysis"),
    chatGpt: createMeteredGpt(aiChatGpt, { budget: aiBudget, model: chatModelId, feature: "chat" }),
    budget: aiBudget,
    chatModelId,
    clientAppOrigin: clientAppUrl,
    activities: createAiActivityAdapter(activities.application),
    actors: createAiActorDirectoryAdapter(),
    context: createAiContextAdapter({
      authorizer: security.authorizer,
      search: search.service,
      // ALICE sees only the risk/incident units the user can see.
      ...(listScopes
        ? { recordScope: listScopes.businessUnitsWithUnassigned() }
        : {}),
    }),
  });

  const documentComplianceLinkHolder: {
    current: DocumentComplianceLinkPort;
  } = {
    current: new NoOpDocumentComplianceLinkAdapter(),
  };

  // PDF copies of Office documents: BullMQ when Redis is on (email queue
  // flag), else the service converts inline with retries.
  const documentRenditionQueue =
    config?.EMAIL_QUEUE_ENABLED && config?.ONLYOFFICE_ENABLED
      ? (() => {
          const q = createDocumentRenditionQueue({
            config,
            logger: logger ?? createLogger({ level: "silent", name: "rendition" }),
            handler: (job, options) =>
              documentManagement.service.processRendition(job, options),
          });
          q.startWorker();
          return q;
        })()
      : null;

  const documentManagement = createDocumentManagementModule({
    authorizer: security.authorizer,
    logger,
    files: objectStorage
      ? createDocumentFilesAdapter(objectStorage)
      : undefined,
    activities: createDocumentActivityAdapter(activities.application),
    notifications: createDocumentNotificationAdapter(notifications.application),
    email: createDocumentEmailAdapter(email),
    memberships: createDocumentMembershipAdapter(),
    users: createDocumentUsersAdapter(),
    organisations: createDocumentReviewReminderOrgAdapter(),
    evidenceClassifier: createDocumentEvidenceClassifierAdapter(
      ({ prompt, systemInstructions }) =>
        meteredGpt("document_evidence").generateText({
          prompt,
          systemInstructions: [{ role: "system", content: systemInstructions }],
          conversation: [],
        })
    ),
    complianceLinks: {
      applyClauses: (input) =>
        documentComplianceLinkHolder.current.applyClauses(input),
      syncLinks: (input) =>
        documentComplianceLinkHolder.current.syncLinks(input),
      clearLinks: (input) =>
        documentComplianceLinkHolder.current.clearLinks(input),
    },
    accessLinkBaseUrl: clientAppUrl,
    resolveEmailBranding,
    onlyOffice: config
      ? {
          enabled: config.ONLYOFFICE_ENABLED,
          publicUrl: config.ONLYOFFICE_URL,
          jwtSecret: config.ONLYOFFICE_JWT_SECRET,
          callbackBaseUrl: config.ONLYOFFICE_CALLBACK_BASE_URL,
          internalUrl: config.ONLYOFFICE_INTERNAL_URL,
        }
      : undefined,
    renditionScheduler: documentRenditionQueue ?? undefined,
    knowledgeIndex: aliceKnowledge,
  });
  documentLibraryHolder.current = {
    registerDocument: (input) =>
      documentManagement.application.registerModuleDocument(input),
  };
  router.use("/document-management", documentManagement.managementRouter);
  router.use("/document-repositories", documentManagement.repositoriesRouter);
  router.use("/document-trees", documentManagement.treesRouter);
  router.use("/document-shares", documentManagement.sharesRouter);
  router.use("/document-signatures", documentManagement.signaturesRouter);

  const complianceLicenceLookup =
    config?.SECURITY_PROVIDER === "auth0-openfga"
      ? createOrganisationComplianceLicenceAdapter()
      : undefined;

  // N-11 automation runner + optional BullMQ queue (Redis via email queue flag).
  const automationRunner = createComplianceAutomationRunner({
    runs: createAutomationRunRepository(),
    notify: async ({ organizationId, actorId, toolkitName, modulesWithRecords }) => {
      await notifications.application.createForRecipients({
        organizationId,
        createdBy: actorId,
        recipients: [
          {
            recipientUserId: actorId,
            title: "Compliance automation scan complete",
            message: modulesWithRecords.length
              ? `${toolkitName}: existing records found in ${modulesWithRecords.join(", ")} — review controls for auto-compliance.`
              : `${toolkitName}: no existing module records found yet.`,
            referenceType: "compliance",
            referenceModuleId: organizationId,
            screenIdentifier: "compliance",
            params: { id: organizationId },
          },
        ],
      });
    },
  });
  const automationQueue =
    config?.EMAIL_QUEUE_ENABLED && config
      ? (() => {
          const q = createComplianceAutomationQueue({
            config,
            logger: logger ?? createLogger({ level: "silent", name: "automation" }),
            handler: async (job) => {
              await automationRunner.runScan(
                job as Parameters<typeof automationRunner.runScan>[0],
              );
            },
          });
          q.startWorker();
          return q;
        })()
      : null;

  const compliance = createComplianceModule({
    authorizer: security.authorizer,
    // N-11: post-provision automation scan — BullMQ queue when the
    // email queue (Redis) is enabled, otherwise inline. Never throws.
    automation: createComplianceAutomationAdapter({
      runner: automationRunner,
      queue: automationQueue,
      logger,
    }),
    // N-10: provisioning a toolkit grants it to the provisioning member.
    iamGrant: createComplianceIamGrantAdapter(),
    ...(complianceLicenceLookup
      ? { licences: complianceLicenceLookup }
      : {}),
    activities: createComplianceActivityAdapter(activities.application),
    notifications: createComplianceNotificationAdapter({
      notifications: notifications.application,
      users: notificationsUsers,
    }),
    evidenceLinks: createComplianceEvidenceLinkAdapter(),
    riskMirror: createComplianceRiskMirrorAdapter(risks.service),
    incidentMirror: createComplianceIncidentMirrorAdapter(incidents.service),
    ofiMirror: createComplianceOfiMirrorAdapter(ofis.service),
  });

  complianceProvisionHolder.current =
    createComplianceGoLiveProvisionAdapter({
      compliance: compliance.service,
      logger,
    });

  riskComplianceLinkHolder.current = createRiskComplianceLinkAdapter(
    compliance.application
  );
  incidentComplianceLinkHolder.current = createIncidentComplianceLinkAdapter(
    compliance.application
  );
  ofiComplianceLinkHolder.current = createOfiComplianceLinkAdapter(
    compliance.application
  );
  documentComplianceLinkHolder.current = createDocumentComplianceLinkAdapter(
    compliance.application
  );

  // Live ISO compliance: clause health computed from module data, layered on
  // the organisation's ISO 9001/14001/45001 toolkit clauses.
  const legalRegister = createLegalRegisterModule({
    authorizer: security.authorizer,
  });
  router.use("/legal-register", legalRegister.router);

  const liveCompliance = createLiveComplianceModule({
    authorizer: security.authorizer,
    compliance: compliance.application,
    collectors: [
      ...createLiveSnapshotCollectors({
        tenderV2: {
          orgs: config?.TENDER_V2_ORGS ?? "",
          kill: config?.TENDER_V2_KILL ?? false,
        },
      }),
      createLegalSnapshotCollector(legalRegister.service),
    ],
    // One-click advice commands, authorised by the owning module's service.
    commands: {
      "risk.review": async ({ identity, ref }) => {
        const risk = await risks.service.markReviewed(identity, ref ?? "");
        return { source: "Risks", message: `${risk.reference} reviewed` };
      },
      "legal.review": async ({ identity }) => {
        await legalRegister.service.markReviewed(identity);
        return { source: "Compliance", message: "Legal register marked reviewed" };
      },
      "incident.investigate": async ({ identity, ref }) => {
        const incident = await incidents.service.startInvestigation(identity, ref ?? "");
        return {
          source: "Incidents",
          message: `${incident.reference} investigation started`,
        };
      },
    },
    ...(process.env.LIVE_COMPLIANCE_STALE_MS
      ? { staleMs: Number(process.env.LIVE_COMPLIANCE_STALE_MS) }
      : {}),
    ...(process.env.LIVE_COMPLIANCE_DEBOUNCE_MS
      ? { debounceMs: Number(process.env.LIVE_COMPLIANCE_DEBOUNCE_MS) }
      : {}),
    ...(logger ? { logger } : {}),
    bus: eventBus,
    // OFIs feed clause 10.3 (L31) and overdue tasks feed the Action Centre
    // (v2), so their saves recalculate too.
    ignoreModules: NAV_ONLY_RECORD_MODULES.filter((m) => m !== "ofi" && m !== "tasks"),
    // Phase 3: ALICE drafts; approved drafts are applied through each
    // module's own service (and its permission checks).
    alice: {
      model: meteredGpt("action_centre"),
      organisationName: async (organizationId) =>
        (await createOrganisationRepository().findById(organizationId))?.name ?? null,
      displayName: async (userId) => {
        const user = await createUserRepository().findById(userId);
        return user ? user.name?.trim() || user.email : null;
      },
      apply: {
        training_for_role: async ({ identity, ref, output }) => {
          const role = (await training.service.listRoles(identity)).find((r) => r.id === ref);
          if (!role) throw new NotFoundError("Role not found");
          const ids: string[] = output.competencies.map((c: { id: string }) => c.id);
          await training.service.updateRole(identity, role.id, {
            mandatory: [...new Set([...role.mandatory, ...ids])],
          });
          return {
            source: "Training",
            message: `${ids.length} ${ids.length === 1 ? "competency" : "competencies"} added to ${role.name}`,
          };
        },
        legal_register_review: async ({ identity, output }) => {
          const duties: Array<{ name: string; legislation: string; reference: string }> =
            output.suggestedDuties;
          for (const duty of duties) {
            await legalRegister.service.createDuty(identity, {
              name: duty.name,
              legislation: duty.legislation,
              ...(duty.reference ? { reference: duty.reference } : {}),
            });
          }
          return {
            source: "Compliance",
            message: `${duties.length} ${duties.length === 1 ? "duty" : "duties"} added to the legal register`,
          };
        },
        draft_risk_assessment: async ({ identity, ref, output }) => {
          const controls = (output.controls as string[]).map((c, i) => `${i + 1}. ${c}`).join("\n");
          const existing = ref && /^[a-f\d]{24}$/i.test(ref)
            ? await risks.service.getById(identity, ref).catch(() => null)
            : null;
          if (existing) {
            await risks.service.update(identity, existing.id, {
              description: output.description,
              likelihood: output.likelihood,
              consequence: output.consequence,
              mitigationText: controls,
            });
            return { source: "Risks", message: `${existing.reference} updated` };
          }
          const created = await risks.service.create(identity, {
            title: output.title,
            description: `${output.description}\n\nControls:\n${controls}`,
            type: output.type,
            likelihood: output.likelihood,
            consequence: output.consequence,
            ...(ref ? { area: ref } : {}),
          });
          return { source: "Risks", message: `${created.reference} created` };
        },
        incident_root_cause: async ({ identity, ref, output }) => {
          const actions = (output.actions as string[]).map((a) => `- ${a}`).join("\n");
          const incident = await incidents.service.update(identity, ref ?? "", {
            rootCause: `${output.rootCause}\n\nCorrective actions:\n${actions}`,
            investigationStatus: "in_progress",
          });
          return { source: "Incidents", message: `Root cause recorded on ${incident.reference}` };
        },
        management_review_pack: async ({ identity, ref, output }) => {
          if (!ref) throw new ValidationAppError("Schedule a management review first");
          await managementReviews.service.update(identity, ref, { inputs: output.inputs });
          return { source: "Management reviews", message: "Review inputs filled" };
        },
      },
    },
    // Dev stub has no real memberships: treat the stub user as an admin.
    ...(config?.SECURITY_PROVIDER === "development-stub"
      ? {}
      : { people: createLiveCompliancePeopleAdapter() }),
    notify: {
      notifications: createLiveComplianceNotificationsAdapter(
        notifications.application
      ),
      recipients: createLiveComplianceRecipientsAdapter(),
      ...(email
        ? {
            email: createLiveComplianceEmailAdapter({
              email,
              resolveBranding: resolveEmailBranding,
            }),
          }
        : {}),
      appUrl: clientAppUrl,
    },
  });
  router.use("/live-compliance", liveCompliance.router);
  passportCompliance = liveCompliance.service;
  publishActivity = (organizationId, seq) => {
    liveCompliance.hub.publish(organizationId, { type: "activity.logged", data: { seq } });
  };
  // Open screens refetch the rating as soon as it is recalculated (L6).
  eventBus.on("relyable.updated", ({ organizationId, at }) => {
    void liveCompliance.hub.publish(organizationId, {
      type: "relyable.updated",
      data: { at: at.toISOString() },
    });
  });

  const suppliers = createSupplierModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsStrict() } : {}),
    tasks: supplierTasksAdapter,
    incidentStats: supplierIncidentStatsAdapter,
    calendar: createSupplierCalendarAdapter(calendar.service),
    notifications: createSupplierNotificationAdapter({
      notifications: notifications.application,
      users: notificationsUsers,
    }),
  });

  const aslTaskRepository = createTaskRepository();
  const aslIncidentRepository = createIncidentRepository();
  const aslSupplierModule = createAslSupplierModule({
    activity,
    authorizer: security.authorizer,
    documents: documentLibraryPort,
    email: email ? createAslEmailAdapter(email) : undefined,
    files: objectStorage
      ? createAslFilesAdapter(objectStorage, {
          resolveBucket: (organizationId) => {
            if (config?.NODE_ENV === "production" && config.AWS_BUCKET_SUFFIX) {
              return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
            }
            if (config?.AWS_PRIVATE_BUCKET?.trim()) {
              return config.AWS_PRIVATE_BUCKET.trim();
            }
            if (config?.AWS_BUCKET_SUFFIX) {
              return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
            }
            return `ims-v5-${organizationId}`;
          },
        })
      : undefined,
    org: createAslOrgAdapter({
      getName: async (organizationId) => {
        const org =
          await createOrganisationRepository().findById(organizationId);
        return org?.name ?? null;
      },
    }),
    users: createAslUsersAdapter({
      listActiveUsers: async (organizationId) => {
        const identity = {
          subjectId: "system",
          organizationId,
        } as import("../../../security").SecurityIdentity;
        const ids = await notificationsUsers.listActiveUserIds(identity);
        const out: Array<{ id: string; email: string }> = [];
        for (const id of ids) {
          const user = await organisationUsersLookup.findById(id).catch(() => null);
          if (user?.email?.trim()) {
            out.push({ id: user.id, email: user.email.trim() });
          }
        }
        return out;
      },
    }),
    tasks: createAslTaskAdapter({
      createTask: async (input) => {
        const created = await aslTaskRepository.create(input.organizationId, {
          reference: `TSK-ASL-${Date.now().toString(36).toUpperCase()}`,
          name: input.title,
          description: input.description,
          dueDate: new Date(),
          priority: "High",
          teamPriority: false,
          assignees: [],
          status: "Pending",
          attachments: [],
          source: {
            moduleType: input.moduleType,
            moduleId: input.moduleId,
          },
          activity: [
            newTaskActivityEntry("created", "ASL escalation task", input.createdBy),
          ],
          createdBy: input.createdBy,
          createdOn: new Date(),
        });
        return { id: created.id };
      },
    }),
    incidents: createAslIncidentAdapter({
      createIncident: async (input) => {
        const created = await aslIncidentRepository.create(
          input.organizationId,
          {
            reference: await crossModuleIncidentReferences.next(input.organizationId),
            title: input.title,
            description: input.description,
            priority: "P3",
            privacy: "Business unit",
            attachments: [],
            activity: [
              newIncidentActivityEntry(
                "raised",
                "Raised from ASL low evaluation score",
                input.createdBy
              ),
            ],
            source: {
              moduleType: input.moduleType,
              moduleId: input.moduleId,
            },
            raisedBy: input.createdBy,
            raisedOn: new Date(),
          }
        );
        return { id: created.id };
      },
    }),
    notifications: createAslNotificationAdapter({
      notify: async (input) => {
        if (!input.userId) return;
        await notifications.application.createForRecipients({
          organizationId: input.organizationId,
          createdBy: "system",
          recipients: [
            {
              recipientUserId: input.userId,
              title: input.title,
              message: input.body,
              referenceType: "suppliers",
              referenceModuleId: input.organizationId,
              screenIdentifier: "suppliers",
              params: { id: input.organizationId },
            },
          ],
        });
      },
      notifyOrgUsers: async (input) => {
        const identity = {
          subjectId: "system",
          organizationId: input.organizationId,
        } as import("../../../security").SecurityIdentity;
        const ids = await notificationsUsers.listActiveUserIds(identity);
        if (!ids.length) return;
        await notifications.application.createForRecipients({
          organizationId: input.organizationId,
          createdBy: "system",
          recipients: ids.map((recipientUserId) => ({
            recipientUserId,
            title: input.title,
            message: input.body,
            referenceType: "suppliers" as const,
            referenceModuleId: input.supplierId,
            screenIdentifier: "suppliers",
            params: { id: input.supplierId },
          })),
        });
      },
    }),
    tokenSecret:
      config?.ONLYOFFICE_JWT_SECRET?.trim() || "dev-asl-token-secret",
    publicApiBaseUrl: resolveClientAppUrl(
      config?.CLIENT_URL || `http://127.0.0.1:${config?.PORT ?? 3001}`
    ),
    clientUrl: clientAppUrl,
    defaultFromEmail: config?.MAIL_FROM?.trim() || "noreply@imssystems.tech",
  });
  const aslChase = createAslChaseService({
    service: {
      ...aslSupplierModule.service,
      listOrganizationIds: async () =>
        withoutPausedOrganisations(await aslSupplierModule.service.listOrganizationIds()),
    },
    logger: logger ?? createLogger({ level: "silent", name: "asl-chase" }),
  });

  /**
   * Backfill module uploads into DM libraries, then return overview counts.
   * Uploads already register on module events, so this is only a safety net:
   * it runs at most once an hour per organisation; later calls just return
   * the overview.
   */
  const MODULE_SYNC_MIN_INTERVAL_MS = 60 * 60 * 1000;
  const lastModuleSyncAt = new Map<string, number>();
  documentManagement.managementRouter.post(
    "/module-documents/sync",
    async (req, res, next) => {
      try {
        const emptySync = {
          scanned: 0,
          created: 0,
          existing: 0,
          failed: 0,
        };
        const orgId = req.identity?.organizationId;
        const last = orgId ? lastModuleSyncAt.get(orgId) : undefined;
        const due =
          !orgId ||
          last === undefined ||
          Date.now() - last >= MODULE_SYNC_MIN_INTERVAL_MS;
        if (orgId && due) lastModuleSyncAt.set(orgId, Date.now());
        const skipped = Promise.resolve(emptySync);
        const settled = await Promise.allSettled(
          due
            ? [
                training.service.syncDocumentsToLibrary(req.identity),
                inventory.service.syncDocumentsToLibrary(req.identity),
                aslSupplierModule.service.syncDocumentsToLibrary(req.identity),
                tender.service.syncDocumentsToLibrary(req.identity),
              ]
            : [skipped, skipped, skipped, skipped]
        );
        const pick = <T,>(result: PromiseSettledResult<T>, fallback: T): T =>
          result.status === "fulfilled" ? result.value : fallback;
        const overview = await documentManagement.service.overview(
          req.identity
        );
        res.status(200).json({
          success: true,
          data: {
            overview,
            modules: {
              training: pick(settled[0]!, emptySync),
              inventory: pick(settled[1]!, emptySync),
              supplier: pick(settled[2]!, emptySync),
              tender: pick(settled[3]!, emptySync),
            },
          },
          ...(req.correlationId
            ? { correlationId: req.correlationId }
            : {}),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  const emailCampaigns = createEmailCampaignModule({
    authorizer: security.authorizer,
    email,
    organisation: createCampaignOrganisationAdapter({
      resolveEmailBranding,
    }),
  });

  const customers = createCustomerModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.customers() } : {}),
    tasks: customerTasksAdapter,
    incidents: customerIncidentStatsAdapter,
    // N-16: interaction analytics from the Activities timeline.
    interactions: createCustomerInteractionStatsAdapter(),
    // N-15: real invoice aggregates from the Invoice module.
    invoices: createCustomerInvoiceStatsAdapter(),
    campaigns: createCustomerCampaignStatsAdapter(emailCampaigns.service),
    notifications: createCustomerNotificationAdapter(
      notifications.application
    ),
    ...(config?.SECURITY_PROVIDER === "auth0-openfga"
      ? { licences: createOrganisationCrmLicenceAdapter() }
      : {}),
  });

  // Data Import — schema / validate / queue migration into CRM, risks,
  // incidents, inventory, and KPI objectives
  // (spec: docs/module-specifications/data-import.md).
  const dataImportNotifications = createDataImportNotificationAdapter(
    notifications.application
  );
  const dataImportWriter = createDataImportTargetWriterAdapter({
    customers: customers.service,
    risks: risks.service,
    incidents: incidents.service,
    assets: assets.service,
    kpiObjectives: kpiObjectives.service,
  });
  const dataImportMigrator = createDataImportMigrator({
    writer: dataImportWriter,
    notifications: dataImportNotifications,
    logger,
  });
  const dataImportQueue =
    config?.EMAIL_QUEUE_ENABLED && config
      ? (() => {
          const q = createDataImportQueue({
            config,
            logger:
              logger ?? createLogger({ level: "silent", name: "data-import" }),
            handler: async (job) => {
              await dataImportMigrator.run(job);
            },
          });
          q.startWorker();
          return q;
        })()
      : new InlineDataImportQueueAdapter(
          (job) => dataImportMigrator.run(job),
          (error) => {
            logger?.error(
              {
                err: error instanceof Error ? error.message : String(error),
              },
              "Data import inline migration failed"
            );
          }
        );
  const dataImport = createDataImportModule({
    authorizer: security.authorizer,
    notifications: dataImportNotifications,
    writer: dataImportWriter,
    queue: dataImportQueue,
  });
  router.use("/data-import", dataImport.router);

  const auditIncidentPromotion: AuditIncidentPromotionPort = {
    async promoteNonConformity(input) {
      const created = await incidents.service.create(input.identity, {
        title: input.identification.nonConformity,
        description: input.identification.rootCause,
        businessUnitId: input.businessUnitId,
        ownerId: input.auditorId,
        source: { moduleType: "audits", moduleId: input.auditId },
      });
      return { id: created.id };
    },
  };

  const auditRiskPromotion: AuditRiskPromotionPort = {
    async promoteEmbeddedRisk(input) {
      const created = await risks.service.create(input.identity, {
        title: input.risk.title,
        description: input.risk.description,
        type: "Organisational",
        businessUnitId: input.businessUnitId,
        ownerId: input.auditorId,
        likelihood: input.risk.likelihood,
        consequence: input.risk.consequence,
        source: { moduleType: "audits", moduleId: input.auditId },
      });
      return { id: created.id };
    },
  };

  const auditCipPromotion: AuditCipPromotionPort = {
    async promoteOfi(input) {
      const created = await ofis.service.createFromAuditPromotion(
        input.identity,
        {
          id: input.ofi.id,
          title: input.ofi.title,
          opportunityForImprovement: input.ofi.opportunityForImprovement,
          businessUnitId: input.businessUnitId,
          createdBy: input.auditorId,
          auditId: input.auditId,
        }
      );
      return { id: created.id };
    },
  };

  const audits = createAuditModule({
    activity,
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.businessUnitsWithUnassigned() } : {}),
    tasks: auditTasksAdapter,
    incidents: auditIncidentPromotion,
    risks: auditRiskPromotion,
    cips: auditCipPromotion,
    calendar: createAuditCalendarAdapter(calendar.service),
    notifications: createAuditNotificationAdapter(notifications.application),
    // N-14: extract reports generated + emailed via EmailSystem
    // (HTML summary + audit cloud attachments when storage is wired).
    reports: createAuditReportAdapter(email, {
      resolveEmailBranding,
      storage: objectStorage,
    }),
  });

  const managementReviews = createManagementReviewModule({
    authorizer: security.authorizer,
    ...(listScopes ? { listScope: listScopes.withOrganisational() } : {}),
    tasks: managementReviewTasksAdapter,
    calendar: createManagementReviewCalendarAdapter(calendar.service),
    notifications: createManagementReviewNotificationAdapter(
      notifications.application
    ),
  });

  const timeMachine = createTimeMachineModule({
    authorizer: security.authorizer,
    sources: createTimelineSources({
      relyable: relyable.service,
      ...(listScopes ? { listScopes } : {}),
    }),
  });
  router.use("/time-machine", timeMachine.router);

  const dashboard = createDashboardModule({
    authorizer: security.authorizer,
    ports: createDashboardPortsFromModules({
      risks: risks.service,
      incidents: incidents.service,
      audits: audits.service,
      ofi: ofis.service,
      suppliers: suppliers.service,
      inventory: assets.service,
      managementReviews: managementReviews.service,
      functionalUnits: functionalUnits.service,
      users: users.service,
      businessPremises: businessPremises.service,
      tasks: tasks.service,
    }),
  });

  const navSummary = createNavSummaryModule({
    providers: createNavFactsProviders({
      authorizer: security.authorizer,
      risks: risks.service,
      incidents: incidents.service,
      audits: audits.service,
      managementReviews: managementReviews.service,
      ofi: ofis.service,
      tasks: tasks.service,
      inventory: inventory.service,
      tender: tender.service,
      suppliers: aslSupplierModule.service,
      liveCompliance: liveCompliance.service,
    }),
    bus: eventBus,
    publish: (organizationId, modules) =>
      void liveCompliance.hub.publish(organizationId, {
        type: "module.summary.changed",
        data: { modules },
      }),
    ...(logger ? { logger } : {}),
  });
  // Covers date-driven clause changes, which have no write behind them.
  liveCompliance.service.onRecalculated((result) => {
    if (result.changed) {
      navSummary.runtime.announce(result.organizationId, ["compliance"]);
    }
  });

  const stats = createStatsModule({
    authorizer: security.authorizer,
    ports: createStatsPortsFromModules({
      risks: risks.service,
      incidents: incidents.service,
      audits: audits.service,
      ofi: ofis.service,
      suppliers: suppliers.service,
      inventory: assets.service,
      managementReviews: managementReviews.service,
      functionalUnits: functionalUnits.service,
      users: users.service,
      customers: customers.service,
      compliance: compliance.application,
      documents: documentManagement.application,
    }),
  });

  router.use("/calendar", calendar.router);
  router.use("/dashboard", dashboard.router);
  router.use("/nav-summary", navSummary.router);
  router.use("/stats", stats.router);
  router.use("/risks", risks.router);
  router.use("/incidents", incidents.router);
  router.use("/audits", audits.router);
  router.use("/management-reviews", managementReviews.router);
  router.use("/ofi", ofis.router);
  router.use("/activities", activities.router);
  router.use("/ai", ai.router);
  router.use("/compliance", compliance.router);
  router.use("/suppliers", suppliers.router);
  router.use("/supplier", aslSupplierModule.router);
  const forms = createFormsModule({
    authorizer: security.authorizer,
  });
  router.use("/forms", forms.router);
  router.use("/customers", customers.router);
  router.use("/email-campaigns", emailCampaigns.router);
  router.use("/tasks", tasks.router);
  router.use("/leaves", leaves.router);

  const notificationDigest =
    email && config?.EMAIL_ENABLED && config.EMAIL_DIGEST_ENABLED
      ? createNotificationDigestService({
          outbox: createNotificationOutbox(),
          email,
          hour: config.EMAIL_DIGEST_HOUR,
          timeZone: config.EMAIL_DIGEST_TIMEZONE,
          settleMs: config.EMAIL_DIGEST_SETTLE_MINUTES * 60_000,
          resolveBranding: resolveEmailBranding,
          resolveOrganisationName: async (organizationId) =>
            (await createOrganisationRepository().findById(organizationId))
              ?.name ?? null,
          ...(logger ? { logger } : {}),
        })
      : null;

  return {
    router,
    startBackgroundJobs: () => {
      notificationDigest?.start();
      const stopReview = startDocumentReviewReminderSchedule({
        service: documentManagement.reviewReminders,
        logger,
      });
      startAslChaseSchedule({
        service: aslChase,
        logger: logger ?? createLogger({ level: "info", name: "asl-chase" }),
      });
      startTrainingChaseSchedule({
        service: trainingChase,
        logger:
          logger ?? createLogger({ level: "info", name: "training-chase" }),
      });
      liveCompliance.runtime.start();
      relyableNightly.start();
      growth.runtime.start();
      aliceKnowledge.start();
      return () => {
        notificationDigest?.stop();
        stopReview?.();
        aslChase.stop();
        trainingChase.stop();
        liveCompliance.runtime.stop();
        relyableNightly.stop();
        growth.runtime.stop();
        aliceKnowledge.stop();
      };
    },
  };
}
