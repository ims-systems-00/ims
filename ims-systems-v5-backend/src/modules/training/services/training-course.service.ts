/**
 * Training Courses: course content for a competency (drafts, published
 * versions). Learners never receive answers from here. Assignments and
 * attempts build on this in Phase 2 (docs/development/training-courses.md).
 */
import { createHash } from "node:crypto";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationAppError,
} from "../../../shared";
import {
  storageInfoFromFileId,
  type DocumentModuleLibraryPort,
} from "../../document-management";
import {
  courseSummaries,
  learnerView,
  libraryContent,
  librarySummaries,
  nextVersion,
  normalizeDraft,
  validateContent,
  type LibraryOrgModuleInput,
} from "../lib/course-rules";
import {
  LIBRARY_VERSION,
  STANDARD_COURSES,
  availableCourses,
  type StandardCourse,
} from "../lib/standard-courses";
import type { ContentBody } from "../repositories/training-content.repository";
import { trainingCourseFileLibraryKey } from "../lib/library-key";
import { histStamp } from "../lib/training-rules";
import {
  buildDraftQuestionsPrompt,
  clipSources,
  DRAFT_QUESTION_LIMITS,
  DRAFT_QUESTIONS_SYSTEM,
  moduleOwnText,
  parseDraftedQuestions,
  type DraftSource,
} from "../lib/question-draft";
import type { TrainingAiPort } from "../ports";
import type { TrainingCompetencyRepository } from "../repositories/training-competency.repository";
import type { TrainingContentRepository } from "../repositories/training-content.repository";
import type { TrainingSettingsRepository } from "../repositories/training-settings.repository";
import {
  TRAINING_RESOURCE,
  type TrainingCompetency,
  type SaveCourseDraftInput,
  type TrainingCourseContent,
  type TrainingCourseLearnerView,
} from "../types";
import { actorName, requireOrgIdentity } from "./training.service";

export type TrainingCourseServiceDeps = {
  authorizer: Authorizer;
  competencies: TrainingCompetencyRepository;
  content: TrainingContentRepository;
  settings: TrainingSettingsRepository;
  documents: DocumentModuleLibraryPort;
  /** After a publish: open "evidence" assignments for the course become courses to take. */
  onPublished?: (organizationId: string, cid: string) => Promise<unknown>;
  /** The iMS standard library (tests pass their own). Defaults to STANDARD_COURSES. */
  library?: readonly StandardCourse[];
  /** Staging only: also offer courses not yet reviewed (TRAINING_LIBRARY_PREVIEW). */
  libraryPreview?: boolean;
  /** ALICE: drafting questions from the course's modules. */
  ai?: TrainingAiPort;
};

export type TrainingCourseService = ReturnType<typeof createTrainingCourseService>;

