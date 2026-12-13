import mongoose from "mongoose";
import type { FeedState, Notice, NoticeRequirement, NoticeSourceId, NoticeUpdate } from "../types";
import { getFeedModel, getNoticeModel, getUsageModel, type NoticeRow } from "./growth.models";

const toNotice = (d: NoticeRow & { _id: unknown }): Notice => ({
  id: String(d._id),
  source: d.source,
  ocid: d.ocid,
  releaseId: d.releaseId,
  releasedAt: d.releasedAt,
  title: d.title,
  buyer: d.buyer,
  description: d.description,
  reference: d.reference,
  value: d.value ?? null,
  deadline: d.deadline ?? null,
  contractStart: d.contractStart ?? null,
  cpv: d.cpv,
  regions: d.regions,
  criteriaText: d.criteriaText,
  noticeUrl: d.noticeUrl,
  portalUrl: d.portalUrl,
  documents: d.documents,
  status: d.status,
  dedupeKey: d.dedupeKey,
  contentHash: d.contentHash,
  requirements: d.requirements ?? null,
  requirementsHash: d.requirementsHash ?? null,
});

export const isDuplicateKey = (e: unknown): boolean =>
  (e as { code?: number } | null)?.code === 11000;

export type NoticeRepository = ReturnType<typeof createNoticeRepository>;

export function createNoticeRepository() {
  const Notices = getNoticeModel();
  const Feeds = getFeedModel();
  const Usage = getUsageModel();
  return {
    /**
     * Applies a release unless a newer one is already stored. Sources list
     * newest first, so older releases of the same notice arrive later.
     */
    async apply(update: NoticeUpdate): Promise<boolean> {
      const { source, ocid, releasedAt } =
        update.kind === "close" ? update : update.notice;
      if (update.kind === "close") {
        // Kept even when unseen: the open release follows on a later page.
        try {
          const res = await Notices.updateOne(
            { source, ocid, releasedAt: { $lte: releasedAt } },
            {
              $set: { status: "closed", releasedAt },
              $setOnInsert: { title: "", buyer: "" },
            },
            { upsert: true }
          );
          return res.modifiedCount + res.upsertedCount > 0;
        } catch (e) {
          if (isDuplicateKey(e)) return false;
          throw e;
        }
      }
      try {
        const res = await Notices.updateOne(
          { source, ocid, releasedAt: { $lt: releasedAt } },
          { $set: update.notice },
          { upsert: true }
        );
        return res.modifiedCount + res.upsertedCount > 0;
      } catch (e) {
        // The stored release is the same or newer.
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },

    async listOpen(now: Date): Promise<Notice[]> {
      const rows = await Notices.find({
        status: "open",
        deadline: { $gt: now.toISOString() },
      }).lean();
      return rows.map((r) => toNotice(r as never));
    },

    async findByIds(ids: string[]): Promise<Map<string, Notice>> {
      const valid = ids.filter((id) => mongoose.isValidObjectId(id));
      const rows = await Notices.find({ _id: { $in: valid } }).lean();
      return new Map(rows.map((r) => [String(r._id), toNotice(r as never)]));
    },

    async saveRequirements(
      id: string,
      hash: string,
      requirements: NoticeRequirement[]
    ): Promise<void> {
      await Notices.updateOne(
        { _id: id, contentHash: hash },
        { $set: { requirements, requirementsHash: hash } }
      );
    },

    async countSince(since: Date): Promise<number> {
      return Notices.countDocuments({
        title: { $ne: "" },
        createdAt: { $gte: since },
      } as never);
    },

    /** Deletes notices that closed long ago and that no bid refers to. */
    async prune(before: Date, keepIds: string[]): Promise<number> {
      const res = await Notices.deleteMany({
        _id: { $nin: keepIds.filter((id) => mongoose.isValidObjectId(id)) },
        $or: [
          { deadline: { $lt: before.toISOString() } },
          { status: "closed", releasedAt: { $lt: before.toISOString() } },
        ],
      });
      return res.deletedCount;
    },

    async feeds(): Promise<FeedState[]> {
      const rows = await Feeds.find().lean();
      return rows.map((r) => ({
        source: r.source,
        watermark: r.watermark,
        lastSuccessAt: r.lastSuccessAt,
        lastError: r.lastError,
        nextAttemptAt: r.nextAttemptAt,
        imported: r.imported,
      }));
    },

    /** Takes or renews the lease, so only one API replica imports. */
    async lease(
      source: NoticeSourceId,
      owner: string,
      now: Date,
      ms: number
    ): Promise<FeedState | null> {
      try {
        return await Feeds.findOneAndUpdate(
          {
            source,
            $or: [
              { leaseOwner: owner },
              { leaseUntil: null },
              { leaseUntil: { $lte: now } },
            ],
          },
          {
            $set: {
              leaseOwner: owner,
              leaseUntil: new Date(now.getTime() + ms),
            },
          },
          { upsert: true, returnDocument: "after" }
        ).lean();
      } catch (e) {
        if (isDuplicateKey(e)) return null;
        throw e;
      }
    },

    async updateFeed(
      source: NoticeSourceId,
      owner: string,
      patch: Partial<FeedState>,
      release = false
    ): Promise<boolean> {
      const res = await Feeds.updateOne(
        { source, leaseOwner: owner },
        {
          $set: {
            ...patch,
            ...(release ? { leaseOwner: null, leaseUntil: null } : {}),
          },
        }
      );
      return res.matchedCount > 0;
    },

    /** True while today's ALICE budget lasts. */
    async takeAiCall(day: string, cap: number): Promise<boolean> {
      if (cap <= 0) return false;
      try {
        await Usage.updateOne(
          { day, calls: { $lt: cap } },
          { $inc: { calls: 1 } },
          { upsert: true }
        );
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
  };
}
