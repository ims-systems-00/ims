/**
 * Live Compliance repository — advice lifecycle + activity feed.
 */

import type { AdviceItem, LiveActivity } from "../types";
import {
  getAdviceStateModel,
  getComplianceActivityModel,
  getLiveComplianceOrgStateModel,
} from "./live-compliance.models";

export type AdviceState = {
  adviceId: string;
  firstSeenAt: Date;
  snoozedUntil: Date | null;
  resolvedAt: Date | null;
};

export type SnoozedAdvice = {
  adviceId: string;
  module: string;
  clause: string;
  severity: string;
  title: string;
  snoozedUntil: string;
  snoozedBy: string | null;
  snoozedAt: string | null;
  reason: string | null;
};

export type LiveComplianceRepository = ReturnType<
  typeof createLiveComplianceRepository
>;

export function createLiveComplianceRepository() {
  const Advice = getAdviceStateModel();
  const Activity = getComplianceActivityModel();
  const OrgState = getLiveComplianceOrgStateModel();

  return {
    async listAdviceStates(organizationId: string): Promise<AdviceState[]> {
      const docs = await Advice.find(
        { organizationId },
        { adviceId: 1, firstSeenAt: 1, snoozedUntil: 1, resolvedAt: 1 }
      )
        .lean()
        .exec();
      return docs.map((d) => ({
        adviceId: d.adviceId,
        firstSeenAt: d.firstSeenAt,
        snoozedUntil: d.snoozedUntil ?? null,
        resolvedAt: d.resolvedAt ?? null,
      }));
    },

    /**
     * Upsert the advice items currently present (re-opening resolved ones) and
     * mark items no longer present as resolved. Returns ids seen for the first time.
     */
    async syncAdvice(
      organizationId: string,
      items: AdviceItem[],
      now: Date
    ): Promise<string[]> {
      const existing = new Map(
        (await this.listAdviceStates(organizationId)).map((s) => [s.adviceId, s])
      );
      const presentIds = new Set(items.map((i) => i.id));
      const fresh = items.filter((i) => !existing.has(i.id)).map((i) => i.id);

      const ops: Parameters<typeof Advice.bulkWrite>[0] = items.map((item) => ({
        updateOne: {
          filter: { organizationId, adviceId: item.id },
          update: {
            $set: {
              module: item.module,
              clause: item.clause,
              severity: item.severity,
              title: item.title,
              lastSeenAt: now,
              resolvedAt: null,
            },
            $setOnInsert: { firstSeenAt: now, snoozedUntil: null, snoozedBy: null },
          },
          upsert: true,
        },
      }));
      const resolved = [...existing.values()]
        .filter((s) => !presentIds.has(s.adviceId) && !s.resolvedAt)
        .map((s) => s.adviceId);
      if (resolved.length) {
        ops.push({
          updateMany: {
            filter: { organizationId, adviceId: { $in: resolved } },
            update: { $set: { resolvedAt: now } },
          },
        });
      }
      if (ops.length) await Advice.bulkWrite(ops, { ordered: false });
      return fresh;
    },

    async snooze(
      organizationId: string,
      adviceId: string,
      until: Date,
      userId: string,
      reason: string,
      at: Date = new Date()
    ): Promise<{ title: string } | null> {
      const doc = await Advice.findOneAndUpdate(
        { organizationId, adviceId },
        { $set: { snoozedUntil: until, snoozedBy: userId, snoozedAt: at, snoozeReason: reason } },
        { returnDocument: "after", projection: { title: 1 } }
      )
        .lean()
        .exec();
      return doc ? { title: doc.title } : null;
    },

    async unsnooze(organizationId: string, adviceId: string): Promise<{ title: string } | null> {
      const doc = await Advice.findOneAndUpdate(
        { organizationId, adviceId, snoozedUntil: { $ne: null } },
        { $set: { snoozedUntil: null, snoozedBy: null, snoozedAt: null, snoozeReason: null } },
        { projection: { title: 1 } }
      )
        .lean()
        .exec();
      return doc ? { title: doc.title } : null;
    },

    /** Open items snoozed past `at`, newest first (the "Snoozed" list). */
    async listSnoozed(organizationId: string, at: Date): Promise<SnoozedAdvice[]> {
      const docs = await Advice.find(
        { organizationId, resolvedAt: null, snoozedUntil: { $gt: at } },
        { adviceId: 1, module: 1, clause: 1, severity: 1, title: 1, snoozedUntil: 1, snoozedBy: 1, snoozedAt: 1, snoozeReason: 1 }
      )
        .sort({ snoozedAt: -1 })
        .lean()
        .exec();
      return docs.map((d) => ({
        adviceId: d.adviceId,
        module: d.module,
        clause: d.clause,
        severity: d.severity,
        title: d.title,
        snoozedUntil: d.snoozedUntil!.toISOString(),
        snoozedBy: d.snoozedBy ?? null,
        snoozedAt: d.snoozedAt ? d.snoozedAt.toISOString() : null,
        reason: d.snoozeReason ?? null,
      }));
    },

    async addActivity(
      organizationId: string,
      entries: Array<{
        source: string;
        text: string;
        at: Date;
        actorUserId?: string | null;
        clause?: string | null;
      }>
    ): Promise<void> {
      if (!entries.length) return;
      await Activity.insertMany(
        entries.map((e) => ({
          organizationId,
          source: e.source,
          text: e.text,
          at: e.at,
          actorUserId: e.actorUserId ?? null,
          clause: e.clause ?? null,
        }))
      );
    },

    /**
     * Atomically claim the daily digest for `day`. Returns false when it was
     * already claimed (by this or another instance).
     */
    async claimDigest(organizationId: string, day: string): Promise<boolean> {
      try {
        const result = await OrgState.updateOne(
          { organizationId, lastDigestOn: { $ne: day } },
          { $set: { lastDigestOn: day } },
          { upsert: true }
        ).exec();
        return result.modifiedCount > 0 || result.upsertedCount > 0;
      } catch (error) {
        // Duplicate key: the row exists and already holds `day`.
        if ((error as { code?: number }).code === 11000) return false;
        throw error;
      }
    },

    async journeyCompleted(organizationId: string): Promise<string[]> {
      const doc = await OrgState.findOne({ organizationId }, { journeyCompleted: 1 }).lean().exec();
      return [...(doc?.journeyCompleted ?? [])];
    },

    async setJourneyStep(organizationId: string, stepId: string, done: boolean): Promise<void> {
      await OrgState.updateOne(
        { organizationId },
        done ? { $addToSet: { journeyCompleted: stepId } } : { $pull: { journeyCompleted: stepId } },
        { upsert: true }
      ).exec();
    },

    async listActivity(organizationId: string, limit: number): Promise<LiveActivity[]> {
      const docs = await Activity.find({ organizationId })
        .sort({ at: -1, _id: -1 })
        .limit(limit)
        .lean()
        .exec();
      return docs.map((d) => ({
        id: String(d._id),
        source: d.source,
        text: d.text,
        at: d.at.toISOString(),
      }));
    },
  };
}