export type CourseContentView = {
  cid: string;
  canManage: boolean;
  /** Full content for managers; the learner view (no questions) for everyone else. */
  published: TrainingCourseContent | TrainingCourseLearnerView | null;
  draft: TrainingCourseContent | null;
  /** What still stops the draft being published (empty = ready). */
  draftErrors: string[];
  versions: Array<{ id: string; version: number; publishedAt: string | null; publishedBy: string | null }>;
};

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export function createTrainingCourseService(deps: TrainingCourseServiceDeps) {
  async function allowed(
    identity: SecurityIdentity,
    action: "read" | "create"
  ): Promise<boolean> {
    return deps.authorizer.allow({
      identity,
      action,
      resourceType: TRAINING_RESOURCE,
      organizationId: identity.organizationId,
    });
  }

  async function assertAllowed(identity: SecurityIdentity, action: "read" | "create") {
    if (!(await allowed(identity, action))) {
      throw new ForbiddenError(
        action === "read"
          ? "User does not have permission to access training"
          : "You need permission to manage training courses"
      );
    }
  }

  async function requireCompetency(organizationId: string, cid: string) {
    const comp = /^[a-f\d]{24}$/i.test(cid)
      ? await deps.competencies.findById(organizationId, cid)
      : null;
    if (!comp) throw new NotFoundError("Course not found");
    return comp;
  }

  /** File each module's document in Document Management, once per file. Never fails the publish. */
  async function fileModuleDocuments(
    content: TrainingCourseContent,
    courseName: string,
    createdBy: string
  ): Promise<void> {
    for (const m of content.modules) {
      const storageInfo = storageInfoFromFileId(m.fileId);
      if (!storageInfo || !m.fileId) continue;
      const hash = createHash("sha1").update(m.fileId).digest("hex").slice(0, 16);
      try {
        await deps.documents.registerDocument({
          organizationId: content.organizationId,
          createdBy,
          sourceModule: "training",
          sourceKey: trainingCourseFileLibraryKey(content.cid, hash),
          name: `${courseName} — ${m.fileName || m.title || storageInfo.Name}`,
          storageInfo,
          purpose: "Document",
          sourceLabel: courseName,
          folderName: "Course content",
        });
      } catch {
        // Non-fatal: the course is published; filing can be retried by the library sync.
      }
    }
  }

  function library(): StandardCourse[] {
    return availableCourses(deps.library ?? STANDARD_COURSES, { preview: deps.libraryPreview });
  }

  function libraryCourse(key: string): StandardCourse {
    const course = library().find((c) => c.key === key);
    if (!course) throw new NotFoundError("Library course not found");
    return course;
  }

  /** Validate and publish a body as the next version: log, file documents, switch assignments. */
  async function publishBody(
    organizationId: string,
    comp: TrainingCompetency,
    body: ContentBody,
    actor: SecurityIdentity,
    opts: { log?: string } = {}
  ) {
    const errors = validateContent(body);
    if (errors.length) {
      throw new ValidationAppError(
        errors.length === 1 ? errors[0]! : `${errors[0]} (and ${errors.length - 1} more)`,
        { code: "content_invalid", errors }
      );
    }
    const versions = await deps.content.listVersions(organizationId, comp.id);
    const version = nextVersion(versions);
    const who = actorName(actor);
    let published: TrainingCourseContent;
    try {
      published = await deps.content.insertPublished(
        organizationId,
        comp.id,
        version,
        {
          source: body.source,
          libraryKey: body.libraryKey,
          libraryVersion: body.libraryVersion,
          title: body.title,
          basis: body.basis,
          modules: body.modules,
          assessment: body.assessment,
        },
        { name: who, id: actor.subjectId! }
      );
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new ConflictError("Someone else published this course a moment ago. Reload and try again");
      }
      throw error;
    }
    await deps.competencies.setContentId(organizationId, comp.id, published.id);
    const a = published.assessment;
    await deps.settings.appendLog(organizationId, {
      t: histStamp(),
      by: who,
      what: `${opts.log ? `${opts.log}: published` : `Published "${comp.name}"`} course version ${version} (${published.modules.length} module${published.modules.length === 1 ? "" : "s"}${a ? `, ${a.questions.length} questions, pass mark ${a.passMark}%` : ", no assessment"})`,
    });
    await fileModuleDocuments(published, comp.name, actor.subjectId!);
    await deps.onPublished?.(organizationId, comp.id);
    return { content: published, previousVersion: versions[0]?.version ?? null };
  }

  return {
    /** One line per course with content, for the Courses tab. */
    async listCourses(identity: SecurityIdentity | null | undefined) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      return courseSummaries(await deps.content.listCurrent(organizationId));
    },

    async getContent(
      identity: SecurityIdentity | null | undefined,
      cid: string
    ): Promise<CourseContentView> {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const comp = await requireCompetency(organizationId, cid);
      const canManage = await allowed(actor, "create");
      const published = await deps.content.latestPublished(organizationId, comp.id);
      if (!canManage) {
        return {
          cid: comp.id,
          canManage,
          published: published ? learnerView(published) : null,
          draft: null,
          draftErrors: [],
          versions: [],
        };
      }
      const [draft, versions] = await Promise.all([
        deps.content.findDraft(organizationId, comp.id),
        deps.content.listVersions(organizationId, comp.id),
      ]);
      return {
        cid: comp.id,
        canManage,
        published,
        draft,
        draftErrors: draft ? validateContent(draft) : [],
        versions,
      };
    },

    async saveDraft(
      identity: SecurityIdentity | null | undefined,
      cid: string,
      input: SaveCourseDraftInput
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const comp = await requireCompetency(organizationId, cid);
      if (comp.archived) throw new ValidationAppError("This course is archived");
      const published = await deps.content.latestPublished(organizationId, comp.id);
      const body = normalizeDraft(input, { published, fallbackTitle: comp.name });
      const draft = await deps.content.upsertDraft(
        organizationId,
        comp.id,
        body,
        actorName(actor)
      );
      return { draft, errors: validateContent(draft) };
    },

    async discardDraft(identity: SecurityIdentity | null | undefined, cid: string) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const comp = await requireCompetency(organizationId, cid);
      const removed = await deps.content.deleteDraft(organizationId, comp.id);
      return { ok: true as const, removed };
    },

    /** Publish the draft as the next version. Earlier versions stay, unchanged. */
    async publish(identity: SecurityIdentity | null | undefined, cid: string) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const comp = await requireCompetency(organizationId, cid);
      if (comp.archived) throw new ValidationAppError("This course is archived");
      const draft = await deps.content.findDraft(organizationId, comp.id);
      if (!draft) throw new ValidationAppError("Nothing to publish. Save a draft first");
      const out = await publishBody(organizationId, comp, draft, actor);
      await deps.content.deleteDraft(organizationId, comp.id);
      return out;
    },

    /* ------------------------- ALICE drafts questions (Phase 5) ------------------------- */

    /**
     * Draft questions from the course's saved modules (the draft, else the live
     * version): their text and uploaded files. Returns them for the editor;
     * nothing is saved, and a person checks every question before it is used.
     */
    async draftQuestions(
      identity: SecurityIdentity | null | undefined,
      cid: string,
      input: { moduleIds?: string[]; count: number }
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      if (!deps.ai) {
        throw new AppError({ message: "ALICE is not available on this server", statusCode: 503, code: "AI_NOT_CONFIGURED" });
      }
      const comp = await requireCompetency(organizationId, cid);
      const content =
        (await deps.content.findDraft(organizationId, comp.id)) ??
        (await deps.content.latestPublished(organizationId, comp.id));
      const modules = (content?.modules ?? []).filter((m) => !input.moduleIds?.length || input.moduleIds.includes(m.id));
      if (!modules.length) throw new ValidationAppError("Save at least one module with text or a file first");

      const sources: DraftSource[] = [];
      const skipped: Array<{ module: string; reason: string }> = [];
      for (const m of modules) {
        const parts = [moduleOwnText(m)];
        const meta = storageInfoFromFileId(m.fileId, m.fileName);
        if (meta) {
          // Only files in the organisation's own storage (the editor's uploads) are read.
          const res = await deps.ai.readFileText({
            organizationId,
            bucket: meta.Bucket ?? null,
            key: meta.Key,
            fileName: m.fileName || meta.Name || "file",
          });
          if (res.ok) parts.push(res.text);
          else skipped.push({ module: m.title, reason: res.reason });
        } else if (m.url && !parts[0]) {
          skipped.push({ module: m.title, reason: "Links and videos are not read: paste the key points as text." });
        }
        const text = parts.filter(Boolean).join("\n\n");
        if (text) sources.push({ title: m.title, text });
      }
      const clipped = clipSources(sources);
      const chars = clipped.reduce((n, s) => n + s.text.length, 0);
      if (chars < DRAFT_QUESTION_LIMITS.minSourceChars) {
        throw new ValidationAppError(
          "There is not enough course text to draft questions from. Add the teaching text, or upload the document, then try again."
        );
      }
      const existing = (content?.assessment?.questions ?? []).map((q) => q.q).filter(Boolean);
      const count = Math.min(Math.max(1, input.count), DRAFT_QUESTION_LIMITS.maxQuestions);
      const raw = await deps.ai.generate({
        system: DRAFT_QUESTIONS_SYSTEM,
        prompt: buildDraftQuestionsPrompt({ course: comp.name, sources: clipped, count, existing }),
      });
      const questions = parseDraftedQuestions(raw, { count, existing });
      return {
        questions,
        sources: clipped.map((s) => s.title),
        skipped,
        truncated: sources.reduce((n, s) => n + s.text.length, 0) > DRAFT_QUESTION_LIMITS.maxSourceChars,
      };
    },

    /* ------------------------- Standard library (Phase 4) ------------------------- */

    /** The reviewed iMS courses, and where each stands for this organisation. */
    async listLibrary(identity: SecurityIdentity | null | undefined) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const [comps, current] = await Promise.all([
        deps.competencies.list(organizationId, { includeArchived: true }),
        deps.content.listCurrent(organizationId),
      ]);
      return {
        libraryVersion: LIBRARY_VERSION,
        preview: Boolean(deps.libraryPreview),
        courses: librarySummaries(library(), comps, current),
      };
    },

    /**
     * Adopt a library course: publish it on the matching course column (or the
     * one chosen, or a new one), with the organisation's own section.
     */
    async adoptLibrary(
      identity: SecurityIdentity | null | undefined,
      key: string,
      input: { cid?: string; newCourse?: boolean; passMark?: number; orgSection?: LibraryOrgModuleInput[] }
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const course = libraryCourse(key);
      if (input.passMark != null && input.passMark < course.assessment.passMark) {
        throw new ValidationAppError(
          `The pass mark of a standard course can be raised, not lowered (it is ${course.assessment.passMark}%)`
        );
      }
      const [comps, current] = await Promise.all([
        deps.competencies.list(organizationId, { includeArchived: true }),
        deps.content.listCurrent(organizationId),
      ]);
      const already = current.find((x) => x.status === "published" && x.source === "library" && x.libraryKey === key);
      if (already) {
        const on = comps.find((c) => c.id === already.cid);
        throw new ConflictError(`${course.title} is already adopted${on ? ` on "${on.name}"` : ""}`);
      }
      let comp: TrainingCompetency | undefined;
      let created = false;
      if (input.cid) {
        comp = await requireCompetency(organizationId, input.cid);
        if (comp.archived) throw new ValidationAppError("This course is archived");
      } else if (!input.newCourse) {
        comp = comps.find((c) => !c.archived && c.key === course.matches);
      }
      if (!comp) {
        const taken = new Set(comps.map((c) => c.key));
        const newKey = !taken.has(course.matches) ? course.matches : !taken.has(course.key) ? course.key : `${course.key}-${Date.now().toString(36)}`;
        comp = await deps.competencies.create(organizationId, {
          key: newKey,
          name: course.title,
          months: course.months,
          evidence: "Assessment",
          basis: course.basis,
        });
        created = true;
      }
      if (current.some((x) => x.cid === comp!.id)) {
        throw new ConflictError(
          `"${comp.name}" already has course content. Edit it in Courses, or choose another course to attach this to`
        );
      }
      const body = libraryContent(course, { passMark: input.passMark, orgSection: input.orgSection });
      const out = await publishBody(organizationId, comp, body, actor, {
        log: `Adopted iMS standard course "${course.title}" (library v${course.version}) on "${comp.name}"${created ? " (new course)" : ""}`,
      });
      return { ...out, competency: { id: comp.id, name: comp.name }, created };
    },

    /** Move an adopted course to the newer library version, keeping the organisation's section. */
    async updateLibrary(identity: SecurityIdentity | null | undefined, key: string) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const course = libraryCourse(key);
      const current = await deps.content.listCurrent(organizationId);
      const adopted = current.find((x) => x.status === "published" && x.source === "library" && x.libraryKey === key);
      if (!adopted) throw new NotFoundError("This course has not been adopted");
      if ((Number(adopted.libraryVersion) || 0) >= course.version) {
        throw new ValidationAppError("This course is already on the latest library version");
      }
      if (current.some((x) => x.cid === adopted.cid && x.status === "draft")) {
        throw new ConflictError("This course has an unpublished draft. Publish or discard it first");
      }
      const comp = await requireCompetency(organizationId, adopted.cid);
      const body = libraryContent(course, { keep: adopted });
      const out = await publishBody(organizationId, comp, body, actor, {
        log: `Updated "${comp.name}" to iMS library v${course.version} (was v${adopted.libraryVersion})`,
      });
      return { ...out, competency: { id: comp.id, name: comp.name }, fromLibraryVersion: Number(adopted.libraryVersion) || null };
    },
  };
}
