/**
 * One-off: aggregate module evidence into Relyable for every organisation,
 * so ratings stop showing "Not synced yet". Safe to re-run (ledger writes
 * are de-duplicated; each run adds one snapshot per organisation).
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm backfill:relyable
 *   ORG_ID=<id> pnpm backfill:relyable
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createLiveRelyableCollectors } from "../src/modules/relyable/adapters";
import { createRelyableEvidenceRepository } from "../src/modules/relyable/repositories/relyable-evidence.repository";
import { createRelyableSettingsRepository } from "../src/modules/relyable/repositories/relyable-settings.repository";
import { createRelyableSnapshotRepository } from "../src/modules/relyable/repositories/relyable-snapshot.repository";
import { createRelyableService } from "../src/modules/relyable/services/relyable.service";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";
import { NoOpRelyableOrgAdapter } from "../src/modules/relyable/ports";

loadDotenv();

async function main(): Promise<void> {
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  console.log("Connected to MongoDB");

  const service = createRelyableService({
    settings: createRelyableSettingsRepository(),
    evidence: createRelyableEvidenceRepository(),
    snapshots: createRelyableSnapshotRepository(),
    // System job: no caller identity, so authorisation is never consulted.
    authorizer: { allow: async () => false } as never,
    collectors: createLiveRelyableCollectors(),
    lapses: [],
    org: new NoOpRelyableOrgAdapter(),
  });

  const only = process.env.ORG_ID?.trim();
  const ids = only
    ? [only]
    : (await getOrganisationModel().distinct("_id")).map(String);

  let done = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await service.aggregate(id, "backfill");
      done += 1;
    } catch (err) {
      failed += 1;
      console.error(`Failed for ${id}:`, err);
    }
  }
  console.log(`Relyable backfill: ${done} done, ${failed} failed`);
  await mongoose.disconnect();
  if (failed) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
