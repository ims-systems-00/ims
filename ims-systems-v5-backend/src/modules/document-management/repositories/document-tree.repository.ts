/**
 * Document Tree persistence.
 */

import type {
  AuthorisationEntry,
  AuthorisationStatus,
  DocumentApplicableModule,
  DocumentComplianceTool,
  DocumentEvidenceKind,
  DocumentEvidenceSuggestion,
  DocumentEvidenceType,
  DocumentFileMeta,
  DocumentNodeData,
  DocumentRendition,
  DocumentNodeType,
  DocumentPurpose,
  DocumentSourceModule,
  DocumentStatus,
  DocumentTreeNode,
  FolderNodeData,
  ListPublishedDocumentsQuery,
  ListRepoNodesQuery,
  PaginatedDocumentNodes,
  DocumentOverviewCounts,
} from "../types";
import {
  APPROVAL_REQUIRED_PURPOSES,
  DOCUMENT_EVIDENCE_NONE,
  DOCUMENT_EVIDENCE_TYPES,
  DOCUMENT_PURPOSES,
  DOCUMENT_SOURCE_MODULES,
  documentToolForToolkit,
  isDocumentEvidenceType,
} from "../types";
import {
  getDocumentTreeModel,
  type DocumentTreeDocument,
} from "./document-tree.model";

function toAuthorisation(raw: unknown): AuthorisationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const item = entry as {
      _id?: { toString(): string };
      userId: string;
      status: AuthorisationStatus;
      handledOn?: Date | null;
      message?: string;
    };
    return {
      id: item._id ? String(item._id) : "",
      userId: item.userId,
      status: item.status,
      handledOn: item.handledOn ?? null,
      message: item.message ?? "",
    };
  });
}

function toDocumentData(raw: unknown): DocumentNodeData | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as {
    storageInfo?: DocumentFileMeta | null;
    purpose?: DocumentPurpose;
    owners?: string[];
    applicableModules?: DocumentApplicableModule[];
    complianceTools?: DocumentComplianceTool[];
    complianceLinks?: Array<{ toolkitId?: string; clauseIds?: string[] }>;
    authorisation?: unknown;
    classification?: string;
    dvID?: number;
    conformance?: number;
    threadId?: string;
    reviewDate?: Date | null;
    lastReviewedAt?: Date | null;
    lastReviewedBy?: string | null;
    sourceModule?: DocumentSourceModule | null;
    sourceKey?: string | null;
    sourceLabel?: string | null;
    evidenceType?: string | null;
    evidenceSetBy?: string | null;
    evidenceSetAt?: Date | null;
    checksum?: string | null;
    changeNote?: string | null;
    evidenceSuggestion?: {
      type?: string;
      confidence?: number;
      reason?: string;
      source?: string;
      suggestedAt?: Date;
    } | null;
  };
  // Migrated folders sometimes carried a documentData stub without storageInfo.
  // Treat missing/invalid storage as "not a document payload" so listChildren
  // does not 500 the whole folder listing.
  const storage = data.storageInfo;
  if (
    !storage ||
    typeof storage !== "object" ||
    !storage.Name ||
    !(storage.Key || storage.key) ||
    !storage.Bucket
  ) {
    return null;
  }
  const key = String(storage.key ?? storage.Key);
  const rawSize = (storage as { Size?: unknown }).Size;
  const size =
    typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize >= 0
      ? rawSize
      : undefined;
  const sourceModule =
    data.sourceModule &&
    (DOCUMENT_SOURCE_MODULES as readonly string[]).includes(data.sourceModule)
      ? data.sourceModule
      : null;
  return {
    storageInfo: {
      Name: String(storage.Name),
      Key: String(storage.Key ?? key),
      key,
      Bucket: String(storage.Bucket),
      ...(size !== undefined ? { Size: size } : {}),
    },
    purpose: (data.purpose && DOCUMENT_PURPOSES.includes(data.purpose)
      ? data.purpose
      : "Document") as DocumentPurpose,
    owners: [...(data.owners ?? [])].map(String),
    applicableModules: [...(data.applicableModules ?? [])],
    complianceTools: [...(data.complianceTools ?? [])],
    complianceLinks: (data.complianceLinks ?? [])
      .filter((link) => Boolean(link.toolkitId?.trim()))
      .map((link) => ({
        toolkitId: String(link.toolkitId).trim(),
        clauseIds: [...new Set((link.clauseIds ?? []).map((c) => c.trim()).filter(Boolean))],
      })),
    authorisation: toAuthorisation(data.authorisation),
    classification: data.classification ?? "",
    dvID: data.dvID ?? 0,
    conformance: data.conformance ?? -1,
    threadId: data.threadId ?? "",
    reviewDate: data.reviewDate ?? null,
    lastReviewedAt: data.lastReviewedAt ?? null,
    lastReviewedBy: data.lastReviewedBy ?? null,
    sourceModule,
    sourceKey: data.sourceKey?.trim() ? String(data.sourceKey).trim() : null,
    sourceLabel: data.sourceLabel?.trim()
      ? String(data.sourceLabel).trim()
      : null,
    evidenceType: isDocumentEvidenceType(data.evidenceType)
      ? data.evidenceType
      : null,
    evidenceSetBy: data.evidenceSetBy ?? null,
    evidenceSetAt: data.evidenceSetAt ?? null,
    evidenceSuggestion: toEvidenceSuggestion(data.evidenceSuggestion),
    checksum:
      typeof data.checksum === "string" && /^[a-f0-9]{64}$/.test(data.checksum)
        ? data.checksum
        : null,
    changeNote: data.changeNote ?? "",
    rendition: toRendition((data as { rendition?: unknown }).rendition),
  };
}

