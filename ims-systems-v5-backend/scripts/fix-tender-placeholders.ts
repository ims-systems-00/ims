/**
 * One-off repair for classic tender answers saved before the L27 fix
 * (release 4 Dec 2026: an accepted answer still said "{{hsLead}}").
 *
 * For each accepted or approved answer:
 *   - {{facts}} the organisation has are filled in (status kept);
 *   - text still left to complete moves the answer back to "edited", so it
 *     must be finished and approved again before it can be exported.
 * Submitted questionnaires are listed but never changed.
 *
 * Dry run by default; pass --apply to write. Safe to re-run.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm fix:tender-placeholders                 # dry run
 *   pnpm fix:tender-placeholders --apply         # write
 *   ORG_ID=<id> pnpm fix:tender-placeholders     # one organisation
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { hasPlaceholder } from "../src/modules/tender/lib/live-facts";
import { fillFacts, history, qStatus } from "../src/modules/tender/lib/tender-rules";
import type { TenderFacts, TenderQuestionnaire } from "../src/modules/tender/types";

loadDotenv();

type Row = TenderQuestionnaire & { _id: mongoose.Types.ObjectId; organizationId: string };

/** Pure: what the repair does to one questionnaire. Exported for tests. */
export function repairQuestionnaire(
  Q: Pick<TenderQuestionnaire, "questions" | "status"> & Partial<TenderQuestionnaire>,
  facts: TenderFacts,
  now = new Date()
): { filled: number; reset: number } {
  let filled = 0;
  let reset = 0;
  for (const q of Q.questions) {
    if (!q.answer || !["accepted", "approved"].includes(q.status)) continue;
    const text = fillFacts(q.answer, facts);
    if (hasPlaceholder(text)) {
      q.answer = text;
      q.status = "edited";
      q.approvedBy = undefined;
      q.approvedAt = undefined;
      history(q, "Moved back to edited: still contains text to fill in (L27)", "system", now);
      reset += 1;
    } else if (text !== q.answer) {
      q.answer = text;
      history(q, "Company facts filled in (L27)", "system", now);
      filled += 1;
    }
  }
  if (reset || filled) Q.status = qStatus(Q as TenderQuestionnaire);
  return { filled, reset };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const db = mongoose.connection.db!;
  const questionnaires = db.collection<Row>("tender_questionnaires");
  const settings = db.collection<{ organizationId: string; facts?: TenderFacts }>("tender_settings");
  const only = process.env.ORG_ID?.trim();
  const factsByOrg = new Map<string, TenderFacts>();
  const counts = { seen: 0, changed: 0, filled: 0, reset: 0, submitted: 0 };

  for await (const Q of questionnaires.find(only ? { organizationId: only } : {})) {
    counts.seen += 1;
    if (!factsByOrg.has(Q.organizationId)) {
      const row = await settings.findOne({ organizationId: Q.organizationId });
      factsByOrg.set(Q.organizationId, row?.facts ?? {});
    }
    const label = `${Q.buyer ?? "?"} · ${Q.title ?? Q._id} (${Q.organizationId})`;
    if (Q.status === "submitted") {
      const left = Q.questions.filter((q) => q.answer && hasPlaceholder(fillFacts(q.answer, factsByOrg.get(Q.organizationId))));
      if (left.length) {
        counts.submitted += 1;
        console.log(`submitted, not changed: ${label} has ${left.length} unfinished answer(s)`);
      }
      continue;
    }
    const { filled, reset } = repairQuestionnaire(Q, factsByOrg.get(Q.organizationId)!);
    if (!filled && !reset) continue;
    counts.changed += 1;
    counts.filled += filled;
    counts.reset += reset;
    console.log(`${apply ? "fix " : "would fix "}${label}: ${reset} reset, ${filled} filled`);
    if (apply) await questionnaires.updateOne({ _id: Q._id }, { $set: { questions: Q.questions, status: Q.status } });
  }

  console.log(
    `${counts.seen} questionnaires checked, ${counts.changed} ${apply ? "changed" : "to change"} ` +
      `(${counts.reset} answers reset, ${counts.filled} filled); ${counts.submitted} submitted with unfinished text.` +
      (apply ? "" : " Dry run: pass --apply to write.")
  );
  await mongoose.disconnect();
}

if (process.argv[1]?.endsWith("fix-tender-placeholders.ts")) {
  main().catch(async (error) => {
    console.error(error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  });
}
