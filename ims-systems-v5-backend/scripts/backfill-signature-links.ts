/**
 * One-off repair: document signatures imported from V4 lost their document
 * link and signer (the old transform read `document`/`signer`, V4 stores
 * `node` and `user.{internalRef,externalEmail}`), so the list shows a blank
 * Invitee and a dead "Open document" link.
 *
 * For every V5 signature with no documentNodeId or no signer, this re-reads
 * the V4 record with the same _id and re-maps it with the fixed transform.
 * Records V4 itself never linked to a document can optionally be matched by
 * time (`--time-match-ms`): linked only when exactly one document in the same
 * repository was updated within that window of signedAt. Anything still
 * unresolved is reported, never guessed or deleted.
 *
 * Dry run by default. Usage (from ims-systems-v5-backend):
 *   pnpm backfill:signature-links
 *   pnpm backfill:signature-links --apply
 *   pnpm backfill:signature-links --v4-dbs=ims_v4_db,systemdb_007_local --apply
 *   pnpm backfill:signature-links --time-match-ms=1000 --apply
 */
import { config as loadDotenv } from "dotenv";
import mongoose, { type Connection } from "mongoose";
import { loadConfig } from "../src/config";
import {
  getDocumentSignatureModel,
  signatureIntegrityErrors,
} from "../src/modules/document-management/repositories/document-signature.model";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { getUserModel } from "../src/modules/users/repositories/user.model";
import { transformDocumentSignature } from "./migrate-v4/transforms/wave2-3";
import type { MigrateContext } from "./migrate-v4/types";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const APPLY = process.argv.includes("--apply");
const TIME_MATCH_MS = Number(arg("time-match-ms") ?? 0);
const V4_URI = process.env.V4_MONGO_URI ?? "mongodb://127.0.0.1:27017";
const V4_DBS = (arg("v4-dbs") ?? process.env.V4_TENANT_DBS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

type Outcome = { id: string; org: string; result: string };

async function main(): Promise<void> {
  if (V4_DBS.length === 0) {
    throw new Error("No V4 databases: set V4_TENANT_DBS or pass --v4-dbs=a,b");
  }
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const v4Conns: Connection[] = await Promise.all(
    V4_DBS.map((db) =>
      mongoose.createConnection(V4_URI, { dbName: db }).asPromise()
    )
  );
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN"} — target ${mongoose.connection.name}, V4: ${V4_DBS.join(", ")}`
  );

  const Signature = getDocumentSignatureModel();
  const Tree = getDocumentTreeModel();
  const User = getUserModel();

  const broken = await Signature.collection
    .find({
      $or: [
        { documentNodeId: null },
        { inviteeType: { $exists: false } },
        { displayName: { $in: [null, ""] } },
      ],
    })
    .toArray();
  console.log(`Signatures missing a document or signer: ${broken.length}`);

  // V4 user id → V5 user id where Auth0 JIT users got a new _id (by e-mail).
  const v5Users = await User.find({}).select({ _id: 1, email: 1, name: 1 }).lean();
  const v5ById = new Map(v5Users.map((u) => [String(u._id), u]));
  const v5ByEmail = new Map(
    v5Users.map((u) => [String(u.email ?? "").toLowerCase(), String(u._id)])
  );
  const userIdRemap = new Map<string, string>();
  for (const conn of v4Conns) {
    for await (const u of conn.collection("users").find({}, { projection: { email: 1 } })) {
      const id = String(u._id);
      if (v5ById.has(id)) continue;
      const mapped = v5ByEmail.get(String(u.email ?? "").toLowerCase());
      if (mapped) userIdRemap.set(id, mapped);
    }
  }
  const ctx = { userIdRemap } as unknown as MigrateContext;

  const outcomes: Outcome[] = [];
  for (const sig of broken) {
    const id = String(sig._id);
    const org = String(sig.organizationId ?? "");
    let raw: Record<string, unknown> | null = null;
    for (const conn of v4Conns) {
      raw = await conn.collection("documentsignatures").findOne({ _id: sig._id });
      if (raw) break;
    }
    if (!raw) {
      outcomes.push({ id, org, result: "unresolved: not found in V4" });
      continue;
    }

    // V4 never linked some records: optionally match by update time.
    let linkedBy = "v4 node";
    if (!raw.node && TIME_MATCH_MS > 0 && raw.signedAt instanceof Date) {
      const t = raw.signedAt.getTime();
      const candidates = await Tree.find({
        organizationId: org,
        repositoryId: String(raw.repository ?? sig.repositoryId),
        type: "document",
        updatedAt: { $gte: new Date(t - TIME_MATCH_MS), $lte: new Date(t + TIME_MATCH_MS) },
      })
        .select({ _id: 1 })
        .lean();
      if (candidates.length === 1) {
        raw = { ...raw, node: candidates[0]!._id };
        linkedBy = `time match (±${TIME_MATCH_MS} ms)`;
      } else if (candidates.length > 1) {
        outcomes.push({ id, org, result: `unresolved: ${candidates.length} documents match by time` });
        continue;
      }
    }

    let mapped: Record<string, unknown>;
    try {
      mapped = transformDocumentSignature(raw, org, ctx);
    } catch (error) {
      outcomes.push({ id, org, result: `unresolved: ${(error as Error).message}` });
      continue;
    }

    const node = await Tree.findOne({
      _id: mapped.documentNodeId as string,
      organizationId: org,
    })
      .select({ repositoryId: 1 })
      .lean();
    if (!node) {
      outcomes.push({ id, org, result: `unresolved: document ${mapped.documentNodeId} not in V5` });
      continue;
    }
    // Some V4 rows have `repository: null`; the document knows its repository.
    if (!mapped.repositoryId) mapped.repositoryId = node.repositoryId;

    if (mapped.inviteeType === "user") {
      const user = v5ById.get(String(mapped.userId));
      if (user?.name) mapped.displayName = user.name;
      if (!mapped.email && user?.email) mapped.email = String(user.email).toLowerCase();
    }

    const { _id: _omit, organizationId: _org, ...set } = mapped;
    for (const [k, v] of Object.entries(set)) if (v === undefined) delete set[k];
    if (raw.createdAt instanceof Date) set.createdAt = raw.createdAt;

    const errors = signatureIntegrityErrors({
      ...(sig as Record<string, unknown>),
      ...set,
    });
    if (errors.length > 0) {
      outcomes.push({ id, org, result: `unresolved: ${errors.join("; ")}` });
      continue;
    }
    if (APPLY) {
      await Signature.collection.updateOne(
        { _id: sig._id },
        { $set: { ...set, updatedAt: new Date() } }
      );
    }
    outcomes.push({ id, org, result: `linked via ${linkedBy} → ${mapped.documentNodeId}` });
  }

  const linked = outcomes.filter((o) => o.result.startsWith("linked"));
  const unresolved = outcomes.filter((o) => !o.result.startsWith("linked"));
  for (const o of unresolved) console.log(`  ${o.id} (org ${o.org}) ${o.result}`);
  console.log(
    `${APPLY ? "Linked" : "Would link"} ${linked.length}; unresolved ${unresolved.length}` +
      (linked.some((o) => o.result.includes("time match"))
        ? ` (${linked.filter((o) => o.result.includes("time match")).length} by time)`
        : "")
  );

  await Promise.all(v4Conns.map((c) => c.close()));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
