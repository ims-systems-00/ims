/**
 * Document Repository persistence.
 */

import type {
  DocumentPrivacy,
  DocumentRepository,
  DocumentReviewInterval,
  DocumentSourceModule,
  ListDocumentRepositoriesQuery,
  PaginatedDocumentRepositories,
} from "../types";
import {
  getDocumentRepositoryModel,
  type DocumentRepositoryDocument,
} from "./document-repository.model";

function toDomain(doc: DocumentRepositoryDocument): DocumentRepository {
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    reference: doc.reference,
    name: doc.name,
    description: doc.description ?? "",
    privacy: doc.privacy as DocumentPrivacy,
    businessUnitId: doc.businessUnitId ?? null,
    owners: [...(doc.owners ?? [])],
    sharedWith: [...(doc.sharedWith ?? [])],
    reviewInterval: doc.reviewInterval as DocumentReviewInterval,
    systemKey: (doc.systemKey as DocumentSourceModule | null | undefined) ?? null,
    createdBy: doc.createdBy,
    createdOn: doc.createdOn,
    updatedBy: doc.updatedBy ?? null,
    updatedOn: doc.updatedOn ?? null,
    deletedAt: doc.deletedAt ?? null,
    deletedBy:
      (doc as { deletedBy?: string | null }).deletedBy ??
      (doc.deletedAt ? (doc.updatedBy ?? null) : null),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export type PersistRepositoryCreate = {
  reference: string;
  name: string;
  description: string;
  privacy: DocumentPrivacy;
  businessUnitId: string | null;
  owners: string[];
  sharedWith: string[];
  reviewInterval: DocumentReviewInterval;
  systemKey?: DocumentSourceModule | null;
  createdBy: string;
  createdOn: Date;
};

export type PersistRepositoryPatch = {
  name?: string;
  description?: string | null;
  privacy?: DocumentPrivacy;
  businessUnitId?: string | null;
  owners?: string[];
  sharedWith?: string[];
  reviewInterval?: DocumentReviewInterval;
  updatedBy: string;
  updatedOn: Date;
};

/**
 * Who can see a repository: the privacy rules of the repository list.
 * Shared so other readers (ALICE retrieval) apply the same rules as the UI.
 */
export function repositoryVisibilityOr(
  viewerId: string
): Record<string, unknown>[] {
  return [
    { privacy: "Organisational" },
    {
      privacy: "Business unit",
      $or: [
        { owners: viewerId },
        { createdBy: viewerId },
        { sharedWith: viewerId },
      ],
    },
    {
      privacy: "Only me",
      $or: [{ owners: viewerId }, { createdBy: viewerId }],
    },
    {
      privacy: "Custom",
      $or: [
        { owners: viewerId },
        { createdBy: viewerId },
        { sharedWith: viewerId },
      ],
    },
    // Always include repos the user owns/created regardless of privacy label.
    { owners: viewerId },
    { createdBy: viewerId },
  ];
}

/** Ids of the active repositories this viewer may see. */
export async function listVisibleRepositoryIds(
  organizationId: string,
  viewerId: string
): Promise<string[]> {
  const docs = await getDocumentRepositoryModel()
    .find(
      {
        organizationId,
        deletedAt: null,
        $or: repositoryVisibilityOr(viewerId),
      },
      { _id: 1 }
    )
    .lean();
  return docs.map((d) => String(d._id));
}

export type DocumentRepositoryStore = ReturnType<
  typeof createDocumentRepositoryStore
>;

export function createDocumentRepositoryStore() {
  const Model = getDocumentRepositoryModel();

  return {
    async create(
      organizationId: string,
      input: PersistRepositoryCreate
    ): Promise<DocumentRepository> {
      const doc = await Model.create({
        organizationId,
        ...input,
        systemKey: input.systemKey ?? null,
        deletedAt: null,
        updatedBy: null,
        updatedOn: null,
      });
      return toDomain(doc);
    },

    async findById(
      organizationId: string,
      id: string,
      options?: { includeDeleted?: boolean }
    ): Promise<DocumentRepository | null> {
      const filter: Record<string, unknown> = { _id: id, organizationId };
      if (!options?.includeDeleted) filter.deletedAt = null;
      const doc = await Model.findOne(filter).lean();
      return doc ? toDomain(doc as DocumentRepositoryDocument) : null;
    },

    async findBySystemKey(
      organizationId: string,
      systemKey: DocumentSourceModule
    ): Promise<DocumentRepository | null> {
      const doc = await Model.findOne({
        organizationId,
        systemKey,
        deletedAt: null,
      }).lean();
      return doc ? toDomain(doc as DocumentRepositoryDocument) : null;
    },

    /** All active repositories in an org (no privacy filter — internal use). */
    async listAllActive(
      organizationId: string
    ): Promise<DocumentRepository[]> {
      const docs = await Model.find({ organizationId, deletedAt: null })
        .sort({ name: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentRepositoryDocument));
    },

    /** Active repositories for reminder scheduling (createdOn + reviewInterval). */
    async listActiveForReviewReminders(
      organizationId: string
    ): Promise<DocumentRepository[]> {
      const docs = await Model.find({
        organizationId,
        deletedAt: null,
        createdOn: { $ne: null },
        reviewInterval: { $exists: true, $ne: null },
      })
        .limit(5_000)
        .lean();
      return docs.map((doc) => toDomain(doc as DocumentRepositoryDocument));
    },

    async list(
      organizationId: string,
      query: ListDocumentRepositoriesQuery,
      viewer: { subjectId: string }
    ): Promise<PaginatedDocumentRepositories> {
      const deleted = query.deleted === true;
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: deleted ? { $ne: null } : null,
      };

      if (query.privacy) filter.privacy = query.privacy;

      // Privacy visibility (active list only — recycle bin shows all org deleted).
      if (!deleted) {
        filter.$or = repositoryVisibilityOr(viewer.subjectId);
      }

      if (query.search?.trim()) {
        const escaped = query.search
          .trim()
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$and = [
          ...(Array.isArray(filter.$and) ? filter.$and : []),
          {
            $or: [{ name: regex }, { reference: regex }, { description: regex }],
          },
        ];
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
        items: docs.map((doc) => toDomain(doc as DocumentRepositoryDocument)),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize) || 1),
      };
    },

    async update(
      organizationId: string,
      id: string,
      patch: PersistRepositoryPatch
    ): Promise<DocumentRepository | null> {
      const $set: Record<string, unknown> = {
        updatedBy: patch.updatedBy,
        updatedOn: patch.updatedOn,
      };
      if (patch.name !== undefined) $set.name = patch.name;
      if (patch.description !== undefined) {
        $set.description = patch.description ?? "";
      }
      if (patch.privacy !== undefined) $set.privacy = patch.privacy;
      if (patch.businessUnitId !== undefined) {
        $set.businessUnitId = patch.businessUnitId;
      }
      if (patch.owners !== undefined) $set.owners = patch.owners;
      if (patch.sharedWith !== undefined) $set.sharedWith = patch.sharedWith;
      if (patch.reviewInterval !== undefined) {
        $set.reviewInterval = patch.reviewInterval;
      }

      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: null },
        { $set },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentRepositoryDocument) : null;
    },

    async softDelete(
      organizationId: string,
      id: string,
      actorId: string
    ): Promise<DocumentRepository | null> {
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: null },
        {
          $set: {
            deletedAt: new Date(),
            deletedBy: actorId,
            updatedBy: actorId,
            updatedOn: new Date(),
          },
        },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentRepositoryDocument) : null;
    },

    async restore(
      organizationId: string,
      id: string,
      actorId: string
    ): Promise<DocumentRepository | null> {
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, deletedAt: { $ne: null } },
        {
          $set: {
            deletedAt: null,
            deletedBy: null,
            updatedBy: actorId,
            updatedOn: new Date(),
          },
        },
        { returnDocument: "after" }
      ).lean();
      return doc ? toDomain(doc as DocumentRepositoryDocument) : null;
    },

    /** Ids of repositories currently in the bin. */
    async listBinnedIds(organizationId: string): Promise<string[]> {
      const docs = await Model.find(
        { organizationId, deletedAt: { $ne: null } },
        { _id: 1 }
      ).lean();
      return docs.map((doc) => String(doc._id));
    },

    async hardDelete(organizationId: string, id: string): Promise<boolean> {
      const result = await Model.deleteOne({ _id: id, organizationId });
      return result.deletedCount === 1;
    },
  };
}
