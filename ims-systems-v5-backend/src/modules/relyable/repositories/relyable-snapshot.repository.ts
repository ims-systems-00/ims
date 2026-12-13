import type {
  RelyableBand,
  RelyableCap,
  RelyableExplainRow,
  RelyableScope,
  RelyableSnapshot,
  RelyableSnapshotModule,
} from "../types";
import type { ScoreResult } from "../lib/relyable-rules";
import {
  getRelyableSnapshotModel,
  type RelyableSnapshotDocument,
} from "./relyable-snapshot.model";

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return value.toISOString();
}

function toDomain(doc: RelyableSnapshotDocument): RelyableSnapshot {
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    score: doc.score,
    raw: doc.raw,
    band: doc.band as RelyableBand,
    bandName: doc.bandName,
    tier: doc.tier,
    verifiedRatio: doc.verifiedRatio,
    domains:
      doc.domains && typeof doc.domains === "object"
        ? (doc.domains as Record<string, number | null>)
        : {},
    // Same shape compute() returns: `items` only when there are some.
    caps: Array.isArray(doc.caps)
      ? (doc.caps as RelyableCap[]).map(({ limit, reason, items }) =>
          items?.length
            ? { limit: limit ?? null, reason, items: [...items] }
            : { limit: limit ?? null, reason }
        )
      : [],
    explain: Array.isArray(doc.explain)
      ? (doc.explain as RelyableExplainRow[])
      : [],
    modelVersion: doc.modelVersion,
    computedAt: iso(doc.computedAt) ?? new Date().toISOString(),
    reason: doc.reason || "recompute",
    scope: (doc.scope as RelyableScope | null | undefined) ?? null,
    modules: Array.isArray(doc.modules)
      ? (doc.modules as RelyableSnapshotModule[])
      : null,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

export type SnapshotContext = {
  scope: RelyableScope;
  modules: RelyableSnapshotModule[];
};

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export type RelyableSnapshotRepository = ReturnType<
  typeof createRelyableSnapshotRepository
>;

export function createRelyableSnapshotRepository() {
  const Model = getRelyableSnapshotModel();

  function toRow(
    organizationId: string,
    result: ScoreResult,
    reason: string,
    context?: SnapshotContext
  ) {
    return {
        organizationId,
        score: result.score,
        raw: result.raw,
        band: result.band,
        bandName: result.bandName,
        tier: result.tier,
        verifiedRatio: result.verifiedRatio,
        domains: result.domains,
        caps: result.caps,
        explain: result.explain,
        modelVersion: result.modelVersion,
        computedAt: new Date(result.computedAt),
        reason,
        scope: context?.scope ?? null,
        modules: context?.modules ?? null,
    };
  }

  return {
    async create(
      organizationId: string,
      result: ScoreResult,
      reason = "recompute",
      context?: SnapshotContext
    ): Promise<RelyableSnapshot> {
      const created = await Model.create(
        toRow(organizationId, result, reason, context)
      );
      return toDomain(created.toObject() as RelyableSnapshotDocument);
    },

    async hasNightly(organizationId: string, dayKey: string): Promise<boolean> {
      return (await Model.exists({ organizationId, dayKey })) !== null;
    },

    /** Insert the day's nightly row; false when another run already did. */
    async createNightly(
      organizationId: string,
      dayKey: string,
      result: ScoreResult,
      context: SnapshotContext
    ): Promise<boolean> {
      // Concurrency rests on the unique index, so make sure it exists.
      await Model.init();
      try {
        await Model.create({
          ...toRow(organizationId, result, "nightly", context),
          dayKey,
        });
        return true;
      } catch (error) {
        if (isDuplicateKey(error)) return false;
        throw error;
      }
    },

    /** Last snapshot of each UTC day in [start, end), oldest first. */
    async listDaily(
      organizationId: string,
      start: Date,
      end: Date
    ): Promise<RelyableSnapshot[]> {
      const last = await Model.aggregate<{ id: RelyableSnapshotDocument["_id"] }>([
        { $match: { organizationId, computedAt: { $gte: start, $lt: end } } },
        { $project: { computedAt: 1 } },
        { $sort: { computedAt: -1, _id: -1 } },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$computedAt" },
            },
            id: { $first: "$_id" },
          },
        },
      ]);
      const docs = await Model.find({
        organizationId,
        _id: { $in: last.map((row) => row.id) },
      })
        .sort({ computedAt: 1 })
        .lean();
      return docs.map((doc) => toDomain(doc as RelyableSnapshotDocument));
    },

    /** Last snapshot strictly before the given instant. */
    async before(
      organizationId: string,
      instant: Date
    ): Promise<RelyableSnapshot | null> {
      const doc = await Model.findOne({
        organizationId,
        computedAt: { $lt: instant },
      })
        .sort({ computedAt: -1, _id: -1 })
        .lean();
      return doc ? toDomain(doc as RelyableSnapshotDocument) : null;
    },

    async firstRecordedAt(organizationId: string): Promise<string | null> {
      const doc = await Model.findOne({ organizationId })
        .sort({ computedAt: 1 })
        .select({ computedAt: 1 })
        .lean();
      return doc ? iso(doc.computedAt) : null;
    },

    async latest(organizationId: string): Promise<RelyableSnapshot | null> {
      const doc = await Model.findOne({ organizationId })
        .sort({ computedAt: -1 })
        .lean();
      if (!doc) return null;
      return toDomain(doc as RelyableSnapshotDocument);
    },

    async weekAgo(
      organizationId: string,
      now = new Date()
    ): Promise<RelyableSnapshot | null> {
      const cutoff = new Date(now.getTime() - 7 * 86_400_000);
      const doc = await Model.findOne({
        organizationId,
        computedAt: { $lte: cutoff },
      })
        .sort({ computedAt: -1 })
        .lean();
      if (!doc) return null;
      return toDomain(doc as RelyableSnapshotDocument);
    },
  };
}
