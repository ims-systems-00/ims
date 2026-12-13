/**
 * Append-only, hash-chained Activity Log entries (one chain per
 * organisation), plus the head pointer that reveals removal of the newest
 * entries. See lib/chain.ts.
 */
import mongoose, { Schema, type Model } from "mongoose";

const actorSchema = new Schema(
  { id: { type: String, default: null }, name: { type: String, required: true } },
  { _id: false }
);
const recordSchema = new Schema(
  {
    id: { type: String, default: null },
    ref: { type: String, default: null },
    title: { type: String, default: null },
  },
  { _id: false }
);
const changeSchema = new Schema(
  {
    field: { type: String, required: true },
    from: { type: String, default: null },
    to: { type: String, default: null },
  },
  { _id: false }
);

const entrySchema = new Schema(
  {
    organizationId: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    at: { type: Date, required: true },
    actor: { type: actorSchema, default: null },
    source: { type: String, required: true },
    module: { type: String, required: true },
    action: { type: String, required: true },
    record: { type: recordSchema, default: null },
    detail: { type: String, default: "" },
    changes: { type: [changeSchema], default: [] },
    backfilled: { type: Boolean, default: false },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false, minimize: false }
);
entrySchema.index({ organizationId: 1, seq: -1 }, { unique: true });
entrySchema.index({ organizationId: 1, module: 1, seq: -1 });
entrySchema.index({ organizationId: 1, "actor.id": 1, seq: -1 });
entrySchema.index({ organizationId: 1, "record.id": 1 });
entrySchema.index({ organizationId: 1, at: -1 });

const APPEND_ONLY_MESSAGE = "Activity Log entries cannot be edited or deleted";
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
  entrySchema.pre(op, function () {
    throw new Error(APPEND_ONLY_MESSAGE);
  });
}
entrySchema.pre("save", function () {
  if (!this.isNew) throw new Error(APPEND_ONLY_MESSAGE);
});

const headSchema = new Schema(
  {
    organizationId: { type: String, required: true },
    seq: { type: Number, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false, timestamps: true }
);
headSchema.index({ organizationId: 1 }, { unique: true });

export const ACTIVITY_LOG_MODEL = "ActivityLogEntry";
export const ACTIVITY_LOG_HEAD_MODEL = "ActivityLogHead";

export function getActivityLogModel(): Model<Record<string, unknown>> {
  return (
    (mongoose.models[ACTIVITY_LOG_MODEL] as Model<Record<string, unknown>> | undefined) ??
    mongoose.model<Record<string, unknown>>(ACTIVITY_LOG_MODEL, entrySchema, "activity_log")
  );
}

export function getActivityLogHeadModel(): Model<{ organizationId: string; seq: number; hash: string }> {
  return (
    (mongoose.models[ACTIVITY_LOG_HEAD_MODEL] as
      | Model<{ organizationId: string; seq: number; hash: string }>
      | undefined) ??
    mongoose.model<{ organizationId: string; seq: number; hash: string }>(
      ACTIVITY_LOG_HEAD_MODEL,
      headSchema,
      "activity_log_heads"
    )
  );
}
