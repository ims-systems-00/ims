/**
 * Document Management application service.
 * Spec: docs/module-specifications/document-management.md
 *
 * Foundation: repositories, folders/documents, versions, authorisation,
 * recycle bin, overview, published picker. Signatures / share email / cron later.
 */

import { createHash, randomUUID } from "node:crypto";
import type { ByteRange, OpenedObject } from "../../files/byte-range";
import { isPublicEmailHref } from "../../../config";
import {
  DEFAULT_IMS_EMAIL_BRANDING,
  renderEmail,
  type EmailBranding,
} from "../../../infrastructure/email/templates";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import {
  NoOpDocumentComplianceLinkAdapter,
  NoOpDocumentEvidenceClassifierAdapter,
  NoOpDocumentMembershipAdapter,
  NoOpDocumentUsersAdapter,
  type DocumentActivityPort,
  type DocumentComplianceLinkPort,
  type DocumentEmailPort,
  type DocumentEvidenceClassifierPort,
  type DocumentFilesPort,
  type DocumentMembershipPort,
  type DocumentNotificationPort,
  type DocumentUsersPort,
} from "../ports";
import {
  createDocumentAccessTokenStore,
  generateAccessToken,
  type DocumentAccessTokenStore,
} from "../repositories/document-access-token.repository";
import {
  createDocumentSignatureStore,
  type DocumentSignatureStore,
} from "../repositories/document-signature.repository";
import { stampSignaturePdf } from "./document-signature-stamp";
import { PDFDocument } from "pdf-lib";
import {
  ConversionError,
  conversionKey,
  convertToPdf,
  pdfCopyName,
  renditionKindFor,
} from "../lib/onlyoffice-convert";
import {
  createDocumentAuditStore,
  type DocumentAuditStore,
} from "../repositories/document-audit.repository";
import { verifyAuditChain, type AuditActor } from "../lib/audit-chain";
import type { Logger } from "../../../infrastructure/logging/logger";
import type { DocumentRepositoryStore } from "../repositories/document-repository.repository";
import type { DocumentTreeStore } from "../repositories/document-tree.repository";
import { ensureStorageFileName } from "../lib/module-file-id";
import { normalizeFileMeta } from "../schemas";
import {
  ONLYOFFICE_SAVE_STATUSES,
  isOnlyOfficeEditableFileName,
  resolveOnlyOfficeFileInfo,
  rewriteUrlForOnlyOfficeFetch,
  signEditorSessionToken,
  signOnlyOfficePayload,
  verifyEditorSessionToken,
  type OnlyOfficeCallbackBody,
  type OnlyOfficeRuntimeConfig,
} from "../lib/onlyoffice";
import { buildZipStore } from "../lib/zip-store";
import { classifyByRules } from "../lib/evidence-classify";

/** Rule confidence at or above which a published document counts at once (L29). */
const AUTO_EVIDENCE_CONFIDENCE = 0.7;
import {
  DOCUMENT_MANAGEMENT_RESOURCE,
  MAX_CHANGE_NOTE_LENGTH,
  MAX_DOCUMENT_OWNERS,
  MAX_DOWNLOAD_ZIP_BYTES,
  MIN_CHANGE_NOTE_LENGTH,
  MAX_DOWNLOAD_ZIP_FILES,
  MAX_FOLDER_DEPTH,
  BIN_RETENTION_DAYS,
  binCutoff,
  restorableUntil,
  type BinnedNodeRow,
  MAX_REPO_OWNERS,
  MAX_SIBLING_NAMES,
  type AddRevisionInput,
  type AddVersionInput,
  type ChangeRepositoryInput,
  type CopyFolderStructureInput,
  type CreateDocumentRepositoryInput,
  type CrossOrgCopySource,
  type DocumentUtilisation,
  type CreateFileNodesInput,
  type CreateFileNodesResult,
  type CreateFolderNodeInput,
  type EnsureFolderNodeInput,
  type EnsureFolderNodeResult,
  type DecideAuthorisationInput,
  type DocumentEditorSession,
  type DocumentFileMeta,
  type ConfirmEvidenceInput,
  type DocumentEvidenceCoverage,
  type DocumentEvidenceSuggestion,
  type DocumentEvidenceType,
  type EvidenceCandidate,
  type EvidenceClassification,
  type EvidenceSuggestionRow,
  type ListEvidenceSuggestionsQuery,
  type PaginatedEvidenceSuggestions,
  type SuggestEvidenceResult,
  type UnapprovedDocumentRow,
  type CertificateCategory,
  type CertificateDocumentRow,
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_SOURCE_PREFIXES,
  isDocumentEvidenceKind,
  DOCUMENT_EVIDENCE_LABELS,
  DOCUMENT_PURPOSE_APPROVAL_MESSAGE,
  isVersionApproved,
  purposeRequiresApproval,
  DOCUMENT_SOURCE_MODULE_LABELS,
  DOCUMENT_SOURCE_MODULE_REPO_NAMES,
  type DocumentOverviewCounts,
  type DocumentSignature,
  type DocumentSourceModule,
  type InviteSignaturesInput,
  type SignDocumentInput,
  type SignatureRequestContext,
  type SignerEvidence,
  DOCUMENT_AUDIT_EVENT_LABELS,
  type DocumentAuditEventType,
  type DocumentAuditTrail,
  type DocumentRepository,
  type DocumentRenditionState,
  type DocumentTreeNode,
  type ListDocumentRepositoriesQuery,
  type ListPublishedDocumentsQuery,
  type ListRepoNodesQuery,
  type MoveNodeInput,
  type NodePathItem,
  type PaginatedDocumentNodes,
  type PaginatedDocumentRepositories,
  type RegisterModuleDocumentInput,
  type RegisterModuleDocumentResult,
  type UpdateDocumentNodeInput,
  type UpdateDocumentRepositoryInput,
  type UpdateFolderNodeInput,
} from "../types";

function requireOrgIdentity(identity: SecurityIdentity | null | undefined): {
  identity: SecurityIdentity;
  organizationId: string;
  subjectId: string;
} {
  if (!identity?.subjectId) throw new UnauthorizedError();
  if (!identity.organizationId) {
    throw new ForbiddenError("Organisation context is required");
  }
  return {
    identity,
    organizationId: identity.organizationId,
    subjectId: identity.subjectId,
  };
}

function nextReference(prefix: "REP" | "DOC"): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

function parseOptionalDate(
  value: string | Date | null | undefined
): Date | null {
  if (value === undefined) return null;
  if (value === null || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new ValidationAppError("Invalid review date");
    }
    return value;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationAppError("Invalid review date");
  }
  return date;
}

function sanitizeDocumentName(name: string): string {
  const trimmed = name.replace(/[/\\]/g, "-").trim();
  return trimmed.slice(0, 200) || "Untitled document";
}

/**
 * A file the API may stream to the caller after an access check. `open`
 * reads it from storage; `etag` lets the browser revalidate cheaply.
 */
export type StreamableFile = {
  fileName: string;
  etag: string;
  open: (range?: ByteRange) => Promise<OpenedObject>;
};

/** Browser file URLs are minted per request, so keep them short-lived. */
const BROWSER_FILE_URL_TTL_SECONDS = 300;

export type SignedFileUrl = {
  url: string;
  fileName: string;
  expiresInSeconds: number;
};

function uniqueIds(ids: string[], max: number): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))].slice(0, max);
}

/** One PDF-copy job: convert the node's file while it is still `sourceFileKey`. */
export type DocumentRenditionJob = {
  organizationId: string;
  nodeId: string;
  sourceFileKey: string;
};

/** Runs PDF-copy jobs (BullMQ worker, or inline when there is no queue). */
export type DocumentRenditionScheduler = {
  schedule(job: DocumentRenditionJob): Promise<void>;
};

/** A pending copy older than this is assumed lost and is queued again. */
const RENDITION_STALE_MS = 10 * 60 * 1000;
const INLINE_RENDITION_ATTEMPTS = 3;

/** Audit events after which ALICE must re-read a document. */
const KNOWLEDGE_EVENTS: ReadonlySet<string> = new Set([
  "uploaded",
  "version_added",
  "revision_added",
  "published",
  "approved",
  "rejected",
  "deleted",
  "restored",
  "permanently_deleted",
  "details_updated",
  "moved",
  "repository_changed",
  "reviewed",
]);

export type DocumentManagementServiceDeps = {
  repositories: DocumentRepositoryStore;
  trees: DocumentTreeStore;
  authorizer: Authorizer;
  files: DocumentFilesPort;
  activities: DocumentActivityPort;
  notifications: DocumentNotificationPort;
  email?: DocumentEmailPort;
  memberships?: DocumentMembershipPort;
  users?: DocumentUsersPort;
  accessTokens?: DocumentAccessTokenStore;
  signatures?: DocumentSignatureStore;
  complianceLinks?: DocumentComplianceLinkPort;
  /** Base URL used in emailed links, e.g. https://app.example.com */
  accessLinkBaseUrl?: string;
  /** Resolves org logo/theme for transactional document emails. */
  resolveEmailBranding?: (organizationId: string) => Promise<EmailBranding>;
  /** OnlyOffice Document Server (in-preview Office edit). */
  onlyOffice?: OnlyOfficeRuntimeConfig;
  /** ALICE: proposes evidence types for existing documents. */
  evidenceClassifier?: DocumentEvidenceClassifierPort;
  /** Append-only, hash-chained audit trail. */
  audit?: DocumentAuditStore;
  /** Queue for PDF copies of Office files; inline with retries by default. */
  renditionScheduler?: DocumentRenditionScheduler;
  /** PDF converter override (tests); defaults to OnlyOffice ConvertService. */
  convertToPdf?: (input: {
    sourceUrl: string;
    fileName: string;
    key: string;
  }) => Promise<Buffer>;
  /**
   * ALICE document knowledge: told when a document's file, status or
   * placement changes so ALICE re-reads it (fire-and-forget).
   */
  knowledgeIndex?: { documentChanged(organizationId: string, nodeId: string): void };
  logger?: Logger;
};

/** Roles that may confirm ALICE's evidence suggestions. */
const EVIDENCE_CONFIRM_ROLES = new Set(["Super Admin", "Head of Service"]);

export type DocumentManagementService = ReturnType<
  typeof createDocumentManagementService
>;

export type DocumentManagementApplicationPort = {
  getPublishedDocument(
    organizationId: string,
    id: string
  ): Promise<DocumentTreeNode | null>;
  listPublished(
    organizationId: string,
    query: ListPublishedDocumentsQuery
  ): Promise<PaginatedDocumentNodes>;
  getDocumentUtilisation(
    organizationId: string
  ): Promise<DocumentUtilisation>;
  registerModuleDocument(
    input: RegisterModuleDocumentInput
  ): Promise<RegisterModuleDocumentResult>;
};

/** Lower-case extension without the dot, or "" when there is none. */
export function fileExtension(name: string | null | undefined): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec((name ?? "").trim());
  return match ? match[1]!.toLowerCase() : "";
}

