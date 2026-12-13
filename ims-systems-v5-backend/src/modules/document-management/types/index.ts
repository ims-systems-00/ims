/**
 * Document Management domain types.
 * Spec: docs/module-specifications/document-management.md
 *
 * Foundation slice: repositories, folder/document tree, versioning,
 * authorisation, recycle bin, overview counts, published picker.
 * Signatures / email share / review-reminder cron / queues = later phases.
 */

export const DOCUMENT_MANAGEMENT_RESOURCE = "document-management";

export const DOCUMENT_PRIVACY_VALUES = [
  "Organisational",
  "Business unit",
  "Only me",
  "Custom",
] as const;
export type DocumentPrivacy = (typeof DOCUMENT_PRIVACY_VALUES)[number];

export const DOCUMENT_REVIEW_INTERVALS = [
  "Yearly",
  "Half yearly",
  "Quarterly",
] as const;
export type DocumentReviewInterval = (typeof DOCUMENT_REVIEW_INTERVALS)[number];

export const DOCUMENT_PURPOSES = [
  "Process",
  "Standard operating procedure",
  "Policy",
  "Document",
  "Legal",
  "Miscellaneous",
] as const;
export type DocumentPurpose = (typeof DOCUMENT_PURPOSES)[number];

/**
 * Controlled purposes: a version is only published once someone has
 * approved that version. Other purposes may publish on upload.
 */
export const APPROVAL_REQUIRED_PURPOSES = [
  "Policy",
  "Standard operating procedure",
  "Process",
  "Legal",
] as const satisfies readonly DocumentPurpose[];

export function purposeRequiresApproval(
  purpose: DocumentPurpose | null | undefined
): boolean {
  return (
    !!purpose &&
    (APPROVAL_REQUIRED_PURPOSES as readonly string[]).includes(purpose)
  );
}

const APPROVAL_PLURALS: Record<DocumentPurpose, string> = {
  Process: "Processes",
  "Standard operating procedure": "Procedures",
  Policy: "Policies",
  Document: "Documents",
  Legal: "Legal documents",
  Miscellaneous: "Documents",
};

export function DOCUMENT_PURPOSE_APPROVAL_MESSAGE(
  purpose: DocumentPurpose
): string {
  return `${APPROVAL_PLURALS[purpose]} need an approver before they can be published. Choose who should authorise this version.`;
}

/** This version carries at least one approval and nothing outstanding. */
export function isVersionApproved(
  authorisation: ReadonlyArray<{ status: string }> | null | undefined
): boolean {
  return (
    !!authorisation &&
    authorisation.length > 0 &&
    authorisation.every((entry) => entry.status === "Approved")
  );
}

export const DOCUMENT_NODE_TYPES = ["folder", "document"] as const;
export type DocumentNodeType = (typeof DOCUMENT_NODE_TYPES)[number];