function toRendition(raw: unknown): DocumentRendition | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<DocumentRendition> & {
    storageInfo?: Partial<DocumentFileMeta> | null;
  };
  if (!r.status || !r.sourceFileKey) return null;
  const info = r.storageInfo;
  const key = info ? String(info.key ?? info.Key ?? "") : "";
  return {
    status: r.status,
    storageInfo:
      info && key && info.Bucket
        ? {
            Name: String(info.Name ?? ""),
            Key: String(info.Key ?? key),
            key,
            Bucket: String(info.Bucket),
            ...(typeof info.Size === "number" ? { Size: info.Size } : {}),
          }
        : null,
    sourceFileKey: String(r.sourceFileKey),
    checksum: r.checksum ?? null,
    pageCount: typeof r.pageCount === "number" ? r.pageCount : null,
    error: r.error ?? null,
    attempts: r.attempts ?? 0,
    updatedAt: r.updatedAt ?? new Date(0),
  };
}

function toEvidenceSuggestion(
  raw:
    | {
        type?: string;
        confidence?: number;
        reason?: string;
        source?: string;
        suggestedAt?: Date;
      }
    | null
    | undefined
): DocumentEvidenceSuggestion | null {
  if (!raw || !isDocumentEvidenceType(raw.type)) return null;
  return {
    type: raw.type,
    confidence:
      typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
        ? Math.max(0, Math.min(1, raw.confidence))
        : 0,
    reason: raw.reason ?? "",
    source: raw.source === "rules" ? "rules" : "alice",
    suggestedAt: raw.suggestedAt ?? new Date(0),
  };
}

/** Published, user-managed documents (module-registered files excluded). */
function evidenceScope(organizationId: string): Record<string, unknown> {
  return {
    organizationId,
    type: "document",
    status: "Published",
    deletedAt: null,
    $or: [
      { "documentData.sourceModule": null },
      { "documentData.sourceModule": { $exists: false } },
    ],
  };
}

/** Not yet classified: no type, or a legacy row without the field. */
const UNCLASSIFIED = {
  $or: [
    { "documentData.evidenceType": null },
    { "documentData.evidenceType": { $exists: false } },
  ],
};

function toFolderData(raw: unknown): FolderNodeData | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as {
    reviewDate?: Date | null;
    modifiedBy?: string | null;
    modifiedOn?: Date | null;
  };
  return {
    reviewDate: data.reviewDate ?? null,
    modifiedBy: data.modifiedBy ?? null,
    modifiedOn: data.modifiedOn ?? null,
  };
}

