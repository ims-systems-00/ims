/**
 * One-off repair for version history recorded before versions kept a
 * checksum (and V4 imports that never had a shared threadId):
 *
 *  1. Families (same repository + folder + name) whose versions have no, or
 *     different, threadIds get one shared threadId, so history lists them
 *     all and later versions join the same thread.
 *  2. Every version without a SHA-256 gets one computed from its stored file.
 *     Files that cannot be read are reported, never guessed.
 *  3. Versions with no change note get "Recorded before change notes".
 *
 * Dry run by default. Usage (from ims-systems-v5-backend):
 *   pnpm repair:document-versions
 *   pnpm repair:document-versions --apply
 *   pnpm repair:document-versions --org=<organizationId> --apply
 *   pnpm repair:document-versions --timeout-ms=60000   (slow storage)
 */
import { createHash, randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/infrastructure/logging/logger";
import { createObjectStorageFromConfig } from "../src/infrastructure/s3/object-storage";
import { createDocumentFilesAdapter } from "../src/modules/document-management";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";

loadDotenv();

const APPLY = process.argv.includes("--apply");
const ORG = process.argv.find((a) => a.startsWith("--org="))?.slice(6);
const LEGACY_NOTE = "Recorded before change notes";
const CONCURRENCY = 8;
const READ_TIMEOUT_MS = Number(
  process.argv.find((a) => a.startsWith("--timeout-ms="))?.slice(13) ?? 20_000
);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

type Row = {
  _id: mongoose.Types.ObjectId;
  organizationId: string;
  repositoryId: string;
  parentNodeId: string | null;
  name: string;
  reference: string;
  documentData?: {
    threadId?: string;
    checksum?: string | null;
    changeNote?: string;
    storageInfo?: { Name: string; Key: string; key?: string; Bucket: string };
  } | null;
};

async function main(): Promise<void> {
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const files = createDocumentFilesAdapter(
    createObjectStorageFromConfig({
      config,
      logger: createLogger({ level: "silent", name: "repair-versions" }),
    })
  );
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN"} — target ${mongoose.connection.name}${ORG ? `, org ${ORG}` : ""}`
  );

  const Tree = getDocumentTreeModel();
  const rows = (await Tree.find(
    { ...(ORG ? { organizationId: ORG } : {}), type: "document" },
    {
      organizationId: 1,
      repositoryId: 1,
      parentNodeId: 1,
      name: 1,
      reference: 1,
      "documentData.threadId": 1,
      "documentData.checksum": 1,
      "documentData.changeNote": 1,
      "documentData.storageInfo": 1,
    }
  ).lean()) as unknown as Row[];

  // 1. One threadId per family.
  const families = new Map<string, Row[]>();
  for (const row of rows) {
    const key = [row.organizationId, row.repositoryId, row.parentNodeId ?? "", row.name].join("|");
    const list = families.get(key) ?? [];
    list.push(row);
    families.set(key, list);
  }
  const threadSets: Array<{ ids: mongoose.Types.ObjectId[]; threadId: string }> = [];
  for (const members of families.values()) {
    const threads = new Set(members.map((m) => m.documentData?.threadId || ""));
    if (threads.size === 1 && !threads.has("")) continue;
    // Keep the thread most versions already share, else start a new one.
    const counts = new Map<string, number>();
    for (const m of members) {
      const t = m.documentData?.threadId;
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const threadId =
      [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? randomUUID();
    threadSets.push({ ids: members.map((m) => m._id), threadId });
  }

  // 2 + 3. Checksums and change notes.
  const checksumSets: Array<{ id: mongoose.Types.ObjectId; checksum: string }> = [];
  const unreadable: string[] = [];
  const noteIds: mongoose.Types.ObjectId[] = [];
  for (const row of rows) {
    if (!row.documentData?.changeNote) noteIds.push(row._id);
  }
  const toHash = rows.filter(
    (row) => !row.documentData?.checksum && row.documentData?.storageInfo
  );
  console.log(`Reading ${toHash.length} files to compute checksums…`);
  let done = 0;
  for (let i = 0; i < toHash.length; i += CONCURRENCY) {
    await Promise.all(
      toHash.slice(i, i + CONCURRENCY).map(async (row) => {
        const info = row.documentData!.storageInfo!;
        try {
          const bytes = await withTimeout(
            files.readStoredFile({ ...info, key: info.key ?? info.Key }),
            READ_TIMEOUT_MS
          );
          checksumSets.push({
            id: row._id,
            checksum: createHash("sha256").update(bytes).digest("hex"),
          });
        } catch (error) {
          unreadable.push(
            `${row.reference} ${row.name}: ${error instanceof Error ? error.message : "unreadable"}`
          );
        }
      })
    );
    done = Math.min(toHash.length, i + CONCURRENCY);
    if (done % 100 < CONCURRENCY || done === toHash.length) {
      console.log(`  ${done}/${toHash.length}`);
    }
  }

  console.log(`Versions checked: ${rows.length}`);
  console.log(`Families given one threadId: ${threadSets.length}`);
  console.log(`Checksums computed: ${checksumSets.length}`);
  console.log(`Change notes filled with "${LEGACY_NOTE}": ${noteIds.length}`);
  console.log(`Files that could not be read (no checksum): ${unreadable.length}`);
  for (const line of unreadable.slice(0, 30)) console.log(`  ${line}`);
  if (unreadable.length > 30) console.log(`  … and ${unreadable.length - 30} more`);

  if (APPLY) {
    const ops = [
      ...threadSets.map((set) => ({
        updateMany: {
          filter: { _id: { $in: set.ids } },
          update: { $set: { "documentData.threadId": set.threadId } },
        },
      })),
      ...checksumSets.map((set) => ({
        updateOne: {
          filter: { _id: set.id },
          update: { $set: { "documentData.checksum": set.checksum } },
        },
      })),
      ...(noteIds.length
        ? [
            {
              updateMany: {
                filter: { _id: { $in: noteIds } },
                update: { $set: { "documentData.changeNote": LEGACY_NOTE } },
              },
            },
          ]
        : []),
    ];
    for (let i = 0; i < ops.length; i += 500) {
      await Tree.bulkWrite(ops.slice(i, i + 500));
    }
    console.log("Applied.");
  } else {
    console.log("Re-run with --apply to write.");
  }
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