export const DOCUMENT_STATUSES = [
  "Pending",
  "Published",
  "Rejected",
  "Archived",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const AUTHORISATION_STATUSES = [
  "Pending",
  "Approved",
  "Rejected",
] as const;
export type AuthorisationStatus = (typeof AUTHORISATION_STATUSES)[number];

/** Applicable modules for the cross-module document picker. */
export const DOCUMENT_APPLICABLE_MODULES = [
  "risks",
  "cips",
  "audits",
  "compliancecontrols",
  "managementreviews",
  "suppliers",
  "incidents",
  "expensereports",
] as const;
export type DocumentApplicableModule =
  (typeof DOCUMENT_APPLICABLE_MODULES)[number];

/**
 * Operational modules that upload evidence/certs into Document Management
 * so they appear on the Documents overview and open as controlled documents.
 */
export const DOCUMENT_SOURCE_MODULES = [
  "training",
  "inventory",
  "supplier",
  "tender",
] as const;
export type DocumentSourceModule = (typeof DOCUMENT_SOURCE_MODULES)[number];

export const DOCUMENT_SOURCE_MODULE_LABELS: Record<
  DocumentSourceModule,
  string
> = {
  training: "Training",
  inventory: "Inventory",
  supplier: "Supplier",
  tender: "Tender",
};

export const DOCUMENT_SOURCE_MODULE_REPO_NAMES: Record<
  DocumentSourceModule,
  string
> = {
  training: "Training evidence",
  inventory: "Inventory certificates",
  supplier: "Supplier documents",
  tender: "Tender library",
};

export const DOCUMENT_COMPLIANCE_TOOLS = [
  "DSPTNHS",
  "ISO27001",
  "ISO27001_2022",
  "ISO27001_2022_ANNEX_A",
  "ISO27002",
  "ISO9001",
  "ISO45001",
  "ISO20000",
  "CQC",
  "BS9997",
  "ISO14001",
  "CRM",
  "ISO15686_5",
  "ESG_ENVIRONMENTAL",
  "ESG_GOVERNANCE",
  "ESG_SOCIAL",
] as const;
export type DocumentComplianceTool = (typeof DOCUMENT_COMPLIANCE_TOOLS)[number];

/**
 * Map Compliance toolkit display names (licences / complianceLinks.toolkitId)
 * → documentData.complianceTools codes set on upload.
 */
export const COMPLIANCE_TOOLKIT_TO_DOCUMENT_TOOL: Partial<
  Record<string, DocumentComplianceTool>
> = {
  DSPT: "DSPTNHS",
  "ISO 27001": "ISO27001",
  "ISO 27001 (2022)": "ISO27001_2022",
  "ISO 27001 (2022 Annex A)": "ISO27001_2022_ANNEX_A",
  "ISO 27002": "ISO27002",
  "ISO 9001": "ISO9001",
  "ISO 45001": "ISO45001",
  "ISO 20000": "ISO20000",
  "BS 9997": "BS9997",
  "ISO 14001": "ISO14001",
  "ISO 15686-5": "ISO15686_5",
  "ESG Toolkit - Environmental": "ESG_ENVIRONMENTAL",
  "ESG Toolkit - Governance": "ESG_GOVERNANCE",
  "ESG Toolkit - Social": "ESG_SOCIAL",
};

export function documentToolForToolkit(
  toolkitId: string
): DocumentComplianceTool | undefined {
  return COMPLIANCE_TOOLKIT_TO_DOCUMENT_TOOL[toolkitId.trim()];
}

/**
 * Relyable evidence a controlled document can prove. Only "standing document"
 * types: periodic evidence (training, inspections, fire tests) comes from the
 * modules that hold the records. Mirrored in the frontend.
 */
export const DOCUMENT_EVIDENCE_TYPES = [
  "policy.hs",
  "fire.risk.assessment",
  "fin.insurance.el",
  "fin.insurance.pl",
  "cert.iso9001",
  "cert.iso14001",
  "cert.iso45001",
  "cert.ssip",
  "cert.cyberessentials",
  "cert.regulator",
  "food.hygiene",
  "fleet.olicence",
  "asset.loler",
  "asset.calibration",
  "supplier.modern-slavery",
  "infosec.dpo",
] as const;
export type DocumentEvidenceKind = (typeof DOCUMENT_EVIDENCE_TYPES)[number];

/** Confirmed as "not evidence", so ALICE stops suggesting a type for it. */
export const DOCUMENT_EVIDENCE_NONE = "none" as const;
export const DOCUMENT_EVIDENCE_CHOICES = [
  ...DOCUMENT_EVIDENCE_TYPES,
  DOCUMENT_EVIDENCE_NONE,
] as const;
export type DocumentEvidenceType = (typeof DOCUMENT_EVIDENCE_CHOICES)[number];

export const DOCUMENT_EVIDENCE_LABELS: Record<DocumentEvidenceType, string> = {
  "policy.hs": "Health and safety policy",
  "fire.risk.assessment": "Fire risk assessment",
  "fin.insurance.el": "Employers' liability insurance",
  "fin.insurance.pl": "Public liability insurance",
  "cert.iso9001": "ISO 9001 certificate",
  "cert.iso14001": "ISO 14001 certificate",
  "cert.iso45001": "ISO 45001 certificate",
  "cert.ssip": "SSIP accreditation",
  "cert.cyberessentials": "Cyber Essentials certificate",
  "cert.regulator": "Regulator registration",
  "food.hygiene": "Food hygiene rating / certificate",
  "fleet.olicence": "Operator licence",
  "asset.loler": "LOLER examination",
  "asset.calibration": "Calibration certificate",
  "supplier.modern-slavery": "Modern slavery statement",
  "infosec.dpo": "Data protection officer appointment",
  none: "Not evidence",
};

export function isDocumentEvidenceKind(
  value: unknown
): value is DocumentEvidenceKind {
  return (
    typeof value === "string" &&
    (DOCUMENT_EVIDENCE_TYPES as readonly string[]).includes(value)
  );
}

export function isDocumentEvidenceType(
  value: unknown
): value is DocumentEvidenceType {
  return (
    typeof value === "string" &&
    (DOCUMENT_EVIDENCE_CHOICES as readonly string[]).includes(value)
  );
}

/** ALICE's proposed type, waiting for an admin to confirm or dismiss. */
export type DocumentEvidenceSuggestion = {
  type: DocumentEvidenceType;
  /** 0..1 */
  confidence: number;
  reason: string;
  source: "alice" | "rules";
  suggestedAt: Date;
};

/** File metadata produced by File Handler (Name / Key / Bucket). */
export type DocumentFileMeta = {
  Name: string;
  Key: string;
  key: string;
  Bucket: string;
  /** Optional byte size captured at upload (repo size sorting). */
  Size?: number;
};

export type AuthorisationEntry = {
  id: string;
  userId: string;
  status: AuthorisationStatus;
  handledOn: Date | null;
  message: string;
};

export type DocumentRepository = {
  id: string;
  organizationId: string;
  reference: string;
  name: string;
  description: string;
  privacy: DocumentPrivacy;
  businessUnitId: string | null;
  owners: string[];
  sharedWith: string[];
  reviewInterval: DocumentReviewInterval;
  /** When set, this is an auto-managed library for a source module. */
  systemKey: DocumentSourceModule | null;
  createdBy: string;
  createdOn: Date;
  updatedBy: string | null;
  updatedOn: Date | null;
  deletedAt: Date | null;
  /** Who moved it to the bin (null when live). */
  deletedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type DocumentTreeNode = {
  id: string;
  organizationId: string;
  repositoryId: string;
  reference: string;
  name: string;
  type: DocumentNodeType;
  status: DocumentStatus;
  parentNodeId: string | null;
  documentData: DocumentNodeData | null;
  folderData: FolderNodeData | null;
  createdBy: string;
  createdOn: Date;
  updatedBy: string | null;
  updatedOn: Date | null;
  deletedAt: Date | null;
  /** Who moved it to the bin (null when live). */
  deletedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Compliance toolkit ↔ clause links stored on a document (single toolkit). */
export type DocumentComplianceLink = {
  toolkitId: string;
  clauseIds: string[];
};

export type DocumentNodeData = {
  storageInfo: DocumentFileMeta;
  purpose: DocumentPurpose;
  owners: string[];
  applicableModules: DocumentApplicableModule[];
  complianceTools: DocumentComplianceTool[];
  /** Linked compliance clauses (at most one toolkit). */
  complianceLinks: DocumentComplianceLink[];
  authorisation: AuthorisationEntry[];
  classification: string;
  dvID: number;
  conformance: number;
  threadId: string;
  reviewDate: Date | null;
  /** R8: when and by whom it was last reviewed with no change. */
  lastReviewedAt?: Date | null;
  lastReviewedBy?: string | null;
  /** Set when the file was registered from an operational module upload. */
  sourceModule: DocumentSourceModule | null;
  /** Stable idempotency key, e.g. `supplier:doc:{supplierId}:{docId}`. */
  sourceKey: string | null;
  /** Optional human context (supplier name, asset tag, etc.). */
  sourceLabel: string | null;
  /** Relyable evidence this document proves; null = not yet classified. */
  evidenceType: DocumentEvidenceType | null;
  evidenceSetBy: string | null;
  evidenceSetAt: Date | null;
  /** Pending ALICE suggestion (only while evidenceType is null). */
  evidenceSuggestion: DocumentEvidenceSuggestion | null;
  /** SHA-256 (hex) of this version's file; null until computed. */
  checksum: string | null;
  /** Why this version exists ("Initial version" for the first). */
  changeNote: string;
  /** PDF copy of an Office file, for viewing and signing (null = none yet). */
  rendition: DocumentRendition | null;
};

export const DOCUMENT_RENDITION_STATUSES = [
  "pending",
  "ready",
  "failed",
  "not-needed",
] as const;
export type DocumentRenditionStatus =
  (typeof DOCUMENT_RENDITION_STATUSES)[number];

/**
 * Server-made PDF copy of an Office document (OnlyOffice ConvertService).
 * Valid only while sourceFileKey matches the document's current file.
 */
export type DocumentRendition = {
  status: DocumentRenditionStatus;
  /** The PDF copy; null until ready. */
  storageInfo: DocumentFileMeta | null;
  /** Storage key of the original this copy was made from. */
  sourceFileKey: string;
  /** SHA-256 (hex) of the PDF copy. */
  checksum: string | null;
  pageCount: number | null;
  error: string | null;
  attempts: number;
  updatedAt: Date;
};

/** What clients learn about a document's PDF copy. */
export type DocumentRenditionState = {
  /** "unavailable": conversion is not configured on this server. */
  status: DocumentRenditionStatus | "unavailable";
  pageCount: number | null;
  error: string | null;
};

export type FolderNodeData = {
  reviewDate: Date | null;
  modifiedBy: string | null;
  modifiedOn: Date | null;
};

export type CreateDocumentRepositoryInput = {
  name: string;
  description?: string;
  privacy: DocumentPrivacy;
  businessUnitId?: string | null;
  owners: string[];
  sharedWith?: string[];
  reviewInterval?: DocumentReviewInterval;
  /** Optional source repository to copy folders from (same org). */
  copyFolderStructureFromId?: string;
};

export type UpdateDocumentRepositoryInput = {
  name?: string;
  description?: string | null;
  privacy?: DocumentPrivacy;
  businessUnitId?: string | null;
  owners?: string[];
  sharedWith?: string[];
  reviewInterval?: DocumentReviewInterval;
};

export type ListDocumentRepositoriesQuery = {
  page: number;
  pageSize: number;
  search?: string;
  privacy?: DocumentPrivacy;
  /** When true, list soft-deleted repositories (recycle bin). */
  deleted?: boolean;
  sort?: "createdOn" | "name" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type PaginatedDocumentRepositories = {
  items: DocumentRepository[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type CreateFolderNodeInput = {
  name: string;
  parentNodeId?: string | null;
  reviewDate?: string | null;
};

export type EnsureFolderNodeInput = {
  name: string;
  parentNodeId?: string | null;
};

export type EnsureFolderNodeResult = {
  node: DocumentTreeNode;
  /** True when a new folder was created; false when an existing sibling was reused. */
  created: boolean;
};

export type CreateFileNodeItemInput = {
  storageInfo: DocumentFileMeta;
  purpose?: DocumentPurpose;
  owners?: string[];
  authorisation?: string[];
  applicableModules?: DocumentApplicableModule[];
  complianceTools?: DocumentComplianceTool[];
  reviewDate?: string | null;
  evidenceType?: DocumentEvidenceType | null;
  changeNote?: string;
};

export type CreateFileNodesInput = {
  parentNodeId?: string | null;
  data: CreateFileNodeItemInput[];
};

export type CreateFileNodesResult = {
  created: DocumentTreeNode[];
  skipped: string[];
};

/** Binned items can be restored for this many days. */
export const BIN_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function binCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - BIN_RETENTION_DAYS * DAY_MS);
}

export function restorableUntil(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + BIN_RETENTION_DAYS * DAY_MS);
}

/** One row of the documents recycle bin (one binning of a document or folder). */
export type BinnedNodeRow = {
  /** Node to pass to restore / permanent delete. */
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  type: DocumentNodeType;
  status: DocumentStatus;
  path: string;
  /** Versions binned together (a document's whole history). */
  versions: number;
  deletedAt: Date;
  deletedBy: string | null;
  deletedByName: string;
  restorableUntil: Date;
};

export type ListRepoNodesQuery = {
  page: number;
  pageSize: number;
  parentNodeId?: string | null;
  search?: string;
  /** When true, list soft-deleted children (repo recycle bin). */
  deleted?: boolean;
  type?: DocumentNodeType;
  status?: DocumentStatus;
  sort?: "createdOn" | "name" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type PaginatedDocumentNodes = {
  items: DocumentTreeNode[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type UpdateFolderNodeInput = {
  name?: string;
  reviewDate?: string | null;
};

export type UpdateDocumentNodeInput = {
  purpose?: DocumentPurpose;
  owners?: string[];
  applicableModules?: DocumentApplicableModule[];
  complianceTools?: DocumentComplianceTool[];
  reviewDate?: string | null;
  /** null clears the classification. */
  evidenceType?: DocumentEvidenceType | null;
};

export type AddVersionInput = {
  parentNodeId?: string | null;
  storageInfo: DocumentFileMeta;
  /** Required: what changed in this version. */
  changeNote: string;
  owners?: string[];
  authorisation?: string[];
};

export type AddRevisionInput = {
  storageInfo: DocumentFileMeta;
};

export type MoveNodeInput = {
  parentNodeId?: string | null;
};

export type ChangeRepositoryInput = {
  repositoryId: string;
  parentNodeId?: string | null;
};

export type CopyFolderStructureInput = {
  sourceRepoId: string;
  /** Cross-org copy (Super Admin only): organisation that owns sourceRepoId. */
  sourceOrgId?: string;
};

export type CrossOrgCopySource = {
  organizationId: string;
  repositories: Array<{ id: string; name: string; reference: string }>;
};

export type DocumentUtilisation = {
  /** Business-unit ids that have at least one repository scoped to them. */
  businessUnitIds: string[];
  /** Whether the organisation has any published documents at all. */
  hasPublishedDocuments: boolean;
};

export type DecideAuthorisationInput = {
  status: "Approved" | "Rejected";
  message?: string;
  /** Asked at publish when the document has no evidence type yet. */
  evidenceType?: DocumentEvidenceType;
};

/** "Documents X of N count as evidence" for the overview card. */
/** A published controlled document whose current version was never approved. */
export type UnapprovedDocumentRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  path: string;
  purpose: DocumentPurpose;
  createdBy: string;
  createdOn: Date;
  /** none = no approver ever; pending = asked, not answered; rejected = approver said no. */
  approval: "none" | "pending" | "rejected";
  /** Who has been asked and not yet answered (approval = "pending"). */
  pendingApproverIds: string[];
  sourceModule: DocumentSourceModule | null;
};

/** Where an uploaded certificate is filed. */
export const CERTIFICATE_CATEGORIES = ["company", "training", "equipment"] as const;
export type CertificateCategory = (typeof CERTIFICATE_CATEGORIES)[number];

/** Module record sourceKey prefix per certificate category. */
export const CERTIFICATE_SOURCE_PREFIXES: Record<CertificateCategory, string> = {
  company: "tender:certificate:",
  training: "training:record:",
  equipment: "inventory:check:",
};

/** One certificate across modules (company, training, equipment). */
export type CertificateDocumentRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  fileName: string;
  category: CertificateCategory;
  sourceModule: DocumentSourceModule | null;
  /** Person, asset or certificate the record is about. */
  sourceLabel: string | null;
  /** Folder path inside the module library, e.g. "Certificates". */
  path: string;
  evidenceType: DocumentEvidenceKind | null;
  /** Expiry / renewal date where the module records one. */
  expires: Date | null;
  createdBy: string;
  createdOn: Date;
};

export type DocumentEvidenceCoverage = {
  /** Published documents users manage (module-registered files excluded). */
  total: number;
  /** Confirmed as a Relyable evidence type. */
  evidence: number;
  /** Confirmed as not evidence. */
  notEvidence: number;
  /** No type yet and no suggestion. */
  unclassified: number;
  /** ALICE suggestion waiting for an admin. */
  suggested: number;
  /** Of those, suggestions of a real evidence type (not "none"). */
  suggestedEvidence: number;
  byType: Partial<Record<DocumentEvidenceKind, number>>;
  /** Caller may confirm suggestions (Super Admin / Head of Service). */
  canConfirm: boolean;
};

export type ListEvidenceSuggestionsQuery = {
  page: number;
  pageSize: number;
  /** "evidence" = a real type suggested; "none" = suggested not evidence. */
  kind?: "evidence" | "none";
};

export type EvidenceSuggestionRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  path: string;
  purpose: DocumentPurpose;
  reviewDate: Date | null;
  suggestion: DocumentEvidenceSuggestion;
};

export type PaginatedEvidenceSuggestions = {
  items: EvidenceSuggestionRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type SuggestEvidenceResult = {
  /** Documents looked at in this run. */
  scanned: number;
  /** Got a suggestion (including "none"). */
  suggested: number;
  /** Unclassified documents still left after this run. */
  remaining: number;
  /** "alice" when the model answered, "rules" when it fell back. */
  source: "alice" | "rules";
};

export type ConfirmEvidenceInput = {
  items: Array<{ nodeId: string; evidenceType: DocumentEvidenceType }>;
};

/** What ALICE sees about one document. Names only; no file contents. */
export type EvidenceCandidate = {
  id: string;
  name: string;
  path: string;
  repositoryName: string;
  purpose: DocumentPurpose;
};

export type EvidenceClassification = {
  id: string;
  type: DocumentEvidenceType;
  confidence: number;
  reason: string;
};

export type DocumentOverviewCounts = {
  total: number;
  byPurpose: Record<DocumentPurpose, number>;
  bySourceModule: Record<DocumentSourceModule, number>;
};

export type RegisterModuleDocumentInput = {
  organizationId: string;
  createdBy: string;
  sourceModule: DocumentSourceModule;
  sourceKey: string;
  name: string;
  storageInfo: DocumentFileMeta;
  purpose?: DocumentPurpose;
  reviewDate?: Date | string | null;
  owners?: string[];
  /** Optional subfolder under the module library (created if missing). */
  folderName?: string | null;
  sourceLabel?: string | null;
  /** What the file proves, when the module knows (e.g. "cert.iso9001"). */
  evidenceType?: string | null;
};

export type RegisterModuleDocumentResult = {
  id: string;
  repositoryId: string;
  created: boolean;
};

export type ListPublishedDocumentsQuery = {
  page: number;
  pageSize: number;
  search?: string;
  purpose?: DocumentPurpose;
  applicableModule?: DocumentApplicableModule;
  complianceTool?: DocumentComplianceTool;
  /** Matches documentData.complianceLinks.toolkitId (e.g. "ISO 9001"). */
  complianceToolkitId?: string;
  /** Optional clause filter within the linked toolkit. */
  clauseId?: string;
  /** Filter to documents registered from an operational module. */
  sourceModule?: DocumentSourceModule;
  sort?: "createdOn" | "name" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type NodePathItem = {
  nodeId: string;
  name: string;
};

export const SIGNATURE_STATUSES = ["Pending", "Reviewed", "Signed"] as const;
export type SignatureStatus = (typeof SIGNATURE_STATUSES)[number];

export type SignatureLocation = {
  /** 1-based page number. */
  page: number;
  /** Relative X (0..1) from the left edge of the page. */
  x: number;
  /** Relative Y (0..1) from the top edge of the page. */
  y: number;
};

export type SignatureSignedCopy = {
  Name: string;
  Key: string;
  key: string;
  Bucket: string;
};

export type DocumentSignature = {
  id: string;
  organizationId: string;
  repositoryId: string;
  documentNodeId: string;
  inviteeType: "user" | "email";
  userId?: string;
  email?: string;
  displayName: string;
  message: string;
  status: SignatureStatus;
  signatureLocations: SignatureLocation[];
  signatureName?: string;
  signatureFont?: string;
  jobTitle?: string;
  organisation?: string;
  signedCopy?: SignatureSignedCopy;
  /** Version (dvID) and stored file key the invitee was asked to sign. */
  documentVersion: number | null;
  documentFileKey: string | null;
  /** Version and file actually signed. */
  signedDocumentVersion?: number | null;
  signedDocumentFileKey?: string | null;
  /** SHA-256 hex of the original bytes signed, and of the stamped copy. */
  documentHash?: string | null;
  /**
   * SHA-256 of the uploaded file. Equals documentHash for PDFs; for Office
   * files the PDF copy was signed, and this ties it back to the original.
   */
  sourceFileHash?: string | null;
  /** True when an Office file was signed as its server-made PDF copy. */
  signedFromPdfCopy?: boolean | null;
  signedCopyHash?: string | null;
  signer?: SignerEvidence | null;
  /** "v4" for records imported without version/hash/evidence. */
  legacySource?: "v4" | null;
  lastOpenedAt: Date | null;
  signedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
};

export type SignerEvidence = {
  method: "account" | "email-link";
  userId: string | null;
  email: string | null;
  name: string;
  ip: string | null;
  userAgent: string | null;
};

/** Request metadata captured with a signature. */
export type SignatureRequestContext = {
  ip?: string | null;
  userAgent?: string | null;
};

export type InviteSignaturesInput = {
  internalUserIds?: string[];
  internalUsers?: Array<{ userId: string; displayName: string; email?: string }>;
  externalEmails?: string[];
  message?: string;
  signatureLocations: SignatureLocation[];
};

export type SignDocumentInput = {
  name: string;
  font?: string;
  jobTitle?: string;
  organisation?: string;
  /** Required for external (token-based) signing. */
  token?: string;
};

export const MAX_REPO_OWNERS = 3;
export const MAX_DOCUMENT_OWNERS = 5;
export const MIN_CHANGE_NOTE_LENGTH = 3;
export const MAX_CHANGE_NOTE_LENGTH = 2000;
export const MAX_FOLDER_DEPTH = 20;
export const MAX_SIBLING_NAMES = 100;
export const MAX_REPO_NAME_LENGTH = 200;
export const MAX_NODE_NAME_LENGTH = 255;
/** Cap for multi-download zip entries (documents after folder expansion). */
export const MAX_DOWNLOAD_ZIP_FILES = 200;
/** Soft total byte cap for multi-download zip payloads. */
export const MAX_DOWNLOAD_ZIP_BYTES = 250 * 1024 * 1024;

/** OnlyOffice DocsAPI config returned by editor-session. */
export type DocumentEditorSession = {
  documentServerUrl: string;
  config: {
    documentType: "word" | "cell" | "slide" | "pdf";
    document: {
      fileType: string;
      key: string;
      title: string;
      url: string;
      /** PDFs: skip checkExtendedPDF when set (OnlyOffice internal probe). */
      isForm?: boolean;
    };
    editorConfig: {
      mode: "edit";
      callbackUrl: string;
      user: { id: string; name: string };
      customization: { forcesave: boolean; autosave: boolean };
    };
    token: string;
  };
};

// ---------------------------------------------------------------------------
// Audit trail (append-only, hash-chained; see lib/audit-chain.ts)
// ---------------------------------------------------------------------------

export const DOCUMENT_AUDIT_EVENT_LABELS = {
  uploaded: "Uploaded",
  published: "Published",
  version_added: "New version",
  revision_added: "Revision",
  authorisation_requested: "Approval requested",
  authoriser_added: "Approver added",
  authoriser_removed: "Approver removed",
  approved: "Approved",
  rejected: "Rejected",
  details_updated: "Details updated",
  reviewed: "Reviewed",
  compliance_linked: "Compliance linked",
  compliance_cleared: "Compliance cleared",
  evidence_type_set: "Evidence type",
  moved: "Moved",
  repository_changed: "Repository changed",
  deleted: "Moved to bin",
  restored: "Restored",
  permanently_deleted: "Permanently deleted",
  shared: "Shared",
  share_link_opened: "Share link opened",
  signature_requested: "Signature requested",
  signature_resent: "Signature request resent",
  signature_cancelled: "Signature request cancelled",
  signature_link_opened: "Signing link opened",
  signed: "Signed",
  fully_signed: "Fully signed",
  pdf_copy_created: "PDF copy created",
  pdf_copy_failed: "PDF copy failed",
  registered: "Registered",
  folder_created: "Folder created",
  folder_updated: "Folder updated",
  imported: "Imported history",
} as const;

export type DocumentAuditEventType = keyof typeof DOCUMENT_AUDIT_EVENT_LABELS;

export type DocumentAuditEventView = {
  id: string;
  seq: number;
  type: string;
  label: string;
  actor: {
    kind: "user" | "external" | "system";
    id: string | null;
    name: string;
    email: string | null;
  };
  summary: string;
  documentNodeId: string;
  occurredAt: Date;
  hash: string;
  prevHash: string;
};

export type DocumentAuditIntegrity =
  | { status: "empty"; checked: 0 }
  | { status: "intact"; checked: number }
  | { status: "broken"; checked: number; brokenAtSeq: number; reason: string };

export type DocumentAuditTrail = {
  chainKey: string;
  /** Newest first. */
  events: DocumentAuditEventView[];
  integrity: DocumentAuditIntegrity;
};
