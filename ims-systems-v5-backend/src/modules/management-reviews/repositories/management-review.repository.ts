/**
 * Management Review persistence.
 */

import { randomUUID } from "node:crypto";
import type { ManagementReviewListScope } from "../ports";
import {
  deriveDisplayStatus,
  type LifecycleFlag,
  type ListManagementReviewsQuery,
  type ManagementReview,
  type ManagementReviewStats,
  type PaginatedManagementReviews,
  type ReviewAttachment,
  type ReviewDisplayStatus,
  type ReviewInterval,
  type ReviewPrivacy,
  mergeReviewInputs,
} from "../types";
import {
  getManagementReviewModel,
  type ManagementReviewDocument,
} from "./management-review.model";
import {
  scheduleFilter,
  startOfUtcDay,
  summarizeSchedule,
} from "../../../shared/schedule/schedule-state";

function emptyLifecycle(): LifecycleFlag {
  return { status: false, by: null, on: null };
}

function toLifecycle(value: unknown): LifecycleFlag {
  if (!value || typeof value !== "object") return emptyLifecycle();
  const raw = value as {
    status?: boolean;
    by?: string | null;
    on?: Date | null;
  };
  return {
    status: Boolean(raw.status),
    by: raw.by ?? null,
    on: raw.on ?? null,
  };
}

function toAttachment(file: ReviewAttachment): ReviewAttachment {
  return {
    id: file.id,
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    storageKey: file.storageKey,
    bucket: file.bucket,
    url: file.url,
    uploadedBy: file.uploadedBy,
    uploadedAt: file.uploadedAt,
  };
}

/** Document → domain mapper (exported for ALICE's read-only review layer). */
export function toManagementReview(doc: ManagementReviewDocument): ManagementReview {
  const completed = toLifecycle(doc.completed);
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    reference: doc.reference,
    title: doc.title,
    date: doc.date,
    time: doc.time || undefined,
    interval: doc.interval as ReviewInterval,
    privacy: (doc.privacy as ReviewPrivacy) ?? "Organisational",
    businessUnitId: doc.businessUnitId ?? undefined,
    attendees: [...(doc.attendees ?? [])],
    agenda: ((doc.agenda ?? []) as ReviewAttachment[]).map(toAttachment),
    minutes: ((doc.minutes ?? []) as ReviewAttachment[]).map(toAttachment),
    inputs: mergeReviewInputs(
      doc.inputs as Array<{ key: string; ready?: boolean; note?: string }>
    ),
    completed,
    createdBy: doc.createdBy,
    createdOn: doc.createdOn,
    updatedBy: doc.updatedBy ?? null,
    updatedOn: doc.updatedOn ?? null,
    deletedAt: doc.deletedAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    displayStatus: deriveDisplayStatus({ completed }),
  };
}

function applyListScope(
  filter: Record<string, unknown>,
  scope: ManagementReviewListScope
): void {
  if (scope.mode === "all") return;
  const clauses: Record<string, unknown>[] = [
    { businessUnitId: { $in: scope.businessUnitIds } },
  ];
  if (scope.includeOrganisational) {
    clauses.push({ privacy: "Organisational" });
  }
  filter.$and = [...((filter.$and as unknown[]) ?? []), { $or: clauses }];
}

function statusFilter(status: ReviewDisplayStatus): Record<string, unknown> {
  if (status === "Completed") return { "completed.status": true };
  return { "completed.status": { $ne: true } };
}

export type PersistManagementReviewCreate = {
  reference: string;
  title: string;
  date: Date;
  time?: string;
  interval: ReviewInterval;
  privacy: ReviewPrivacy;
  businessUnitId?: string;
  attendees: string[];
  agenda: ReviewAttachment[];
  minutes: ReviewAttachment[];
  createdBy: string;
  createdOn: Date;
};

export type PersistManagementReviewPatch = {
  title?: string;
  date?: Date;
  time?: string | null;
  privacy?: ReviewPrivacy;
  attendees?: string[];
  agenda?: ReviewAttachment[];
  minutes?: ReviewAttachment[];
  inputs?: Array<{ key: string; ready: boolean; note?: string }>;
  completed?: LifecycleFlag;
  updatedBy: string;
  updatedOn: Date;
};

