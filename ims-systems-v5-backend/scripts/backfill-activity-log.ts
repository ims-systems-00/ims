/**
 * N1 (release 4 Dec 2026): seed the Activity Log with history recorded
 * before it existed: record timelines (comments and automated messages)
 * and the document audit trail. Entries keep their original time and are
 * marked "From earlier history" (backfilled).
 *
 * An organisation whose log already has entries is skipped, because the
 * chain is append-only: older history added after live entries would sit
 * out of order. Run this once, right after deploying the Activity Log.
 * Pass --force to append anyway (still marked as earlier history).
 *
 * Dry run by default; pass --apply to write.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm backfill:activity-log
 *   ORG_ID=<id> pnpm backfill:activity-log --apply
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { getActivityModel } from "../src/modules/activities/repositories/activity.model";
import { getDocumentAuditEventModel } from "../src/modules/document-management/repositories/document-audit.model";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";
import { getUserModel } from "../src/modules/users/repositories/user.model";
import { createActivityLogStore } from "../src/modules/activity-log/repositories/activity-log.repository";
import { getActivityLogModel } from "../src/modules/activity-log/repositories/activity-log.model";
import type { ActivityInput } from "../src/modules/activity-log/types";

loadDotenv();

const MAX_PER_ORG = 50_000;

/** Timeline module type -> Activity Log module. */
const MODULE_OF: Record<string, string> = {
  incidents: "incidents",
  tasks: "tasks",
  risks: "risks",
  audits: "audits",
  cips: "ofi",
  customers: "crm",
  controlstatuses: "compliance",
  documenttrees: "documents",
  leaverequests: "leaves",
};

function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const force = process.argv.includes("--force");
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const store = createActivityLogStore();

  const users = await getUserModel()
    .find({}, { name: 1, firstName: 1, lastName: 1, email: 1 })
    .lean<{ _id: unknown; name?: string; firstName?: string; lastName?: string; email?: string }[]>();
  const nameOf = new Map(
    users.map((u) => [
      String(u._id),
      (u.name || `${u.firstName ?? ""} ${u.lastName ?? ""}`).trim() || u.email || "A former user",
    ])
  );

  const only = process.env.ORG_ID?.trim();
  const orgIds = only ? [only] : (await getOrganisationModel().distinct("_id")).map(String);
  const totals = { organisations: 0, skipped: 0, entries: 0 };

  for (const organizationId of orgIds) {
    const existing = await getActivityLogModel().countDocuments({ organizationId });
    if (existing && !force) {
      totals.skipped += 1;
      console.log(`${organizationId}: log already has ${existing} entries, skipped (use --force)`);
      continue;
    }

    const timeline = await getActivityModel()
      .find({ organizationId })
      .sort({ createdOn: 1 })
      .limit(MAX_PER_ORG)
      .lean();
    const audit = await getDocumentAuditEventModel()
      .find({ organizationId })
      .sort({ occurredAt: 1 })
      .limit(MAX_PER_ORG)
      .lean();

    const inputs: ActivityInput[] = [
      ...timeline.map((a) => ({
        organizationId,
        actor: a.createdBy ? { id: String(a.createdBy), name: nameOf.get(String(a.createdBy)) ?? "A former user" } : null,
        source: (a.isAutomated ? "system" : "web") as ActivityInput["source"],
        module: MODULE_OF[a.moduleType] ?? "system",
        action: a.isAutomated ? "updated" : "commented",
        record: { id: String(a.moduleId), ref: null, title: null },
        detail: plain(String(a.value ?? "")),
        changes: [],
        at: new Date(a.createdOn),
        backfilled: true,
      })),
      ...audit.map((e) => ({
        organizationId,
        actor: e.actor?.kind === "system" ? null : { id: e.actor?.id ?? null, name: e.actor?.name ?? "Someone" },
        source: (e.actor?.kind === "system" ? "system" : "web") as ActivityInput["source"],
        module: "documents",
        action: String(e.type).toLowerCase().replace(/[^a-z_]/g, "_"),
        record: { id: String(e.documentNodeId), ref: null, title: null },
        detail: String(e.summary ?? "").slice(0, 200),
        changes: [],
        at: new Date(e.occurredAt),
        backfilled: true,
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());

    if (!inputs.length) continue;
    totals.organisations += 1;
    totals.entries += inputs.length;
    console.log(
      `${organizationId}: ${inputs.length} entries (${timeline.length} timeline, ${audit.length} document audit)` +
        (apply ? "" : " [dry run]")
    );
    if (!apply) continue;
    for (const input of inputs) await store.append(input);
  }

  console.log(
    `${apply ? "Wrote" : "Would write"} ${totals.entries} entries for ${totals.organisations} organisations` +
      (totals.skipped ? `; ${totals.skipped} skipped (log not empty)` : "")
  );
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
