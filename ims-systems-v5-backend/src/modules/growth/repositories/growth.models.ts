import mongoose, { Schema, type Model } from "mongoose";
import type {
  FeedState,
  GrowthSettings,
  Notice,
  Opportunity,
} from "../types";

const model = <T>(name: string, schema: Schema<T>): Model<T> =>
  (mongoose.models[name] as Model<T> | undefined) ??
  mongoose.model<T>(name, schema);

const mixed = Schema.Types.Mixed;

/** Global: public data only, no organisation. */
export type NoticeRow = Omit<Notice, "id">;
const noticeSchema = new Schema<NoticeRow>(
  {
    source: { type: String, required: true },
    ocid: { type: String, required: true },
    releaseId: String,
    releasedAt: { type: String, required: true },
    title: String,
    buyer: String,
    description: { type: String, default: "" },
    reference: { type: String, default: "" },
    value: { type: Number, default: null },
    deadline: { type: String, default: null },
    contractStart: { type: String, default: null },
    cpv: { type: [mixed], default: [] } as never,
    regions: { type: [String], default: [] },
    criteriaText: { type: String, default: "" },
    noticeUrl: { type: String, default: "" },
    portalUrl: { type: String, default: "" },
    documents: { type: [mixed], default: [] } as never,
    status: { type: String, required: true },
    dedupeKey: { type: String, default: "" },
    contentHash: { type: String, default: "" },
    requirements: { type: mixed, default: null } as never,
    requirementsHash: { type: String, default: null },
  },
  { timestamps: true, collection: "growth_notices" }
);
noticeSchema.index({ source: 1, ocid: 1 }, { unique: true });
noticeSchema.index({ status: 1, deadline: 1 });

export type FeedRow = FeedState & {
  leaseOwner: string | null;
  leaseUntil: Date | null;
};
const feedSchema = new Schema<FeedRow>(
  {
    source: { type: String, required: true, unique: true },
    watermark: { type: String, default: null },
    lastSuccessAt: { type: String, default: null },
    lastError: { type: String, default: null },
    nextAttemptAt: { type: String, default: null },
    imported: { type: Number, default: 0 },
    leaseOwner: { type: String, default: null },
    leaseUntil: { type: Date, default: null },
  },
  { timestamps: true, collection: "growth_feed_state" }
);

const settingsSchema = new Schema<GrowthSettings>(
  {
    organizationId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    cpv: { type: [String], default: [] },
    keywords: { type: [String], default: [] },
    regions: { type: [String], default: [] },
    minValue: { type: Number, default: null },
    maxValue: { type: Number, default: null },
    minDays: { type: Number, default: 7 },
    excludeKeywords: { type: [String], default: [] },
    competences: { type: [mixed], default: [] } as never,
    confirmedBy: { type: String, default: null },
    confirmedAt: { type: String, default: null },
  },
  { timestamps: true, collection: "growth_settings" }
);

export type OpportunityRow = Omit<Opportunity, "id" | "updatedAt"> & {
  claimUntil: Date | null;
  updatedAt?: Date;
};
const opportunitySchema = new Schema<OpportunityRow>(
  {
    organizationId: { type: String, required: true },
    noticeId: { type: String, required: true },
    status: { type: String, default: "open" },
    relevance: { type: Number, default: 0 },
    matchReasons: { type: [String], default: [] },
    fit: { type: mixed, required: true } as never,
    why: { type: String, default: "" },
    whySource: { type: String, default: "template" },
    whyHash: { type: String, default: "" },
    pass: { type: mixed, default: null } as never,
    deadlineChangedFrom: { type: String, default: null },
    seenDeadline: { type: String, default: null },
    bid: { type: mixed, default: null } as never,
    claimUntil: { type: Date, default: null },
  },
  { timestamps: true, collection: "growth_opportunities" }
);
opportunitySchema.index({ organizationId: 1, noticeId: 1 }, { unique: true });
opportunitySchema.index({ organizationId: 1, status: 1 });

export const getNoticeModel = () => model("GrowthNotice", noticeSchema);
export const getFeedModel = () => model("GrowthFeedState", feedSchema);
export const getGrowthSettingsModel = () =>
  model("GrowthSettings", settingsSchema);
export const getOpportunityModel = () =>
  model("GrowthOpportunity", opportunitySchema);

/** Global daily counter that caps ALICE calls across all organisations. */
type UsageRow = { day: string; calls: number };
const usageSchema = new Schema<UsageRow>(
  { day: { type: String, required: true, unique: true }, calls: { type: Number, default: 0 } },
  { collection: "growth_ai_usage" }
);
export const getUsageModel = () => model("GrowthAiUsage", usageSchema);
