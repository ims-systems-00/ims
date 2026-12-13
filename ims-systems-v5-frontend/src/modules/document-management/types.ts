/**
 * Document Management frontend types.
 * Spec: docs/module-specifications/document-management.md
 */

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

/** Need an approval of the version before it is published. Mirrors the backend. */
export const APPROVAL_REQUIRED_PURPOSES: readonly DocumentPurpose[] = [
  "Policy",
  "Standard operating procedure",
  "Process",
  "Legal",
];

export function purposeRequiresApproval(
  purpose: DocumentPurpose | null | undefined
): boolean {
  return !!purpose && APPROVAL_REQUIRED_PURPOSES.includes(purpose);
}

export const DOCUMENT_PURPOSE_LABELS: Record<DocumentPurpose, string> = {
  Process: "Processes",
  "Standard operating procedure": "SOPs",
  Policy: "Policies",
  Document: "Documents",
  Legal: "Legal",
  Miscellaneous: "Miscellaneous",
};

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

export const DOCUMENT_APPLICABLE_MODULE_LABELS: Record<
  DocumentApplicableModule,
  string
> = {
  risks: "Risks",
  cips: "OFI",
  audits: "Audits",
  compliancecontrols: "Compliance",
  managementreviews: "Management reviews",
  suppliers: "Suppliers",
  incidents: "Incidents",
  expensereports: "Expense reports",
};

/** Modules that upload evidence/certs mirrored into Document Management. */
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

export const DOCUMENT_SOURCE_MODULE_DESCRIPTIONS: Record<
  DocumentSourceModule,
  string
> = {
  training: "Competency evidence, certificates and session materials",
  inventory: "Calibration and inspection certificates",
  supplier: "ASL insurance, ISO and compliance documents",
  tender: "Bid library certificates and policies",
};

/** Stored on documents when Applicable modules includes Compliance. */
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
export type DocumentComplianceTool =
  (typeof DOCUMENT_COMPLIANCE_TOOLS)[number];

export const DOCUMENT_COMPLIANCE_TOOL_LABELS: Record<
  DocumentComplianceTool,
  string
> = {
  DSPTNHS: "DSPT",
  ISO27001: "ISO 27001 (2013)",
  ISO27001_2022: "ISO 27001 (2022)",
  ISO27001_2022_ANNEX_A: "ISO 27001 (2022 Annex A)",
  ISO27002: "ISO 27002",
  ISO9001: "ISO 9001",
  ISO45001: "ISO 45001",
  ISO20000: "ISO 20000",
  CQC: "CQC",
  BS9997: "BS 9997",
  ISO14001: "ISO 14001",
  CRM: "CRM",
  ISO15686_5: "ISO 15686-5",
  ESG_ENVIRONMENTAL: "ESG — Environmental",
  ESG_GOVERNANCE: "ESG — Governance",
  ESG_SOCIAL: "ESG — Social",
};

/** Map Compliance module toolkit display names → document complianceTools codes. */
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

/**
 * File info the API returns for documents and signed copies. Storage bucket
 * and key are never sent; fetch bytes via lib/document-files (signed URL).
 */
export type DocumentFileInfo = {
  Name: string;
  Size?: number;
  /** Lower-case extension, for preview-kind detection. */
  Extension?: string;
};

/** Upload metadata the client sends when creating documents/versions. */
export type DocumentFileMeta = {
  Name: string;
  Key: string;
  key: string;
  Bucket: string;
  /** Optional byte size from upload (used for repo size sorting). */
  Size?: number;
};