export type ManagementReviewRepository = {
  /** What is scheduled ahead, inside the caller's list scope. */
  listUpcoming: (
    organizationId: string,
    range: { start: Date; end: Date },
    scope: ManagementReviewListScope
  ) => Promise<ManagementReview[]>;
  /** Dated events for the time machine, inside the caller's list scope. */
  listForTimeline: (
    organizationId: string,
    range: { start: Date; end: Date },
    scope: ManagementReviewListScope
  ) => Promise<ManagementReview[]>;
  createMany: (
    organizationId: string,
    inputs: PersistManagementReviewCreate[]
  ) => Promise<ManagementReview[]>;
  findById: (
    organizationId: string,
    id: string,
    options?: { includeDeleted?: boolean }
  ) => Promise<ManagementReview | null>;
  list: (
    organizationId: string,
    query: ListManagementReviewsQuery,
    scope: ManagementReviewListScope
  ) => Promise<PaginatedManagementReviews>;
  update: (
    organizationId: string,
    id: string,
    patch: PersistManagementReviewPatch
  ) => Promise<ManagementReview | null>;
  softDelete: (organizationId: string, id: string) => Promise<boolean>;
  /** Counts for the sidebar, inside the caller's list scope. */
  navFacts: (
    organizationId: string,
    scope: ManagementReviewListScope,
    today: Date
  ) => Promise<{
    completed: number;
    overdue: number;
    needsDate: number;
    upcoming: number;
    next: Date | null;
  }>;
  stats: (
    organizationId: string,
    scope: ManagementReviewListScope
  ) => Promise<ManagementReviewStats>;
};

