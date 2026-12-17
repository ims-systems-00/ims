import {
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
  type TrainingAssignment,
  type TrainingAssignmentReason,
  type TrainingAssignmentStatus,
} from "../types";
import {
  getTrainingAssignmentModel,
  type TrainingAssignmentDocument,
} from "./training-assignment.model";

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.toISOString();
}

function toDomain(doc: TrainingAssignmentDocument): TrainingAssignment {
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    personId: doc.personId,
    cid: doc.cid,
    reason: doc.reason as TrainingAssignmentReason,
    sessionId: doc.sessionId ?? null,
    status: doc.status as TrainingAssignmentStatus,
    due: doc.due,
    kind: doc.kind as TrainingAssignment["kind"],
    attemptsUsed: doc.attemptsUsed ?? 0,
    bestScore: doc.bestScore ?? null,
    lastScore: doc.lastScore ?? null,
    scores: [...(doc.scores ?? [])],
    completedAt: doc.completedAt ?? null,
    recordId: doc.recordId ?? null,
    assignedBy: doc.assignedBy ?? "",
    assignedById: doc.assignedById ?? null,
    supportNote: doc.supportNote ?? "",
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(doc.updatedAt) ?? new Date().toISOString(),
  };
}

export type NewAssignment = {
  personId: string;
  cid: string;
  reason: TrainingAssignmentReason;
  sessionId?: string | null;
  due: string;
  kind: TrainingAssignment["kind"];
  assignedBy: string;
  assignedById: string | null;
};

export type AssignmentPatch = Partial<
  Pick<
    TrainingAssignment,
    | "status"
    | "due"
    | "kind"
    | "attemptsUsed"
    | "bestScore"
    | "lastScore"
    | "scores"
    | "completedAt"
    | "recordId"
    | "supportNote"
  >
>;

const OPEN = [...TRAINING_OPEN_ASSIGNMENT_STATUSES];

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export type TrainingAssignmentRepository = ReturnType<typeof createTrainingAssignmentRepository>;

export function createTrainingAssignmentRepository() {
  const Model = getTrainingAssignmentModel();
  // The unique "one open per person and course" index must exist before the
  // first write; Mongoose builds indexes in the background otherwise.
  let indexed: Promise<unknown> | null = null;
  const ready = () => (indexed ??= Model.init());

  return {
    async list(
      organizationId: string,
      filter: { status?: TrainingAssignmentStatus; cid?: string; personId?: string } = {}
    ): Promise<TrainingAssignment[]> {
      const q: Record<string, unknown> = { organizationId };
      if (filter.status) q.status = filter.status;
      if (filter.cid) q.cid = filter.cid;
      if (filter.personId) q.personId = filter.personId;
      const docs = await Model.find(q).sort({ due: 1, createdAt: 1 }).lean();
      return docs.map((d) => toDomain(d as TrainingAssignmentDocument));
    },

    async findById(organizationId: string, id: string): Promise<TrainingAssignment | null> {
      if (!/^[a-f\d]{24}$/i.test(id)) return null;
      const doc = await Model.findOne({ _id: id, organizationId }).lean();
      return doc ? toDomain(doc as TrainingAssignmentDocument) : null;
    },

    /**
     * Insert each one unless the person already has that course open. The
     * partial unique index decides, so two runs at once never duplicate.
     */
    async createMany(organizationId: string, list: NewAssignment[]): Promise<TrainingAssignment[]> {
      await ready();
      const created: TrainingAssignment[] = [];
      for (const a of list) {
        const open = await Model.exists({ organizationId, personId: a.personId, cid: a.cid, status: { $in: OPEN } });
        if (open) continue;
        try {
          const doc = await Model.create({
            organizationId,
            ...a,
            sessionId: a.sessionId ?? null,
            status: "assigned",
            attemptsUsed: 0,
            scores: [],
          });
          created.push(toDomain(doc.toObject() as TrainingAssignmentDocument));
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
        }
      }
      return created;
    },

    /** Update only while `guard` still holds (e.g. the status it was read with). */
    async update(
      organizationId: string,
      id: string,
      patch: AssignmentPatch,
      guard: Record<string, unknown> = {}
    ): Promise<TrainingAssignment | null> {
      await ready();
      const doc = await Model.findOneAndUpdate(
        { _id: id, organizationId, ...guard },
        { $set: patch },
        { new: true }
      ).lean();
      return doc ? toDomain(doc as TrainingAssignmentDocument) : null;
    },

    /** Once a course is published, open "evidence" assignments for it can be taken as a course. */
    async switchToCourse(organizationId: string, cid: string): Promise<number> {
      const res = await Model.updateMany(
        { organizationId, cid, kind: "evidence", status: { $in: OPEN } },
        { $set: { kind: "course" } }
      );
      return res.modifiedCount;
    },

    /** Close open assignments once the person holds the course another way (a recorded pass). */
    async closeOpenFor(organizationId: string, personId: string, cid: string, today: string, recordId: string) {
      const res = await Model.updateMany(
        { organizationId, personId, cid, status: { $in: OPEN } },
        { $set: { status: "passed", completedAt: today, recordId } }
      );
      return res.modifiedCount;
    },

    async countByStatus(organizationId: string, status: TrainingAssignmentStatus): Promise<number> {
      return Model.countDocuments({ organizationId, status });
    },
  };
}

export const toTrainingAssignment = toDomain;
