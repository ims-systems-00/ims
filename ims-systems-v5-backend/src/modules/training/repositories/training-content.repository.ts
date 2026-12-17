import type {
  TrainingAssessedCourse,
  TrainingAssessment,
  TrainingContentSource,
  TrainingCourseContent,
  TrainingCourseModule,
  TrainingModuleType,
} from "../types";
import {
  getTrainingContentModel,
  type TrainingContentDocument,
} from "./training-content.model";

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return value.toISOString();
}

function toDomain(doc: TrainingContentDocument): TrainingCourseContent {
  const a = doc.assessment;
  return {
    id: String(doc._id),
    organizationId: doc.organizationId,
    cid: doc.cid,
    status: doc.status as TrainingCourseContent["status"],
    version: doc.version ?? 0,
    source: (doc.source as TrainingContentSource) ?? "org",
    libraryKey: doc.libraryKey ?? null,
    libraryVersion: doc.libraryVersion ?? null,
    title: doc.title ?? "",
    basis: doc.basis ?? "",
    modules: (doc.modules ?? []).map((m) => ({
      id: m.id,
      type: m.type as TrainingModuleType,
      title: m.title ?? "",
      body: m.body ?? "",
      url: m.url ?? "",
      fileId: m.fileId ?? null,
      fileName: m.fileName ?? "",
      items: [...(m.items ?? [])],
      minutes: m.minutes ?? 0,
      locked: Boolean(m.locked),
      org: Boolean(m.org),
    })),
    assessment: a
      ? {
          passMark: a.passMark,
          attempts: a.attempts,
          shuffle: a.shuffle !== false,
          timeLimitMin: a.timeLimitMin ?? 0,
          questions: (a.questions ?? []).map((q) => ({
            id: q.id,
            q: q.q ?? "",
            opts: [...(q.opts ?? [])],
            a: q.a ?? -1,
            why: q.why ?? "",
            locked: Boolean(q.locked),
          })),
        }
      : null,
    publishedBy: doc.publishedBy ?? null,
    publishedById: doc.publishedById ?? null,
    publishedAt: iso(doc.publishedAt),
    updatedBy: doc.updatedBy ?? null,
    createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(doc.updatedAt) ?? new Date().toISOString(),
  };
}

export type ContentBody = {
  source: TrainingContentSource;
  libraryKey: string | null;
  libraryVersion: string | null;
  title: string;
  basis: string;
  modules: TrainingCourseModule[];
  assessment: TrainingAssessment | null;
};

export type TrainingContentRepository = ReturnType<
  typeof createTrainingContentRepository
>;

/**
 * Courses whose newest published version has a scored assessment, with its
 * pass mark. One small query; usable by loaders outside the training service
 * (Live Compliance, ALICE).
 */
export async function loadAssessedCourses(organizationId: string): Promise<TrainingAssessedCourse[]> {
  const docs = await getTrainingContentModel()
    .find({ organizationId, status: "published" }, { cid: 1, version: 1, "assessment.passMark": 1 })
    .sort({ cid: 1, version: -1 })
    .lean();
  const seen = new Set<string>();
  const out: TrainingAssessedCourse[] = [];
  for (const d of docs as Array<{ cid: string; version: number; assessment?: { passMark?: number } | null }>) {
    if (seen.has(d.cid)) continue;
    seen.add(d.cid);
    if (d.assessment && typeof d.assessment.passMark === "number") {
      out.push({ cid: d.cid, passMark: d.assessment.passMark, version: d.version });
    }
  }
  return out;
}

export function createTrainingContentRepository() {
  const Model = getTrainingContentModel();
  // One draft per course and one document per version, from the first write.
  let indexed: Promise<unknown> | null = null;
  const ready = () => (indexed ??= Model.init());

  return {
    /** The newest published version of a course, or null. */
    async latestPublished(
      organizationId: string,
      cid: string
    ): Promise<TrainingCourseContent | null> {
      const doc = await Model.findOne({ organizationId, cid, status: "published" })
        .sort({ version: -1 })
        .lean();
      return doc ? toDomain(doc as TrainingContentDocument) : null;
    },

    async findPublishedVersion(
      organizationId: string,
      cid: string,
      version: number
    ): Promise<TrainingCourseContent | null> {
      const doc = await Model.findOne({
        organizationId,
        cid,
        status: "published",
        version,
      }).lean();
      return doc ? toDomain(doc as TrainingContentDocument) : null;
    },

    async findDraft(
      organizationId: string,
      cid: string
    ): Promise<TrainingCourseContent | null> {
      const doc = await Model.findOne({ organizationId, cid, status: "draft" }).lean();
      return doc ? toDomain(doc as TrainingContentDocument) : null;
    },

    /** Version history, newest first, without the bodies. */
    async listVersions(
      organizationId: string,
      cid: string
    ): Promise<Array<{ id: string; version: number; publishedAt: string | null; publishedBy: string | null }>> {
      const docs = await Model.find(
        { organizationId, cid, status: "published" },
        { version: 1, publishedAt: 1, publishedBy: 1 }
      )
        .sort({ version: -1 })
        .lean();
      return docs.map((d) => ({
        id: String(d._id),
        version: d.version ?? 0,
        publishedAt: iso(d.publishedAt),
        publishedBy: d.publishedBy ?? null,
      }));
    },

    /** Every draft and every course's newest published version, for the Courses tab. */
    async listCurrent(organizationId: string): Promise<TrainingCourseContent[]> {
      const docs = await Model.find({ organizationId })
        .sort({ cid: 1, status: 1, version: -1 })
        .lean();
      const seen = new Set<string>();
      const out: TrainingCourseContent[] = [];
      for (const d of docs) {
        const key = `${d.cid}:${d.status}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(toDomain(d as TrainingContentDocument));
      }
      return out;
    },

    async upsertDraft(
      organizationId: string,
      cid: string,
      body: ContentBody,
      updatedBy: string
    ): Promise<TrainingCourseContent> {
      await ready();
      const doc = await Model.findOneAndUpdate(
        { organizationId, cid, status: "draft" },
        {
          $set: { ...body, version: 0, updatedBy },
          $setOnInsert: { organizationId, cid, status: "draft" },
        },
        { upsert: true, new: true, runValidators: true }
      ).lean();
      return toDomain(doc as TrainingContentDocument);
    },

    async deleteDraft(organizationId: string, cid: string): Promise<boolean> {
      const res = await Model.deleteOne({ organizationId, cid, status: "draft" });
      return res.deletedCount > 0;
    },

    async insertPublished(
      organizationId: string,
      cid: string,
      version: number,
      body: ContentBody,
      by: { name: string; id: string }
    ): Promise<TrainingCourseContent> {
      await ready();
      const doc = await Model.create({
        organizationId,
        cid,
        status: "published",
        version,
        ...body,
        publishedBy: by.name,
        publishedById: by.id,
        publishedAt: new Date(),
        updatedBy: by.name,
      });
      return toDomain(doc.toObject() as TrainingContentDocument);
    },
  };
}

export const toTrainingCourseContent = toDomain;
