/**
 * Field-level "what changed" for the Activity Log without touching every
 * service: during a logged write, a Mongoose plugin reads each updated
 * record before and after the change, inside that request's context.
 *
 * Covers findOneAndUpdate, updateOne and save (create and update). Bulk
 * writes (updateMany, insertMany) are not diffed. Outside a logged
 * request the plugin does nothing.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import mongoose, { type Schema } from "mongoose";
import { ACTIVITY_LOG_HEAD_MODEL, ACTIVITY_LOG_MODEL } from "../repositories/activity-log.model";

export type TouchedRecord = {
  model: string;
  id: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export type CaptureContext = { capture: boolean; touched: TouchedRecord[] };

export const captureStorage = new AsyncLocalStorage<CaptureContext>();

/** Records diffed per request at most (each costs two reads). */
const MAX_TOUCHED = 6;

const EXCLUDED_MODELS = new Set([
  ACTIVITY_LOG_MODEL,
  ACTIVITY_LOG_HEAD_MODEL,
  "DocumentAuditEvent",
  "DocumentAuditHead",
  "ReferenceCounter",
]);

function activeContext(modelName: string): CaptureContext | null {
  const ctx = captureStorage.getStore();
  if (!ctx?.capture || EXCLUDED_MODELS.has(modelName) || ctx.touched.length >= MAX_TOUCHED) return null;
  return ctx;
}

type QueryThis = mongoose.Query<unknown, unknown> & { $activityBefore?: Record<string, unknown> | null };
type DocThis = mongoose.Document & { $locals: Record<string, unknown> };

export function activityDiffPlugin(schema: Schema): void {
  schema.pre(["findOneAndUpdate", "updateOne"], { document: false, query: true }, async function () {
    const query = this as unknown as QueryThis;
    if (!activeContext(query.model.modelName)) return;
    const session = query.getOptions().session ?? null;
    query.$activityBefore = (await query.model
      .findOne(query.getFilter())
      .session(session)
      .lean()) as Record<string, unknown> | null;
  });

  schema.post(["findOneAndUpdate", "updateOne"], { document: false, query: true }, async function () {
    const query = this as unknown as QueryThis;
    const before = query.$activityBefore;
    const ctx = activeContext(query.model.modelName);
    if (!before || !ctx) return;
    const session = query.getOptions().session ?? null;
    const after = (await query.model.findById(before._id).session(session).lean()) as Record<
      string,
      unknown
    > | null;
    ctx.touched.push({ model: query.model.modelName, id: String(before._id), before, after });
  });

  schema.pre("save", async function () {
    const doc = this as unknown as DocThis;
    const model = doc.constructor as mongoose.Model<unknown>;
    if (doc.isNew || !activeContext(model.modelName)) return;
    doc.$locals.activityBefore = await model.findById(doc._id).lean();
  });

  schema.post("save", function () {
    const doc = this as unknown as DocThis;
    const model = doc.constructor as mongoose.Model<unknown>;
    const ctx = activeContext(model.modelName);
    if (!ctx) return;
    ctx.touched.push({
      model: model.modelName,
      id: String(doc._id),
      before: (doc.$locals.activityBefore as Record<string, unknown> | undefined) ?? null,
      after: doc.toObject() as Record<string, unknown>,
    });
  });
}

let installed = false;

/** Register once, before models are compiled (createApp does this). */
export function installActivityDiffPlugin(): void {
  if (installed) return;
  installed = true;
  mongoose.plugin(activityDiffPlugin);
}
