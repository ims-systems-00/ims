/**
 * Mongo models for ALICE document knowledge. Every index starts with
 * organizationId (ADR 0009) and every query must filter by it.
 */

import mongoose, { Schema, type Model } from "mongoose";

// ── Sources: one row per file ALICE should read ─────────────────────────────

const sourceSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    sourceKey: { type: String, required: true },
    kind: { type: String, enum: ["dm_document", "attachment"], required: true },
    sourceModule: { type: String, required: true },
    sourceRecordId: { type: String, required: true },
    attachmentId: { type: String, default: null },
    fileName: { type: String, default: "" },
    fileKey: { type: String, required: true },
    bucket: { type: String, default: null },
    checksum: { type: String, default: null },
    title: { type: String, default: "" },
    reference: { type: String, default: null },
    href: { type: String, default: "" },
    parentLabel: { type: String, default: null },
    repositoryId: { type: String, default: null },
    threadId: { type: String, default: null },
    version: { type: Number, default: null },
    docStatus: { type: String, default: null },
    purpose: { type: String, default: null },
    standards: { type: [String], default: [] },
    indexStatus: {
      type: String,
      enum: [
        "pending",
        "indexed",
        "scan_unreadable",
        "unsupported",
        "too_large",
        "empty",
        "failed",
      ],
      default: "pending",
    },
    statusReason: { type: String, default: null },
    chunkCount: { type: Number, default: 0 },
    pageCount: { type: Number, default: null },
    embeddingModel: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    indexedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "aiKnowledgeSources" }
);
sourceSchema.index({ organizationId: 1, sourceKey: 1 }, { unique: true });
sourceSchema.index({ organizationId: 1, kind: 1, sourceModule: 1 });
sourceSchema.index({ organizationId: 1, indexStatus: 1 });
sourceSchema.index({ organizationId: 1, threadId: 1, version: -1 });

export type AiKnowledgeSourceDoc = mongoose.InferSchemaType<typeof sourceSchema> & {
  _id: mongoose.Types.ObjectId;
};

// ── Chunks: retrievable passages + embeddings ───────────────────────────────

const chunkSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    sourceId: { type: String, required: true },
    ord: { type: Number, required: true },
    text: { type: String, required: true },
    contextHeader: { type: String, default: "" },
    sectionPath: { type: String, default: null },
    pageFrom: { type: Number, default: null },
    pageTo: { type: Number, default: null },
    /** Float32 little-endian, `dims` values. */
    embedding: { type: Buffer, default: null },
    suspicious: { type: Boolean, default: false },
    // Denormalised permission / filter fields (copied from the source).
    kind: { type: String, required: true },
    sourceModule: { type: String, required: true },
    repositoryId: { type: String, default: null },
    docStatus: { type: String, default: null },
    purpose: { type: String, default: null },
  },
  { timestamps: false, collection: "aiKnowledgeChunks" }
);
chunkSchema.index({ organizationId: 1, sourceId: 1, ord: 1 }, { unique: true });
chunkSchema.index(
  { organizationId: 1, text: "text", contextHeader: "text" },
  {
    name: "aiKnowledgeChunks_text",
    weights: { text: 3, contextHeader: 2 },
    default_language: "english",
  }
);

export type AiKnowledgeChunkDoc = mongoose.InferSchemaType<typeof chunkSchema> & {
  _id: mongoose.Types.ObjectId;
};

// ── Per-org state: index version (cache key) and opt-out ────────────────────

const orgStateSchema = new Schema(
  {
    organizationId: { type: String, required: true, unique: true },
    indexVersion: { type: Number, default: 0 },
    disabled: { type: Boolean, default: false },
    disabledBy: { type: String, default: null },
    disabledAt: { type: Date, default: null },
    lastReconciledAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "aiKnowledgeOrgState" }
);

// ── Daily usage ledger (cost caps) ──────────────────────────────────────────

const usageSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    day: { type: String, required: true },
    embedTokens: { type: Number, default: 0 },
    profileCalls: { type: Number, default: 0 },
  },
  { timestamps: false, collection: "aiKnowledgeUsage" }
);
usageSchema.index({ organizationId: 1, day: 1 }, { unique: true });

// ── Document profiles: one per Document Management version ──────────────────

const profileSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    sourceId: { type: String, required: true },
    checksum: { type: String, default: null },
    summary: { type: String, default: "" },
    keyPoints: { type: [String], default: [] },
    obligations: { type: [String], default: [] },
    rolesNamed: { type: [String], default: [] },
    periods: { type: [String], default: [] },
    definedTerms: { type: [String], default: [] },
    standardsAddressed: { type: [String], default: [] },
    model: { type: String, default: null },
    promptVersion: { type: String, default: null },
  },
  { timestamps: true, collection: "aiDocProfiles" }
);
profileSchema.index({ organizationId: 1, sourceId: 1 }, { unique: true });

export type AiDocProfileDoc = mongoose.InferSchemaType<typeof profileSchema>;

function model<T>(name: string, schema: Schema): Model<T> {
  return (
    (mongoose.models[name] as Model<T> | undefined) ??
    mongoose.model<T>(name, schema)
  );
}

export const getKnowledgeSourceModel = () =>
  model<AiKnowledgeSourceDoc>("AiKnowledgeSource", sourceSchema);
export const getKnowledgeChunkModel = () =>
  model<AiKnowledgeChunkDoc>("AiKnowledgeChunk", chunkSchema);
export const getKnowledgeOrgStateModel = () =>
  model<mongoose.InferSchemaType<typeof orgStateSchema>>(
    "AiKnowledgeOrgState",
    orgStateSchema
  );
export const getKnowledgeUsageModel = () =>
  model<mongoose.InferSchemaType<typeof usageSchema>>(
    "AiKnowledgeUsage",
    usageSchema
  );
export const getDocProfileModel = () =>
  model<AiDocProfileDoc>("AiDocProfile", profileSchema);
