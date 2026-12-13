/**
 * One-off repair for organisation logos uploaded before the L32 fix
 * (release 4 Dec 2026: "the logo disappears after a few hours"). Those
 * uploads stored the 5-minute signed view URL as `logoSrc`.
 *
 * For each organisation whose logoSrc is an expiring signed URL:
 *   - without logoStorage: recover bucket + key from the URL into logoStorage;
 *   - then clear logoSrc (it is dead; logoStorage is re-signed on demand).
 * A logo whose bucket and key cannot be recovered is listed, not changed:
 * it has to be uploaded again.
 *
 * Dry run by default; pass --apply to write. Safe to re-run.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm fix:org-logos            # dry run
 *   pnpm fix:org-logos --apply    # write
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { isExpiringSignedUrl, storageFromSignedUrl } from "../src/modules/organisation/lib/logo-url";

loadDotenv();

type OrgRow = {
  _id: mongoose.Types.ObjectId;
  name?: string;
  logoSrc?: string | null;
  logoStorage?: { bucket?: string | null; key?: string | null; fileName?: string | null } | null;
};

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const orgs = mongoose.connection.db!.collection<OrgRow>("organisations");
  const counts = { seen: 0, cleared: 0, recovered: 0, reupload: 0 };

  for await (const org of orgs.find({ logoSrc: { $type: "string" } })) {
    if (!isExpiringSignedUrl(org.logoSrc)) continue;
    counts.seen += 1;
    const label = `${org.name ?? "?"} (${org._id})`;
    const set: Record<string, unknown> = { logoSrc: null };
    if (!org.logoStorage?.key) {
      const storage = storageFromSignedUrl(org.logoSrc);
      if (!storage) {
        counts.reupload += 1;
        console.log(`cannot recover ${label}: logo must be uploaded again`);
        continue;
      }
      set.logoStorage = { ...storage, fileName: storage.key.split("/").pop() || "logo" };
      counts.recovered += 1;
    }
    counts.cleared += 1;
    console.log(`${apply ? "fix " : "would fix "}${label}: ${Object.keys(set).join(", ")}`);
    if (apply) await orgs.updateOne({ _id: org._id }, { $set: set });
  }

  console.log(
    `${counts.seen} signed logo URLs, ${counts.cleared} ${apply ? "fixed" : "to fix"} ` +
      `(${counts.recovered} storage recovered), ${counts.reupload} need a new upload.` +
      (apply ? "" : " Dry run: pass --apply to write.")
  );
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
