/**
 * Back-dated Relyable snapshots for the time machine (development only).
 * Writes snapshots marked reason "time-machine-demo"; re-running replaces
 * those rows only. The evidence ledger is not touched.
 *
 * Usage: ORG_ID=<organisation id> pnpm tsx scripts/seed-time-machine-demo.ts
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import {
  TYPES,
  applicability,
  compute,
  contributions,
  type ScoreEvidenceItem,
} from "../src/modules/relyable/lib/relyable-rules";
import { createRelyableSettingsRepository } from "../src/modules/relyable/repositories/relyable-settings.repository";
import { getRelyableSnapshotModel } from "../src/modules/relyable/repositories/relyable-snapshot.model";
import { createRelyableSnapshotRepository } from "../src/modules/relyable/repositories/relyable-snapshot.repository";

loadDotenv();

const DAY = 86_400_000;
const REASON = "time-machine-demo";

async function main() {
  const orgId = process.env.ORG_ID?.trim();
  if (!orgId) throw new Error("ORG_ID is required");
  const config = loadConfig();
  if (config.NODE_ENV === "production") {
    throw new Error("Refusing to seed demo history in production");
  }
  await mongoose.connect(config.MONGODB_URI);
  // NODE_ENV can be wrong, so show the target before writing.
  console.log(`Seeding ${orgId} on ${mongoose.connection.host}/${mongoose.connection.name}`);

  const { scope } = await createRelyableSettingsRepository().getOrCreate(orgId);
  const snapshots = createRelyableSnapshotRepository();
  await getRelyableSnapshotModel().deleteMany({ organizationId: orgId, reason: REASON });

  const types = Object.keys(TYPES).filter(
    (t) => applicability(scope).items[t] !== "na"
  );
  let count = 0;
  for (let ago = 365; ago >= 1; ago -= 3) {
    const now = new Date(Date.now() - ago * DAY);
    const progress = 1 - ago / 365;
    // A mid-year lapse of one mandatory item shows the cap and its recovery.
    const lapsed = ago <= 270 && ago >= 250;
    const items: ScoreEvidenceItem[] = types
      .filter((t, i) => i / types.length < 0.55 + progress * 0.45)
      .filter((t) => !(lapsed && t === "fin.insurance.el"))
      .map((type, i) => ({
        type,
        status: TYPES[type]?.kind === "periodic" && i % 3 === 0 ? "partial" : "valid",
        observedAt: now.toISOString(),
        validUntil: null,
        payload: { ok: Math.round(60 + progress * 35), total: 100 },
        level: 2,
      }));
    const result = compute({ scope, items, now });
    await snapshots.create(orgId, result, REASON, {
      scope,
      modules: contributions(result, scope).modules.map(
        ({ id, name, points, max, share, gap }) => ({ id, name, points, max, share, gap })
      ),
    });
    count += 1;
  }
  console.log(`Wrote ${count} snapshots.`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
