/**
 * One-off: start each document's hash-chained audit trail from its existing
 * activity history (V4 imports and pre-audit V5 rows), oldest first, so the
 * trail is not empty for documents created before the audit log existed.
 *
 * - Run `backfill:activity-values` first, so imported rows have their text.
 * - Chains that already have events are skipped (history can only go first;
 *   the log is append-only). Run once at deploy, before users act.
 * - Actors are named: V5 user → V4 user → name in the V4 sentence → iMS OS.
 *
 * - Safe to stop and run again: chains this script started are resumed
 *   (rows already seeded are skipped), not abandoned half-way.
 *
 * Dry run by default. Usage (from ims-systems-v5-backend):
 *   pnpm seed:document-audit-history
 *   pnpm seed:document-audit-history --v4-dbs=ims_v4_db,systemdb_007_local --apply
 *   pnpm seed:document-audit-history --apply --concurrency=16
 */
import { config as loadDotenv } from "dotenv";
import mongoose, { type Connection } from "mongoose";
import { loadConfig } from "../src/config";
import { getActivityModel } from "../src/modules/activities/repositories/activity.model";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { getDocumentAuditEventModel } from "../src/modules/document-management/repositories/document-audit.model";
import { createDocumentAuditStore } from "../src/modules/document-management/repositories/document-audit.repository";
import type { AuditActor } from "../src/modules/document-management/lib/audit-chain";
import { getUserModel } from "../src/modules/users/repositories/user.model";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const APPLY = process.argv.includes("--apply");
const CONCURRENCY = Math.max(1, Number(arg("concurrency") ?? 8));
const SEED_SOURCE = "activity-history";
const V4_URI = process.env.V4_MONGO_URI ?? "mongodb://127.0.0.1:27017";
const V4_DBS = (arg("v4-dbs") ?? process.env.V4_TENANT_DBS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const SYSTEM: AuditActor = { kind: "system", id: null, name: "iMS OS", email: null };

/** Map a legacy sentence to an audit event type. */
export function inferType(value: string): string {
  if (/ published version \d+|\bpublished$/i.test(value) || /^Document .+ published$/.test(value)) return "published";
  if (/ added version \d+| new version added/i.test(value)) return "version_added";
  if (/ revision added/i.test(value)) return "revision_added";
  if (/ approved authorisation|authorisation approved/i.test(value)) return "approved";
  if (/ rejected authorisation|authorisation rejected/i.test(value)) return "rejected";
  if (/ requested authorisation|authorisation requested/i.test(value)) return "authorisation_requested";
  if (/ for signature|signature requested/i.test(value)) return "signature_requested";
  if (/ signed this document| signed by /i.test(value)) return "signed";
  if (/100% conforman|full signature conformance/i.test(value)) return "fully_signed";
  if (/shared via email/i.test(value)) return "shared";
  if (/evidence type set/i.test(value)) return "evidence_type_set";
  if (/compliance linked/i.test(value)) return "compliance_linked";
  if (/^Registered from /i.test(value)) return "registered";
  return "imported";
}

/** Leading person name in a V4 sentence ("Zain Mirza signed this document."). */
function nameFromSentence(value: string): string | null {
  const m = value.match(
    /^(.{2,80}?) (?:has |signed |approved |rejected |added |sent |requested |uploaded )/
  );
  return m?.[1]?.trim() || null;
}

async function main(): Promise<void> {
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const v4Conns: Connection[] = await Promise.all(
    V4_DBS.map((db) => mongoose.createConnection(V4_URI, { dbName: db }).asPromise())
  );
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — target ${mongoose.connection.name}`);

  // Names: V5 users first, then V4 users (people who left before V5).
  const names = new Map<string, { name: string; email: string | null }>();
  for (const conn of v4Conns) {
    for await (const u of conn.collection("users").find({}, { projection: { name: 1, email: 1 } })) {
      const name = String(u.name ?? "").trim();
      if (name) names.set(String(u._id), { name, email: u.email ? String(u.email) : null });
    }
  }
  for (const u of await getUserModel().find({}).select({ name: 1, email: 1 }).lean()) {
    names.set(String(u._id), { name: u.name, email: u.email ?? null });
  }

  const nodes = new Map<string, string | null>();
  for await (const n of getDocumentTreeModel()
    .collection.find({}, { projection: { "documentData.threadId": 1 } })) {
    const t = (n.documentData as { threadId?: string } | null)?.threadId;
    nodes.set(String(n._id), t || null);
  }

  // Chains with events from real use are skipped (history can only go
  // first). Chains holding only this script's events are resumed.
  const blocked = new Set<string>();
  const resumed = new Set<string>();
  for await (const g of getDocumentAuditEventModel().collection.aggregate<{
    _id: unknown;
    foreign: number;
  }>([
    {
      $group: {
        _id: "$chainKey",
        foreign: {
          $sum: { $cond: [{ $eq: ["$data.source", SEED_SOURCE] }, 0, 1] },
        },
      },
    },
  ])) {
    (g.foreign > 0 ? blocked : resumed).add(String(g._id));
  }
  const done = new Set<string>(
    (
      await getDocumentAuditEventModel().collection.distinct("data.activityId", {
        "data.source": SEED_SOURCE,
      })
    ).map((id) => String(id))
  );

  // Group activity rows per chain, oldest first.
  const chains = new Map<string, { org: string; rows: Record<string, unknown>[] }>();
  for await (const a of getActivityModel()
    .collection.find({ moduleType: "documenttrees", value: { $nin: ["", null] } })
    .sort({ createdOn: 1, _id: 1 })) {
    const meta = (a.metaInfo ?? {}) as { threadId?: string };
    const moduleId = String(a.moduleId);
    const chainKey = meta.threadId || nodes.get(moduleId) || moduleId;
    const key = `${a.organizationId}|${chainKey}`;
    if (!chains.has(key)) chains.set(key, { org: String(a.organizationId), rows: [] });
    chains.get(key)!.rows.push(a);
  }

  const store = createDocumentAuditStore();
  let chainCount = 0;
  let eventCount = 0;
  let skipped = 0;
  let already = 0;
  const work: { org: string; chainKey: string; rows: Record<string, unknown>[] }[] = [];
  for (const [key, { org, rows }] of chains) {
    const chainKey = key.slice(org.length + 1);
    if (blocked.has(chainKey)) {
      skipped += 1;
      continue;
    }
    const todo = resumed.has(chainKey)
      ? rows.filter((r) => !done.has(String(r._id)))
      : rows;
    already += rows.length - todo.length;
    if (todo.length === 0) continue;
    chainCount += 1;
    eventCount += todo.length;
    work.push({ org, chainKey, rows: todo });
  }
  console.log(
    `${APPLY ? "Seeding" : "Would seed"} ${eventCount} events in ${chainCount} chains` +
      (already ? ` (${already} already seeded by an earlier run)` : "") +
      `; skipped ${skipped} chains that already have events`
  );

  let written = 0;
  let lastLog = Date.now();
  async function seedChain(org: string, chainKey: string, rows: Record<string, unknown>[]) {
    for (const row of rows) {
      const value = String(row.value).trim();
      const createdBy = row.createdBy ? String(row.createdBy) : null;
      let actor: AuditActor = SYSTEM;
      const known = createdBy && createdBy !== "system" ? names.get(createdBy) : undefined;
      if (createdBy && createdBy !== "system") {
        actor = {
          kind: "user",
          id: createdBy,
          name: known?.name ?? nameFromSentence(value) ?? "Former user",
          email: known?.email ?? null,
        };
      } else {
        const named = nameFromSentence(value);
        if (named && !/^Document /.test(value)) {
          actor = { kind: "external", id: null, name: named, email: null };
        }
      }
      await store.append({
        organizationId: org,
        chainKey,
        documentNodeId: String(row.moduleId),
        type: inferType(value),
        actor,
        summary: /[.!?]$/.test(value) ? value : `${value}.`,
        data: { source: SEED_SOURCE, activityId: String(row._id) },
        occurredAt: (row.createdOn as Date) ?? (row.createdAt as Date) ?? new Date(),
      });
      written += 1;
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        console.log(`  ${written}/${eventCount} events (${Math.floor((written / eventCount) * 100)}%)`);
      }
    }
  }

  if (APPLY) {
    // Chains are independent; events within one chain stay in order.
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < work.length) {
          const item = work[next++]!;
          await seedChain(item.org, item.chainKey, item.rows);
        }
      })
    );
  }

  console.log(
    APPLY ? `Done: seeded ${written} events.` : "Dry run only: nothing written."
  );
  await Promise.all(v4Conns.map((c) => c.close()));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
