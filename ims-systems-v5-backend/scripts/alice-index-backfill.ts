/**
 * Let ALICE read existing files: Document Management documents and files
 * attached to records (risks, audits, incidents, OFI, tasks, suppliers,
 * customers, management reviews, compliance evidence, training).
 *
 * New uploads are read automatically and a nightly sweep catches anything
 * missed. This script is for the first run on an environment, or to retry
 * files that failed.
 *
 * Text is sent to the embedding provider (OPEN_AI_API_KEY with
 * AI_PROVIDER=openai). Organisations that turned document reading off are
 * skipped. The per-organisation daily token cap (ALICE_DOC_EMBED_DAILY_TOKENS)
 * still applies: files over the cap stay pending for the next run.
 *
 * Dry run by default (counts only). Usage (from ims-systems-v5-backend):
 *   pnpm alice:index-backfill
 *   pnpm alice:index-backfill --apply
 *   pnpm alice:index-backfill --apply --org=<organizationId>
 *   pnpm alice:index-backfill --apply --retry-failed
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/infrastructure/logging/logger";
import { createObjectStorageFromConfig } from "../src/infrastructure/s3/object-storage";
import {
  createAliceKnowledge,
  createHashingEmbedder,
  createKnowledgeFileReader,
  createOpenAiEmbedder,
} from "../src/modules/ai";
import { listAttachmentSources, listDmSources } from "../src/modules/ai/knowledge/catalog";
import {
  getKnowledgeOrgStateModel,
  getKnowledgeSourceModel,
} from "../src/modules/ai/knowledge/models";
import { KNOWLEDGE_ATTACHMENT_MODULES } from "../src/modules/ai/knowledge/types";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";
import type { Authorizer } from "../src/security";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const APPLY = process.argv.includes("--apply");
const RETRY_FAILED = process.argv.includes("--retry-failed");
const ORG = arg("org");

async function statusCounts(organizationId: string): Promise<string> {
  const rows = await getKnowledgeSourceModel().aggregate<{ _id: string; n: number }>([
    { $match: { organizationId } },
    { $group: { _id: "$indexStatus", n: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  return rows.length ? rows.map((r) => `${r._id} ${r.n}`).join(", ") : "nothing indexed yet";
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: "warn", name: "alice-index-backfill" });
  await mongoose.connect(config.MONGODB_URI);
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — ${mongoose.connection.name}`);

  const openAiKey = config.OPEN_AI_API_KEY?.trim();
  const embedder =
    config.AI_PROVIDER === "openai" && openAiKey
      ? createOpenAiEmbedder({ apiKey: openAiKey, model: config.OPEN_AI_EMBEDDING_MODEL })
      : config.NODE_ENV !== "production"
        ? createHashingEmbedder(256)
        : null;
  if (APPLY && !config.ALICE_DOC_INDEX_ENABLED) {
    throw new Error("ALICE_DOC_INDEX_ENABLED is false: document reading is switched off");
  }
  if (APPLY && !embedder) {
    throw new Error("No embedding provider: set AI_PROVIDER=openai and OPEN_AI_API_KEY");
  }
  if (embedder && embedder.model.startsWith("hashing")) {
    console.log("Using the local hashing embedder (development only, lexical quality).");
  }

  const storage = createObjectStorageFromConfig({ config, logger });
  const orgIds = ORG
    ? [ORG]
    : (await getOrganisationModel().find({}, { _id: 1 }).lean()).map((o) => String(o._id));

  const knowledge = createAliceKnowledge({
    // Indexing never authorises a viewer; search is not used here.
    authorizer: { allow: async () => false } as unknown as Authorizer,
    embedder,
    files: createKnowledgeFileReader(storage, config),
    // Profiles are built by the running API after indexing; not here.
    profileGpt: null,
    listOrganizationIds: async () => orgIds,
    config: {
      enabled: config.ALICE_DOC_INDEX_ENABLED,
      dailyEmbedTokenCap: config.ALICE_DOC_EMBED_DAILY_TOKENS,
      dailyProfileCap: config.ALICE_DOC_PROFILE_DAILY_CAP,
      vectorCacheMb: 16,
    },
  });

  for (const organizationId of orgIds) {
    const state = await getKnowledgeOrgStateModel().findOne({ organizationId }).lean();
    if (state?.disabled) {
      console.log(`${organizationId}: document reading is off — skipped`);
      continue;
    }
    const dm = await listDmSources(organizationId);
    const attachments = await listAttachmentSources(organizationId, KNOWLEDGE_ATTACHMENT_MODULES);
    console.log(
      `${organizationId}: ${dm.length} documents, ${attachments.length} attachments — ${await statusCounts(organizationId)}`
    );
    if (!APPLY || !knowledge.runtime) continue;
    if (RETRY_FAILED) {
      const reset = await getKnowledgeSourceModel().updateMany(
        { organizationId, indexStatus: "failed" },
        { $set: { attempts: 0 } }
      );
      if (reset.modifiedCount) console.log(`  retrying ${reset.modifiedCount} failed`);
    }
    const result = await knowledge.runtime.reconcileNow(organizationId);
    console.log(`  reading ${result.toIndex.length}, removed ${result.removed}`);
    await knowledge.runtime.whenIdle();
    console.log(`  now: ${await statusCounts(organizationId)}`);
  }

  knowledge.stop();
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