export type AuthorisationEntry = {
  id: string;
  userId: string;
  status: "Pending" | "Approved" | "Rejected";
  handledOn: string | null;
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
  createdBy: string;
  createdOn: string;
  updatedBy: string | null;
  updatedOn: string | null;
  deletedAt: string | null;
  /** Who moved it to the bin. */
  deletedBy?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentTreeNode = {
  id: string;
  organizationId: string;
  repositoryId: string;
  reference: string;
  name: string;
  type: "folder" | "document";
  status: "Pending" | "Published" | "Rejected" | "Archived";
  parentNodeId: string | null;
  documentData: {
    storageInfo: DocumentFileInfo;
    purpose: DocumentPurpose;
    owners: string[];
    applicableModules: DocumentApplicableModule[];
    complianceTools: string[];
    /** Linked compliance clauses (at most one toolkit). */
    complianceLinks?: Array<{ toolkitId: string; clauseIds: string[] }>;
    authorisation: AuthorisationEntry[];
    classification: string;
    dvID: number;
    conformance: number;
    threadId: string;
    reviewDate: string | null;
    /** R8: last "reviewed, no change" outcome. */
    lastReviewedAt?: string | null;
    lastReviewedBy?: string | null;
    sourceModule?: DocumentSourceModule | null;
    sourceKey?: string | null;
    sourceLabel?: string | null;
    /** Relyable evidence this document proves; null/absent = not classified. */
    evidenceType?: DocumentEvidenceType | null;
    evidenceSetBy?: string | null;
    evidenceSetAt?: string | null;
    evidenceSuggestion?: DocumentEvidenceSuggestion | null;
    /** SHA-256 (hex) of this version's file; null until computed. */
    checksum?: string | null;
    /** Why this version exists. */
    changeNote?: string;
    /** Server-made PDF copy of an Office file (viewing + signing). */
    rendition?: {
      status: "pending" | "ready" | "failed" | "not-needed";
      storageInfo?: DocumentFileInfo | null;
      pageCount?: number | null;
      error?: string | null;
    } | null;
  } | null;
  folderData: {
    reviewDate: string | null;
    modifiedBy: string | null;
    modifiedOn: string | null;
  } | null;
  createdBy: string;
  createdOn: string;
  updatedBy: string | null;
  updatedOn: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentOverviewCounts = {
  total: number;
  byPurpose: Record<DocumentPurpose, number>;
  bySourceModule?: Record<DocumentSourceModule, number>;
};

export type PaginatedDocumentRepositories = {
  items: DocumentRepository[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type PaginatedDocumentNodes = {
  items: DocumentTreeNode[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type CreateDocumentRepositoryInput = {
  name: string;
  description?: string;
  privacy: DocumentPrivacy;
  businessUnitId?: string | null;
  owners: string[];
  sharedWith?: string[];
  reviewInterval?: DocumentReviewInterval;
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

export type CreateFileNodesResult = {
  created: DocumentTreeNode[];
  skipped: string[];
};

export type EnsureFolderNodeResult = {
  node: DocumentTreeNode;
  created: boolean;
};

export type ListRepositoriesParams = {
  page?: number;
  pageSize?: number;
  search?: string;
  privacy?: DocumentPrivacy;
  deleted?: boolean;
  sort?: "createdOn" | "name" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type ListRepoNodesParams = {
  page?: number;
  pageSize?: number;
  parentNodeId?: string | null;
  search?: string;
  deleted?: boolean;
  type?: "folder" | "document";
  status?: DocumentTreeNode["status"];
  sort?: "createdOn" | "name" | "updatedAt";
  sortDir?: "asc" | "desc";
};

export type DocumentsTabId = "overview" | "repositories" | "recycle";

export type CrossOrgCopySource = {
  organizationId: string;
  repositories: Array<{ id: string; name: string; reference: string }>;
};

// ---------------------------------------------------------------------------
// Share by email + electronic signatures
// ---------------------------------------------------------------------------

export type ShareDocumentResult = {
  sharedWith: string[];
  expiresAt: string;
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
  signedCopy?: DocumentFileInfo;
  lastOpenedAt: string | null;
  signedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type InviteSignaturesInput = {
  internalUsers?: Array<{
    userId: string;
    displayName: string;
    email?: string;
  }>;
  externalEmails?: string[];
  message?: string;
  signatureLocations: SignatureLocation[];
};

export type SignDocumentInput = {
  name: string;
  font?: string;
  jobTitle?: string;
  organisation?: string;
};

export type PreservedReviewer = {
  inviteeType: "user" | "email";
  userId?: string;
  email?: string;
  displayName: string;
};

export type PublicSignatureContext = {
  signature: DocumentSignature;
  documentName: string;
  repositoryId: string;
};

/** OnlyOffice DocsAPI session from POST …/editor-session */
export type DocumentEditorSession = {
  documentServerUrl: string;
  config: {
    documentType: "word" | "cell" | "slide" | "pdf";
    document: {
      fileType: string;
      key: string;
      title: string;
      url: string;
      /** Set for PDFs so OnlyOffice skips the internal checkExtendedPDF probe. */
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

/**
 * Relyable evidence a controlled document can prove. Mirrors the backend
 * DOCUMENT_EVIDENCE_TYPES. "none" = confirmed not evidence.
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
export type DocumentEvidenceType = DocumentEvidenceKind | "none";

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

/** Groups for the picker, most-asked first. */
export const DOCUMENT_EVIDENCE_GROUPS: Array<{
  label: string;
  types: DocumentEvidenceKind[];
}> = [
  {
    label: "Policies and assessments",
    types: ["policy.hs", "fire.risk.assessment", "supplier.modern-slavery"],
  },
  { label: "Insurance", types: ["fin.insurance.el", "fin.insurance.pl"] },
  {
    label: "Certificates and accreditations",
    types: [
      "cert.iso9001",
      "cert.iso14001",
      "cert.iso45001",
      "cert.ssip",
      "cert.cyberessentials",
      "cert.regulator",
      "food.hygiene",
      "fleet.olicence",
    ],
  },
  {
    label: "Equipment and data",
    types: ["asset.loler", "asset.calibration", "infosec.dpo"],
  },
];

export type DocumentEvidenceSuggestion = {
  type: DocumentEvidenceType;
  confidence: number;
  reason: string;
  source: "alice" | "rules";
  suggestedAt: string;
};

export type DocumentEvidenceCoverage = {
  total: number;
  evidence: number;
  notEvidence: number;
  unclassified: number;
  suggested: number;
  suggestedEvidence: number;
  byType: Partial<Record<DocumentEvidenceKind, number>>;
  canConfirm: boolean;
};

export type EvidenceSuggestionRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  path: string;
  purpose: DocumentPurpose;
  reviewDate: string | null;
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
  scanned: number;
  suggested: number;
  remaining: number;
  source: "alice" | "rules";
};

/** Binned items can be restored for this many days. */
export const BIN_RETENTION_DAYS = 30;

/** One binned document or folder (all its versions binned together). */
export type BinnedNodeRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  type: DocumentTreeNode["type"];
  status: DocumentTreeNode["status"];
  path: string;
  versions: number;
  deletedAt: string;
  deletedBy: string | null;
  deletedByName: string;
  restorableUntil: string;
};

export type UnapprovedDocumentRow = {
  id: string;
  repositoryId: string;
  repositoryName: string;
  reference: string;
  name: string;
  path: string;
  purpose: DocumentPurpose;
  createdBy: string;
  createdOn: string;
  approval: "none" | "pending" | "rejected";
  /** Who has been asked and not yet answered. */
  pendingApproverIds?: string[];
  sourceModule: DocumentSourceModule | null;
};

/** Where an uploaded certificate is filed. */
export type CertificateCategory = "company" | "training" | "equipment";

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
  sourceLabel: string | null;
  path: string;
  evidenceType: DocumentEvidenceType | null;
  expires: string | null;
  createdBy: string;
  createdOn: string;
};