export function createDocumentManagementService(
  deps: DocumentManagementServiceDeps
) {
  const { repositories, trees, authorizer, files, activities, notifications } =
    deps;
  const memberships = deps.memberships ?? new NoOpDocumentMembershipAdapter();
  const users = deps.users ?? new NoOpDocumentUsersAdapter();
  const accessTokens =
    deps.accessTokens ?? createDocumentAccessTokenStore();
  const signatures = deps.signatures ?? createDocumentSignatureStore();
  const audit = deps.audit ?? createDocumentAuditStore();
  const complianceLinks =
    deps.complianceLinks ?? new NoOpDocumentComplianceLinkAdapter();
  const evidenceClassifier =
    deps.evidenceClassifier ?? new NoOpDocumentEvidenceClassifierAdapter();
  const accessLinkBaseUrl = (deps.accessLinkBaseUrl ?? "").replace(/\/+$/, "");
  const onlyOffice: OnlyOfficeRuntimeConfig = deps.onlyOffice ?? {
    enabled: false,
    publicUrl: "",
    jwtSecret: "",
    callbackBaseUrl: "",
  };
  // The API's own route to Document Server: the browser-facing URL is often
  // a same-origin path (/onlyoffice) the API cannot call.
  const conversionServerUrl =
    onlyOffice.internalUrl?.trim() ||
    (/^https?:\/\//i.test(onlyOffice.publicUrl) ? onlyOffice.publicUrl : "");
  const convertPdf =
    deps.convertToPdf ??
    (onlyOffice.enabled && conversionServerUrl
      ? (input: { sourceUrl: string; fileName: string; key: string }) =>
          convertToPdf({
            ...input,
            serverUrl: conversionServerUrl,
            jwtSecret: onlyOffice.jwtSecret,
          })
      : null);
  const renditionScheduler: DocumentRenditionScheduler =
    deps.renditionScheduler ?? {
      async schedule(job) {
        setImmediate(() => void runRenditionInline(job));
      },
    };

  async function runRenditionInline(job: DocumentRenditionJob): Promise<void> {
    for (let attempt = 1; attempt <= INLINE_RENDITION_ATTEMPTS; attempt += 1) {
      try {
        await processRendition(job, {
          finalAttempt: attempt === INLINE_RENDITION_ATTEMPTS,
        });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 2000 * 2 ** (attempt - 1)));
      }
    }
  }

  async function ensureModuleLibrary(
    organizationId: string,
    sourceModule: DocumentSourceModule,
    createdBy: string
  ): Promise<DocumentRepository> {
    const existing = await repositories.findBySystemKey(
      organizationId,
      sourceModule
    );
    if (existing) return existing;

    const label = DOCUMENT_SOURCE_MODULE_LABELS[sourceModule];
    try {
      return await repositories.create(organizationId, {
        reference: nextReference("REP"),
        name: DOCUMENT_SOURCE_MODULE_REPO_NAMES[sourceModule],
        description: `Auto-managed library for ${label} module uploads (evidence, certificates, and related files).`,
        privacy: "Organisational",
        businessUnitId: null,
        owners: uniqueIds([createdBy], MAX_REPO_OWNERS),
        sharedWith: [],
        reviewInterval: "Yearly",
        systemKey: sourceModule,
        createdBy,
        createdOn: new Date(),
      });
    } catch (error) {
      // Race: another request created the system repo first.
      const raced = await repositories.findBySystemKey(
        organizationId,
        sourceModule
      );
      if (raced) return raced;
      throw error;
    }
  }

  async function ensureLibraryFolder(
    organizationId: string,
    repositoryId: string,
    folderName: string,
    createdBy: string
  ): Promise<string> {
    const name = sanitizeDocumentName(folderName);
    const existing = await trees.findActiveByName(
      organizationId,
      repositoryId,
      null,
      name,
      { type: "folder" }
    );
    if (existing) return existing.id;

    const created = await trees.createFolder(organizationId, {
      reference: nextReference("DOC"),
      repositoryId,
      name,
      parentNodeId: null,
      reviewDate: null,
      createdBy,
      createdOn: new Date(),
    });
    return created.id;
  }

  async function registerModuleDocument(
    input: RegisterModuleDocumentInput
  ): Promise<RegisterModuleDocumentResult> {
    const organizationId = input.organizationId.trim();
    const createdBy = input.createdBy.trim() || "system";
    const sourceKey = input.sourceKey.trim();
    if (!organizationId) {
      throw new ValidationAppError("organizationId is required");
    }
    if (!sourceKey) {
      throw new ValidationAppError("sourceKey is required");
    }

    const storageInfo = normalizeFileMeta(
      ensureStorageFileName(input.storageInfo) ?? input.storageInfo
    );
    const evidenceType = isDocumentEvidenceKind(input.evidenceType)
      ? input.evidenceType
      : null;

    const existing = await trees.findBySourceKey(organizationId, sourceKey);
    if (existing) {
      // Repair docs registered earlier with a display label as storageInfo.Name
      // (e.g. "Acme — ISO certificate") which breaks PDF preview.
      const current = existing.documentData?.storageInfo;
      if (
        current &&
        (current.Name !== storageInfo.Name ||
          current.Key !== storageInfo.Key ||
          current.Bucket !== storageInfo.Bucket)
      ) {
        const repaired = ensureStorageFileName({
          ...current,
          // Prefer the freshly decoded object name when the stored Name
          // looks like a display label.
          Name: storageInfo.Name || current.Name,
          Key: current.Key || storageInfo.Key,
          key: current.key || storageInfo.key,
          Bucket: current.Bucket || storageInfo.Bucket,
        });
        if (repaired && repaired.Name !== current.Name) {
          await trees.updateOne(organizationId, existing.id, {
            "documentData.storageInfo": repaired,
            updatedBy: createdBy,
            updatedOn: new Date(),
          });
        }
      }
      // The module now knows what it proves (e.g. a tender certificate's
      // type): record it once; never overwrite a person's classification.
      if (evidenceType && !existing.documentData?.evidenceType) {
        await trees.updateOne(organizationId, existing.id, {
          ...evidenceSet(evidenceType, createdBy),
          updatedBy: createdBy,
          updatedOn: new Date(),
        });
      }
      return {
        id: existing.id,
        repositoryId: existing.repositoryId,
        created: false,
      };
    }

    const repo = await ensureModuleLibrary(
      organizationId,
      input.sourceModule,
      createdBy
    );

    const folderName = input.folderName?.trim() || null;
    const parentNodeId = folderName
      ? await ensureLibraryFolder(
          organizationId,
          repo.id,
          folderName,
          createdBy
        )
      : null;
    const name = sanitizeDocumentName(input.name || storageInfo.Name);
    const collision = await trees.findActiveByName(
      organizationId,
      repo.id,
      parentNodeId,
      name,
      { status: ["Published", "Pending", "Rejected"] }
    );
    const finalName = collision
      ? sanitizeDocumentName(`${name} (${sourceKey.slice(-8)})`)
      : name;

    const threadId = randomUUID();
    const purpose = input.purpose ?? "Document";
    const owners = uniqueIds(
      [createdBy, ...(input.owners ?? [])],
      MAX_DOCUMENT_OWNERS
    );
    // A policy filed from a module still needs approving before it is
    // published: it waits for the person who uploaded it (or an owner). With
    // no person to ask it stays Pending until someone adds an approver.
    const needsApproval = purposeRequiresApproval(purpose);
    const approverId = needsApproval
      ? owners.find((id) => id && id !== "system") ?? null
      : null;
    const status = needsApproval ? "Pending" : "Published";
    const node = await trees.createDocument(organizationId, {
      reference: nextReference("DOC"),
      repositoryId: repo.id,
      name: finalName,
      parentNodeId,
      status,
      documentData: {
        storageInfo,
        purpose,
        owners,
        applicableModules: [],
        complianceTools: [],
        complianceLinks: [],
        authorisation: approverId
          ? [
              {
                userId: approverId,
                status: "Pending" as const,
                handledOn: null,
                message: "",
              },
            ]
          : [],
        classification: "",
        dvID: status === "Published" ? 1 : 0,
        conformance: -1,
        threadId,
        reviewDate: parseOptionalDate(input.reviewDate),
        sourceModule: input.sourceModule,
        sourceKey,
        sourceLabel: input.sourceLabel?.trim() || null,
      },
      createdBy,
      createdOn: new Date(),
    });
    if (evidenceType) {
      await trees.updateOne(organizationId, node.id, evidenceSet(evidenceType, createdBy));
    }

    {
      const who = await userActor(createdBy);
      await logEvent(
        organizationId,
        node,
        "registered",
        who,
        `${who.name} registered ${node.name} from ${DOCUMENT_SOURCE_MODULE_LABELS[input.sourceModule]}${status === "Published" ? " and it was published as version 1" : ", pending approval"}.`,
        { sourceModule: input.sourceModule, status }
      );
    }
    if (approverId) {
      await notifyAuthorisationRequested({
        organizationId,
        createdBy,
        authoriserIds: [approverId],
        documentName: node.name,
        reference: node.reference,
        repositoryId: repo.id,
        nodeId: node.id,
      });
    }

    return {
      id: node.id,
      repositoryId: repo.id,
      created: true,
    };
  }

  async function brandingFor(
    organizationId: string
  ): Promise<EmailBranding> {
    if (!deps.resolveEmailBranding) return DEFAULT_IMS_EMAIL_BRANDING;
    try {
      return await deps.resolveEmailBranding(organizationId);
    } catch {
      return DEFAULT_IMS_EMAIL_BRANDING;
    }
  }

  async function assertAllowed(
    identity: SecurityIdentity,
    action: "read" | "create" | "update" | "delete"
  ): Promise<void> {
    const allowed = await authorizer.allow({
      identity,
      action,
      resourceType: DOCUMENT_MANAGEMENT_RESOURCE,
      organizationId: identity.organizationId,
    });
    if (!allowed) {
      throw new ForbiddenError(
        "User does not have permission to access Document Management"
      );
    }
  }

  async function requireRepository(
    organizationId: string,
    id: string,
    options?: { includeDeleted?: boolean }
  ): Promise<DocumentRepository> {
    const repo = await repositories.findById(organizationId, id, options);
    if (!repo) throw new NotFoundError("Document repository not found");
    return repo;
  }

  async function requireNode(
    organizationId: string,
    id: string,
    options?: { includeDeleted?: boolean }
  ): Promise<DocumentTreeNode> {
    const node = await trees.findById(organizationId, id, options);
    if (!node) throw new NotFoundError("Document node not found");
    return node;
  }

  async function assertFolderDepth(
    organizationId: string,
    parentNodeId: string | null
  ): Promise<void> {
    if (!parentNodeId) return;
    const path = await trees.buildPath(organizationId, parentNodeId);
    if (path.length >= MAX_FOLDER_DEPTH) {
      throw new ValidationAppError(
        `Maximum folder depth of ${MAX_FOLDER_DEPTH} exceeded`
      );
    }
  }

  async function assertSiblingCapacity(
    organizationId: string,
    repositoryId: string,
    parentNodeId: string | null,
    name: string
  ): Promise<void> {
    const existing = await trees.findActiveByName(
      organizationId,
      repositoryId,
      parentNodeId,
      name
    );
    if (existing) {
      throw new ConflictError(
        `A folder or document named "${name}" already exists at this location`
      );
    }
    const count = await trees.countSiblingNames(
      organizationId,
      repositoryId,
      parentNodeId
    );
    if (count >= MAX_SIBLING_NAMES) {
      throw new ValidationAppError(
        `A folder may have at most ${MAX_SIBLING_NAMES} distinct sibling names`
      );
    }
  }

  async function recordActivity(
    organizationId: string,
    moduleId: string,
    value: string,
    createdBy: string,
    threadId?: string
  ): Promise<void> {
    try {
      await activities.record({
        organizationId,
        moduleId,
        value,
        createdBy,
        threadId,
      });
    } catch {
      // Non-fatal — document mutation already succeeded.
    }
  }

  const SYSTEM_ACTOR: AuditActor = {
    kind: "system",
    id: null,
    name: "iMS OS",
    email: null,
  };

  /** Resolve a user id to a named audit actor (never "Unknown"). */
  async function userActor(
    userId: string | null | undefined,
    fallbackEmail?: string | null
  ): Promise<AuditActor> {
    if (!userId || userId === "system") return SYSTEM_ACTOR;
    try {
      const [summary] = await users.findIdentitySummariesByIds([userId]);
      if (summary) {
        return {
          kind: "user",
          id: userId,
          name: summary.name?.trim() || summary.email || fallbackEmail || `User ${userId.slice(-6)}`,
          email: summary.email || fallbackEmail || null,
        };
      }
    } catch {
      // Fall through to the id-based name.
    }
    return {
      kind: "user",
      id: userId,
      name: fallbackEmail || `User ${userId.slice(-6)}`,
      email: fallbackEmail ?? null,
    };
  }

  /** Versions of one document share a chain (threadId); folders use their id. */
  function auditChainKey(
    node: Pick<DocumentTreeNode, "id" | "type" | "documentData">
  ): string {
    return node.type === "document" && node.documentData?.threadId
      ? node.documentData.threadId
      : node.id;
  }

  /**
   * Record one audit event (hash-chained, append-only) and mirror the same
   * sentence to the activity timeline.
   */
  async function logEvent(
    organizationId: string,
    node: Pick<DocumentTreeNode, "id" | "type" | "documentData" | "createdBy">,
    type: DocumentAuditEventType,
    actor: AuditActor,
    summary: string,
    data?: Record<string, unknown>
  ): Promise<void> {
    try {
      await audit.append({
        organizationId,
        chainKey: auditChainKey(node),
        documentNodeId: node.id,
        type,
        actor,
        summary,
        data,
      });
    } catch (error) {
      deps.logger?.error(
        { err: error, organizationId, nodeId: node.id, type },
        "Failed to append document audit event"
      );
    }
    await recordActivity(
      organizationId,
      node.id,
      summary,
      actor.id ?? node.createdBy,
      node.documentData?.threadId || undefined
    );
    if (node.type === "document" && KNOWLEDGE_EVENTS.has(type)) {
      try {
        deps.knowledgeIndex?.documentChanged(organizationId, node.id);
      } catch {
        // Never let ALICE indexing break a document action.
      }
    }
  }

  /** Access check shared by the file URL and streaming endpoints. */
  async function requireNodeFile(
    identity: SecurityIdentity | null | undefined,
    repositoryId: string,
    nodeId: string
  ): Promise<{ node: DocumentTreeNode; storageInfo: DocumentFileMeta }> {
    const { identity: actor, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(actor, "read");
    await requireRepository(organizationId, repositoryId, {
      includeDeleted: true,
    });
    // Binned documents stay previewable from the recycle bin.
    const node = await requireNode(organizationId, nodeId, {
      includeDeleted: true,
    });
    if (node.repositoryId !== repositoryId || node.type !== "document") {
      throw new NotFoundError("Document node not found");
    }
    const storageInfo = node.documentData?.storageInfo;
    if (!storageInfo || !(storageInfo.Key || storageInfo.key)) {
      throw new NotFoundError("This document has no stored file");
    }
    return { node, storageInfo };
  }

  async function requireSignedCopy(
    identity: SecurityIdentity | null | undefined,
    repositoryId: string,
    nodeId: string,
    signatureId: string
  ): Promise<DocumentSignature> {
    const { identity: actor, organizationId } = requireOrgIdentity(identity);
    await assertAllowed(actor, "read");
    const record = await signatures.findById(organizationId, signatureId);
    if (
      !record ||
      record.documentNodeId !== nodeId ||
      record.repositoryId !== repositoryId
    ) {
      throw new NotFoundError("Signature request not found");
    }
    if (!record.signedCopy || !(record.signedCopy.Key || record.signedCopy.key)) {
      throw new NotFoundError("This request has no signed copy yet");
    }
    return record;
  }

  /**
   * ETag: the file's SHA-256 when known, else a hash of its storage key
   * (keys are unique per upload, so a replaced file gets a new tag).
   */
  function streamable(
    meta: DocumentFileMeta,
    checksum: string | null
  ): StreamableFile {
    const tag = checksum
      ? `sha256-${checksum}`
      : `key-${sha256Hex(Buffer.from(`${meta.Bucket}/${meta.Key || meta.key}`)).slice(0, 32)}`;
    return {
      fileName: meta.Name,
      etag: `"${tag}"`,
      open: (range) => files.openStoredFile(meta, range),
    };
  }

  async function signFileUrl(
    meta: DocumentFileMeta,
    disposition: "inline" | "attachment"
  ): Promise<SignedFileUrl> {
    const url = await files.createViewUrl(meta, {
      disposition,
      expiresInSeconds: BROWSER_FILE_URL_TTL_SECONDS,
    });
    return {
      url,
      fileName: meta.Name,
      expiresInSeconds: BROWSER_FILE_URL_TTL_SECONDS,
    };
  }

  async function notifyUsers(
    organizationId: string,
    createdBy: string,
    recipientIds: string[],
    title: string,
    message: string,
    referenceModuleId?: string,
    href?: string,
    /** Also notify the actor (an approval request is a task, even to self). */
    includeActor = false
  ): Promise<void> {
    const recipients = [...new Set(recipientIds)]
      .filter((id) => id && (includeActor || id !== createdBy))
      .map((recipientUserId) => ({
        recipientUserId,
        title,
        message,
        referenceModuleId,
        ...(href ? { href } : {}),
      }));
    if (recipients.length === 0) return;
    try {
      await notifications.notify({
        organizationId,
        createdBy,
        recipients,
      });
    } catch {
      // Non-fatal.
    }
  }

  /**
   * Tell each authoriser they have been asked to approve a document: an
   * in-app notification that opens the document page (where Approve /
   * Reject live), plus an email with the same link.
   */
  async function notifyAuthorisationRequested(input: {
    organizationId: string;
    createdBy: string;
    authoriserIds: string[];
    documentName: string;
    reference: string;
    repositoryId: string;
    nodeId: string;
    /** Already published: the approval is retrospective. */
    retrospective?: boolean;
  }): Promise<void> {
    // The requester may name themselves as approver: they still get the task.
    const authoriserIds = [...new Set(input.authoriserIds)].filter(Boolean);
    if (authoriserIds.length === 0) return;

    const path = `/documents/repositories/${input.repositoryId}/nodes/${input.nodeId}?action=approve`;
    await notifyUsers(
      input.organizationId,
      input.createdBy,
      authoriserIds,
      "Document authorisation requested",
      input.retrospective
        ? `Please approve "${input.documentName}" (${input.reference}). It is already published without approval.`
        : `Please authorise "${input.documentName}" (${input.reference}).`,
      input.nodeId,
      path,
      true
    );

    if (!deps.email) return;
    try {
      const summaries = await users.findIdentitySummariesByIds(authoriserIds);
      const to = [
        ...new Set(
          summaries
            .map((summary) => summary.email?.trim().toLowerCase())
            .filter((email): email is string => Boolean(email))
        ),
      ];
      if (to.length === 0) return;
      const viewUrl = accessLinkBaseUrl
        ? `${accessLinkBaseUrl}${path}`
        : undefined;
      const rendered = renderEmail(
        "document-authorisation-requested",
        {
          documentName: input.documentName,
          reference: input.reference,
          retrospective: Boolean(input.retrospective),
          ...(viewUrl ? { viewUrl } : {}),
        },
        { branding: await brandingFor(input.organizationId) }
      );
      // One message per approver: never expose colleagues' addresses.
      for (const email of to) {
        await deps.email.sendDocumentEmail({
          to: [email],
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          organizationId: input.organizationId,
        });
      }
    } catch {
      // Non-fatal: the in-app notification is already sent.
    }
  }

  async function assertSuperAdmin(
    subjectId: string,
    organizationId: string
  ): Promise<void> {
    const role = await memberships.getRole(subjectId, organizationId);
    if (role !== "Super Admin") {
      throw new ForbiddenError(
        "Cross-organisation folder copy requires Super Admin membership in both organisations"
      );
    }
  }

  async function copyFoldersRecursive(
    sourceOrganizationId: string,
    targetOrganizationId: string,
    sourceRepoId: string,
    targetRepoId: string,
    subjectId: string,
    sourceParentId: string | null,
    targetParentId: string | null
  ): Promise<void> {
    const children = await trees.listChildren(
      sourceOrganizationId,
      sourceRepoId,
      {
        page: 1,
        pageSize: 200,
        parentNodeId: sourceParentId,
        type: "folder",
        sort: "name",
        sortDir: "asc",
      }
    );

    for (const folder of children.items) {
      const created = await trees.createFolder(targetOrganizationId, {
        reference: nextReference("DOC"),
        repositoryId: targetRepoId,
        name: folder.name,
        parentNodeId: targetParentId,
        reviewDate: folder.folderData?.reviewDate ?? null,
        createdBy: subjectId,
        createdOn: new Date(),
      });
      await copyFoldersRecursive(
        sourceOrganizationId,
        targetOrganizationId,
        sourceRepoId,
        targetRepoId,
        subjectId,
        folder.id,
        created.id
      );
    }
  }

  /**
   * SHA-256 of a stored file; null when storage cannot be read. R10: one
   * retry, because a read straight after upload can fail transiently and the
   * version then showed "SHA-256 Not recorded" for good.
   */
  async function checksumOf(meta: DocumentFileMeta): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return sha256Hex(await files.readStoredFile(meta));
      } catch (error) {
        if (attempt === 1) {
          console.warn(
            `[documents] could not read ${meta.Key || meta.key || meta.Name} to record its SHA-256:`,
            error instanceof Error ? error.message : error
          );
        } else {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
    }
    return null;
  }

  /** A version's checksum, computing and saving it if it was never stored. */
  async function ensureChecksum(
    organizationId: string,
    node: DocumentTreeNode
  ): Promise<string | null> {
    const data = node.documentData;
    if (!data) return null;
    if (data.checksum) return data.checksum;
    const checksum = await checksumOf(data.storageInfo);
    if (checksum) {
      try {
        await trees.updateOne(organizationId, node.id, {
          "documentData.checksum": checksum,
        });
      } catch {
        // Only a cache: the next read computes it again.
      }
    }
    return checksum;
  }

  // -------------------------------------------------------------------------
  // PDF copies of Office files (viewing + signing)
  // -------------------------------------------------------------------------

  function renditionKindOf(node: DocumentTreeNode) {
    return renditionKindFor(node.documentData?.storageInfo.Name || node.name);
  }

  /** The node's PDF copy when it was made from the file the node holds now. */
  function currentRendition(node: DocumentTreeNode) {
    const rendition = node.documentData?.rendition ?? null;
    return rendition && rendition.sourceFileKey === storedFileKey(node)
      ? rendition
      : null;
  }

  function renditionStateOf(node: DocumentTreeNode): DocumentRenditionState {
    if (renditionKindOf(node) !== "convert") {
      return { status: "not-needed", pageCount: null, error: null };
    }
    const rendition = currentRendition(node);
    if (rendition) {
      return {
        status: rendition.status,
        pageCount: rendition.pageCount,
        error: rendition.status === "failed" ? rendition.error : null,
      };
    }
    return {
      status: convertPdf ? "pending" : "unavailable",
      pageCount: null,
      error: null,
    };
  }

  /**
   * Queue a PDF copy of an Office document unless a current one exists or
   * is already being made. Never throws: the upload itself succeeded.
   */
  async function scheduleRendition(
    organizationId: string,
    node: DocumentTreeNode,
    options: { retry?: boolean } = {}
  ): Promise<DocumentRenditionState> {
    try {
      if (renditionKindOf(node) !== "convert" || !convertPdf) {
        return renditionStateOf(node);
      }
      const sourceFileKey = storedFileKey(node);
      if (!sourceFileKey) return renditionStateOf(node);
      const existing = currentRendition(node);
      if (existing) {
        const fresh =
          existing.status === "ready" ||
          (existing.status === "failed" && !options.retry) ||
          (existing.status === "pending" &&
            Date.now() - existing.updatedAt.getTime() < RENDITION_STALE_MS);
        if (fresh) return renditionStateOf(node);
      }
      const saved = await trees.setRendition(organizationId, node.id, {
        status: "pending",
        storageInfo: null,
        sourceFileKey,
        checksum: null,
        pageCount: null,
        error: null,
        attempts: existing?.attempts ?? 0,
        updatedAt: new Date(),
      });
      if (!saved) return renditionStateOf(node);
      await renditionScheduler.schedule({
        organizationId,
        nodeId: node.id,
        sourceFileKey,
      });
      return renditionStateOf(saved);
    } catch (error) {
      deps.logger?.error(
        { err: error, organizationId, nodeId: node.id },
        "Failed to queue a PDF copy"
      );
      return renditionStateOf(node);
    }
  }

  async function pageCountOf(pdf: Buffer): Promise<number | null> {
    try {
      const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
      return doc.getPageCount();
    } catch {
      return null;
    }
  }

  /**
   * Make the PDF copy for one job. Throws when the attempt should be
   * retried; records "failed" (and an audit event) on the final attempt or
   * when retrying cannot help.
   */
  async function processRendition(
    job: DocumentRenditionJob,
    options: { finalAttempt: boolean }
  ): Promise<void> {
    if (!convertPdf) return;
    const node = await trees.findById(job.organizationId, job.nodeId, {
      includeDeleted: true,
    });
    if (!node || node.type !== "document" || !node.documentData) return;
    // Replaced by a revision since the job was queued: a newer job exists.
    if (storedFileKey(node) !== job.sourceFileKey) return;
    const existing = currentRendition(node);
    if (existing?.status === "ready") return;

    const storageInfo = node.documentData.storageInfo;
    const attempts = (existing?.attempts ?? 0) + 1;
    const version = node.documentData.dvID ?? 0;
    const label = version > 0 ? `version ${version} of ${node.name}` : node.name;
    try {
      const sourceUrl = rewriteUrlForOnlyOfficeFetch(
        await files.createViewUrl(storageInfo, { expiresInSeconds: 900 }),
        onlyOffice.callbackBaseUrl
      );
      const pdf = await convertPdf({
        sourceUrl,
        fileName: storageInfo.Name || node.name,
        // New key per source file and attempt: Document Server caches
        // results (failures included) by key.
        key: conversionKey(
          `${node.id}-${sha256Hex(Buffer.from(job.sourceFileKey)).slice(0, 24)}-${attempts}`
        ),
      });
      const pageCount = await pageCountOf(pdf);
      const stored = await files.writeStoredFile({
        fileName: pdfCopyName(node.name),
        bucket: storageInfo.Bucket,
        contentType: "application/pdf",
        body: pdf,
      });
      const checksum = sha256Hex(pdf);
      const saved = await trees.setRendition(job.organizationId, node.id, {
        status: "ready",
        storageInfo: stored,
        sourceFileKey: job.sourceFileKey,
        checksum,
        pageCount,
        error: null,
        attempts,
        updatedAt: new Date(),
      });
      if (!saved) {
        // The file changed while converting: drop the stale copy.
        await files.deleteStoredFile(stored).catch(() => undefined);
        return;
      }
      await logEvent(
        job.organizationId,
        node,
        "pdf_copy_created",
        SYSTEM_ACTOR,
        `${SYSTEM_ACTOR.name} made a PDF copy of ${label}${pageCount ? ` (${pageCount} page${pageCount === 1 ? "" : "s"})` : ""} for viewing and signing.`,
        {
          version,
          sourceFileKey: job.sourceFileKey,
          sourceChecksum: node.documentData.checksum,
          pdfChecksum: checksum,
          pageCount,
        }
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The PDF copy could not be made";
      const retryable =
        !(error instanceof ConversionError) || error.retryable;
      const final = options.finalAttempt || !retryable;
      await trees
        .setRendition(job.organizationId, node.id, {
          status: final ? "failed" : "pending",
          storageInfo: null,
          sourceFileKey: job.sourceFileKey,
          checksum: null,
          pageCount: null,
          error: message.slice(0, 300),
          attempts,
          updatedAt: new Date(),
        })
        .catch(() => null);
      if (!final) throw error;
      deps.logger?.warn(
        { err: error, organizationId: job.organizationId, nodeId: node.id },
        "PDF copy failed"
      );
      await logEvent(
        job.organizationId,
        node,
        "pdf_copy_failed",
        SYSTEM_ACTOR,
        `${SYSTEM_ACTOR.name} could not make a PDF copy of ${label}: ${message}.`,
        { version, sourceFileKey: job.sourceFileKey, attempts }
      );
    }
  }

  /** Delete a node's PDF copy file (when its node or original goes away). */
  async function deleteRenditionFile(node: Pick<DocumentTreeNode, "documentData">) {
    const meta = node.documentData?.rendition?.storageInfo;
    if (!meta) return;
    try {
      await files.deleteStoredFile(meta);
    } catch {
      // Non-fatal.
    }
  }

  function requireChangeNote(raw: string | undefined): string {
    const note = (raw ?? "").trim();
    if (note.length < MIN_CHANGE_NOTE_LENGTH) {
      throw new ValidationAppError(
        "Describe what changed in this version (change note is required)"
      );
    }
    return note.slice(0, MAX_CHANGE_NOTE_LENGTH);
  }

  /**
   * A live policy / procedure / process / legal document whose current
   * version was never approved. It stays published while approvers are
   * asked to approve that version after the fact.
   */
  function awaitingRetrospectiveApproval(node: DocumentTreeNode): boolean {
    return (
      node.type === "document" &&
      node.status === "Published" &&
      purposeRequiresApproval(node.documentData?.purpose) &&
      !isVersionApproved(node.documentData?.authorisation)
    );
  }

  /** $set fields recording who classified a document, clearing any suggestion. */
  function evidenceSet(
    evidenceType: DocumentEvidenceType | null,
    subjectId: string
  ): Record<string, unknown> {
    return {
      "documentData.evidenceType": evidenceType,
      "documentData.evidenceSetBy": evidenceType ? subjectId : null,
      "documentData.evidenceSetAt": evidenceType ? new Date() : null,
      "documentData.evidenceSuggestion": null,
    };
  }

  async function canConfirmEvidence(
    subjectId: string,
    organizationId: string
  ): Promise<boolean> {
    const role = await memberships.getRole(subjectId, organizationId);
    return role !== null && EVIDENCE_CONFIRM_ROLES.has(role);
  }

  async function assertCanConfirmEvidence(
    actor: SecurityIdentity,
    subjectId: string,
    organizationId: string
  ): Promise<void> {
    await assertAllowed(actor, "update");
    if (!(await canConfirmEvidence(subjectId, organizationId))) {
      throw new ForbiddenError(
        "Only a Super Admin or Head of Service can confirm evidence types"
      );
    }
  }

  /** "Repo / Folder / Sub" context for ALICE and the review list. */
  function assertRestorable(deletedAt: Date): void {
    if (deletedAt < binCutoff()) {
      throw new ConflictError(
        `This was moved to the bin more than ${BIN_RETENTION_DAYS} days ago and can no longer be restored`
      );
    }
  }

  /**
   * L29 (release 4 Dec 2026: 736 published, 0 counted as evidence): when a
   * document is published without an evidence type, classify it at once. A
   * match on the document's own name counts straight away (set by "system",
   * reversible from the evidence screen); a folder-only match is queued as a
   * suggestion for an admin to confirm. Never blocks publishing.
   */
  async function classifyOnPublish(
    organizationId: string,
    node: DocumentTreeNode
  ): Promise<void> {
    if (node.documentData?.evidenceType || node.documentData?.sourceModule) return;
    try {
      const ctx = await evidenceContext(organizationId);
      const rule = classifyByRules({
        id: node.id,
        name: node.name,
        path: ctx.pathOf(node.parentNodeId ?? null),
        repositoryName: ctx.repositoryName(node.repositoryId),
        purpose: node.documentData?.purpose ?? "Document",
      });
      if (!rule || rule.type === "none") return;
      if (rule.confidence >= AUTO_EVIDENCE_CONFIDENCE) {
        await trees.updateOne(organizationId, node.id, evidenceSet(rule.type, "system"));
        return;
      }
      await trees.setEvidenceSuggestions(organizationId, [
        {
          id: node.id,
          suggestion: {
            type: rule.type,
            confidence: rule.confidence,
            reason: rule.reason,
            source: "rules",
            suggestedAt: new Date(),
          },
        },
      ]);
    } catch {
      // Classification is a convenience: publishing has already succeeded.
    }
  }

  async function evidenceContext(organizationId: string) {
    const [folders, repos] = await Promise.all([
      trees.listFolderIndex(organizationId),
      repositories.listAllActive(organizationId),
    ]);
    const repoNames = new Map(repos.map((repo) => [repo.id, repo.name]));
    function pathOf(parentNodeId: string | null): string {
      const parts: string[] = [];
      let cursor = parentNodeId;
      for (let depth = 0; cursor && depth < MAX_FOLDER_DEPTH; depth += 1) {
        const folder = folders.get(cursor);
        if (!folder) break;
        parts.unshift(folder.name);
        cursor = folder.parentNodeId;
      }
      return parts.join(" / ");
    }
    /** False when a folder above it is deleted or missing (orphaned node). */
    function folderChainActive(parentNodeId: string | null): boolean {
      let cursor = parentNodeId;
      for (let depth = 0; cursor && depth < MAX_FOLDER_DEPTH; depth += 1) {
        const folder = folders.get(cursor);
        if (!folder) return false;
        cursor = folder.parentNodeId;
      }
      return true;
    }
    return {
      repositoryName: (id: string) => repoNames.get(id) ?? "",
      repositoryActive: (id: string) => repoNames.has(id),
      folderChainActive,
      pathOf,
    };
  }

  const api = {
    async overview(
      identity: SecurityIdentity | null | undefined
    ): Promise<DocumentOverviewCounts> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return trees.overviewCounts(organizationId);
    },

    async createRepository(
      identity: SecurityIdentity | null | undefined,
      input: CreateDocumentRepositoryInput
    ): Promise<DocumentRepository> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");

      const name = input.name.trim();
      if (!name) throw new ValidationAppError("Name is required");

      let owners = uniqueIds(input.owners ?? [], MAX_REPO_OWNERS);
      if (input.privacy === "Only me" || input.privacy === "Custom") {
        owners = uniqueIds([subjectId, ...owners], MAX_REPO_OWNERS);
      }
      if (owners.length < 1) {
        owners = [subjectId];
      }
      if (!owners.includes(subjectId)) {
        owners = uniqueIds([subjectId, ...owners], MAX_REPO_OWNERS);
      }

      const sharedWith =
        input.privacy === "Custom"
          ? uniqueIds(input.sharedWith ?? [], 100)
          : [];

      if (input.privacy === "Business unit" && !input.businessUnitId) {
        throw new ValidationAppError(
          "Business unit is required when privacy is Business unit"
        );
      }

      const repo = await repositories.create(organizationId, {
        reference: nextReference("REP"),
        name,
        description: (input.description ?? "").trim(),
        privacy: input.privacy,
        businessUnitId:
          input.privacy === "Business unit"
            ? input.businessUnitId ?? null
            : null,
        owners,
        sharedWith,
        reviewInterval: input.reviewInterval ?? "Yearly",
        createdBy: subjectId,
        createdOn: new Date(),
      });

      if (input.copyFolderStructureFromId) {
        await requireRepository(
          organizationId,
          input.copyFolderStructureFromId
        );
        await copyFoldersRecursive(
          organizationId,
          organizationId,
          input.copyFolderStructureFromId,
          repo.id,
          subjectId,
          null,
          null
        );
      }

      await notifyUsers(
        organizationId,
        subjectId,
        [...owners, ...sharedWith],
        "Document repository created",
        `You have access to repository "${repo.name}" (${repo.reference}).`,
        repo.id
      );

      return repo;
    },

    async listRepositories(
      identity: SecurityIdentity | null | undefined,
      query: ListDocumentRepositoriesQuery
    ): Promise<PaginatedDocumentRepositories> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return repositories.list(organizationId, query, { subjectId });
    },

    async getRepository(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<DocumentRepository> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return requireRepository(organizationId, id);
    },

    async updateRepository(
      identity: SecurityIdentity | null | undefined,
      id: string,
      input: UpdateDocumentRepositoryInput
    ): Promise<DocumentRepository> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      // V4 gates repository update with Read.
      await assertAllowed(actor, "read");

      const existing = await requireRepository(organizationId, id);
      const privacy = input.privacy ?? existing.privacy;
      const owners =
        input.owners !== undefined
          ? uniqueIds(input.owners, MAX_REPO_OWNERS)
          : existing.owners;
      if (owners.length < 1) {
        throw new ValidationAppError("At least one owner is required");
      }
      if (privacy === "Business unit") {
        const bu =
          input.businessUnitId !== undefined
            ? input.businessUnitId
            : existing.businessUnitId;
        if (!bu) {
          throw new ValidationAppError(
            "Business unit is required when privacy is Business unit"
          );
        }
      }

      const updated = await repositories.update(organizationId, id, {
        name: input.name?.trim(),
        description:
          input.description === undefined
            ? undefined
            : input.description === null
              ? ""
              : input.description.trim(),
        privacy: input.privacy,
        businessUnitId:
          privacy === "Business unit"
            ? input.businessUnitId !== undefined
              ? input.businessUnitId
              : existing.businessUnitId
            : null,
        owners,
        sharedWith:
          privacy === "Custom"
            ? input.sharedWith !== undefined
              ? uniqueIds(input.sharedWith, 100)
              : existing.sharedWith
            : [],
        reviewInterval: input.reviewInterval,
        updatedBy: subjectId,
        updatedOn: new Date(),
      });
      if (!updated) throw new NotFoundError("Document repository not found");

      const addedOwners = owners.filter((o) => !existing.owners.includes(o));
      if (addedOwners.length > 0) {
        await notifyUsers(
          organizationId,
          subjectId,
          addedOwners,
          "Repository ownership",
          `You were added as an owner of repository "${updated.name}".`,
          updated.id
        );
      }
      return updated;
    },

    async softDeleteRepository(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<DocumentRepository> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "delete");
      await requireRepository(organizationId, id);
      const deleted = await repositories.softDelete(
        organizationId,
        id,
        subjectId
      );
      if (!deleted) throw new NotFoundError("Document repository not found");
      await trees.softDeleteByRepository(organizationId, id, subjectId);
      return deleted;
    },

    async restoreRepository(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<DocumentRepository> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "delete");
      const binned = await repositories.findById(organizationId, id, {
        includeDeleted: true,
      });
      if (!binned?.deletedAt) {
        throw new NotFoundError("Document repository not found");
      }
      assertRestorable(binned.deletedAt);
      const restored = await repositories.restore(
        organizationId,
        id,
        subjectId
      );
      if (!restored) throw new NotFoundError("Document repository not found");
      // Its documents and folders were binned with it; bring them back too.
      await trees.restoreByRepository(
        organizationId,
        id,
        subjectId,
        binned.deletedAt
      );
      return restored;
    },

    async hardDeleteRepository(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<{ id: string; deleted: true }> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "delete");
      const existing = await repositories.findById(organizationId, id, {
        includeDeleted: true,
      });
      if (!existing) throw new NotFoundError("Document repository not found");

      const nodes = await trees.hardDeleteByRepository(organizationId, id);
      for (const node of nodes) {
        const meta = node.documentData?.storageInfo;
        if (meta) {
          try {
            await files.deleteStoredFile(meta);
          } catch {
            // Continue deleting siblings.
          }
        }
        await deleteRenditionFile(node);
      }
      await repositories.hardDelete(organizationId, id);
      return { id, deleted: true };
    },

    async copyFolderStructure(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      input: CopyFolderStructureInput
    ): Promise<{ copied: true }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);

      const sourceOrgId = input.sourceOrgId ?? organizationId;
      if (sourceOrgId !== organizationId) {
        // Cross-org copy (spec §10): Super Admin in BOTH organisations.
        await assertSuperAdmin(subjectId, organizationId);
        await assertSuperAdmin(subjectId, sourceOrgId);
      }
      await requireRepository(sourceOrgId, input.sourceRepoId);
      await copyFoldersRecursive(
        sourceOrgId,
        organizationId,
        input.sourceRepoId,
        repositoryId,
        subjectId,
        null,
        null
      );
      return { copied: true };
    },

    /**
     * Organisations (other than the current one) where the caller is a
     * Super Admin, with their repositories — cross-org copy sources.
     */
    async listCrossOrgCopySources(
      identity: SecurityIdentity | null | undefined
    ): Promise<CrossOrgCopySource[]> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await assertSuperAdmin(subjectId, organizationId);

      const orgIds = await memberships.listOrganizationIdsForUser(subjectId);
      const sources: CrossOrgCopySource[] = [];
      for (const orgId of orgIds) {
        if (orgId === organizationId) continue;
        const role = await memberships.getRole(subjectId, orgId);
        if (role !== "Super Admin") continue;
        const repos = await repositories.listAllActive(orgId);
        sources.push({
          organizationId: orgId,
          repositories: repos.map((repo) => ({
            id: repo.id,
            name: repo.name,
            reference: repo.reference,
          })),
        });
      }
      return sources;
    },

    /** Document utilisation for Stats digital-maturity (stats.md §5). */
    async getDocumentUtilisation(
      organizationId: string
    ): Promise<DocumentUtilisation> {
      const [repos, counts] = await Promise.all([
        repositories.listAllActive(organizationId),
        trees.overviewCounts(organizationId),
      ]);
      return {
        businessUnitIds: [
          ...new Set(
            repos
              .map((repo) => repo.businessUnitId)
              .filter((id): id is string => Boolean(id))
          ),
        ],
        hasPublishedDocuments: counts.total > 0,
      };
    },

    async createFolder(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      input: CreateFolderNodeInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);

      const name = input.name.trim();
      const parentNodeId = input.parentNodeId ?? null;
      if (parentNodeId) {
        const parent = await requireNode(organizationId, parentNodeId);
        if (parent.repositoryId !== repositoryId) {
          throw new ValidationAppError("Parent node is not in this repository");
        }
        if (parent.type !== "folder") {
          throw new ValidationAppError("Parent node must be a folder");
        }
      }
      await assertFolderDepth(organizationId, parentNodeId);
      await assertSiblingCapacity(
        organizationId,
        repositoryId,
        parentNodeId,
        name
      );

      const folder = await trees.createFolder(organizationId, {
        reference: nextReference("DOC"),
        repositoryId,
        name,
        parentNodeId,
        reviewDate: parseOptionalDate(input.reviewDate),
        createdBy: subjectId,
        createdOn: new Date(),
      });
      const who = await userActor(subjectId, actor.email);
      await logEvent(
        organizationId,
        folder,
        "folder_created",
        who,
        `${who.name} created the folder ${folder.name}.`
      );
      return folder;
    },

    /**
     * Get-or-create a folder by sibling name. Used by nested folder import so
     * re-imports merge into existing folders instead of ConflictError.
     * If a document already occupies the name, fails with ConflictError.
     */
    async ensureFolder(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      input: EnsureFolderNodeInput
    ): Promise<EnsureFolderNodeResult> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);

      const name = input.name.trim();
      const parentNodeId = input.parentNodeId ?? null;
      if (parentNodeId) {
        const parent = await requireNode(organizationId, parentNodeId);
        if (parent.repositoryId !== repositoryId) {
          throw new ValidationAppError("Parent node is not in this repository");
        }
        if (parent.type !== "folder") {
          throw new ValidationAppError("Parent node must be a folder");
        }
      }

      const existing = await trees.findActiveByName(
        organizationId,
        repositoryId,
        parentNodeId,
        name
      );
      if (existing) {
        if (existing.type !== "folder") {
          throw new ConflictError(
            `A document named "${name}" already exists at this location; cannot create a folder with the same name`
          );
        }
        return { node: existing, created: false };
      }

      await assertFolderDepth(organizationId, parentNodeId);
      const count = await trees.countSiblingNames(
        organizationId,
        repositoryId,
        parentNodeId
      );
      if (count >= MAX_SIBLING_NAMES) {
        throw new ValidationAppError(
          `A folder may have at most ${MAX_SIBLING_NAMES} distinct sibling names`
        );
      }

      const node = await trees.createFolder(organizationId, {
        reference: nextReference("DOC"),
        repositoryId,
        name,
        parentNodeId,
        reviewDate: null,
        createdBy: subjectId,
        createdOn: new Date(),
      });
      return { node, created: true };
    },

    async createFileNodes(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      input: CreateFileNodesInput
    ): Promise<CreateFileNodesResult> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const repo = await requireRepository(organizationId, repositoryId);

      const parentNodeId = input.parentNodeId ?? null;
      if (parentNodeId) {
        const parent = await requireNode(organizationId, parentNodeId);
        if (parent.repositoryId !== repositoryId || parent.type !== "folder") {
          throw new ValidationAppError("Invalid parent folder");
        }
      }

      // Check every file first so a batch never half-publishes.
      for (const item of input.data) {
        if (
          purposeRequiresApproval(item.purpose ?? "Document") &&
          uniqueIds(item.authorisation ?? [], 50).length === 0
        ) {
          throw new ValidationAppError(
            DOCUMENT_PURPOSE_APPROVAL_MESSAGE(item.purpose ?? "Document")
          );
        }
      }

      const created: DocumentTreeNode[] = [];
      const skipped: string[] = [];

      for (const item of input.data) {
        const storageInfo = normalizeFileMeta(item.storageInfo);
        const name = storageInfo.Name;
        const existing = await trees.findActiveByName(
          organizationId,
          repositoryId,
          parentNodeId,
          name,
          { status: ["Published", "Pending", "Rejected"] }
        );
        if (existing) {
          skipped.push(name);
          continue;
        }

        const authoriserIds = uniqueIds(item.authorisation ?? [], 50);
        const status = authoriserIds.length > 0 ? "Pending" : "Published";
        const owners = uniqueIds(
          [subjectId, ...repo.owners, ...(item.owners ?? [])],
          MAX_DOCUMENT_OWNERS
        );
        const threadId = randomUUID();

        const node = await trees.createDocument(organizationId, {
          reference: nextReference("DOC"),
          repositoryId,
          name,
          parentNodeId,
          status,
          documentData: {
            storageInfo,
            purpose: item.purpose ?? "Document",
            owners,
            applicableModules: [...new Set(item.applicableModules ?? [])],
            complianceTools: [...new Set(item.complianceTools ?? [])],
            complianceLinks: [],
            authorisation: authoriserIds.map((userId) => ({
              userId,
              status: "Pending" as const,
              handledOn: null,
              message: "",
            })),
            classification: "",
            dvID: status === "Published" ? 1 : 0,
            conformance: -1,
            threadId,
            reviewDate: parseOptionalDate(item.reviewDate),
            checksum: await checksumOf(storageInfo),
            changeNote:
              item.changeNote?.trim().slice(0, MAX_CHANGE_NOTE_LENGTH) ||
              "Initial version",
            evidenceType: item.evidenceType ?? null,
            evidenceSetBy: item.evidenceType ? subjectId : null,
            evidenceSetAt: item.evidenceType ? new Date() : null,
          },
          createdBy: subjectId,
          createdOn: new Date(),
        });
        created.push(node);
        await scheduleRendition(organizationId, node);
        if (status === "Published") await classifyOnPublish(organizationId, node);

        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "uploaded",
          who,
          `${who.name} uploaded ${node.name}.`,
          { fileKey: storageInfo.Key || storageInfo.key, purpose: item.purpose ?? "Document" }
        );

        if (authoriserIds.length > 0) {
          await notifyAuthorisationRequested({
            organizationId,
            createdBy: subjectId,
            authoriserIds,
            documentName: node.name,
            reference: node.reference,
            repositoryId,
            nodeId: node.id,
          });
          const approvers = await Promise.all(
            authoriserIds.map((id) => userActor(id))
          );
          await logEvent(
            organizationId,
            node,
            "authorisation_requested",
            who,
            `${who.name} asked ${approvers.map((a) => a.name).join(", ")} to approve ${node.name}.`,
            { approverIds: authoriserIds }
          );
        } else {
          await logEvent(
            organizationId,
            node,
            "published",
            who,
            `${who.name} published ${node.name} as version 1.`,
            { version: 1 }
          );
        }
      }

      return { created, skipped };
    },

    async listRepoNodes(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      query: ListRepoNodesQuery
    ): Promise<PaginatedDocumentNodes> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId, {
        includeDeleted: query.deleted === true,
      });
      return trees.listChildren(organizationId, repositoryId, query);
    },

    async getNode(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }
      return node;
    },

    /** Version family of a document node (all statuses, oldest first). */
    async listNodeVersions(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentTreeNode[]> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId, {
        includeDeleted: true,
      });
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new NotFoundError("Document node not found");
      }
      const family = await trees.listFamily(organizationId, node);
      const versions = family.length > 0 ? family : [node];
      // R10: fill a hash that was never recorded (older uploads, or a read
      // that failed at upload). Bounded, so a large history stays fast.
      let filled = 0;
      for (const version of versions) {
        if (filled >= 5) break;
        const data = version.documentData;
        if (!data || data.checksum || !data.storageInfo?.Key) continue;
        filled += 1;
        const checksum = await ensureChecksum(organizationId, version);
        if (checksum) version.documentData = { ...data, checksum };
      }
      return versions;
    },

    /**
     * Build a zip of selected documents. Folder selections expand to all
     * nested documents (depth-capped). Returns raw zip bytes + download name.
     */
    async downloadNodesZip(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeIds: string[]
    ): Promise<{ filename: string; body: Buffer }> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const repo = await requireRepository(organizationId, repositoryId);

      const uniqueIds = [...new Set(nodeIds)];
      const roots: DocumentTreeNode[] = [];
      for (const id of uniqueIds) {
        const node = await requireNode(organizationId, id);
        if (node.repositoryId !== repositoryId) {
          throw new NotFoundError("Document node not found");
        }
        if (node.deletedAt) {
          throw new ValidationAppError(
            "Cannot download items that are in the recycle bin"
          );
        }
        roots.push(node);
      }

      type PendingFile = {
        nodeId: string;
        zipPath: string;
        storageInfo: NonNullable<
          DocumentTreeNode["documentData"]
        >["storageInfo"];
      };

      const pending: PendingFile[] = [];
      const seenDocIds = new Set<string>();
      const usedPaths = new Set<string>();

      function sanitizeSegment(name: string): string {
        const cleaned = name
          .replace(/[\\/]+/g, "_")
          .replace(/[\u0000-\u001f]/g, "")
          .trim();
        return cleaned.length > 0 ? cleaned.slice(0, 180) : "untitled";
      }

      function uniqueZipPath(path: string): string {
        if (!usedPaths.has(path)) {
          usedPaths.add(path);
          return path;
        }
        const dot = path.lastIndexOf(".");
        const base = dot > 0 ? path.slice(0, dot) : path;
        const ext = dot > 0 ? path.slice(dot) : "";
        let n = 2;
        let candidate = `${base} (${n})${ext}`;
        while (usedPaths.has(candidate)) {
          n += 1;
          candidate = `${base} (${n})${ext}`;
        }
        usedPaths.add(candidate);
        return candidate;
      }

      function enqueueDocument(
        node: DocumentTreeNode,
        relativeDir: string
      ): void {
        if (node.type !== "document" || !node.documentData?.storageInfo) return;
        if (seenDocIds.has(node.id)) return;
        if (pending.length >= MAX_DOWNLOAD_ZIP_FILES) {
          throw new ValidationAppError(
            `Download is limited to ${MAX_DOWNLOAD_ZIP_FILES} files`
          );
        }
        seenDocIds.add(node.id);
        const fileName = sanitizeSegment(
          node.documentData.storageInfo.Name || node.name
        );
        const zipPath = uniqueZipPath(
          relativeDir ? `${relativeDir}${fileName}` : fileName
        );
        pending.push({
          nodeId: node.id,
          zipPath,
          storageInfo: node.documentData.storageInfo,
        });
      }

      async function listAllChildren(
        parentNodeId: string | null
      ): Promise<DocumentTreeNode[]> {
        const items: DocumentTreeNode[] = [];
        let page = 1;
        for (;;) {
          const pageResult = await trees.listChildren(
            organizationId,
            repositoryId,
            {
              page,
              pageSize: 200,
              parentNodeId,
              sort: "name",
              sortDir: "asc",
            }
          );
          items.push(...pageResult.items);
          if (
            pageResult.items.length === 0 ||
            items.length >= pageResult.total
          ) {
            break;
          }
          page += 1;
        }
        return items;
      }

      async function walkFolder(
        folderId: string,
        relativeDir: string,
        depth: number
      ): Promise<void> {
        if (depth > MAX_FOLDER_DEPTH) {
          throw new ValidationAppError("Folder depth limit exceeded");
        }
        const children = await listAllChildren(folderId);
        for (const child of children) {
          if (child.type === "document") {
            enqueueDocument(child, relativeDir);
          } else if (child.type === "folder") {
            await walkFolder(
              child.id,
              `${relativeDir}${sanitizeSegment(child.name)}/`,
              depth + 1
            );
          }
        }
      }

      for (const root of roots) {
        if (root.type === "document") {
          enqueueDocument(root, "");
        } else if (root.type === "folder") {
          await walkFolder(
            root.id,
            `${sanitizeSegment(root.name)}/`,
            1
          );
        }
      }

      if (pending.length === 0) {
        throw new ValidationAppError(
          "No downloadable documents found in the selection"
        );
      }

      const zipEntries: { path: string; data: Buffer }[] = [];
      let totalBytes = 0;
      for (const item of pending) {
        let data: Buffer;
        try {
          data = await files.readStoredFile(item.storageInfo);
        } catch {
          throw new ValidationAppError(
            `Unable to read "${item.zipPath}" for download`
          );
        }
        totalBytes += data.byteLength;
        if (totalBytes > MAX_DOWNLOAD_ZIP_BYTES) {
          throw new ValidationAppError(
            "Selected files exceed the download size limit"
          );
        }
        zipEntries.push({ path: item.zipPath, data });
      }

      const body = buildZipStore(zipEntries);
      const safeRepo = sanitizeSegment(repo.name || repo.reference || "documents");
      return {
        filename: `${safeRepo}-documents.zip`,
        body,
      };
    },

    async getNodePath(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<NodePathItem[]> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }
      return trees.buildPath(organizationId, nodeId);
    },

    async updateFolder(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: UpdateFolderNodeInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "update");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "folder") {
        throw new ValidationAppError("Node is not a folder in this repository");
      }

      const $set: Record<string, unknown> = {
        updatedBy: subjectId,
        updatedOn: new Date(),
        "folderData.modifiedBy": subjectId,
        "folderData.modifiedOn": new Date(),
      };
      if (input.name !== undefined) {
        const name = input.name.trim();
        if (name !== node.name) {
          await assertSiblingCapacity(
            organizationId,
            repositoryId,
            node.parentNodeId,
            name
          );
        }
        $set.name = name;
      }
      if (input.reviewDate !== undefined) {
        $set["folderData.reviewDate"] = parseOptionalDate(input.reviewDate);
      }

      const updated = await trees.updateOne(organizationId, nodeId, $set);
      if (!updated) throw new NotFoundError("Document node not found");
      const who = await userActor(subjectId, actor.email);
      const changes: string[] = [];
      if (updated.name !== node.name) {
        changes.push(`renamed it from ${node.name} to ${updated.name}`);
      }
      if (input.reviewDate !== undefined) changes.push("changed its review date");
      if (changes.length > 0) {
        await logEvent(
          organizationId,
          updated,
          "folder_updated",
          who,
          `${who.name} ${changes.join(" and ")} (folder ${updated.name}).`,
          { previousName: node.name, name: updated.name }
        );
      }
      return updated;
    },

    async updateDocument(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: UpdateDocumentNodeInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "update");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new ValidationAppError(
          "Node is not a document in this repository"
        );
      }

      const $set: Record<string, unknown> = {
        updatedBy: subjectId,
        updatedOn: new Date(),
      };
      if (
        input.purpose !== undefined &&
        input.purpose !== node.documentData?.purpose &&
        node.status === "Published" &&
        purposeRequiresApproval(input.purpose) &&
        !isVersionApproved(node.documentData?.authorisation)
      ) {
        throw new ValidationAppError(
          `This version was published without approval, so it cannot become a ${input.purpose.toLowerCase()}. Upload a new version with an approver, or request approval of this version first.`
        );
      }
      if (input.purpose !== undefined) $set["documentData.purpose"] = input.purpose;
      if (input.owners !== undefined) {
        $set["documentData.owners"] = uniqueIds(
          input.owners,
          MAX_DOCUMENT_OWNERS
        );
      }
      if (input.applicableModules !== undefined) {
        $set["documentData.applicableModules"] = [
          ...new Set(input.applicableModules),
        ];
      }
      if (input.complianceTools !== undefined) {
        $set["documentData.complianceTools"] = [
          ...new Set(input.complianceTools),
        ];
      }
      if (input.reviewDate !== undefined) {
        $set["documentData.reviewDate"] = parseOptionalDate(input.reviewDate);
      }
      if (input.evidenceType !== undefined) {
        Object.assign($set, evidenceSet(input.evidenceType, subjectId));
      }

      // Apply metadata to all versions in the family.
      await trees.updateManyByFamily(
        organizationId,
        {
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
        },
        $set
      );
      const updated = await trees.findById(organizationId, nodeId);
      if (!updated) throw new NotFoundError("Document node not found");
      const changed = [
        input.purpose !== undefined && "purpose",
        input.owners !== undefined && "owners",
        input.applicableModules !== undefined && "applicable modules",
        input.complianceTools !== undefined && "compliance tools",
        input.reviewDate !== undefined && "review date",
        input.evidenceType !== undefined && "evidence type",
      ].filter((x): x is string => Boolean(x));
      if (changed.length > 0) {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          updated,
          "details_updated",
          who,
          `${who.name} updated the ${changed.join(", ")} of ${updated.name}.`,
          { fields: changed }
        );
      }
      return updated;
    },

    /**
     * R8 (release 4 Dec 2026: no "Reviewed, no change" action). Records a
     * review that needed no new version and moves the review date on, for
     * every version of the document. A change needs a new version instead.
     */
    async reviewDocument(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: { outcome: "no-change"; nextReviewDate: string; note?: string }
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "update");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new ValidationAppError("Node is not a document in this repository");
      }
      if (node.status !== "Published") {
        throw new ValidationAppError("Only the published version can be reviewed");
      }
      const next = new Date(`${input.nextReviewDate}T00:00:00.000Z`);
      const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
      const latest = new Date(today);
      latest.setUTCFullYear(latest.getUTCFullYear() + 3);
      if (Number.isNaN(next.getTime()) || next <= today) {
        throw new ValidationAppError("The next review date must be after today");
      }
      if (next > latest) {
        throw new ValidationAppError("The next review date must be within 3 years");
      }
      const previous = node.documentData?.reviewDate ?? null;
      const now = new Date();
      await trees.updateManyByFamily(
        organizationId,
        {
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
        },
        {
          "documentData.reviewDate": next,
          "documentData.lastReviewedAt": now,
          "documentData.lastReviewedBy": subjectId,
          updatedBy: subjectId,
          updatedOn: now,
        }
      );
      const updated = await trees.findById(organizationId, nodeId);
      if (!updated) throw new NotFoundError("Document node not found");
      const who = await userActor(subjectId, actor.email);
      const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "none");
      const note = input.note?.trim();
      await logEvent(
        organizationId,
        updated,
        "reviewed",
        who,
        `${who.name} reviewed ${updated.name}: no change needed. Next review ${day(next)}${note ? `. ${note}` : ""}.`,
        { outcome: "no-change", from: day(previous), to: day(next), note: note ?? null }
      );
      return updated;
    },

    /**
     * Compliance Settings: link clause(s)/section to this document, select +
     * implement (including descendants for sections), and attach evidence.
     * Only one toolkit may be linked per document.
     */
    async applyComplianceClauses(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: { toolkitId: string; clauseIds: string[] }
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "update");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new ValidationAppError(
          "Node is not a document in this repository"
        );
      }
      if (!node.documentData) {
        throw new ValidationAppError("Document metadata is missing");
      }

      const toolkitId = input.toolkitId.trim();
      const clauseIds = [
        ...new Set(
          input.clauseIds.map((clause) => clause.trim()).filter(Boolean)
        ),
      ];
      if (!toolkitId) {
        throw new ValidationAppError("Toolkit is required");
      }
      if (clauseIds.length === 0) {
        throw new ValidationAppError("Select at least one clause or section");
      }

      const previousLinks = node.documentData.complianceLinks ?? [];
      if (
        previousLinks.length > 0 &&
        previousLinks.some((link) => link.toolkitId !== toolkitId)
      ) {
        throw new ValidationAppError(
          "This document is already linked to another compliance toolkit. Remove that link before selecting a different toolkit."
        );
      }

      const applied = await complianceLinks.applyClauses({
        organizationId,
        actorId: subjectId,
        documentId: node.id,
        toolkitId,
        clauseIds,
      });

      const existing =
        previousLinks.find((link) => link.toolkitId === toolkitId)?.clauseIds ??
        [];
      const nextClauseIds = [
        ...new Set([...existing, ...clauseIds, ...applied.appliedClauseIds]),
      ];
      const nextLinks = [{ toolkitId, clauseIds: nextClauseIds }];

      const updated = await trees.updateDocumentData(organizationId, nodeId, {
        complianceLinks: nextLinks,
      });
      if (!updated) throw new NotFoundError("Document node not found");

      try {
        await complianceLinks.syncLinks({
          organizationId,
          actorId: subjectId,
          documentId: node.id,
          previousLinks,
          nextLinks,
        });
      } catch {
        // Evidence sync is best-effort after apply already attached rows.
      }

      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "compliance_linked",
          who,
          `${who.name} linked ${node.name} to ${toolkitId} clause(s) ${clauseIds.join(", ")}.`,
          { toolkitId, clauseIds }
        );
      }

      return updated;
    },

    async clearComplianceLinks(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "update");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new ValidationAppError(
          "Node is not a document in this repository"
        );
      }

      const previousLinks = node.documentData?.complianceLinks ?? [];
      const updated = await trees.updateDocumentData(organizationId, nodeId, {
        complianceLinks: [],
      });
      if (!updated) throw new NotFoundError("Document node not found");

      try {
        await complianceLinks.clearLinks({
          organizationId,
          documentId: node.id,
        });
        await complianceLinks.syncLinks({
          organizationId,
          actorId: subjectId,
          documentId: node.id,
          previousLinks,
          nextLinks: [],
        });
      } catch {
        // Best-effort evidence cleanup.
      }

      if (previousLinks.length > 0) {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "compliance_cleared",
          who,
          `${who.name} removed the compliance links from ${node.name}.`,
          { toolkitIds: previousLinks.map((l) => l.toolkitId) }
        );
      }
      return updated;
    },

    async addVersion(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: AddVersionInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const published = await requireNode(organizationId, nodeId);
      if (
        published.repositoryId !== repositoryId ||
        published.type !== "document" ||
        published.status !== "Published"
      ) {
        throw new ValidationAppError(
          "No published version found for this document."
        );
      }

      const storageInfo = normalizeFileMeta(input.storageInfo);
      // R11 (release 4 Dec 2026): the same name was required, so a renamed
      // file failed with a 400 the form never showed. The version family is
      // keyed on the document name (kept below); only the type must match.
      const wanted = fileExtension(published.documentData?.storageInfo?.Name || published.name);
      const got = fileExtension(storageInfo.Name);
      if (wanted && got !== wanted) {
        throw new ValidationAppError(
          `Upload a .${wanted} file: the new version must be the same file type as the current one${got ? ` (not .${got})` : ""}.`
        );
      }

      const pending = await trees.findPendingByName(
        organizationId,
        repositoryId,
        published.parentNodeId,
        published.name
      );
      if (pending) {
        throw new ConflictError(
          "A pending authorisation already exists for this document."
        );
      }

      const authoriserIds = uniqueIds(input.authorisation ?? [], 50);
      const base = published.documentData!;
      if (purposeRequiresApproval(base.purpose) && authoriserIds.length === 0) {
        throw new ValidationAppError(
          DOCUMENT_PURPOSE_APPROVAL_MESSAGE(base.purpose)
        );
      }
      const changeNote = requireChangeNote(input.changeNote);
      const checksum = await checksumOf(storageInfo);
      const currentChecksum = await ensureChecksum(organizationId, published);
      if (checksum && currentChecksum && checksum === currentChecksum) {
        throw new ValidationAppError(
          `This file is identical to the current version (v${base.dvID}). Upload the changed file.`
        );
      }
      const status = authoriserIds.length > 0 ? "Pending" : "Published";
      const owners = uniqueIds(
        [...(input.owners ?? base.owners), subjectId],
        MAX_DOCUMENT_OWNERS
      );

      const node = await trees.createDocument(organizationId, {
        reference: nextReference("DOC"),
        repositoryId,
        name: published.name,
        parentNodeId: published.parentNodeId,
        status,
        documentData: {
          storageInfo,
          purpose: base.purpose,
          owners,
          applicableModules: [...base.applicableModules],
          complianceTools: [...base.complianceTools],
          complianceLinks: [...(base.complianceLinks ?? [])],
          authorisation: authoriserIds.map((userId) => ({
            userId,
            status: "Pending" as const,
            handledOn: null,
            message: "",
          })),
          classification: base.classification,
          dvID: status === "Published" ? base.dvID + 1 : 0,
          conformance: -1,
          threadId: base.threadId || randomUUID(),
          reviewDate: base.reviewDate,
          checksum,
          changeNote,
          evidenceType: base.evidenceType,
          evidenceSetBy: base.evidenceSetBy,
          evidenceSetAt: base.evidenceSetAt,
        },
        createdBy: subjectId,
        createdOn: new Date(),
      });

      if (status === "Published") {
        await trees.archivePublishedSibling(
          organizationId,
          repositoryId,
          published.parentNodeId,
          published.name,
          node.id
        );
      }
      await scheduleRendition(organizationId, node);

      {
        const who = await userActor(subjectId, actor.email);
        const version = node.documentData?.dvID ?? 0;
        await logEvent(
          organizationId,
          node,
          status === "Published" ? "published" : "version_added",
          who,
          status === "Published"
            ? `${who.name} uploaded and published version ${version} of ${node.name}.`
            : `${who.name} uploaded a new version of ${node.name}, pending approval.`,
          {
            version,
            fileKey: storageInfo.Key || storageInfo.key,
            previousNodeId: published.id,
          }
        );
      }
      if (authoriserIds.length > 0) {
        await notifyAuthorisationRequested({
          organizationId,
          createdBy: subjectId,
          authoriserIds,
          documentName: node.name,
          reference: node.reference,
          repositoryId,
          nodeId: node.id,
        });
      }
      return node;
    },

    async addRevision(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: AddRevisionInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (
        node.repositoryId !== repositoryId ||
        node.type !== "document" ||
        node.status !== "Pending"
      ) {
        throw new ValidationAppError(
          "This node is not allowed to have any revision"
        );
      }

      const storageInfo = normalizeFileMeta(input.storageInfo);
      if (storageInfo.Name !== node.name) {
        throw new ValidationAppError("This file is not with same name");
      }

      const previous = node.documentData?.storageInfo;
      const updated = await trees.updateOne(organizationId, nodeId, {
        "documentData.storageInfo": storageInfo,
        "documentData.checksum": await checksumOf(storageInfo),
        updatedBy: subjectId,
        updatedOn: new Date(),
      });
      if (!updated) throw new NotFoundError("Document node not found");

      if (previous) {
        try {
          await files.deleteStoredFile(previous);
        } catch {
          // Non-fatal.
        }
      }
      await deleteRenditionFile(node);
      await scheduleRendition(organizationId, updated);

      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          updated,
          "revision_added",
          who,
          `${who.name} replaced the file of ${node.name} with a revision before approval.`,
          { fileKey: storageInfo.Key || storageInfo.key }
        );
      }
      return updated;
    },

    /**
     * Mint an OnlyOffice DocsAPI editor session for a published Office document.
     * Saves create a new version via the editor-callback (never overwrite in place).
     */
    async createEditorSession(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentEditorSession> {
      if (!onlyOffice.enabled) {
        throw new ValidationAppError("In-browser Office editing is not enabled");
      }
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const published = await requireNode(organizationId, nodeId);
      if (
        published.repositoryId !== repositoryId ||
        published.type !== "document" ||
        published.status !== "Published"
      ) {
        throw new ValidationAppError(
          "Only published documents can be edited in the preview"
        );
      }
      const storageInfo = published.documentData?.storageInfo;
      if (!storageInfo?.Bucket || !(storageInfo.Key || storageInfo.key)) {
        throw new ValidationAppError("Document file metadata is missing");
      }
      if (!isOnlyOfficeEditableFileName(published.name)) {
        throw new ValidationAppError(
          "This file type cannot be edited in the preview"
        );
      }
      const officeInfo = resolveOnlyOfficeFileInfo(published.name);
      if (!officeInfo) {
        throw new ValidationAppError(
          "This file type cannot be edited in the preview"
        );
      }

      const pending = await trees.findPendingByName(
        organizationId,
        repositoryId,
        published.parentNodeId,
        published.name
      );
      if (pending) {
        throw new ConflictError(
          "A pending authorisation already exists for this document."
        );
      }

      const browserDocumentUrl = await files.createViewUrl(storageInfo);
      if (browserDocumentUrl.startsWith("memory://")) {
        throw new ValidationAppError(
          "File storage is not available for in-browser editing"
        );
      }

      const callbackBase = onlyOffice.callbackBaseUrl.replace(/\/+$/, "");
      // OnlyOffice DS fetches this URL server-side (from Docker). Rewrite
      // localhost/127.0.0.1 to the callback host so OO does not hit itself.
      const documentUrl = rewriteUrlForOnlyOfficeFetch(
        browserDocumentUrl,
        callbackBase
      );

      const base = published.documentData!;
      // OnlyOffice caches by document.key. Reusing the same key after a
      // previous edit/reject (or any content change) triggers
      // "Version changed — The page will be reloaded" and can leave the
      // editor stuck. Mint a unique key per session; concurrent edits are
      // already blocked by the pending-sibling check above.
      // Allowed chars: 0-9 a-z A-Z -._= (no ":").
      const sessionNonce = randomUUID().replace(/-/g, "").slice(0, 16);
      const documentKey = [
        base.threadId || published.id,
        String(base.dvID ?? 0),
        published.id,
        sessionNonce,
      ]
        .join("_")
        .replace(/[^0-9A-Za-z\-._=]/g, "_")
        .slice(0, 128);

      const sessionToken = await signEditorSessionToken(onlyOffice.jwtSecret, {
        organizationId,
        repositoryId,
        nodeId: published.id,
        userId: subjectId,
        fileName: published.name,
        bucket: storageInfo.Bucket,
      });

      const callbackUrl =
        `${callbackBase}/document-repositories/${encodeURIComponent(repositoryId)}` +
        `/nodes/${encodeURIComponent(published.id)}/editor-callback` +
        `?imsToken=${encodeURIComponent(sessionToken)}`;

      const userName =
        actor.email?.trim() || actor.subjectId || "Document editor";

      const configPayload = {
        documentType: officeInfo.documentType,
        document: {
          fileType: officeInfo.extension,
          key: documentKey,
          title: published.name,
          url: documentUrl,
          // Skip OnlyOffice's internal PDF probe (checkExtendedPDF →
          // /downloadfile) which 403s when key/JWT are wrong; open as
          // a regular PDF, not a fillable form.
          ...(officeInfo.documentType === "pdf" ? { isForm: false } : {}),
        },
        editorConfig: {
          mode: "edit" as const,
          callbackUrl,
          user: { id: subjectId, name: userName },
          customization: { forcesave: true, autosave: true },
        },
      };

      const token = await signOnlyOfficePayload(
        onlyOffice.jwtSecret,
        configPayload
      );

      return {
        documentServerUrl: onlyOffice.publicUrl.replace(/\/+$/, ""),
        config: { ...configPayload, token },
      };
    },

    /**
     * OnlyOffice Document Server save callback. Verifies the session JWT,
     * stores the saved bytes, and creates a new version via addVersion.
     * Returns OnlyOffice's `{ error: 0 | 1 }` shape (not the IMS envelope).
     */
    async handleEditorCallback(
      repositoryId: string,
      nodeId: string,
      imsToken: string,
      body: OnlyOfficeCallbackBody
    ): Promise<{ error: number }> {
      if (!onlyOffice.enabled) {
        return { error: 1 };
      }

      let claims;
      try {
        claims = await verifyEditorSessionToken(
          onlyOffice.jwtSecret,
          imsToken
        );
      } catch {
        return { error: 1 };
      }

      if (claims.repositoryId !== repositoryId || claims.nodeId !== nodeId) {
        return { error: 1 };
      }

      const status = Number(body.status ?? 0);
      if (!ONLYOFFICE_SAVE_STATUSES.has(status)) {
        return { error: 0 };
      }

      const downloadUrl = typeof body.url === "string" ? body.url.trim() : "";
      if (!downloadUrl) {
        return { error: 1 };
      }

      const officeInfo = resolveOnlyOfficeFileInfo(claims.fileName);
      if (!officeInfo) {
        return { error: 1 };
      }

      let bytes: Buffer;
      try {
        const response = await fetch(downloadUrl);
        if (!response.ok) {
          return { error: 1 };
        }
        bytes = Buffer.from(await response.arrayBuffer());
      } catch {
        return { error: 1 };
      }

      // Autosave/forcesave with no real change: keep the current version.
      const unchanged = await trees.findById(
        claims.organizationId,
        claims.nodeId
      );
      if (
        unchanged &&
        (await ensureChecksum(claims.organizationId, unchanged)) ===
          sha256Hex(bytes)
      ) {
        return { error: 0 };
      }

      let storageInfo;
      try {
        storageInfo = await files.writeStoredFile({
          fileName: claims.fileName,
          bucket: claims.bucket,
          contentType: officeInfo.contentType,
          body: bytes,
        });
      } catch {
        return { error: 1 };
      }

      const actorIdentity: SecurityIdentity = {
        subjectId: claims.userId,
        organizationId: claims.organizationId,
      };

      const published = await trees.findById(
        claims.organizationId,
        claims.nodeId
      );
      if (!published?.documentData) {
        return { error: 1 };
      }

      const priorAuthorisers =
        published.documentData.authorisation
          ?.map((entry) => entry.userId)
          .filter(Boolean) ?? [];
      const authorisation =
        priorAuthorisers.length > 0 ? priorAuthorisers : [claims.userId];

      try {
        await api.addVersion(actorIdentity, repositoryId, nodeId, {
          parentNodeId: published.parentNodeId,
          storageInfo,
          owners: published.documentData.owners,
          authorisation,
          changeNote: "Edited in the online editor",
        });
      } catch {
        try {
          await files.deleteStoredFile(storageInfo);
        } catch {
          // Non-fatal cleanup.
        }
        return { error: 1 };
      }

      return { error: 0 };
    },

    async moveNode(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: MoveNodeInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }

      const parentNodeId = input.parentNodeId ?? null;
      if (parentNodeId) {
        const parent = await requireNode(organizationId, parentNodeId);
        if (parent.repositoryId !== repositoryId || parent.type !== "folder") {
          throw new ValidationAppError("Invalid target folder");
        }
        if (parent.id === node.id) {
          throw new ValidationAppError("Cannot move a node into itself");
        }
      }
      await assertFolderDepth(organizationId, parentNodeId);

      if (parentNodeId !== node.parentNodeId) {
        const clash = await trees.findActiveByName(
          organizationId,
          repositoryId,
          parentNodeId,
          node.name
        );
        if (clash) {
          throw new ConflictError(
            `A folder or document named "${node.name}" already exists at the target location`
          );
        }
      }

      await trees.moveFamily(organizationId, node, parentNodeId, subjectId);
      const moved = await requireNode(organizationId, nodeId);
      if (parentNodeId !== node.parentNodeId) {
        const who = await userActor(subjectId, actor.email);
        const target = parentNodeId
          ? (await trees.findById(organizationId, parentNodeId))?.name
          : null;
        await logEvent(
          organizationId,
          moved,
          "moved",
          who,
          `${who.name} moved ${node.name} to ${target ? `the folder ${target}` : "the repository root"}.`,
          { fromParentId: node.parentNodeId, toParentId: parentNodeId }
        );
      }
      return moved;
    },

    async changeRepository(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: ChangeRepositoryInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }
      const targetId = input.repositoryId;
      await requireRepository(organizationId, targetId);
      const parentNodeId = input.parentNodeId ?? null;
      if (parentNodeId) {
        const parent = await requireNode(organizationId, parentNodeId);
        if (parent.repositoryId !== targetId || parent.type !== "folder") {
          throw new ValidationAppError("Invalid target folder");
        }
      }

      const clash = await trees.findActiveByName(
        organizationId,
        targetId,
        parentNodeId,
        node.name
      );
      if (clash) {
        throw new ConflictError(
          `A folder or document named "${node.name}" already exists in the target repository`
        );
      }

      await trees.changeRepositoryForFamily(
        organizationId,
        node,
        targetId,
        parentNodeId,
        subjectId
      );
      const movedNode = await requireNode(organizationId, nodeId);
      {
        const who = await userActor(subjectId, actor.email);
        const [from, to] = await Promise.all([
          repositories.findById(organizationId, repositoryId).catch(() => null),
          repositories.findById(organizationId, targetId).catch(() => null),
        ]);
        await logEvent(
          organizationId,
          movedNode,
          "repository_changed",
          who,
          `${who.name} moved ${node.name} from ${from?.name ?? "its repository"} to ${to?.name ?? "another repository"}.`,
          { fromRepositoryId: repositoryId, toRepositoryId: targetId }
        );
      }
      return movedNode;
    },

    async softDeleteNode(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<{ id: string; movedToBin: true }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "delete");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }

      // Pending/Rejected are sibling version nodes — withdraw only that node so
      // the live Published (and Archived) copies stay intact.
      const withdrawOnly =
        node.type === "document" &&
        (node.status === "Pending" || node.status === "Rejected");

      if (withdrawOnly) {
        const deleted = await trees.softDeleteById(
          organizationId,
          node.id,
          subjectId
        );
        if (!deleted) {
          throw new NotFoundError("Document node not found");
        }
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "deleted",
          who,
          `${who.name} withdrew the ${node.status.toLowerCase()} version of ${node.name} to the bin.`
        );
        return { id: nodeId, movedToBin: true };
      }

      const binList = await trees.listChildren(organizationId, repositoryId, {
        page: 1,
        pageSize: 20,
        parentNodeId: node.parentNodeId,
        deleted: true,
        search: node.name,
      });
      const deletedSameName = binList.items.find(
        (item) => item.name === node.name && item.status === "Published"
      );
      if (deletedSameName) {
        throw new ConflictError(
          "Cannot soft-delete: a published item with this name already sits in the bin"
        );
      }

      await trees.softDeleteFamily(organizationId, node, subjectId);
      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "deleted",
          who,
          `${who.name} moved ${node.type === "folder" ? "the folder " : ""}${node.name} to the bin.`
        );
      }
      return { id: nodeId, movedToBin: true };
    },

    async restoreNode(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId, {
        includeDeleted: true,
      });
      if (node.repositoryId !== repositoryId || !node.deletedAt) {
        throw new NotFoundError("Deleted document node not found");
      }
      assertRestorable(node.deletedAt);

      const restoreOnly =
        node.type === "document" &&
        (node.status === "Pending" || node.status === "Rejected");

      if (restoreOnly) {
        // May sit beside a live Published sibling — restore this node only.
        const livePending = await trees.findActiveByName(
          organizationId,
          repositoryId,
          node.parentNodeId,
          node.name,
          { status: node.status }
        );
        if (livePending && livePending.id !== node.id) {
          throw new ConflictError(
            `Cannot restore: a ${node.status.toLowerCase()} copy already exists in the live folder`
          );
        }
        const restored = await trees.restoreById(
          organizationId,
          node.id,
          subjectId
        );
        if (!restored) {
          throw new NotFoundError("Deleted document node not found");
        }
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          restored,
          "restored",
          who,
          `${who.name} restored the ${node.status.toLowerCase()} version of ${node.name} from the bin.`
        );
        return restored;
      }

      const live = await trees.findActiveByName(
        organizationId,
        repositoryId,
        node.parentNodeId,
        node.name,
        { status: "Published" }
      );
      if (live) {
        throw new ConflictError(
          "Cannot restore: a published copy already exists in the live folder"
        );
      }

      await trees.restoreFamily(organizationId, node, subjectId, binCutoff());
      const restoredNode = await requireNode(organizationId, nodeId);
      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          restoredNode,
          "restored",
          who,
          `${who.name} restored ${node.type === "folder" ? "the folder " : ""}${node.name} from the bin.`
        );
      }
      return restoredNode;
    },

    async hardDeleteNode(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<{ id: string; deleted: true }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "delete");
      await requireRepository(organizationId, repositoryId, {
        includeDeleted: true,
      });
      const node = await requireNode(organizationId, nodeId, {
        includeDeleted: true,
      });
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }

      const hardDeleteOnly =
        node.type === "document" &&
        (node.status === "Pending" || node.status === "Rejected");

      const toDelete: DocumentTreeNode[] = hardDeleteOnly
        ? [node]
        : await (async () => {
            // Hard-delete the whole name family at that location.
            const family = await trees.listChildren(
              organizationId,
              repositoryId,
              {
                page: 1,
                pageSize: 200,
                parentNodeId: node.parentNodeId,
                deleted: node.deletedAt != null,
                search: node.name,
              }
            );
            const targets = family.items.filter(
              (item) => item.name === node.name
            );
            return targets.length > 0 ? targets : [node];
          })();

      for (const item of toDelete) {
        if (item.documentData?.storageInfo) {
          try {
            await files.deleteStoredFile(item.documentData.storageInfo);
          } catch {
            // continue
          }
        }
        await deleteRenditionFile(item);
        await trees.hardDeleteById(organizationId, item.id);
      }
      // The node is gone; its audit chain is kept (append-only) as evidence.
      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "permanently_deleted",
          who,
          `${who.name} permanently deleted ${node.name} (${toDelete.length} version(s)).`,
          { nodeIds: toDelete.map((item) => item.id) }
        );
      }
      return { id: nodeId, deleted: true };
    },

    async addAuthoriser(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      userId: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      const retrospective = awaitingRetrospectiveApproval(node);
      if (
        node.repositoryId !== repositoryId ||
        node.type !== "document" ||
        (node.status !== "Pending" && !retrospective)
      ) {
        throw new ValidationAppError(
          "Authorisers can only be added on Pending documents, or on a published policy, procedure, process or legal document that was never approved"
        );
      }
      // On a live document a fresh request supersedes earlier rejections
      // (they stay in the audit trail): otherwise one "no" would keep it on
      // the "published without approval" report even after it is approved.
      const auth = (node.documentData?.authorisation ?? []).filter(
        (entry) => !(retrospective && entry.status === "Rejected")
      );
      if (auth.some((entry) => entry.userId === userId)) {
        throw new ConflictError("Authoriser already assigned");
      }

      const updated = await trees.updateOne(organizationId, nodeId, {
        "documentData.authorisation": [
          ...auth.map((entry) => ({
            ...(entry.id ? { _id: entry.id } : {}),
            userId: entry.userId,
            status: entry.status,
            handledOn: entry.handledOn,
            message: entry.message,
          })),
          {
            userId,
            status: "Pending",
            handledOn: null,
            message: "",
          },
        ],
        updatedBy: subjectId,
        updatedOn: new Date(),
      });
      if (!updated) throw new NotFoundError("Document node not found");

      await notifyAuthorisationRequested({
        organizationId,
        createdBy: subjectId,
        authoriserIds: [userId],
        documentName: node.name,
        reference: node.reference,
        repositoryId,
        nodeId: node.id,
        retrospective,
      });
      {
        const [who, approver] = await Promise.all([
          userActor(subjectId, actor.email),
          userActor(userId),
        ]);
        await logEvent(
          organizationId,
          updated,
          "authoriser_added",
          who,
          `${who.name} asked ${approver.name} to approve ${node.name}.`,
          { approverId: userId }
        );
      }
      return updated;
    },

    async removeAuthoriser(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      authorisationId: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      const retrospective = awaitingRetrospectiveApproval(node);
      if (
        node.repositoryId !== repositoryId ||
        node.type !== "document" ||
        (node.status !== "Pending" && !retrospective)
      ) {
        throw new ValidationAppError(
          "Authorisers can only be removed on Pending documents"
        );
      }
      const next = (node.documentData?.authorisation ?? []).filter(
        (entry) =>
          entry.id !== authorisationId ||
          // On a live document, only an unanswered request can be withdrawn.
          (retrospective && entry.status !== "Pending")
      );
      if (next.length === (node.documentData?.authorisation ?? []).length) {
        throw new NotFoundError("Authorisation entry not found");
      }

      const updated = await trees.updateOne(organizationId, nodeId, {
        "documentData.authorisation": next.map((entry) => ({
          ...(entry.id ? { _id: entry.id } : {}),
          userId: entry.userId,
          status: entry.status,
          handledOn: entry.handledOn,
          message: entry.message,
        })),
        updatedBy: subjectId,
        updatedOn: new Date(),
      });
      if (!updated) throw new NotFoundError("Document node not found");
      return updated;
    },

    async decideAuthorisation(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      authorisationId: string,
      input: DecideAuthorisationInput
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      const retrospective = awaitingRetrospectiveApproval(node);
      if (
        node.repositoryId !== repositoryId ||
        node.type !== "document" ||
        (node.status !== "Pending" && !retrospective)
      ) {
        throw new ValidationAppError("Document is not pending authorisation");
      }

      const auth = [...(node.documentData?.authorisation ?? [])];
      const index = auth.findIndex((entry) => entry.id === authorisationId);
      if (index < 0) throw new NotFoundError("Authorisation entry not found");
      const currentEntry = auth[index];
      if (!currentEntry) {
        throw new NotFoundError("Authorisation entry not found");
      }
      if (currentEntry.userId !== subjectId) {
        throw new ForbiddenError(
          "Only the assigned authoriser can decide this request"
        );
      }
      if (currentEntry.status !== "Pending") {
        throw new ConflictError("Authorisation already decided");
      }

      auth[index] = {
        id: currentEntry.id,
        userId: currentEntry.userId,
        status: input.status,
        handledOn: new Date(),
        message: input.message?.trim() ?? "",
      };

      let nextStatus: "Pending" | "Published" | "Rejected" = "Pending";
      if (retrospective) {
        // Already live: record the decision on this version, keep it live.
        // A rejection keeps it on the "published without approval" report.
        nextStatus = "Published";
      } else if (input.status === "Rejected") {
        nextStatus = "Rejected";
      } else if (auth.every((entry) => entry.status === "Approved")) {
        nextStatus = "Published";
      }

      const $set: Record<string, unknown> = {
        status: nextStatus,
        "documentData.authorisation": auth.map((entry) => ({
          ...(entry.id ? { _id: entry.id } : {}),
          userId: entry.userId,
          status: entry.status,
          handledOn: entry.handledOn,
          message: entry.message,
        })),
        updatedBy: subjectId,
        updatedOn: new Date(),
      };

      if (nextStatus === "Published" && !retrospective) {
        const currentDv = node.documentData?.dvID ?? 0;
        const siblings = await trees.listChildren(
          organizationId,
          repositoryId,
          {
            page: 1,
            pageSize: 50,
            parentNodeId: node.parentNodeId,
            search: node.name,
          }
        );
        const maxDv = siblings.items
          .filter(
            (item) =>
              item.name === node.name &&
              item.type === "document" &&
              item.status === "Published"
          )
          .reduce(
            (max, item) => Math.max(max, item.documentData?.dvID ?? 0),
            currentDv
          );
        $set["documentData.dvID"] = maxDv + 1;
      }

      if (input.status === "Approved" && input.evidenceType) {
        Object.assign($set, evidenceSet(input.evidenceType, subjectId));
      }

      const updated = await trees.updateOne(organizationId, nodeId, $set);
      if (!updated) throw new NotFoundError("Document node not found");

      if (nextStatus === "Published" && !retrospective) {
        await trees.archivePublishedSibling(
          organizationId,
          repositoryId,
          node.parentNodeId,
          node.name,
          node.id
        );
        await classifyOnPublish(organizationId, updated);
      }

      {
        const who = await userActor(subjectId, actor.email);
        const verb = input.status === "Approved" ? "approved" : "rejected";
        const note = input.message?.trim() ? ` Note: "${input.message.trim()}"` : "";
        await logEvent(
          organizationId,
          updated,
          input.status === "Approved" ? "approved" : "rejected",
          who,
          retrospective
            ? `${who.name} ${verb} the already-published ${node.name} retrospectively.${note}`
            : `${who.name} ${verb} ${node.name}.${note}`,
          { decision: input.status, retrospective }
        );
        if (nextStatus === "Published" && !retrospective) {
          const version = updated.documentData?.dvID ?? 0;
          await logEvent(
            organizationId,
            updated,
            "published",
            SYSTEM_ACTOR,
            `${node.name} was published as version ${version} after all approvers approved it.`,
            { version }
          );
        }
      }
      await notifyUsers(
        organizationId,
        subjectId,
        node.documentData?.owners ?? [],
        `Document authorisation ${input.status.toLowerCase()}`,
        `"${node.name}" was ${input.status.toLowerCase()} by an authoriser.`,
        node.id
      );
      return updated;
    },

    /**
     * Report: live policies, procedures, processes and legal documents whose
     * current version was published without an approval.
     */
    async listUnapprovedDocuments(
      identity: SecurityIdentity | null | undefined
    ): Promise<{ items: UnapprovedDocumentRow[]; total: number }> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const listed = await trees.listUnapprovedControlled(organizationId);
      const ctx = await evidenceContext(organizationId);
      // Hide documents nobody can open or approve: in a deleted repository
      // or folder (orphans from V4), or whose file is missing from storage
      // (migrated records without their file).
      const reachable = listed.items.filter(
        (node) =>
          ctx.repositoryActive(node.repositoryId) &&
          ctx.folderChainActive(node.parentNodeId)
      );
      const present = await mapWithConcurrency(
        reachable,
        10,
        async (node) => {
          const meta = node.documentData?.storageInfo;
          if (!meta) return false;
          return files.storedFileExists
            ? files.storedFileExists(meta)
            : true;
        }
      );
      const items = reachable.filter((_node, index) => present[index]);
      const total = listed.total - (listed.items.length - items.length);
      if (items.length === 0) return { items: [], total };
      return {
        total,
        items: items.map((node) => {
          const auth = node.documentData?.authorisation ?? [];
          return {
            id: node.id,
            repositoryId: node.repositoryId,
            repositoryName: ctx.repositoryName(node.repositoryId),
            reference: node.reference,
            name: node.name,
            path: ctx.pathOf(node.parentNodeId),
            purpose: node.documentData?.purpose ?? "Document",
            createdBy: node.createdBy,
            createdOn: node.createdOn,
            approval: auth.some((entry) => entry.status === "Rejected")
              ? "rejected"
              : auth.length > 0
                ? "pending"
                : "none",
            pendingApproverIds: auth
              .filter((entry) => entry.status === "Pending")
              .map((entry) => entry.userId),
            sourceModule: node.documentData?.sourceModule ?? null,
          };
        }),
      };
    },

    /**
     * Every certificate uploaded so far, wherever it is filed: company
     * certificates (Tender), training certificates (Training records) and
     * equipment certificates (Inventory checks). Each is a controlled
     * document in its module's library; orphans and missing files are hidden.
     */
    async listCertificates(
      identity: SecurityIdentity | null | undefined
    ): Promise<{
      items: CertificateDocumentRow[];
      counts: Record<CertificateCategory, number>;
    }> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const prefixOf = (key: string): CertificateCategory | null =>
        CERTIFICATE_CATEGORIES.find((category) =>
          key.startsWith(CERTIFICATE_SOURCE_PREFIXES[category])
        ) ?? null;
      const [nodes, ctx] = await Promise.all([
        trees.listBySourceKeyPrefixes(
          organizationId,
          CERTIFICATE_CATEGORIES.map((c) => CERTIFICATE_SOURCE_PREFIXES[c])
        ),
        evidenceContext(organizationId),
      ]);
      const reachable = nodes.filter(
        (node) =>
          node.documentData?.storageInfo &&
          ctx.repositoryActive(node.repositoryId) &&
          ctx.folderChainActive(node.parentNodeId)
      );
      const present = await mapWithConcurrency(reachable, 10, async (node) =>
        files.storedFileExists
          ? files.storedFileExists(node.documentData!.storageInfo)
          : true
      );
      const counts: Record<CertificateCategory, number> = {
        company: 0,
        training: 0,
        equipment: 0,
      };
      const items: CertificateDocumentRow[] = [];
      reachable.forEach((node, index) => {
        if (!present[index]) return;
        const category = prefixOf(node.documentData?.sourceKey ?? "");
        if (!category) return;
        counts[category] += 1;
        const evidence = node.documentData?.evidenceType;
        items.push({
          id: node.id,
          repositoryId: node.repositoryId,
          repositoryName: ctx.repositoryName(node.repositoryId),
          reference: node.reference,
          name: node.name,
          fileName: node.documentData?.storageInfo?.Name || node.name,
          category,
          sourceModule: node.documentData?.sourceModule ?? null,
          sourceLabel: node.documentData?.sourceLabel ?? null,
          path: ctx.pathOf(node.parentNodeId),
          evidenceType: isDocumentEvidenceKind(evidence) ? evidence : null,
          // Company certificates file their expiry as the review date.
          expires:
            category === "company" ? node.documentData?.reviewDate ?? null : null,
          createdBy: node.createdBy,
          createdOn: node.createdOn,
        });
      });
      return { items, counts };
    },

    /**
     * Documents recycle bin: every document or folder binned on its own in
     * the last BIN_RETENTION_DAYS days (items binned with a repository come
     * back with it), one row per binning, with who binned it.
     */
    async listBinnedNodes(
      identity: SecurityIdentity | null | undefined,
      query: { search?: string } = {}
    ): Promise<{ items: BinnedNodeRow[]; retentionDays: number }> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const binnedRepoIds = await repositories.listBinnedIds(organizationId);
      const nodes = await trees.listBinned(organizationId, {
        since: binCutoff(),
        excludeRepositoryIds: binnedRepoIds,
        search: query.search,
      });
      if (nodes.length === 0) {
        return { items: [], retentionDays: BIN_RETENTION_DAYS };
      }

      // One row per binning: a document's versions are binned together.
      const groups = new Map<string, DocumentTreeNode[]>();
      for (const node of nodes) {
        const key = [
          node.repositoryId,
          node.parentNodeId ?? "",
          node.type,
          node.name,
          node.deletedAt!.getTime(),
        ].join("|");
        const list = groups.get(key) ?? [];
        list.push(node);
        groups.set(key, list);
      }

      const [folders, repos] = await Promise.all([
        trees.listFolderIndex(organizationId, { includeDeleted: true }),
        repositories.listAllActive(organizationId),
      ]);
      const repoNames = new Map(repos.map((repo) => [repo.id, repo.name]));
      const pathOf = (parentNodeId: string | null) => {
        const parts: string[] = [];
        let cursor = parentNodeId;
        for (let depth = 0; cursor && depth < MAX_FOLDER_DEPTH; depth += 1) {
          const folder = folders.get(cursor);
          if (!folder) break;
          parts.unshift(folder.name);
          cursor = folder.parentNodeId;
        }
        return parts.join(" / ");
      };

      const binnerIds = [
        ...new Set(nodes.map((node) => node.deletedBy).filter(Boolean)),
      ] as string[];
      const names = new Map<string, string>();
      await Promise.all(
        binnerIds.map(async (id) => {
          names.set(id, (await userActor(id)).name);
        })
      );

      const rank: Record<string, number> = {
        Published: 0,
        Pending: 1,
        Rejected: 2,
        Archived: 3,
      };
      const items: BinnedNodeRow[] = [...groups.values()].map((members) => {
        const lead = [...members].sort(
          (a, b) =>
            (rank[a.status] ?? 9) - (rank[b.status] ?? 9) ||
            (b.documentData?.dvID ?? 0) - (a.documentData?.dvID ?? 0)
        )[0]!;
        const deletedAt = lead.deletedAt!;
        return {
          id: lead.id,
          repositoryId: lead.repositoryId,
          repositoryName: repoNames.get(lead.repositoryId) ?? "",
          reference: lead.reference,
          name: lead.name,
          type: lead.type,
          status: lead.status,
          path: pathOf(lead.parentNodeId),
          versions: members.length,
          deletedAt,
          deletedBy: lead.deletedBy,
          deletedByName: lead.deletedBy
            ? (names.get(lead.deletedBy) ?? "Unknown")
            : "Unknown",
          restorableUntil: restorableUntil(deletedAt),
        };
      });
      items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
      return { items, retentionDays: BIN_RETENTION_DAYS };
    },

    /** "Documents X of N count as evidence" plus the review backlog. */
    async evidenceCoverage(
      identity: SecurityIdentity | null | undefined
    ): Promise<DocumentEvidenceCoverage> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const [counts, canConfirm] = await Promise.all([
        trees.evidenceCoverage(organizationId),
        canConfirmEvidence(subjectId, organizationId),
      ]);
      return { ...counts, canConfirm };
    },

    /**
     * ALICE proposes an evidence type for up to `limit` unclassified
     * documents. Nothing counts until an admin confirms. Call again while
     * `remaining` > 0.
     */
    async suggestEvidenceTypes(
      identity: SecurityIdentity | null | undefined,
      input: { limit: number }
    ): Promise<SuggestEvidenceResult> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertCanConfirmEvidence(actor, subjectId, organizationId);

      const nodes = await trees.listEvidenceCandidates(
        organizationId,
        input.limit
      );
      if (nodes.length === 0) {
        return { scanned: 0, suggested: 0, remaining: 0, source: "rules" };
      }
      const ctx = await evidenceContext(organizationId);
      const candidates: EvidenceCandidate[] = nodes.map((node) => ({
        id: node.id,
        name: node.name,
        path: ctx.pathOf(node.parentNodeId),
        repositoryName: ctx.repositoryName(node.repositoryId),
        purpose: node.documentData?.purpose ?? "Document",
      }));

      const fromAlice = await evidenceClassifier.classify(
        organizationId,
        candidates
      );
      const source: "alice" | "rules" = fromAlice ? "alice" : "rules";
      const byId = new Map<string, EvidenceClassification>(
        (fromAlice ?? []).map((row) => [row.id, row])
      );
      const now = new Date();
      const rows: Array<{ id: string; suggestion: DocumentEvidenceSuggestion }> =
        [];
      for (const candidate of candidates) {
        const rule = classifyByRules(candidate);
        // ALICE first; rules cover anything ALICE skipped. Without ALICE a
        // no-match means "none", so the document leaves the queue.
        const pick: EvidenceClassification = byId.get(candidate.id) ??
          rule ?? {
            id: candidate.id,
            type: "none",
            confidence: fromAlice ? 0.5 : 0.3,
            reason: "Name does not identify a rated evidence document",
          };
        rows.push({
          id: candidate.id,
          suggestion: {
            type: pick.type,
            confidence: pick.confidence,
            reason: pick.reason,
            source: byId.has(candidate.id) ? "alice" : "rules",
            suggestedAt: now,
          },
        });
      }
      const suggested = await trees.setEvidenceSuggestions(
        organizationId,
        rows
      );
      const remaining = await trees.countEvidenceCandidates(organizationId);
      return { scanned: candidates.length, suggested, remaining, source };
    },

    async listEvidenceSuggestions(
      identity: SecurityIdentity | null | undefined,
      query: ListEvidenceSuggestionsQuery
    ): Promise<PaginatedEvidenceSuggestions> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const { items, total } = await trees.listEvidenceSuggestions(
        organizationId,
        query.page,
        query.pageSize,
        query.kind
      );
      const ctx = await evidenceContext(organizationId);
      const rows: EvidenceSuggestionRow[] = [];
      for (const node of items) {
        const suggestion = node.documentData?.evidenceSuggestion;
        if (!suggestion) continue;
        rows.push({
          id: node.id,
          repositoryId: node.repositoryId,
          repositoryName: ctx.repositoryName(node.repositoryId),
          reference: node.reference,
          name: node.name,
          path: ctx.pathOf(node.parentNodeId),
          purpose: node.documentData?.purpose ?? "Document",
          reviewDate: node.documentData?.reviewDate ?? null,
          suggestion,
        });
      }
      return {
        items: rows,
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize) || 1),
      };
    },

    /**
     * Admin confirms (or overrides) evidence types. Applies to every version
     * in each document's family so the next version keeps it.
     */
    async confirmEvidenceTypes(
      identity: SecurityIdentity | null | undefined,
      input: ConfirmEvidenceInput
    ): Promise<{ confirmed: number; evidence: number }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertCanConfirmEvidence(actor, subjectId, organizationId);

      let confirmed = 0;
      let evidence = 0;
      const seen = new Set<string>();
      for (const item of input.items) {
        if (seen.has(item.nodeId)) continue;
        seen.add(item.nodeId);
        const node = await trees.findById(organizationId, item.nodeId);
        if (!node || node.type !== "document" || node.deletedAt) continue;
        await trees.updateManyByFamily(
          organizationId,
          {
            repositoryId: node.repositoryId,
            parentNodeId: node.parentNodeId,
            name: node.name,
          },
          {
            ...evidenceSet(item.evidenceType, subjectId),
            updatedBy: subjectId,
            updatedOn: new Date(),
          }
        );
        confirmed += 1;
        if (item.evidenceType !== "none") evidence += 1;
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "evidence_type_set",
          who,
          `${who.name} set the evidence type of ${node.name} to ${DOCUMENT_EVIDENCE_LABELS[item.evidenceType]}.`,
          { evidenceType: item.evidenceType }
        );
      }
      return { confirmed, evidence };
    },

    async listPublishedDocuments(
      identity: SecurityIdentity | null | undefined,
      query: ListPublishedDocumentsQuery
    ): Promise<PaginatedDocumentNodes> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return trees.listPublished(organizationId, query);
    },

    async getPublishedDocumentForOrganization(
      organizationId: string,
      id: string
    ): Promise<DocumentTreeNode | null> {
      const node = await trees.findById(organizationId, id);
      if (!node || node.type !== "document" || node.status !== "Published") {
        return null;
      }
      return node;
    },

    /**
     * Resolve a document tree node by id (any status) for deep-links from
     * compliance evidence and similar cross-module references.
     */
    async getDocumentTreeNode(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<DocumentTreeNode> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const node = await trees.findById(organizationId, id);
      if (!node || node.type !== "document") {
        throw new NotFoundError("Document not found");
      }
      return node;
    },

    async listPublishedForOrganization(
      organizationId: string,
      query: ListPublishedDocumentsQuery
    ): Promise<PaginatedDocumentNodes> {
      return trees.listPublished(organizationId, query);
    },

    /** Register a file uploaded in training/inventory/supplier/tender into DM. */
    registerModuleDocument,

    /**
     * Share a document by email (spec §2): creates a 2-day limited-access
     * token per recipient; the emailed link resolves (via
     * resolveShareToken) to a fresh signed view URL.
     */
    async shareDocument(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: { emails: string[]; message?: string }
    ): Promise<{ sharedWith: string[]; expiresAt: Date }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new NotFoundError("Document node not found");
      }
      if (!node.documentData?.storageInfo) {
        throw new ValidationAppError("Document has no stored file to share");
      }

      const emails = [...new Set(input.emails.map((e) => e.toLowerCase()))];
      const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

      for (const email of emails) {
        const rawToken = generateAccessToken();
        await accessTokens.create({
          organizationId,
          documentNodeId: node.id,
          purpose: "share",
          rawToken,
          recipientEmail: email,
          createdBy: subjectId,
          expiresAt,
        });
        const link = `${accessLinkBaseUrl}/api/v1/document-shares/${rawToken}`;
        if (deps.email) {
          try {
            const rendered = renderEmail(
              "document-shared",
              {
                documentName: node.name,
                ...(input.message ? { message: input.message } : {}),
                viewUrl: link,
              },
              { branding: await brandingFor(organizationId) }
            );
            await deps.email.sendDocumentEmail({
              to: [email],
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
              organizationId,
            });
          } catch {
            // Non-fatal — token exists; sender can share the link again.
          }
        }
      }

      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "shared",
          who,
          `${who.name} shared ${node.name} by e-mail with ${emails.join(", ")} (link valid for 2 days).`,
          { recipients: emails, expiresAt: expiresAt.toISOString() }
        );
      }
      return { sharedWith: emails, expiresAt };
    },

    /** Public: resolve a share token to a fresh signed view URL. */
    async resolveShareToken(rawToken: string): Promise<string> {
      const record = await accessTokens.findByRawToken(rawToken);
      if (
        !record ||
        record.purpose !== "share" ||
        record.invalidatedAt ||
        record.expiresAt.getTime() < Date.now()
      ) {
        throw new NotFoundError("Share link is invalid or has expired");
      }
      const node = await trees.findById(
        record.organizationId,
        record.documentNodeId,
        { includeDeleted: true }
      );
      if (!node?.documentData?.storageInfo || node.deletedAt) {
        throw new NotFoundError("Shared document is no longer available");
      }
      await accessTokens.markUsed(record.id);
      const viewer: AuditActor = record.recipientEmail
        ? { kind: "external", id: null, name: record.recipientEmail, email: record.recipientEmail }
        : SYSTEM_ACTOR;
      await logEvent(
        record.organizationId,
        node,
        "share_link_opened",
        viewer,
        `${viewer.name} opened the shared link to ${node.name}.`
      );
      return files.createViewUrl(node.documentData.storageInfo);
    },

    // -----------------------------------------------------------------
    // Electronic signatures (spec §2/§10, full parity epic)
    // -----------------------------------------------------------------

    async inviteSignatures(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      input: InviteSignaturesInput
    ): Promise<DocumentSignature[]> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId || node.type !== "document") {
        throw new NotFoundError("Document node not found");
      }
      if (node.status !== "Published") {
        throw new ValidationAppError(
          "Only published documents can be sent for signature"
        );
      }
      if (!input.signatureLocations?.length) {
        throw new ValidationAppError(
          "At least one signature location is required"
        );
      }
      const documentFileKey = storedFileKey(node);
      if (!documentFileKey) {
        throw new ValidationAppError("Document has no stored file to sign");
      }
      // Office files are signed on their PDF copy, which must exist first.
      const renditionKind = renditionKindOf(node);
      if (renditionKind === "none") {
        throw new ValidationAppError(
          "Only PDF and Office documents can be sent for signature"
        );
      }
      if (renditionKind === "convert" && renditionStateOf(node).status !== "ready") {
        throw new ValidationAppError(
          "The PDF copy of this document is still being prepared for signing. Try again in a moment."
        );
      }
      // Pin the request to the exact version/file the invitee is asked to sign.
      const snapshot = {
        documentVersion: node.documentData?.dvID ?? 0,
        documentFileKey,
      };

      const created: DocumentSignature[] = [];
      const internalUsers = input.internalUsers ?? [];
      for (const user of internalUsers) {
        const record = await signatures.create({
          organizationId,
          repositoryId,
          documentNodeId: node.id,
          inviteeType: "user",
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          message: input.message ?? "",
          status: "Pending",
          signatureLocations: input.signatureLocations,
          ...snapshot,
          lastOpenedAt: null,
          signedAt: null,
          createdBy: subjectId,
        });
        created.push(record);
        await notifyUsers(
          organizationId,
          subjectId,
          [user.userId],
          "Signature requested",
          `You have been invited to sign "${node.name}".`,
          node.id
        );
      }

      for (const email of input.externalEmails ?? []) {
        const record = await signatures.create({
          organizationId,
          repositoryId,
          documentNodeId: node.id,
          inviteeType: "email",
          email,
          displayName: email,
          message: input.message ?? "",
          status: "Pending",
          signatureLocations: input.signatureLocations,
          ...snapshot,
          lastOpenedAt: null,
          signedAt: null,
          createdBy: subjectId,
        });
        created.push(record);
        await sendExternalInviteEmail(record, node.name, node.id);
      }

      if (created.length === 0) {
        throw new ValidationAppError(
          "Select at least one internal user or external email"
        );
      }

      await recomputeConformance(organizationId, node);
      {
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "signature_requested",
          who,
          `${who.name} asked ${created.map((r) => r.displayName).join(", ")} to sign version ${snapshot.documentVersion} of ${node.name}.`,
          {
            signatureIds: created.map((r) => r.id),
            version: snapshot.documentVersion,
            fileKey: snapshot.documentFileKey,
          }
        );
      }
      return created;
    },

    async listSignatures(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentSignature[]> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const node = await requireNode(organizationId, nodeId);
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }
      return signatures.listByNode(organizationId, nodeId);
    },

    async resendSignature(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      signatureId: string
    ): Promise<DocumentSignature> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const record = await signatures.findById(organizationId, signatureId);
      if (!record || record.documentNodeId !== nodeId) {
        throw new NotFoundError("Signature request not found");
      }
      const node = await requireNode(organizationId, nodeId);
      if (record.inviteeType === "email" && record.email) {
        await accessTokens.invalidateForSignature(record.id);
        await sendExternalInviteEmail(record, node.name, node.id);
      } else if (record.userId) {
        await notifyUsers(
          organizationId,
          subjectId,
          [record.userId],
          "Signature requested (resent)",
          `Reminder: you have been invited to sign "${node.name}".`,
          node.id
        );
      }
      const who = await userActor(subjectId, actor.email);
      await logEvent(
        organizationId,
        node,
        "signature_resent",
        who,
        `${who.name} resent the signature request for ${node.name} to ${record.displayName}.`,
        { signatureId: record.id }
      );
      return record;
    },

    async removeSignature(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      signatureId: string
    ): Promise<{ id: string; deleted: true }> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const record = await signatures.findById(organizationId, signatureId);
      if (!record || record.documentNodeId !== nodeId) {
        throw new NotFoundError("Signature request not found");
      }
      await accessTokens.invalidateForSignature(record.id);
      await signatures.deleteById(organizationId, record.id);
      const node = await trees.findById(organizationId, nodeId, {
        includeDeleted: true,
      });
      if (node) {
        await recomputeConformance(organizationId, node);
        const who = await userActor(subjectId, actor.email);
        await logEvent(
          organizationId,
          node,
          "signature_cancelled",
          who,
          `${who.name} cancelled the ${record.status.toLowerCase()} signature request for ${record.displayName} on ${node.name}.`,
          { signatureId: record.id, status: record.status }
        );
      }
      return { id: signatureId, deleted: true };
    },

    async listPreservedReviewers(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<Array<{ inviteeType: "user" | "email"; userId?: string; email?: string; displayName: string }>> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      await requireRepository(organizationId, repositoryId);
      const all = await signatures.listByNode(organizationId, nodeId);
      const seen = new Map<string, { inviteeType: "user" | "email"; userId?: string; email?: string; displayName: string }>();
      for (const row of all) {
        const key = row.inviteeType === "user" ? `user:${row.userId}` : `email:${row.email}`;
        if (!seen.has(key)) {
          seen.set(key, {
            inviteeType: row.inviteeType,
            userId: row.userId,
            email: row.email,
            displayName: row.displayName,
          });
        }
      }
      return [...seen.values()];
    },

    /**
     * Short-lived signed URL for a document's file. The only way the browser
     * gets at file bytes: payloads carry no bucket/key (lib/client-payload).
     */
    async getNodeFileUrl(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      disposition: "inline" | "attachment" = "inline"
    ): Promise<SignedFileUrl> {
      const { storageInfo } = await requireNodeFile(identity, repositoryId, nodeId);
      return signFileUrl(storageInfo, disposition);
    },

    /** Original file of a document version, streamed by the API. */
    async getNodeContent(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<StreamableFile> {
      const { node, storageInfo } = await requireNodeFile(
        identity,
        repositoryId,
        nodeId
      );
      return streamable(storageInfo, node.documentData?.checksum ?? null);
    },

    /**
     * The document as PDF: the original for PDFs, else its PDF copy once
     * ready. Streamed by the API (viewer and signature placement).
     */
    async getNodeRendition(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<StreamableFile> {
      const { node, storageInfo } = await requireNodeFile(
        identity,
        repositoryId,
        nodeId
      );
      const kind = renditionKindOf(node);
      if (kind === "pdf") {
        return streamable(storageInfo, node.documentData?.checksum ?? null);
      }
      if (kind === "none") {
        throw new NotFoundError("This document has no PDF version");
      }
      const rendition = currentRendition(node);
      if (rendition?.status !== "ready" || !rendition.storageInfo) {
        throw new ConflictError("The PDF copy of this document is not ready yet");
      }
      return {
        ...streamable(rendition.storageInfo, rendition.checksum),
        fileName: pdfCopyName(node.name),
      };
    },

    /**
     * State of a document's PDF copy, queueing it when missing or stale
     * (uploads from other modules, migrated documents). `retry` restarts a
     * failed one.
     */
    async ensureNodeRendition(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      options: { retry?: boolean } = {}
    ): Promise<DocumentRenditionState> {
      const { node } = await requireNodeFile(identity, repositoryId, nodeId);
      const { organizationId } = requireOrgIdentity(identity);
      return scheduleRendition(organizationId, node, options);
    },

    /** Worker entry point for one PDF-copy job (see DocumentRenditionJob). */
    processRendition,

    /** Signed copy of a signature request, streamed by the API. */
    async getSignedCopyContent(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      signatureId: string
    ): Promise<StreamableFile> {
      const record = await requireSignedCopy(
        identity,
        repositoryId,
        nodeId,
        signatureId
      );
      return streamable(
        record.signedCopy as DocumentFileMeta,
        record.signedCopyHash ?? null
      );
    },

    /** Short-lived signed URL for a signature request's signed copy. */
    async getSignedCopyUrl(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      signatureId: string,
      disposition: "inline" | "attachment" = "inline"
    ): Promise<SignedFileUrl> {
      const record = await requireSignedCopy(
        identity,
        repositoryId,
        nodeId,
        signatureId
      );
      return signFileUrl(record.signedCopy as DocumentFileMeta, disposition);
    },

    /** Audit trail for a document family (all versions), newest first. */
    async getAuditTrail(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string
    ): Promise<DocumentAuditTrail> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const node = await requireNode(organizationId, nodeId, {
        includeDeleted: true,
      });
      if (node.repositoryId !== repositoryId) {
        throw new NotFoundError("Document node not found");
      }
      const chainKey = auditChainKey(node);
      const [events, head] = await Promise.all([
        audit.listChain(organizationId, chainKey),
        audit.getHead(organizationId, chainKey),
      ]);
      return {
        chainKey,
        integrity: verifyAuditChain(events, head),
        events: [...events].reverse().map((event) => ({
          id: event.id,
          seq: event.seq,
          type: event.type,
          label:
            DOCUMENT_AUDIT_EVENT_LABELS[event.type as DocumentAuditEventType] ??
            event.type,
          actor: event.actor,
          summary: event.summary,
          documentNodeId: event.documentNodeId,
          occurredAt: event.occurredAt,
          hash: event.hash,
          prevHash: event.prevHash,
        })),
      };
    },

    async listSignatureRequests(
      identity: SecurityIdentity | null | undefined,
      query: { mine?: boolean; status?: DocumentSignature["status"] }
    ): Promise<DocumentSignature[]> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return signatures.listForOrganization(organizationId, {
        userId: query.mine ? subjectId : undefined,
        status: query.status,
      });
    },

    /** Internal signing (invitee must be the logged-in user). */
    async signDocument(
      identity: SecurityIdentity | null | undefined,
      repositoryId: string,
      nodeId: string,
      signatureId: string,
      input: SignDocumentInput,
      context: SignatureRequestContext = {}
    ): Promise<DocumentSignature> {
      const { identity: actor, organizationId, subjectId } =
        requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const record = await signatures.findById(organizationId, signatureId);
      if (!record || record.documentNodeId !== nodeId) {
        throw new NotFoundError("Signature request not found");
      }
      if (record.inviteeType !== "user" || record.userId !== subjectId) {
        throw new ForbiddenError(
          "Only the invited user can sign this request"
        );
      }
      return applySignature(record, input, {
        method: "account",
        userId: subjectId,
        email: record.email ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      });
    },

    /** Public: context for an external signing link (marks opened). */
    async getPublicSignatureContext(rawToken: string): Promise<{
      signature: DocumentSignature;
      documentName: string;
      repositoryId: string;
    }> {
      const { record, signature } = await requireSignatureToken(rawToken);
      await signatures.update(signature.organizationId, signature.id, {
        lastOpenedAt: new Date(),
      });
      const node = await trees.findById(
        record.organizationId,
        record.documentNodeId,
        { includeDeleted: true }
      );
      if (!node || node.deletedAt) {
        throw new NotFoundError("Document is no longer available");
      }
      await logEvent(
        signature.organizationId,
        node,
        "signature_link_opened",
        {
          kind: "external",
          id: null,
          name: signature.displayName || signature.email || "External signer",
          email: signature.email ?? null,
        },
        `${signature.displayName || signature.email} opened the signing link for ${node.name}.`,
        { signatureId: signature.id }
      );
      return {
        signature,
        documentName: node.name,
        repositoryId: node.repositoryId,
      };
    },

    /** Public: external signing via token; token invalidated after use. */
    async signDocumentPublic(
      rawToken: string,
      input: SignDocumentInput,
      context: SignatureRequestContext = {}
    ): Promise<DocumentSignature> {
      const { record, signature } = await requireSignatureToken(rawToken);
      const updated = await applySignature(signature, input, {
        method: "email-link",
        userId: null,
        email: signature.email ?? null,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
      });
      await accessTokens.invalidate(record.id);
      return updated;
    },
  };

  return api;

  async function sendExternalInviteEmail(
    record: DocumentSignature,
    documentName: string,
    _nodeId: string
  ): Promise<void> {
    if (!deps.email || !record.email) return;
    const rawToken = generateAccessToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await accessTokens.create({
      organizationId: record.organizationId,
      documentNodeId: record.documentNodeId,
      signatureId: record.id,
      purpose: "signature",
      rawToken,
      recipientEmail: record.email,
      createdBy: record.createdBy,
      expiresAt,
    });
    const link = `${accessLinkBaseUrl}/documents/sign/${rawToken}`;
    try {
      const rendered = renderEmail(
        "document-signature-requested",
        {
          documentName,
          ...(record.message ? { message: record.message } : {}),
          signUrl: link,
          expiresAt,
        },
        { branding: await brandingFor(record.organizationId) }
      );
      await deps.email.sendDocumentEmail({
        to: [record.email],
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        organizationId: record.organizationId,
      });
    } catch {
      // Non-fatal — resend can issue a fresh link.
    }
  }

  async function requireSignatureToken(rawToken: string): Promise<{
    record: Awaited<ReturnType<DocumentAccessTokenStore["findByRawToken"]>> & object;
    signature: DocumentSignature;
  }> {
    const record = await accessTokens.findByRawToken(rawToken);
    if (
      !record ||
      record.purpose !== "signature" ||
      !record.signatureId ||
      record.invalidatedAt ||
      record.expiresAt.getTime() < Date.now()
    ) {
      throw new NotFoundError("Signature link is invalid or has expired");
    }
    const signature = await signatures.findByIdAnyOrg(record.signatureId);
    if (!signature || signature.organizationId !== record.organizationId) {
      throw new NotFoundError("Signature request not found");
    }
    if (signature.status === "Signed") {
      throw new ValidationAppError("This document has already been signed");
    }
    return { record, signature };
  }

  async function recomputeConformance(
    organizationId: string,
    node: DocumentTreeNode
  ): Promise<void> {
    const all = await signatures.listByNode(organizationId, node.id);
    const conformance =
      all.length === 0
        ? -1
        : Math.floor(
            (all.filter((s) => s.status === "Signed").length / all.length) *
              100
          );
    await trees.updateDocumentData(organizationId, node.id, { conformance });
    if (conformance === 100) {
      await logEvent(
        organizationId,
        node,
        "fully_signed",
        SYSTEM_ACTOR,
        `Everyone asked to sign ${node.name} has now signed it.`
      );
      await notifyUsers(
        organizationId,
        node.createdBy,
        node.documentData?.owners ?? [],
        "Document fully signed",
        `"${node.name}" has been signed by all invitees (100% conformance).`,
        node.id
      );
    }
  }

  async function applySignature(
    record: DocumentSignature,
    input: SignDocumentInput,
    signer: Omit<SignerEvidence, "name">
  ): Promise<DocumentSignature> {
    if (record.status === "Signed") {
      throw new ValidationAppError("This document has already been signed");
    }
    const node = await trees.findById(record.organizationId, record.documentNodeId, {
      includeDeleted: true,
    });
    if (!node?.documentData?.storageInfo || node.deletedAt) {
      throw new NotFoundError("Document is no longer available");
    }
    const signedAt = new Date();
    // Office files are stamped on their PDF copy made from the current file.
    let signable = node.documentData.storageInfo;
    const fromPdfCopy = renditionKindOf(node) === "convert";
    if (fromPdfCopy) {
      const rendition = currentRendition(node);
      if (rendition?.status !== "ready" || !rendition.storageInfo) {
        throw new ValidationAppError(
          "The PDF copy of this document is not ready, so it cannot be signed yet"
        );
      }
      signable = rendition.storageInfo;
    }
    const original = await files.readStoredFile(signable);
    const documentHash = sha256Hex(original);
    const sourceFileHash = fromPdfCopy
      ? await ensureChecksum(record.organizationId, node)
      : documentHash;
    const stamped = await stampSignaturePdf(original, {
      name: input.name,
      jobTitle: input.jobTitle,
      organisation: input.organisation,
      locations: record.signatureLocations,
      signedAt,
    });
    const signedCopy = await files.writeStoredFile({
      fileName: pdfCopyName(node.name).replace(/\.pdf$/i, "") + "-signed.pdf",
      bucket: node.documentData.storageInfo.Bucket,
      contentType: "application/pdf",
      body: stamped,
    });

    const updated = await signatures.update(record.organizationId, record.id, {
      status: "Signed",
      signatureName: input.name,
      signatureFont: input.font ?? "cursive",
      jobTitle: input.jobTitle,
      organisation: input.organisation,
      signedCopy,
      signedAt,
      lastOpenedAt: new Date(),
      signedDocumentVersion: node.documentData.dvID ?? 0,
      signedDocumentFileKey: storedFileKey(node),
      documentHash,
      sourceFileHash,
      signedFromPdfCopy: fromPdfCopy,
      signedCopyHash: sha256Hex(stamped),
      signer: { ...signer, name: input.name },
    });
    if (!updated) throw new NotFoundError("Signature request not found");

    await recomputeConformance(record.organizationId, node);
    {
      const who: AuditActor =
        signer.method === "account"
          ? await userActor(signer.userId, signer.email)
          : {
              kind: "external",
              id: null,
              name: input.name,
              email: signer.email,
            };
      const named = who.name === input.name ? who.name : `${who.name} (as "${input.name}")`;
      await logEvent(
        record.organizationId,
        node,
        "signed",
        who,
        `${named} signed version ${node.documentData.dvID ?? 0} of ${node.name}${fromPdfCopy ? " (as its PDF copy)" : ""}${signer.method === "email-link" ? " via an e-mailed link" : ""}.`,
        {
          signatureId: record.id,
          version: node.documentData.dvID ?? 0,
          signedFromPdfCopy: fromPdfCopy,
          sourceFileHash,
          documentHash: updated.documentHash,
          signedCopyHash: updated.signedCopyHash,
          ip: signer.ip,
        }
      );
    }
    await notifyUsers(
      record.organizationId,
      record.createdBy,
      node.documentData?.owners ?? [],
      "Document signed",
      `"${node.name}" was signed by ${record.displayName}.`,
      node.id
    );

    // Signed-copy email to the signee when we have an address.
    if (deps.email && record.email) {
      try {
        const storageUrl = await files.createViewUrl(signedCopy);
        // Never put localhost/loopback storage URLs in outbound mail.
        const appDocumentUrl = accessLinkBaseUrl
          ? `${accessLinkBaseUrl}/documents/repositories/${node.repositoryId}/nodes/${node.id}`
          : undefined;
        const viewUrl = isPublicEmailHref(storageUrl)
          ? storageUrl
          : appDocumentUrl ?? storageUrl;
        const rendered = renderEmail(
          "document-signed-copy",
          {
            documentName: node.name,
            viewUrl,
          },
          { branding: await brandingFor(record.organizationId) }
        );
        await deps.email.sendDocumentEmail({
          to: [record.email],
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          organizationId: record.organizationId,
        });
      } catch {
        // Non-fatal.
      }
    }
    return updated;
  }
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function storedFileKey(node: DocumentTreeNode): string | null {
  const info = node.documentData?.storageInfo;
  return info?.Key || info?.key || null;
}

/** Map with at most `limit` calls in flight, keeping input order. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index] as T);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );
  return results;
}