function toDomain(doc: DocumentTreeDocument): DocumentTreeNode {
  const type = doc.type as DocumentNodeType;
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    repositoryId: doc.repositoryId,
    reference: doc.reference,
    name: doc.name,
    type,
    status: doc.status as DocumentStatus,
    parentNodeId: doc.parentNodeId ?? null,
    documentData: type === "document" ? toDocumentData(doc.documentData) : null,
    folderData: type === "folder" ? toFolderData(doc.folderData) : null,
    createdBy: doc.createdBy ?? "migration",
    createdOn: doc.createdOn ?? doc.createdAt ?? new Date(0),
    updatedBy: doc.updatedBy ?? null,
    updatedOn: doc.updatedOn ?? null,
    deletedAt: doc.deletedAt ?? null,
    // Bins recorded before deletedBy existed: the binning set updatedBy.
    deletedBy:
      (doc as { deletedBy?: string | null }).deletedBy ??
      (doc.deletedAt ? (doc.updatedBy ?? null) : null),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export type PersistFolderCreate = {
  reference: string;
  repositoryId: string;
  name: string;
  parentNodeId: string | null;
  reviewDate: Date | null;
  createdBy: string;
  createdOn: Date;
};

export type PersistDocumentCreate = {
  reference: string;
  repositoryId: string;
  name: string;
  parentNodeId: string | null;
  status: DocumentStatus;
  documentData: {
    storageInfo: DocumentFileMeta;
    purpose: DocumentPurpose;
    owners: string[];
    applicableModules: DocumentApplicableModule[];
    complianceTools: DocumentComplianceTool[];
    complianceLinks?: Array<{ toolkitId: string; clauseIds: string[] }>;
    authorisation: Array<{
      userId: string;
      status: AuthorisationStatus;
      handledOn: Date | null;
      message: string;
    }>;
    classification: string;
    dvID: number;
    conformance: number;
    threadId: string;
    reviewDate: Date | null;
    sourceModule?: DocumentSourceModule | null;
    sourceKey?: string | null;
    sourceLabel?: string | null;
    evidenceType?: DocumentEvidenceType | null;
    evidenceSetBy?: string | null;
    evidenceSetAt?: Date | null;
    checksum?: string | null;
    changeNote?: string;
  };
  createdBy: string;
  createdOn: Date;
};

export type DocumentTreeStore = ReturnType<typeof createDocumentTreeStore>;

export function createDocumentTreeStore() {
  const Model = getDocumentTreeModel();

  return {
    toDomain,

    async createFolder(
      organizationId: string,
      input: PersistFolderCreate
    ): Promise<DocumentTreeNode> {
      const doc = await Model.create({
        organizationId,
        repositoryId: input.repositoryId,
        reference: input.reference,
        name: input.name,
        type: "folder",
        status: "Published",
        parentNodeId: input.parentNodeId,
        folderData: {
          reviewDate: input.reviewDate,
          modifiedBy: null,
          modifiedOn: null,
        },
        documentData: null,
        createdBy: input.createdBy,
        createdOn: input.createdOn,
        deletedAt: null,
      });
      return toDomain(doc);
    },

    async createDocument(
      organizationId: string,
      input: PersistDocumentCreate
    ): Promise<DocumentTreeNode> {
      const doc = await Model.create({
        organizationId,
        repositoryId: input.repositoryId,
        reference: input.reference,
        name: input.name,
        type: "document",
        status: input.status,
        parentNodeId: input.parentNodeId,
        documentData: input.documentData,
        folderData: null,
        createdBy: input.createdBy,
        createdOn: input.createdOn,
        deletedAt: null,
      });
      return toDomain(doc);
    },

    async findById(
      organizationId: string,
      id: string,
      options?: { includeDeleted?: boolean }
    ): Promise<DocumentTreeNode | null> {
      const filter: Record<string, unknown> = { _id: id, organizationId };
      if (!options?.includeDeleted) filter.deletedAt = null;
      const doc = await Model.findOne(filter).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async listChildren(
      organizationId: string,
      repositoryId: string,
      query: ListRepoNodesQuery
    ): Promise<PaginatedDocumentNodes> {
      const deleted = query.deleted === true;
      const filter: Record<string, unknown> = {
        organizationId,
        repositoryId,
        deletedAt: deleted ? { $ne: null } : null,
        parentNodeId: query.parentNodeId ?? null,
      };
      if (query.type) filter.type = query.type;
      if (query.status) filter.status = query.status;

      // Live folder listing shows folders + published/pending/rejected docs
      // (not archived), unless an explicit status filter is set.
      if (!deleted && !query.status && !query.type) {
        filter.$or = [
          { type: "folder" },
          { type: "document", status: { $in: ["Published", "Pending", "Rejected"] } },
        ];
      }

      if (query.search?.trim()) {
        const escaped = query.search
          .trim()
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$and = [
          ...(Array.isArray(filter.$and) ? filter.$and : []),
          { $or: [{ name: regex }, { reference: regex }] },
        ];
      }

      const sortField = query.sort ?? "name";
      const sortDir = query.sortDir === "asc" ? 1 : -1;
      const skip = (query.page - 1) * query.pageSize;

      const [total, docs] = await Promise.all([
        Model.countDocuments(filter),
        Model.find(filter)
          .sort({ [sortField]: sortDir, _id: sortDir })
          .skip(skip)
          .limit(query.pageSize)
          .lean(),
      ]);

      return {
        items: docs.map((doc) => toDomain(doc as DocumentTreeDocument)),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize) || 1),
      };
    },

    /** Every live published or superseded version, for timeline events. */
    async listForTimeline(organizationId: string): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        organizationId,
        type: "document",
        status: { $in: ["Published", "Archived"] },
        deletedAt: null,
      })
        .sort({ createdOn: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /**
     * Every version of a document: same threadId, or (for families that never
     * had one, e.g. V4 imports) same repository + folder + name, which is how
     * archive / move / metadata updates already define the family.
     */
    async listFamily(
      organizationId: string,
      node: DocumentTreeNode
    ): Promise<DocumentTreeNode[]> {
      const threadId = node.documentData?.threadId;
      const docs = await Model.find({
        organizationId,
        type: "document",
        deletedAt: node.deletedAt ? { $ne: null } : null,
        $or: [
          ...(threadId ? [{ "documentData.threadId": threadId }] : []),
          {
            repositoryId: node.repositoryId,
            parentNodeId: node.parentNodeId,
            name: node.name,
          },
        ],
      })
        .sort({ "documentData.dvID": 1, createdOn: 1, _id: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /** All versions in a document family (same threadId), oldest first. */
    async listByThread(
      organizationId: string,
      threadId: string
    ): Promise<DocumentTreeNode[]> {
      if (!threadId) return [];
      const docs = await Model.find({
        organizationId,
        type: "document",
        "documentData.threadId": threadId,
      })
        .sort({ "documentData.dvID": 1, createdOn: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    async updateDocumentData(
      organizationId: string,
      id: string,
      patch: Partial<{
        conformance: number;
        reviewDate: Date | null;
        complianceLinks: Array<{ toolkitId: string; clauseIds: string[] }>;
      }>
    ): Promise<DocumentTreeNode | null> {
      const set: Record<string, unknown> = {};
      if (patch.conformance !== undefined) {
        set["documentData.conformance"] = patch.conformance;
      }
      if (patch.reviewDate !== undefined) {
        set["documentData.reviewDate"] = patch.reviewDate;
      }
      if (patch.complianceLinks !== undefined) {
        set["documentData.complianceLinks"] = patch.complianceLinks;
      }
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, type: "document" },
        { $set: set },
        { new: true }
      ).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async countSiblingNames(
      organizationId: string,
      repositoryId: string,
      parentNodeId: string | null
    ): Promise<number> {
      const names = await Model.distinct("name", {
        organizationId,
        repositoryId,
        parentNodeId,
        deletedAt: null,
      });
      return names.length;
    },

    async findActiveByName(
      organizationId: string,
      repositoryId: string,
      parentNodeId: string | null,
      name: string,
      options?: {
        status?: DocumentStatus | DocumentStatus[];
        type?: DocumentNodeType;
      }
    ): Promise<DocumentTreeNode | null> {
      const filter: Record<string, unknown> = {
        organizationId,
        repositoryId,
        parentNodeId,
        name,
        deletedAt: null,
      };
      if (options?.type) filter.type = options.type;
      if (options?.status) {
        filter.status = Array.isArray(options.status)
          ? { $in: options.status }
          : options.status;
      }
      const doc = await Model.findOne(filter).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async findPendingByName(
      organizationId: string,
      repositoryId: string,
      parentNodeId: string | null,
      name: string
    ): Promise<DocumentTreeNode | null> {
      return this.findActiveByName(
        organizationId,
        repositoryId,
        parentNodeId,
        name,
        { status: "Pending" }
      );
    },

    /**
     * Save a document's PDF copy state, but only while the document still
     * holds the original it was made from (a revision may have replaced it).
     * Binned documents are included: they stay previewable.
     */
    async setRendition(
      organizationId: string,
      id: string,
      rendition: DocumentRendition
    ): Promise<DocumentTreeNode | null> {
      const doc = await Model.findOneAndUpdate(
        {
          _id: id,
          organizationId,
          $or: [
            { "documentData.storageInfo.Key": rendition.sourceFileKey },
            { "documentData.storageInfo.key": rendition.sourceFileKey },
          ],
        },
        { $set: { "documentData.rendition": rendition } },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async updateOne(
      organizationId: string,
      id: string,
      $set: Record<string, unknown>
    ): Promise<DocumentTreeNode | null> {
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: null },
        { $set },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async updateManyByFamily(
      organizationId: string,
      filter: {
        repositoryId: string;
        parentNodeId: string | null;
        name: string;
      },
      $set: Record<string, unknown>
    ): Promise<number> {
      const result = await Model.updateMany(
        {
          organizationId,
          repositoryId: filter.repositoryId,
          parentNodeId: filter.parentNodeId,
          name: filter.name,
          deletedAt: null,
        },
        { $set }
      );
      return result.modifiedCount;
    },

    async archivePublishedSibling(
      organizationId: string,
      repositoryId: string,
      parentNodeId: string | null,
      name: string,
      excludeId: string
    ): Promise<void> {
      await Model.updateMany(
        {
          organizationId,
          repositoryId,
          parentNodeId,
          name,
          status: "Published",
          deletedAt: null,
          _id: { $ne: excludeId },
        },
        { $set: { status: "Archived" } }
      );
    },

    async softDeleteFamily(
      organizationId: string,
      node: DocumentTreeNode,
      actorId: string
    ): Promise<number> {
      const now = new Date();
      const result = await Model.updateMany(
        {
          organizationId,
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
          deletedAt: null,
        },
        {
          $set: {
            deletedAt: now,
            deletedBy: actorId,
            deletedWithRepository: false,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
      return result.modifiedCount;
    },

    /** Soft-delete a single node (e.g. withdraw Pending without touching Published). */
    async softDeleteById(
      organizationId: string,
      id: string,
      actorId: string
    ): Promise<DocumentTreeNode | null> {
      const now = new Date();
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: null },
        {
          $set: {
            deletedAt: now,
            deletedBy: actorId,
            deletedWithRepository: false,
            updatedBy: actorId,
            updatedOn: now,
          },
        },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async softDeleteByRepository(
      organizationId: string,
      repositoryId: string,
      actorId: string
    ): Promise<number> {
      const now = new Date();
      const result = await Model.updateMany(
        { organizationId, repositoryId, deletedAt: null },
        {
          $set: {
            deletedAt: now,
            deletedBy: actorId,
            deletedWithRepository: true,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
      return result.modifiedCount;
    },

    async restoreFamily(
      organizationId: string,
      node: DocumentTreeNode,
      actorId: string,
      /** Only versions binned on or after this (the restore window). */
      binnedSince: Date = new Date(0)
    ): Promise<number> {
      const now = new Date();
      const result = await Model.updateMany(
        {
          organizationId,
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
          deletedAt: { $ne: null, $gte: binnedSince },
        },
        {
          $set: {
            deletedAt: null,
            deletedBy: null,
            deletedWithRepository: false,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
      return result.modifiedCount;
    },

    /** Bring back what was binned together with a repository. */
    async restoreByRepository(
      organizationId: string,
      repositoryId: string,
      actorId: string,
      /** When the repository was binned (finds bins recorded before the flag). */
      repositoryDeletedAt?: Date
    ): Promise<number> {
      const now = new Date();
      const legacy = repositoryDeletedAt
        ? [
            {
              deletedWithRepository: { $exists: false },
              // Binned in the same request as the repository, just after it.
              deletedAt: {
                $gte: repositoryDeletedAt,
                $lte: new Date(repositoryDeletedAt.getTime() + 60_000),
              },
            },
          ]
        : [];
      const result = await Model.updateMany(
        {
          organizationId,
          repositoryId,
          deletedAt: { $ne: null },
          $or: [{ deletedWithRepository: true }, ...legacy],
        },
        {
          $set: {
            deletedAt: null,
            deletedBy: null,
            deletedWithRepository: false,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
      return result.modifiedCount;
    },

    /**
     * Documents and folders binned on their own (not with their repository)
     * since `since`, newest first, outside the given (binned) repositories.
     */
    async listBinned(
      organizationId: string,
      options: {
        since: Date;
        excludeRepositoryIds?: string[];
        search?: string;
        limit?: number;
      }
    ): Promise<DocumentTreeNode[]> {
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: { $ne: null, $gte: options.since },
        deletedWithRepository: { $ne: true },
      };
      if (options.excludeRepositoryIds?.length) {
        filter.repositoryId = { $nin: options.excludeRepositoryIds };
      }
      if (options.search?.trim()) {
        const escaped = options.search
          .trim()
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$or = [{ name: regex }, { reference: regex }];
      }
      const docs = await Model.find(filter)
        .sort({ deletedAt: -1, _id: -1 })
        .limit(options.limit ?? 5000)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /** Restore a single soft-deleted node (Pending/Rejected withdraw undo). */
    async restoreById(
      organizationId: string,
      id: string,
      actorId: string
    ): Promise<DocumentTreeNode | null> {
      const now = new Date();
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: { $ne: null } },
        {
          $set: {
            deletedAt: null,
            deletedBy: null,
            deletedWithRepository: false,
            updatedBy: actorId,
            updatedOn: now,
          },
        },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async hardDeleteById(
      organizationId: string,
      id: string
    ): Promise<DocumentTreeNode | null> {
      const doc = await Model.findOneAndDelete({
        _id: id,
        organizationId,
      }).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async hardDeleteByRepository(
      organizationId: string,
      repositoryId: string
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({ organizationId, repositoryId }).lean();
      await Model.deleteMany({ organizationId, repositoryId });
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    async listFoldersInRepository(
      organizationId: string,
      repositoryId: string
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        organizationId,
        repositoryId,
        type: "folder",
        deletedAt: null,
      })
        .sort({ createdOn: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    async buildPath(
      organizationId: string,
      nodeId: string
    ): Promise<Array<{ nodeId: string; name: string }>> {
      const path: Array<{ nodeId: string; name: string }> = [];
      let currentId: string | null = nodeId;
      let guard = 0;
      while (currentId && guard < 30) {
        const node = await this.findById(organizationId, currentId, {
          includeDeleted: true,
        });
        if (!node) break;
        path.unshift({ nodeId: node.id, name: node.name });
        currentId = node.parentNodeId;
        guard += 1;
      }
      return path;
    },

    async overviewCounts(
      organizationId: string
    ): Promise<DocumentOverviewCounts> {
      const [purposeRows, sourceRows] = await Promise.all([
        Model.aggregate<{ _id: string; count: number }>([
          {
            $match: {
              organizationId,
              type: "document",
              status: "Published",
              deletedAt: null,
            },
          },
          { $group: { _id: "$documentData.purpose", count: { $sum: 1 } } },
        ]),
        Model.aggregate<{ _id: string; count: number }>([
          {
            $match: {
              organizationId,
              type: "document",
              status: "Published",
              deletedAt: null,
              "documentData.sourceModule": { $in: [...DOCUMENT_SOURCE_MODULES] },
            },
          },
          {
            $group: {
              _id: "$documentData.sourceModule",
              count: { $sum: 1 },
            },
          },
        ]),
      ]);

      const byPurpose = Object.fromEntries(
        DOCUMENT_PURPOSES.map((purpose) => [purpose, 0])
      ) as Record<(typeof DOCUMENT_PURPOSES)[number], number>;

      let total = 0;
      for (const row of purposeRows) {
        if (row._id && row._id in byPurpose) {
          byPurpose[row._id as (typeof DOCUMENT_PURPOSES)[number]] = row.count;
        }
        total += row.count;
      }

      const bySourceModule = Object.fromEntries(
        DOCUMENT_SOURCE_MODULES.map((module) => [module, 0])
      ) as Record<DocumentSourceModule, number>;
      for (const row of sourceRows) {
        if (
          row._id &&
          (DOCUMENT_SOURCE_MODULES as readonly string[]).includes(row._id)
        ) {
          bySourceModule[row._id as DocumentSourceModule] = row.count;
        }
      }

      return { total, byPurpose, bySourceModule };
    },

    async findBySourceKey(
      organizationId: string,
      sourceKey: string
    ): Promise<DocumentTreeNode | null> {
      const key = sourceKey.trim();
      if (!key) return null;
      const doc = await Model.findOne({
        organizationId,
        deletedAt: null,
        "documentData.sourceKey": key,
      }).lean();
      return doc ? toDomain(doc as DocumentTreeDocument) : null;
    },

    async listPublished(
      organizationId: string,
      query: ListPublishedDocumentsQuery
    ): Promise<PaginatedDocumentNodes> {
      const filter: Record<string, unknown> = {
        organizationId,
        type: "document",
        status: "Published",
        deletedAt: null,
      };
      if (query.purpose) filter["documentData.purpose"] = query.purpose;
      if (query.sourceModule) {
        filter["documentData.sourceModule"] = query.sourceModule;
      }
      if (query.applicableModule) {
        filter["documentData.applicableModules"] = query.applicableModule;
      }
      if (query.complianceTool) {
        filter["documentData.complianceTools"] = query.complianceTool;
      }
      const toolkitId = query.complianceToolkitId?.trim();
      const clauseId = query.clauseId?.trim();
      const andClauses: Record<string, unknown>[] = [];
      if (toolkitId && clauseId) {
        // Clause filter only applies to Compliance Settings links.
        andClauses.push({
          "documentData.complianceLinks": {
            $elemMatch: { toolkitId, clauseIds: clauseId },
          },
        });
      } else if (toolkitId) {
        // Match Compliance Settings links OR upload-time complianceTools tags.
        const toolCode = documentToolForToolkit(toolkitId);
        const toolkitMatch: Record<string, unknown>[] = [
          { "documentData.complianceLinks.toolkitId": toolkitId },
        ];
        if (toolCode) {
          toolkitMatch.push({ "documentData.complianceTools": toolCode });
        }
        andClauses.push({ $or: toolkitMatch });
      } else if (clauseId) {
        andClauses.push({
          "documentData.complianceLinks.clauseIds": clauseId,
        });
      }
      if (query.search?.trim()) {
        const escaped = query.search
          .trim()
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        andClauses.push({ $or: [{ name: regex }, { reference: regex }] });
      }
      if (andClauses.length === 1) {
        Object.assign(filter, andClauses[0]);
      } else if (andClauses.length > 1) {
        filter.$and = andClauses;
      }

      const sortField = query.sort ?? "createdOn";
      const sortDir = query.sortDir === "asc" ? 1 : -1;
      const skip = (query.page - 1) * query.pageSize;

      const [total, docs] = await Promise.all([
        Model.countDocuments(filter),
        Model.find(filter)
          .sort({ [sortField]: sortDir, _id: sortDir })
          .skip(skip)
          .limit(query.pageSize)
          .lean(),
      ]);

      return {
        items: docs.map((doc) => toDomain(doc as DocumentTreeDocument)),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize) || 1),
      };
    },

    /**
     * Non-deleted documents whose reviewDate falls on the given calendar day (UTC).
     * Used by the document-review reminder job.
     */
    async listDocumentsDueForReviewOnDay(
      organizationId: string,
      dayStart: Date,
      dayEnd: Date
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        organizationId,
        type: "document",
        deletedAt: null,
        "documentData.reviewDate": { $gte: dayStart, $lt: dayEnd },
      })
        .limit(2_000)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /**
     * Non-deleted folders whose folderData.reviewDate falls on the given day (UTC).
     */
    async listFoldersDueForReviewOnDay(
      organizationId: string,
      dayStart: Date,
      dayEnd: Date
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        organizationId,
        type: "folder",
        deletedAt: null,
        "folderData.reviewDate": { $gte: dayStart, $lt: dayEnd },
      })
        .limit(2_000)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    async changeRepositoryForFamily(
      organizationId: string,
      node: DocumentTreeNode,
      targetRepositoryId: string,
      parentNodeId: string | null,
      actorId: string
    ): Promise<void> {
      const now = new Date();
      await Model.updateMany(
        {
          organizationId,
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
          deletedAt: null,
        },
        {
          $set: {
            repositoryId: targetRepositoryId,
            parentNodeId,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
    },

    /** Counts behind "Documents X of N count as evidence". */
    async evidenceCoverage(organizationId: string): Promise<{
      total: number;
      evidence: number;
      notEvidence: number;
      unclassified: number;
      suggested: number;
      suggestedEvidence: number;
      byType: Partial<Record<DocumentEvidenceKind, number>>;
    }> {
      const rows = await Model.aggregate<{
        _id: { type: string | null; suggested: string | null };
        count: number;
      }>([
        { $match: evidenceScope(organizationId) },
        {
          $group: {
            _id: {
              type: { $ifNull: ["$documentData.evidenceType", null] },
              suggested: {
                $ifNull: ["$documentData.evidenceSuggestion.type", null],
              },
            },
            count: { $sum: 1 },
          },
        },
      ]);
      const out = {
        total: 0,
        evidence: 0,
        notEvidence: 0,
        unclassified: 0,
        suggested: 0,
        suggestedEvidence: 0,
        byType: {} as Partial<Record<DocumentEvidenceKind, number>>,
      };
      for (const row of rows) {
        out.total += row.count;
        const type = row._id.type;
        if (!type) {
          const suggestedType = row._id.suggested;
          if (!suggestedType) {
            out.unclassified += row.count;
          } else {
            out.suggested += row.count;
            if (suggestedType !== DOCUMENT_EVIDENCE_NONE) {
              out.suggestedEvidence += row.count;
            }
          }
        } else if (type === DOCUMENT_EVIDENCE_NONE) {
          out.notEvidence += row.count;
        } else if ((DOCUMENT_EVIDENCE_TYPES as readonly string[]).includes(type)) {
          out.evidence += row.count;
          const key = type as DocumentEvidenceKind;
          out.byType[key] = (out.byType[key] ?? 0) + row.count;
        }
      }
      return out;
    },

    /** Unclassified documents with no pending suggestion, oldest first. */
    async listEvidenceCandidates(
      organizationId: string,
      limit: number
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        $and: [
          evidenceScope(organizationId),
          UNCLASSIFIED,
          {
            $or: [
              { "documentData.evidenceSuggestion": null },
              { "documentData.evidenceSuggestion": { $exists: false } },
            ],
          },
        ],
      })
        .sort({ createdOn: 1, _id: 1 })
        .limit(limit)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    async countEvidenceCandidates(organizationId: string): Promise<number> {
      return Model.countDocuments({
        $and: [
          evidenceScope(organizationId),
          UNCLASSIFIED,
          {
            $or: [
              { "documentData.evidenceSuggestion": null },
              { "documentData.evidenceSuggestion": { $exists: false } },
            ],
          },
        ],
      });
    },

    /** Stores suggestions; never overwrites a type someone already set. */
    async setEvidenceSuggestions(
      organizationId: string,
      rows: Array<{ id: string; suggestion: DocumentEvidenceSuggestion }>
    ): Promise<number> {
      if (rows.length === 0) return 0;
      const result = await Model.bulkWrite(
        rows.map((row) => ({
          updateOne: {
            filter: {
              _id: row.id,
              organizationId,
              type: "document",
              ...UNCLASSIFIED,
            },
            update: {
              $set: { "documentData.evidenceSuggestion": row.suggestion },
            },
          },
        }))
      );
      return result.modifiedCount;
    },

    /** Pending suggestions, highest confidence first. */
    async listEvidenceSuggestions(
      organizationId: string,
      page: number,
      pageSize: number,
      kind?: "evidence" | "none"
    ): Promise<{ items: DocumentTreeNode[]; total: number }> {
      const suggestionType =
        kind === "none"
          ? { "documentData.evidenceSuggestion.type": DOCUMENT_EVIDENCE_NONE }
          : kind === "evidence"
            ? {
                "documentData.evidenceSuggestion.type": {
                  $in: [...DOCUMENT_EVIDENCE_TYPES],
                },
              }
            : { "documentData.evidenceSuggestion": { $ne: null } };
      const filter = {
        $and: [evidenceScope(organizationId), UNCLASSIFIED, suggestionType],
      };
      const [total, docs] = await Promise.all([
        Model.countDocuments(filter),
        Model.find(filter)
          .sort({
            "documentData.evidenceSuggestion.confidence": -1,
            name: 1,
            _id: 1,
          })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .lean(),
      ]);
      return {
        items: docs.map((doc) => toDomain(doc as DocumentTreeDocument)),
        total,
      };
    },

    /** Published documents confirmed as a real evidence type (Relyable). */
    async listEvidenceDocuments(
      organizationId: string
    ): Promise<DocumentTreeNode[]> {
      const docs = await Model.find({
        ...evidenceScope(organizationId),
        "documentData.evidenceType": { $in: [...DOCUMENT_EVIDENCE_TYPES] },
      })
        .limit(5_000)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /** Published policies with their review dates (for policy-review evidence). */
    async listPolicyReviewDates(
      organizationId: string
    ): Promise<Array<{ id: string; name: string; reviewDate: Date | null }>> {
      const docs = await Model.find({
        ...evidenceScope(organizationId),
        "documentData.purpose": "Policy",
      })
        .select({ _id: 1, name: 1, "documentData.reviewDate": 1 })
        .limit(5_000)
        .lean();
      return docs.map((doc) => {
        const row = doc as unknown as {
          _id: unknown;
          name: string;
          documentData?: { reviewDate?: Date | string | null };
        };
        const raw = row.documentData?.reviewDate;
        const date = raw ? new Date(raw) : null;
        return {
          id: String(row._id),
          name: row.name,
          reviewDate: date && !Number.isNaN(date.getTime()) ? date : null,
        };
      });
    },

    /**
     * Unclassified published documents that could be one of `types`: a
     * pending suggestion of one of them, or no suggestion yet (the caller
     * matches names). Light rows, newest first.
     */
    async listEvidenceMatchCandidates(
      organizationId: string,
      types: string[],
      limit = 2_000
    ): Promise<
      Array<{
        id: string;
        repositoryId: string;
        name: string;
        suggestion: DocumentEvidenceSuggestion | null;
      }>
    > {
      if (types.length === 0) return [];
      const docs = await Model.find({
        $and: [
          evidenceScope(organizationId),
          UNCLASSIFIED,
          {
            $or: [
              { "documentData.evidenceSuggestion.type": { $in: types } },
              // null also matches a missing field.
              { "documentData.evidenceSuggestion": null },
            ],
          },
        ],
      })
        .select({
          _id: 1,
          repositoryId: 1,
          name: 1,
          "documentData.evidenceSuggestion": 1,
        })
        .sort({ updatedOn: -1, _id: 1 })
        .limit(limit)
        .lean();
      return docs.map((doc) => {
        const row = doc as unknown as {
          _id: unknown;
          repositoryId: string;
          name: string;
          documentData?: { evidenceSuggestion?: DocumentEvidenceSuggestion | null };
        };
        return {
          id: String(row._id),
          repositoryId: row.repositoryId,
          name: row.name,
          suggestion: row.documentData?.evidenceSuggestion ?? null,
        };
      });
    },

    /** Live documents registered from module records with these sourceKey prefixes. */
    async listBySourceKeyPrefixes(
      organizationId: string,
      prefixes: readonly string[],
      limit = 2_000
    ): Promise<DocumentTreeNode[]> {
      if (prefixes.length === 0) return [];
      const escape = (value: string) =>
        value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const docs = await Model.find({
        organizationId,
        type: "document",
        deletedAt: null,
        status: { $in: ["Published", "Pending"] },
        "documentData.sourceKey": {
          $regex: `^(?:${prefixes.map(escape).join("|")})`,
        },
      })
        .sort({ createdOn: -1, _id: -1 })
        .limit(limit)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentTreeDocument));
    },

    /**
     * Published policies / SOPs / processes / legal documents whose current
     * version has no approval: no approver, an unanswered one, or a rejection.
     */
    async listUnapprovedControlled(
      organizationId: string,
      limit = 1_000
    ): Promise<{ items: DocumentTreeNode[]; total: number }> {
      const filter: Record<string, unknown> = {
        organizationId,
        type: "document",
        status: "Published",
        deletedAt: null,
        "documentData.purpose": { $in: [...APPROVAL_REQUIRED_PURPOSES] },
        $or: [
          { "documentData.authorisation": { $exists: false } },
          { "documentData.authorisation": { $size: 0 } },
          {
            "documentData.authorisation": {
              $elemMatch: { status: { $ne: "Approved" } },
            },
          },
        ],
      };
      const [total, docs] = await Promise.all([
        Model.countDocuments(filter),
        Model.find(filter)
          .sort({ "documentData.purpose": 1, name: 1, _id: 1 })
          .limit(limit)
          .lean(),
      ]);
      return {
        items: docs.map((doc) => toDomain(doc as DocumentTreeDocument)),
        total,
      };
    },

    /** id → folder, for building "Repo / Folder / Sub" paths in one query. */
    async listFolderIndex(
      organizationId: string,
      options?: { includeDeleted?: boolean }
    ): Promise<Map<string, { name: string; parentNodeId: string | null }>> {
      const docs = await Model.find(
        {
          organizationId,
          type: "folder",
          ...(options?.includeDeleted ? {} : { deletedAt: null }),
        },
        { name: 1, parentNodeId: 1 }
      )
        .limit(20_000)
        .lean();
      return new Map(
        docs.map((doc) => [
          String(doc._id),
          { name: doc.name, parentNodeId: doc.parentNodeId ?? null },
        ])
      );
    },

    async moveFamily(
      organizationId: string,
      node: DocumentTreeNode,
      parentNodeId: string | null,
      actorId: string
    ): Promise<void> {
      const now = new Date();
      await Model.updateMany(
        {
          organizationId,
          repositoryId: node.repositoryId,
          parentNodeId: node.parentNodeId,
          name: node.name,
          deletedAt: null,
        },
        {
          $set: {
            parentNodeId,
            updatedBy: actorId,
            updatedOn: now,
          },
        }
      );
    },
  };
}
