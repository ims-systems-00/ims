/**
 * One-off repair: activities imported from V4 have no text. The old
 * transform wrote `message`, but V4 and V5 both use `value`, and it dropped
 * `isAutomated`, so every row showed as a blank "Comment". This re-reads
 * each blank activity from V4 by _id and restores value, isAutomated,
 * iconSrc and assignment. Applies to every module, not only documents.
 *
 * Dry run by default. Usage (from ims-systems-v5-backend):
 *   pnpm backfill:activity-values
 *   pnpm backfill:activity-values --v4-dbs=ims_v4_db,systemdb_007_local --apply
 */
import { config as loadDotenv } from "dotenv";
import mongoose, { type Connection } from "mongoose";
import { loadConfig } from "../src/config";
import { getActivityModel } from "../src/modules/activities/repositories/activity.model";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const APPLY = process.argv.includes("--apply");
const V4_URI = process.env.V4_MONGO_URI ?? "mongodb://127.0.0.1:27017";
const V4_DBS = (arg("v4-dbs") ?? process.env.V4_TENANT_DBS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const BATCH = 500;

async function main(): Promise<void> {
  if (V4_DBS.length === 0) {
    throw new Error("No V4 databases: set V4_TENANT_DBS or pass --v4-dbs=a,b");
  }
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const v4Conns: Connection[] = await Promise.all(
    V4_DBS.map((db) => mongoose.createConnection(V4_URI, { dbName: db }).asPromise())
  );
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN"} — target ${mongoose.connection.name}, V4: ${V4_DBS.join(", ")}`
  );

  const Activity = getActivityModel().collection;
  const blankFilter = { $or: [{ value: { $exists: false } }, { value: null }, { value: "" }] };
  const total = await Activity.countDocuments(blankFilter);
  console.log(`Activities with no text: ${total}`);

  let repaired = 0;
  let notInV4 = 0;
  let emptyInV4 = 0;
  const cursor = Activity.find(blankFilter, { projection: { _id: 1, createdBy: 1 } }).batchSize(BATCH);
  let batch: { _id: unknown; createdBy?: unknown }[] = [];

  async function flush(): Promise<void> {
    if (batch.length === 0) return;
    const ids = batch.map((b) => b._id);
    const found = new Map<string, Record<string, unknown>>();
    for (const conn of v4Conns) {
      const missing = ids.filter((id) => !found.has(String(id)));
      if (missing.length === 0) break;
      const rows = await conn
        .collection("activities")
        .find({ _id: { $in: missing as never[] } })
        .toArray();
      for (const row of rows) found.set(String(row._id), row);
    }
    const ops = [];
    for (const item of batch) {
      const raw = found.get(String(item._id));
      if (!raw) {
        notInV4 += 1;
        continue;
      }
      const value = String(raw.value ?? raw.message ?? "").trim();
      if (!value) emptyInV4 += 1;
      const assigned = (raw.assigned ?? {}) as { to?: unknown; on?: Date };
      const set: Record<string, unknown> = {
        value: value || "(no text in V4)",
        isAutomated: raw.isAutomated === true,
      };
      if (typeof raw.iconSrc === "string") set.iconSrc = raw.iconSrc;
      if (assigned.to) set.assignedTo = String(assigned.to);
      if (assigned.on instanceof Date && assigned.to) set.assignedOn = assigned.on;
      // V4 events without a creator were automated/external, not a person.
      if (item.createdBy == null || item.createdBy === "") set.createdBy = "system";
      ops.push({ updateOne: { filter: { _id: item._id as never }, update: { $set: set } } });
    }
    if (APPLY && ops.length > 0) await Activity.bulkWrite(ops, { ordered: false });
    repaired += ops.length;
    batch = [];
  }

  for await (const doc of cursor) {
    batch.push(doc as { _id: unknown; createdBy?: unknown });
    if (batch.length >= BATCH) await flush();
  }
  await flush();

  console.log(
    `${APPLY ? "Repaired" : "Would repair"} ${repaired}; not found in V4 ${notInV4}; empty in V4 too ${emptyInV4}`
  );
  await Promise.all(v4Conns.map((c) => c.close()));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
