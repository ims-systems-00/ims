import mongoose from "mongoose";
import type { GrowthSettings, Opportunity } from "../types";
import {
  getGrowthSettingsModel,
  getOpportunityModel,
  type OpportunityRow,
} from "./growth.models";

const toOpportunity = (d: OpportunityRow & { _id: unknown }): Opportunity => ({
  id: String(d._id),
  organizationId: d.organizationId,
  noticeId: d.noticeId,
  status: d.status,
  relevance: d.relevance,
  matchReasons: d.matchReasons,
  fit: d.fit,
  why: d.why,
  whySource: d.whySource,
  whyHash: d.whyHash,
  pass: d.pass ?? null,
  deadlineChangedFrom: d.deadlineChangedFrom ?? null,
  seenDeadline: d.seenDeadline ?? null,
  bid: d.bid ?? null,
  updatedAt: (d.updatedAt ?? new Date()).toISOString(),
});

export const defaultSettings = (organizationId: string): GrowthSettings => ({
  organizationId,
  enabled: false,
  cpv: [],
  keywords: [],
  regions: [],
  minValue: null,
  maxValue: null,
  minDays: 7,
  excludeKeywords: [],
  competences: [],
  confirmedBy: null,
  confirmedAt: null,
});

export type OpportunityRepository = ReturnType<
  typeof createOpportunityRepository
>;

export function createOpportunityRepository() {
  const Opps = getOpportunityModel();
  const Settings = getGrowthSettingsModel();
  const toSettings = (d: GrowthSettings): GrowthSettings => {
    const base = defaultSettings(d.organizationId);
    return Object.fromEntries(
      Object.keys(base).map((k) => [
        k,
        d[k as keyof GrowthSettings] ?? base[k as keyof GrowthSettings],
      ])
    ) as GrowthSettings;
  };
  return {
    async settings(organizationId: string): Promise<GrowthSettings> {
      const row = await Settings.findOne({ organizationId }).lean();
      return row ? toSettings(row as never) : defaultSettings(organizationId);
    },
    async saveSettings(s: GrowthSettings): Promise<void> {
      await Settings.updateOne(
        { organizationId: s.organizationId },
        { $set: s },
        { upsert: true }
      );
    },
    async enabledOrganizations(): Promise<string[]> {
      return Settings.distinct("organizationId", { enabled: true });
    },

    async list(organizationId: string): Promise<Opportunity[]> {
      const rows = await Opps.find({ organizationId }).lean();
      return rows.map((r) => toOpportunity(r as never));
    },
    async find(organizationId: string, id: string): Promise<Opportunity | null> {
      if (!mongoose.isValidObjectId(id)) return null;
      const row = await Opps.findOne({ _id: id, organizationId }).lean();
      return row ? toOpportunity(row as never) : null;
    },
    /** Writes match and score only: never status, pass or bid. */
    async saveMatch(
      organizationId: string,
      noticeId: string,
      m: Pick<
        Opportunity,
        | "relevance"
        | "matchReasons"
        | "fit"
        | "why"
        | "whySource"
        | "whyHash"
        | "seenDeadline"
        | "deadlineChangedFrom"
      >
    ): Promise<void> {
      await Opps.updateOne(
        { organizationId, noticeId },
        { $set: m, $setOnInsert: { status: "open" } },
        { upsert: true }
      );
    },
    async setStatus(
      organizationId: string,
      id: string,
      from: Opportunity["status"][],
      patch: Partial<Pick<Opportunity, "status" | "pass">>
    ): Promise<Opportunity | null> {
      const row = await Opps.findOneAndUpdate(
        { _id: id, organizationId, status: { $in: from } },
        { $set: patch },
        { returnDocument: "after" }
      ).lean();
      return row ? toOpportunity(row as never) : null;
    },
    /** Open opportunities whose notice no longer matches. */
    async closeMissing(
      organizationId: string,
      keep: string[]
    ): Promise<void> {
      await Opps.updateMany(
        { organizationId, status: "open", noticeId: { $nin: keep } },
        { $set: { status: "closed" } }
      );
      await Opps.updateMany(
        { organizationId, status: "closed", noticeId: { $in: keep } },
        { $set: { status: "open" } }
      );
    },
    /** Only one Start bid runs per opportunity; a dead run can be resumed. */
    async claim(
      organizationId: string,
      id: string,
      now: Date,
      ms: number
    ): Promise<Opportunity | null> {
      const row = await Opps.findOneAndUpdate(
        {
          _id: id,
          organizationId,
          status: { $in: ["open", "bidding"] },
          $or: [{ claimUntil: null }, { claimUntil: { $lte: now } }],
        },
        { $set: { claimUntil: new Date(now.getTime() + ms) } },
        { returnDocument: "after" }
      ).lean();
      return row ? toOpportunity(row as never) : null;
    },
    async saveBid(
      organizationId: string,
      id: string,
      bid: Opportunity["bid"],
      options: { release?: boolean; status?: Opportunity["status"] } = {}
    ): Promise<void> {
      await Opps.updateOne(
        { _id: id, organizationId },
        {
          $set: {
            bid,
            ...(options.status ? { status: options.status } : {}),
            ...(options.release ? { claimUntil: null } : {}),
          },
        }
      );
    },
    async release(organizationId: string, id: string): Promise<void> {
      await Opps.updateOne(
        { _id: id, organizationId },
        { $set: { claimUntil: null } }
      );
    },
    async noticeIdsInUse(): Promise<string[]> {
      return Opps.distinct("noticeId", { status: { $in: ["open", "bidding"] } });
    },
  };
}