export function createManagementReviewRepository(): ManagementReviewRepository {
  const model = getManagementReviewModel();

  return {
    async listUpcoming(organizationId, range, scope) {
      const within = { $gte: range.start, $lt: range.end };
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: null,
        "completed.status": { $ne: true },
        date: within,
      };
      applyListScope(filter, scope);
      const docs = await model.find(filter).limit(500).exec();
      return docs.map((doc) => toManagementReview(doc));
    },

    async listForTimeline(organizationId, range, scope) {
      const within = { $gte: range.start, $lt: range.end };
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: null,
        $or: [
          { "completed.status": true, "completed.on": within },
        ],
      };
      applyListScope(filter, scope);
      const docs = await model.find(filter).limit(2000).exec();
      return docs.map((doc) => toManagementReview(doc));
    },

    async createMany(organizationId, inputs) {
      if (inputs.length === 0) return [];
      const docs = await model.insertMany(
        inputs.map((input) => ({
          organizationId,
          reference: input.reference,
          title: input.title,
          date: input.date,
          time: input.time,
          interval: input.interval,
          privacy: input.privacy,
          businessUnitId: input.businessUnitId,
          attendees: input.attendees,
          agenda: input.agenda,
          minutes: input.minutes,
          createdBy: input.createdBy,
          createdOn: input.createdOn,
          completed: emptyLifecycle(),
          deletedAt: null,
        }))
      );
      return docs.map((doc) =>
        toManagementReview(doc as unknown as ManagementReviewDocument)
      );
    },

    async findById(organizationId, id, options = {}) {
      const filter: Record<string, unknown> = { _id: id, organizationId };
      if (!options.includeDeleted) filter.deletedAt = null;
      const doc = await model.findOne(filter).exec();
      return doc ? toManagementReview(doc) : null;
    },

    async list(organizationId, query, scope) {
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: null,
      };
      applyListScope(filter, scope);

      if (query.status) Object.assign(filter, statusFilter(query.status));
      if (query.privacy) filter.privacy = query.privacy;
      if (query.interval) filter.interval = query.interval;
      if (query.businessUnitIds?.length) {
        filter.businessUnitId = { $in: query.businessUnitIds };
      }
      if (query.attendeeIds?.length) {
        filter.attendees = { $in: query.attendeeIds };
      }

      if (query.dateFrom || query.dateTo) {
        const range: Record<string, Date> = {};
        if (query.dateFrom) range.$gte = query.dateFrom;
        if (query.dateTo) range.$lte = query.dateTo;
        filter.date = range;
      }
      if (query.schedule) {
        filter.$and = [
          ...((filter.$and as unknown[]) ?? []),
          scheduleFilter(query.schedule, "date", startOfUtcDay()),
        ];
      }

      if (query.search && query.search.length > 0) {
        const escaped = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, "i");
        filter.$and = [
          ...((filter.$and as unknown[]) ?? []),
          {
            $or: [
              { reference: regex },
              { title: regex },
              { interval: regex },
            ],
          },
        ];
      }

      const sortField =
        query.sort === "title"
          ? "title"
          : query.sort === "updatedAt"
            ? "updatedAt"
            : query.sort === "reference"
              ? "reference"
              : "date";
      const sortDir = query.sortDir === "asc" ? 1 : -1;
      const skip = (query.page - 1) * query.pageSize;

      const [items, total] = await Promise.all([
        model
          .find(filter)
          .sort({ [sortField]: sortDir })
          .skip(skip)
          .limit(query.pageSize)
          .exec(),
        model.countDocuments(filter).exec(),
      ]);

      return {
        items: items.map(toManagementReview),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize) || 1),
      };
    },

    async update(organizationId, id, patch) {
      const set: Record<string, unknown> = {
        updatedBy: patch.updatedBy,
        updatedOn: patch.updatedOn,
      };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.date !== undefined) set.date = patch.date;
      if (patch.time !== undefined) {
        set.time = patch.time === null ? undefined : patch.time;
      }
      if (patch.privacy !== undefined) set.privacy = patch.privacy;
      if (patch.attendees !== undefined) set.attendees = patch.attendees;
      if (patch.agenda !== undefined) set.agenda = patch.agenda;
      if (patch.minutes !== undefined) set.minutes = patch.minutes;
      if (patch.inputs !== undefined) set.inputs = patch.inputs;
      if (patch.completed !== undefined) set.completed = patch.completed;

      const doc = await model
        .findOneAndUpdate(
          { _id: id, organizationId, deletedAt: null },
          { $set: set },
          { returnDocument: "after" }
        )
        .exec();
      return doc ? toManagementReview(doc) : null;
    },

    async softDelete(organizationId, id) {
      const result = await model
        .updateOne(
          { _id: id, organizationId, deletedAt: null },
          { $set: { deletedAt: new Date() } }
        )
        .exec();
      return result.modifiedCount === 1;
    },

    async navFacts(organizationId, scope, today) {
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: null,
      };
      applyListScope(filter, scope);
      const docs = await model
        .find(filter)
        .select({ completed: 1, date: 1 })
        .lean()
        .exec();
      const summary = summarizeSchedule(
        docs.map((doc) => ({
          completed: toLifecycle(doc.completed).status,
          date: doc.date,
        })),
        today
      );
      return {
        completed: summary.completed,
        overdue: summary.overdue,
        needsDate: summary.needsDate,
        upcoming: summary.upcoming,
        next: summary.next,
      };
    },

    async stats(organizationId, scope) {
      const filter: Record<string, unknown> = {
        organizationId,
        deletedAt: null,
      };
      applyListScope(filter, scope);

      const docs = await model
        .find(filter)
        .select({ completed: 1, date: 1 })
        .lean()
        .exec();

      const summary = summarizeSchedule(
        docs.map((doc) => ({
          completed: toLifecycle(doc.completed).status,
          date: doc.date,
        })),
        startOfUtcDay()
      );
      return {
        total: docs.length,
        scheduled: summary.scheduled,
        completed: summary.completed,
        upcoming: summary.upcoming,
        overdue: summary.overdue,
        needsDate: summary.needsDate,
      };
    },
  };
}

export function newAttachmentId(): string {
  return randomUUID();
}
