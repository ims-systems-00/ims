/**
 * Sequential, per-organisation record references (L16 / R4, release 4 Dec
 * 2026): AUD-0042, RK-0037, INC-0025 instead of AUD-MX8XSCWT-II0V.
 *
 * One counter document per (organisation, prefix), advanced atomically with
 * $inc. The first time a prefix is used in an organisation, the counter is
 * seeded from the highest number already in that module's references
 * (migrated "AUD-33" style references included), so new numbers continue
 * the existing series instead of colliding with it.
 */
import mongoose, { Schema } from "mongoose";

type CounterDoc = { organizationId: string; prefix: string; seq: number };

const counterSchema = new Schema<CounterDoc>(
  {
    organizationId: { type: String, required: true },
    prefix: { type: String, required: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { versionKey: false }
);
counterSchema.index({ organizationId: 1, prefix: 1 }, { unique: true });

export function getReferenceCounterModel(): mongoose.Model<CounterDoc> {
  return (
    (mongoose.models.ReferenceCounter as mongoose.Model<CounterDoc> | undefined) ??
    mongoose.model<CounterDoc>("ReferenceCounter", counterSchema, "reference_counters")
  );
}

/** "AUD-0042" (at least `pad` digits; grows past 9999). */
export function formatReference(prefix: string, n: number, pad = 4): string {
  return `${prefix}-${String(n).padStart(pad, "0")}`;
}

/** Highest N among references shaped `${prefix}-N`; 0 when there are none. */
export function highestReferenceNumber(prefix: string, references: Iterable<string>): number {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)$`, "i");
  let max = 0;
  for (const ref of references) {
    const m = pattern.exec(ref?.trim() ?? "");
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export type ReferenceSequence = { next(organizationId: string): Promise<string> };

export function createReferenceSequence(input: {
  prefix: string;
  /** The module's model, read once per organisation to seed the counter. */
  model: () => mongoose.Model<unknown>;
  pad?: number;
}): ReferenceSequence {
  const { prefix, pad = 4 } = input;
  const seeded = new Set<string>();

  async function ensureSeeded(organizationId: string): Promise<void> {
    if (seeded.has(organizationId)) return;
    const counters = getReferenceCounterModel();
    const existing = await counters.exists({ organizationId, prefix });
    if (!existing) {
      const docs = (await input
        .model()
        .find({ organizationId, reference: { $regex: `^${prefix}-\\d+$`, $options: "i" } }, { reference: 1 })
        .lean()
        .exec()) as Array<{ reference?: string }>;
      const start = highestReferenceNumber(prefix, docs.map((d) => d.reference ?? ""));
      try {
        await counters.create({ organizationId, prefix, seq: start });
      } catch (err) {
        // Another request seeded it first: fine.
        if ((err as { code?: number }).code !== 11000) throw err;
      }
    }
    seeded.add(organizationId);
  }

  return {
    async next(organizationId: string): Promise<string> {
      await ensureSeeded(organizationId);
      const counter = await getReferenceCounterModel()
        .findOneAndUpdate({ organizationId, prefix }, { $inc: { seq: 1 } }, { returnDocument: "after", upsert: true })
        .lean()
        .exec();
      return formatReference(prefix, counter?.seq ?? 1, pad);
    },
  };
}
