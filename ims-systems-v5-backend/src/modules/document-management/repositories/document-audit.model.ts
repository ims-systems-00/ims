/**
 * Append-only, hash-chained audit events for documents, plus the per-chain
 * head pointer used to detect removal of the newest events.
 * See lib/audit-chain.ts for the chain rules.
 */

import mongoose, { Schema, type Model } from "mongoose";

const actorSchema = new Schema(
  {
    kind: { type: String, enum: ["user", "external", "system"], required: true },
    id: { type: String, default: null },
    name: { type: String, required: true },
    email: { type: String, default: null },
  },
  { _id: false }
);

const auditEventSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    /** One chain per document family (threadId), or per node for folders. */
    chainKey: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    documentNodeId: { type: String, required: true },
    type: { type: String, required: true },
    actor: { type: actorSchema, required: true },
    summary: { type: String, required: true },
    data: { type: Schema.Types.Mixed, default: {} },
    occurredAt: { type: Date, required: true },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false, minimize: false }
);

auditEventSchema.index(
  { organizationId: 1, chainKey: 1, seq: 1 },
  { unique: true }
);
auditEventSchema.index({ organizationId: 1, documentNodeId: 1 });

// Append-only: refuse every update/delete path Mongoose offers.
const APPEND_ONLY_MESSAGE = "Document audit events are append-only";
for (const op of [
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "findOneAndReplace",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
] as const) {
  auditEventSchema.pre(op, function () {
    throw new Error(APPEND_ONLY_MESSAGE);
  });
}
auditEventSchema.pre("save", function () {
  if (!this.isNew) throw new Error(APPEND_ONLY_MESSAGE);
});

const auditHeadSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    chainKey: { type: String, required: true },
    seq: { type: Number, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false, timestamps: true }
);
auditHeadSchema.index({ organizationId: 1, chainKey: 1 }, { unique: true });

export type DocumentAuditEventRecord = {
  _id: mongoose.Types.ObjectId;
  organizationId: string;
  chainKey: string;
  seq: number;
  documentNodeId: string;
  type: string;
  actor: { kind: "user" | "external" | "system"; id: string | null; name: string; email: string | null };
  summary: string;
  data: Record<string, unknown>;
  occurredAt: Date;
  prevHash: string;
  hash: string;
};

export type DocumentAuditHeadRecord = {
  organizationId: string;
  chainKey: string;
  seq: number;
  hash: string;
};

const EVENT_MODEL = "DocumentAuditEvent";
const HEAD_MODEL = "DocumentAuditHead";

export function getDocumentAuditEventModel(): Model<DocumentAuditEventRecord> {
  return (
    (mongoose.models[EVENT_MODEL] as Model<DocumentAuditEventRecord>) ||
    mongoose.model<DocumentAuditEventRecord>(
      EVENT_MODEL,
      auditEventSchema,
      "document_audit_events"
    )
  );
}

export function getDocumentAuditHeadModel(): Model<DocumentAuditHeadRecord> {
  return (
    (mongoose.models[HEAD_MODEL] as Model<DocumentAuditHeadRecord>) ||
    mongoose.model<DocumentAuditHeadRecord>(
      HEAD_MODEL,
      auditHeadSchema,
      "document_audit_heads"
    )
  );
}
