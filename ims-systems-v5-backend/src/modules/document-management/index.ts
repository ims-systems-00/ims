/**
 * Document Management module public surface.
 * Spec: docs/module-specifications/document-management.md
 *
 * Import only from this barrel outside the module.
 */

export {
  createDocumentManagementModule,
  type DocumentManagementRouterDeps,
} from "./routes/document-management.routes";

export {
  createDocumentManagementService,
  type DocumentManagementService,
  type DocumentManagementApplicationPort,
  type DocumentManagementServiceDeps,
} from "./services/document-management.service";

export {
  createDocumentFilesAdapter,
  createDocumentActivityAdapter,
  createDocumentNotificationAdapter,
  createDocumentEmailAdapter,
  createDocumentMembershipAdapter,
  createDocumentUsersAdapter,
  createDocumentReviewReminderOrgAdapter,
  createDocumentEvidenceClassifierAdapter,
} from "./adapters";

export {
  createDocumentReviewReminderService,
  startDocumentReviewReminderSchedule,
  type DocumentReviewReminderService,
} from "./services/document-review-reminder.service";

export {
  NoOpDocumentFilesAdapter,
  NoOpDocumentActivityAdapter,
  NoOpDocumentNotificationAdapter,
  NoOpDocumentEmailAdapter,
  NoOpDocumentComplianceLinkAdapter,
  NoOpDocumentUsersAdapter,
  NoOpDocumentReviewReminderOrgAdapter,
  NoOpDocumentModuleLibraryAdapter,
  type DocumentFilesPort,
  type DocumentActivityPort,
  type DocumentNotificationPort,
  type DocumentEmailPort,
  type DocumentMembershipPort,
  type DocumentUsersPort,
  type DocumentComplianceLinkPort,
  type DocumentReviewReminderOrgPort,
  type DocumentModuleLibraryPort,
} from "./ports";

export {
  DOCUMENT_MANAGEMENT_RESOURCE,
  DOCUMENT_PRIVACY_VALUES,
  DOCUMENT_PURPOSES,
  DOCUMENT_STATUSES,
  DOCUMENT_APPLICABLE_MODULES,
  DOCUMENT_COMPLIANCE_TOOLS,
  DOCUMENT_SOURCE_MODULES,
  DOCUMENT_SOURCE_MODULE_LABELS,
  DOCUMENT_EVIDENCE_TYPES,
  type DocumentEvidenceType,
  type DocumentRepository,
  type DocumentTreeNode,
  type DocumentOverviewCounts,
  type DocumentPurpose,
  type DocumentPrivacy,
  type DocumentSourceModule,
  type RegisterModuleDocumentInput,
  type RegisterModuleDocumentResult,
} from "./types";

export {
  ensureStorageFileName,
  storageInfoFromFileId,
  storageInfoFromMeta,
} from "./lib/module-file-id";

/** Test helpers — prefer application port from createDocumentManagementModule. */
export { getDocumentRepositoryModel } from "./repositories/document-repository.model";
export { getDocumentTreeModel } from "./repositories/document-tree.model";
export { getDocumentAccessTokenModel } from "./repositories/document-access-token.model";
export { getDocumentSignatureModel } from "./repositories/document-signature.model";
export {
  getDocumentAuditEventModel,
  getDocumentAuditHeadModel,
} from "./repositories/document-audit.model";
export {
  createDocumentAuditStore,
  createInMemoryDocumentAuditStore,
  type DocumentAuditStore,
} from "./repositories/document-audit.repository";
export { verifyAuditChain, computeAuditHash } from "./lib/audit-chain";

/** Repository privacy (shared with ALICE document retrieval). */
export {
  repositoryVisibilityOr,
  listVisibleRepositoryIds,
} from "./repositories/document-repository.repository";
export {
  documentReviewState,
  listReviewableDocuments,
  REVIEW_DUE_SOON_DAYS,
  type DocumentReviewState,
} from "./lib/review-state";
