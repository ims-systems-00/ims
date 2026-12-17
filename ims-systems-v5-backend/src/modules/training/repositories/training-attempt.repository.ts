import type { AttemptResult, AttemptState } from "../lib/course-rules";
import type { TrainingAttempt } from "../types";
import { getTrainingAttemptModel, type TrainingAttemptDocument } from "./training-attempt.model";

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.toISOString();
}

function toDomain(doc: TrainingAttemptDocument): TrainingAttempt {
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    assignmentId: doc.assignmentId,
    personId: doc.personId,
    cid: doc.cid,
    contentVersion: doc.contentVersion,
    n: doc.n,
    order: [...(doc.order ?? [])],
    optOrder: (doc.optOrder ?? {}) as Record<string, number[]>,
    startedAt: iso(doc.startedAt) ?? new Date().toISOString(),
    status: doc.status as TrainingAttempt["status"],
    submittedAt: iso(doc.submittedAt),
    items: (doc.items ?? []).map((i) => ({ id: i.id, chosen: i.chosen ?? null, correct: Boolean(i.correct) })),
    score: doc.score ?? null,
    passed: doc.passed ?? null,
    late: Boolean(doc.late),
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
  };
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export type TrainingAttemptRepository = ReturnType<typeof createTrainingAttemptRepository>;

export function createTrainingAttemptRepository() {
  const Model = getTrainingAttemptModel();
  // "One open paper per assignment" must be enforced from the first write.
  let indexed: Promise<unknown> | null = null;
  const ready = () => (indexed ??= Model.init());

  return {
    async findById(organizationId: string, id: string): Promise<TrainingAttempt | null> {
      if (!/^[a-f\d]{24}$/i.test(id)) return null;
      const doc = await Model.findOne({ _id: id, organizationId }).lean();
      return doc ? toDomain(doc as TrainingAttemptDocument) : null;
    },

    async findOpen(organizationId: string, assignmentId: string): Promise<TrainingAttempt | null> {
      const doc = await Model.findOne({ organizationId, assignmentId, status: "open" }).lean();
      return doc ? toDomain(doc as TrainingAttemptDocument) : null;
    },

    /** Null when another paper was opened for the assignment at the same moment. */
    async create(organizationId: string, state: AttemptState): Promise<TrainingAttempt | null> {
      await ready();
      try {
        const doc = await Model.create({ organizationId, ...state, startedAt: new Date(state.startedAt) });
        return toDomain(doc.toObject() as TrainingAttemptDocument);
      } catch (error) {
        if (isDuplicateKey(error)) return null;
        throw error;
      }
    },

    /** Scores the attempt once: null if it was already submitted. */
    async submit(organizationId: string, id: string, result: AttemptResult): Promise<TrainingAttempt | null> {
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, status: "open" },
        {
          $set: {
            status: "submitted",
            submittedAt: new Date(result.submittedAt),
            items: result.items,
            score: result.score,
            passed: result.passed,
            late: result.late,
          },
        },
        { new: true }
      ).lean();
      return doc ? toDomain(doc as TrainingAttemptDocument) : null;
    },

    async listSubmitted(organizationId: string, cid: string, contentVersion?: number): Promise<TrainingAttempt[]> {
      const q: Record<string, unknown> = { organizationId, cid, status: "submitted" };
      if (contentVersion != null) q.contentVersion = contentVersion;
      const docs = await Model.find(q).sort({ submittedAt: 1 }).lean();
      return docs.map((d) => toDomain(d as TrainingAttemptDocument));
    },
  };
}
