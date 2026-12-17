/**
 * What ALICE spent per day, for one user, one organisation or the whole
 * platform. Kept 400 days. No prompt or answer text is stored.
 */

import mongoose, { Schema, type Model } from "mongoose";

export const AI_USAGE_SCOPES = ["user", "org", "global"] as const;
export type AiUsageScope = (typeof AI_USAGE_SCOPES)[number];

const usageSchema = new Schema(
  {
    scope: { type: String, enum: AI_USAGE_SCOPES, required: true },
    scopeId: { type: String, required: true },
    /** UTC day, YYYY-MM-DD. */
    day: { type: String, required: true },
    /** Millionths of a US dollar. */
    costMicros: { type: Number, default: 0 },
    calls: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    cachedTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    /** Micro-dollars per feature. */
    features: { type: Map, of: Number, default: () => new Map() },
    warnedAt: { type: Date, default: null },
    blockedAt: { type: Date, default: null },
    createdAt: { type: Date, default: () => new Date() },
  },
  { collection: "aiUsageDaily", versionKey: false }
);
usageSchema.index({ scope: 1, scopeId: 1, day: 1 }, { unique: true });
usageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });

export type AiUsageDaily = mongoose.InferSchemaType<typeof usageSchema>;

export function getAiUsageModel(): Model<AiUsageDaily> {
  return (
    (mongoose.models.AiUsageDaily as Model<AiUsageDaily> | undefined) ??
    mongoose.model<AiUsageDaily>("AiUsageDaily", usageSchema)
  );
}
