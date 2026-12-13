/**
 * Make PDF copies of existing Office documents (Word, PowerPoint, Excel) so
 * they preview in the PDF viewer and can be sent for signature. New uploads
 * get theirs automatically; this covers documents from before that and
 * migrated V4 documents.
 *
 * Converts in this process through OnlyOffice (ONLYOFFICE_ENABLED,
 * ONLYOFFICE_INTERNAL_URL, ONLYOFFICE_JWT_SECRET, ONLYOFFICE_CALLBACK_BASE_URL
 * as for the API), a few at a time, with retries. Each copy is recorded in
 * the document's audit trail. With FILES_PROVIDER=local the API must be
 * running: Document Server downloads the originals from it.
 *
 * Dry run by default (counts only). Usage (from ims-systems-v5-backend):
 *   pnpm backfill:document-renditions
 *   pnpm backfill:document-renditions --apply
 *   pnpm backfill:document-renditions --apply --org=<organizationId> --limit=200
 *   pnpm backfill:document-renditions --apply --all-versions   # archived too
 *   pnpm backfill:document-renditions --apply --retry-failed
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/infrastructure/logging/logger";
import { createObjectStorageFromConfig } from "../src/infrastructure/s3/object-storage";
import {
  createDocumentFilesAdapter,
  createDocumentManagementService,
  createDocumentUsersAdapter,
} from "../src/modules/document-management";
import { renditionKindFor } from "../src/modules/document-management/lib/onlyoffice-convert";
import { createDocumentAuditStore } from "../src/modules/document-management/repositories/document-audit.repository";
import { createDocumentRepositoryStore } from "../src/modules/document-management/repositories/document-repository.repository";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { createDocumentTreeStore } from "../src/modules/document-management/repositories/document-tree.repository";
import type { Authorizer } from "../src/security";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const APPLY = process.argv.includes("--apply");
const ALL_VERSIONS = process.argv.includes("--all-versions");
const RETRY_FAILED = process.argv.includes("--retry-failed");
const ORG = arg("org");
const LIMIT = Number(arg("limit") ?? 0) || Infinity;
const CONCURRENCY = Math.max(1, Number(arg("concurrency") ?? 2));
const ATTEMPTS = 3;

const OFFICE_NAME = /\.(docx?|odt|rtf|pptx?|odp|xlsx?|ods)$/i;

async function main(): Promise<void> {
  const config = loadConfig();
  const internalUrl =
    config.ONLYOFFICE_INTERNAL_URL.trim() ||
    (/^https?:\/\//i.test(config.ONLYOFFICE_URL) ? config.ONLYOFFICE_URL : "");
  if (APPLY && (!config.ONLYOFFICE_ENABLED || !internalUrl)) {
    throw new Error(
      "Conversion needs ONLYOFFICE_ENABLED=true and ONLYOFFICE_INTERNAL_URL (or an absolute ONLYOFFICE_URL)"
    );
  }
  await mongoose.connect(config.MONGODB_URI);
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — ${mongoose.connection.name}`);

  const Tree = getDocumentTreeModel();
  const filter: Record<string, unknown> = {
    type: "document",
    deletedAt: null,
    "documentData.storageInfo.Name": OFFICE_NAME,
    ...(ALL_VERSIONS ? {} : { status: { $in: ["Published", "Pending"] } }),
    ...(ORG ? { organizationId: ORG } : {}),
  };
  const candidates = await Tree.find(filter)
    .select({ _id: 1, organizationId: 1, name: 1, documentData: 1 })
    .lean();

  type Row = { organizationId: string; nodeId: string; sourceFileKey: string; name: string };
  const todo: Row[] = [];
  const counts = { ready: 0, failed: 0, pending: 0, missing: 0 };
  for (const doc of candidates) {
    const data = doc.documentData as {
      storageInfo?: { Name?: string; Key?: string; key?: string };
      rendition?: { status?: string; sourceFileKey?: string } | null;
    } | null;
    const info = data?.storageInfo;
    const key = info?.Key || info?.key;
    if (!key || renditionKindFor(info?.Name ?? "") !== "convert") continue;
    const rendition = data?.rendition;
    const current = rendition && rendition.sourceFileKey === key ? rendition : null;
    if (current?.status === "ready") {
      counts.ready += 1;
      continue;
    }
    if (current?.status === "failed") {
      counts.failed += 1;
      if (!RETRY_FAILED) continue;
    } else if (current?.status === "pending") {
      counts.pending += 1;
    } else {
      counts.missing += 1;
    }
    todo.push({
      organizationId: String(doc.organizationId),
      nodeId: String(doc._id),
      sourceFileKey: key,
      name: String(doc.name),
    });
  }
  console.log(
    `Office documents: ${candidates.length} — ready ${counts.ready}, missing ${counts.missing}, pending ${counts.pending}, failed ${counts.failed}${RETRY_FAILED ? " (retrying)" : ""}`
  );
  const batch = todo.slice(0, LIMIT);
  console.log(`To convert: ${batch.length}${batch.length < todo.length ? ` of ${todo.length}` : ""}`);
  if (!APPLY || batch.length === 0) {
    await mongoose.disconnect();
    return;
  }

  const logger = createLogger({ level: "warn", name: "backfill-renditions" });
  const storage = createObjectStorageFromConfig({ config, logger });
  const trees = createDocumentTreeStore();
  // The service is only used for its worker entry point (no HTTP access).
  const service = createDocumentManagementService({
    repositories: createDocumentRepositoryStore(),
    trees,
    authorizer: { allow: async () => false } as unknown as Authorizer,
    files: createDocumentFilesAdapter(storage),
    activities: { async record() {} },
    notifications: { async notify() {} },
    users: createDocumentUsersAdapter(),
    audit: createDocumentAuditStore(),
    onlyOffice: {
      enabled: config.ONLYOFFICE_ENABLED,
      publicUrl: config.ONLYOFFICE_URL,
      jwtSecret: config.ONLYOFFICE_JWT_SECRET,
      callbackBaseUrl: config.ONLYOFFICE_CALLBACK_BASE_URL,
      internalUrl: config.ONLYOFFICE_INTERNAL_URL,
    },
    // Jobs run right here, not on a queue.
    renditionScheduler: { async schedule() {} },
    logger,
  });

  const result = { ready: 0, failed: 0 };
  let next = 0;
  async function worker(): Promise<void> {
    while (next < batch.length) {
      const row = batch[next++]!;
      const node = await trees.findById(row.organizationId, row.nodeId, {
        includeDeleted: true,
      });
      if (!node) continue;
      // Mark pending (resets attempts for a retried failure).
      await trees.setRendition(row.organizationId, row.nodeId, {
        status: "pending",
        storageInfo: null,
        sourceFileKey: row.sourceFileKey,
        checksum: null,
        pageCount: null,
        error: null,
        attempts: 0,
        updatedAt: new Date(),
      });
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        try {
          await service.processRendition(row, { finalAttempt: attempt === ATTEMPTS });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 3000 * attempt));
        }
      }
      const after = await trees.findById(row.organizationId, row.nodeId, {
        includeDeleted: true,
      });
      const status = after?.documentData?.rendition?.status;
      if (status === "ready") result.ready += 1;
      else result.failed += 1;
      console.log(
        `${String(result.ready + result.failed).padStart(5)}/${batch.length} ${status === "ready" ? "ok    " : "FAILED"} ${row.name}${status === "ready" ? "" : ` — ${after?.documentData?.rendition?.error ?? "unknown error"}`}`
      );
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  console.log(`Done: ${result.ready} ready, ${result.failed} failed.`);
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
