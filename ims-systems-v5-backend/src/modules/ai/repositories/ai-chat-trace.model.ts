/**
 * One row per ALICE chat turn: what ran, how long, how many tokens, and
 * what the verifiers caught. No prompt or answer text is stored.
 * Kept 90 days (TTL index).
 */

import mongoose, { Schema, type Model } from "mongoose";

const toolCallSchema = new Schema(
  {
    name: { type: String, required: true },
    argKeys: { type: [String], default: [] },
    status: { type: String, default: null },
    results: { type: Number, default: 0 },
    ms: { type: Number, default: 0 },
  },
  { _id: false }
);

const traceSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    userId: { type: String, required: true },
    threadId: { type: String, default: null },
    model: { type: String, default: null },
    promptVersion: { type: String, default: null },
    intentModule: { type: String, default: null },
    tools: { type: [toolCallSchema], default: [] },
    rounds: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    /** Part of promptTokens read from the provider's prompt cache. */
    cachedTokens: { type: Number, default: 0 },
    /** Part of completionTokens spent on hidden reasoning. */
    reasoningTokens: { type: Number, default: 0 },
    costUsd: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    passages: { type: Number, default: 0 },
    citations: { type: Number, default: 0 },
    inventedRefs: { type: Number, default: 0 },
    unverifiedQuotes: { type: Number, default: 0 },
    unverifiedCites: { type: Number, default: 0 },
    duplicateCalls: { type: Number, default: 0 },
    outcome: {
      type: String,
      enum: ["answered", "no_results", "tool_error", "aborted", "failed"],
      default: "answered",
    },
    createdAt: { type: Date, default: () => new Date() },
  },
  { collection: "aiChatTraces", versionKey: false }
);
traceSchema.index({ organizationId: 1, createdAt: -1 });
traceSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export type AiChatTrace = mongoose.InferSchemaType<typeof traceSchema>;

export function getAiChatTraceModel(): Model<AiChatTrace> {
  return (
    (mongoose.models.AiChatTrace as Model<AiChatTrace> | undefined) ??
    mongoose.model<AiChatTrace>("AiChatTrace", traceSchema)
  );
}
