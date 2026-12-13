/**
 * One-off repair: documents imported from V4 can show "100% of invited
 * signers have signed" with no signatures, because the migration copied
 * V4's stored percentage while some signatures were not imported.
 *
 * Recomputes every document's conformance from the V5 signature rows
 * (signed ÷ invited; -1 = "No signatures requested"). Dry run by default.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm repair:document-conformance
 *   pnpm repair:document-conformance --apply
 *   pnpm repair:document-conformance --org=<organizationId> --apply
 *
 * Run `pnpm backfill:signature-links --apply` first, so signatures that can
 * still be re-linked count.
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { recomputeDocumentConformance } from "../src/modules/document-management/lib/recompute-conformance";

loadDotenv();

const APPLY = process.argv.includes("--apply");
const ORG = process.argv
  .find((a) => a.startsWith("--org="))
  ?.slice("--org=".length);

async function main(): Promise<void> {
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  console.log(
    `${APPLY ? "APPLY" : "DRY RUN"} — target ${mongoose.connection.name}${ORG ? `, org ${ORG}` : ""}`
  );

  const { checked, fixes } = await recomputeDocumentConformance({
    apply: APPLY,
    organizationId: ORG,
  });

  const phantom = fixes.filter((f) => f.invited === 0 && f.stored >= 0);
  console.log(`Documents checked: ${checked}`);
  console.log(`Stored conformance wrong: ${fixes.length}`);
  console.log(`  of which show a percentage with no signatures: ${phantom.length}`);
  for (const fix of fixes.slice(0, 50)) {
    console.log(
      `  ${fix.organizationId} ${fix.id} "${fix.name}": ${fix.stored} → ${fix.actual} (${fix.signed}/${fix.invited} signed)`
    );
  }
  if (fixes.length > 50) console.log(`  … and ${fixes.length - 50} more`);
  if (!APPLY && fixes.length > 0) console.log("Re-run with --apply to write.");

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
