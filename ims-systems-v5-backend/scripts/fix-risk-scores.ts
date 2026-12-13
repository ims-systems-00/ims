/**
 * One-off repair for risks migrated from V4 before the L13 / L24 fixes
 * (release 4 Dec 2026: "every risk scored 1 x 1, no review dates, no
 * decision records").
 *
 * Dry run by default: it prints what it would change. Pass --apply to write.
 * Safe to re-run: each fix only fills what is missing or unusable.
 *
 * Without V4 access it:
 *   - sets nextReviewDate where missing (last review or raised + interval);
 *   - fills a missing score consequence from a stray `impact` and recomputes
 *     the total.
 * With V4 access (V4_MONGO_URI and V4_TENANT_DBS=db1,db2) it also re-reads
 * each risk by its preserved _id and restores, where V5 has nothing better:
 *   - the V4 likelihood x consequence scores (only over a 1 x 1 or broken one);
 *   - who and when for accepted / mitigated / escalated;
 *   - mitigation text and acceptance rationale.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm fix:risk-scores                    # dry run, V5 only
 *   V4_MONGO_URI=... V4_TENANT_DBS=acme pnpm fix:risk-scores
 *   pnpm fix:risk-scores --apply            # write
 *   ORG_ID=<id> pnpm fix:risk-scores        # one organisation
 */
import { config as loadDotenv } from "dotenv";
import mongoose, { type Connection } from "mongoose";
import { loadConfig } from "../src/config";
import { mapRiskScores } from "./migrate-v4/transforms/wave2-3";
import { connectV4Db, disconnectV4 } from "./migrate-v4/v4-connection";

loadDotenv();

type Score = { likelihood?: unknown; consequence?: unknown; impact?: unknown; total?: unknown };
type Flag = { status?: boolean; by?: string | null; on?: Date | null };
type RiskRow = {
  _id: mongoose.Types.ObjectId;
  organizationId: string;
  reference?: string;
  raisedOn?: Date;
  lastReviewedOn?: Date | null;
  nextReviewDate?: Date | null;
  reviewIntervalMonths?: number;
  initialScore?: Score;
  currentScore?: Score;
  mitigationText?: string;
  acceptanceRationale?: string;
  accepted?: Flag;
  mitigated?: Flag;
  escalated?: Flag;
};

const valid = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= 5;

/** A score that is broken (not 1–5) or unscored (1 x 1). */
export function scoreNeedsRepair(score: Score | undefined): boolean {
  if (!score || !valid(score.likelihood) || !valid(score.consequence)) return true;
  return score.likelihood === 1 && score.consequence === 1;
}

function repairFromSelf(score: Score | undefined): Score | null {
  if (!score) return null;
  const likelihood = valid(score.likelihood) ? (score.likelihood as number) : null;
  const consequence = valid(score.consequence)
    ? (score.consequence as number)
    : valid(Number(score.impact))
      ? Number(score.impact)
      : null;
  if (likelihood === null || consequence === null) return null;
  if (likelihood === score.likelihood && consequence === score.consequence && score.total === likelihood * consequence) {
    return null;
  }
  return { likelihood, consequence, total: likelihood * consequence };
}

function addMonthsUtc(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

async function loadV4Risks(): Promise<Map<string, Record<string, unknown>>> {
  const uri = process.env.V4_MONGO_URI?.trim();
  const dbs = (process.env.V4_TENANT_DBS ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  const byId = new Map<string, Record<string, unknown>>();
  if (!uri || !dbs.length) return byId;
  for (const db of dbs) {
    let conn: Connection | null = null;
    try {
      conn = await connectV4Db(uri, db);
      const rows = await conn.db!.collection("risks").find({}).toArray();
      for (const row of rows) byId.set(String(row._id), row as Record<string, unknown>);
      console.log(`V4 ${db}: ${rows.length} risks`);
    } finally {
      if (conn) await disconnectV4(conn);
    }
  }
  return byId;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const risks = mongoose.connection.db!.collection<RiskRow>("risks");
  const v4 = await loadV4Risks();
  const only = process.env.ORG_ID?.trim();

  const cursor = risks.find({ deletedAt: null, ...(only ? { organizationId: only } : {}) });
  const counts = { seen: 0, changed: 0, scores: 0, reviewDates: 0, decisions: 0, text: 0 };

  for await (const risk of cursor) {
    counts.seen += 1;
    const set: Record<string, unknown> = {};
    const source = v4.get(String(risk._id));

    // Scores: V4 first (only over a 1 x 1 or broken score), else self-repair.
    if (source && (scoreNeedsRepair(risk.initialScore) || scoreNeedsRepair(risk.currentScore))) {
      const mapped = mapRiskScores(source);
      if (scoreNeedsRepair(risk.initialScore)) set.initialScore = mapped.initialScore;
      if (scoreNeedsRepair(risk.currentScore)) set.currentScore = mapped.currentScore;
    }
    for (const key of ["initialScore", "currentScore"] as const) {
      if (set[key]) continue;
      const fixed = repairFromSelf(risk[key]);
      if (fixed) set[key] = fixed;
    }
    if (set.initialScore || set.currentScore) counts.scores += 1;

    if (!risk.nextReviewDate) {
      const base = risk.lastReviewedOn ?? risk.raisedOn;
      if (base) {
        set.nextReviewDate = addMonthsUtc(new Date(base), risk.reviewIntervalMonths || 12);
        counts.reviewDates += 1;
      }
    }

    if (source) {
      let decided = false;
      for (const key of ["accepted", "mitigated", "escalated"] as const) {
        const now = risk[key];
        const then = source[key] as { status?: boolean; by?: unknown; on?: Date } | undefined;
        if (!now?.status || !then?.status) continue;
        if (!now.by && then.by) {
          set[`${key}.by`] = String(then.by);
          decided = true;
        }
        if (!now.on && then.on) {
          set[`${key}.on`] = then.on;
          decided = true;
        }
      }
      if (decided) counts.decisions += 1;
      const mitigation = typeof source.controlsAndMitigation === "string" ? source.controlsAndMitigation.trim() : "";
      const rationale = typeof source.acceptanceRational === "string" ? source.acceptanceRational.trim() : "";
      let texted = false;
      if (!risk.mitigationText?.trim() && mitigation) {
        set.mitigationText = mitigation;
        texted = true;
      }
      if (!risk.acceptanceRationale?.trim() && rationale) {
        set.acceptanceRationale = rationale;
        texted = true;
      }
      if (texted) counts.text += 1;
    }

    if (!Object.keys(set).length) continue;
    counts.changed += 1;
    console.log(`${apply ? "fix " : "would fix "}${risk.reference ?? risk._id} (${risk.organizationId}): ${Object.keys(set).join(", ")}`);
    if (apply) await risks.updateOne({ _id: risk._id }, { $set: set });
  }

  console.log(
    `${counts.seen} risks checked, ${counts.changed} ${apply ? "changed" : "to change"} ` +
      `(scores ${counts.scores}, review dates ${counts.reviewDates}, decisions ${counts.decisions}, text ${counts.text})` +
      (v4.size ? "" : ". No V4 source: set V4_MONGO_URI and V4_TENANT_DBS to restore scores and decisions.") +
      (apply ? "" : " Dry run: pass --apply to write.")
  );
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
