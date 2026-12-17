/**
 * Training Courses, Phase 2: assignments (manual, automatic, from a session)
 * and learning (My training, the self-service link): starting an attempt,
 * submitting it, and writing the scored training record on a pass.
 *
 * A learner only ever acts on their own person: found by their user id in the
 * app, or by the signed self-service link. Answers never leave the server
 * until the reveal rule allows them (course-rules.ts).
 */
import type { ActivityNotifier } from "../../../shared/notify/activity-notifier";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationAppError,
} from "../../../shared";
import { storageInfoFromFileId, type DocumentModuleLibraryPort } from "../../document-management";
import { certificateReference, renderTrainingCertificate } from "../lib/certificate-pdf";
import { trainingRecordLibraryKey } from "../lib/library-key";
import {
  applyResult,
  autoAssignments,
  countByReason,
  courseInsights,
  feedbackFor,
  isLate,
  learnerView,
  paperFor,
  scoreMatrix,
  startAttempt,
  submitAttempt,
  type AttemptState,
} from "../lib/course-rules";
import {
  addDays,
  addMonths,
  assessmentCheck,
  histStamp,
  isoDate,
  matrixRow,
} from "../lib/training-rules";
import type { TrainingFilesPort, TrainingOrgPort, TrainingUsersPort } from "../ports";
import type { TrainingAssignmentRepository } from "../repositories/training-assignment.repository";
import type { TrainingAttemptRepository } from "../repositories/training-attempt.repository";
import type { TrainingCompetencyRepository } from "../repositories/training-competency.repository";
import type { TrainingContentRepository } from "../repositories/training-content.repository";
import type { TrainingPersonRepository } from "../repositories/training-person.repository";
import type { TrainingRecordRepository } from "../repositories/training-record.repository";
import type { TrainingRoleRepository } from "../repositories/training-role.repository";
import type { TrainingSettingsRepository } from "../repositories/training-settings.repository";
import {
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
  TRAINING_RESOURCE,
  type TrainingAssignment,
  type TrainingAssignmentStatus,
  type TrainingAttempt,
  type TrainingCourseContent,
  type TrainingModel,
  type TrainingPerson,
} from "../types";
import { actorName, requireOrgIdentity } from "./training.service";

export type TrainingAssignmentServiceDeps = {
  authorizer: Authorizer;
  settings: TrainingSettingsRepository;
  competencies: TrainingCompetencyRepository;
  roles: TrainingRoleRepository;
  people: TrainingPersonRepository;
  records: TrainingRecordRepository;
  content: TrainingContentRepository;
  assignments: TrainingAssignmentRepository;
  attempts: TrainingAttemptRepository;
  users: TrainingUsersPort;
  files: TrainingFilesPort;
  /** Certificates: the organisation's name, and filing in Document Management. */
  org?: TrainingOrgPort;
  documents?: DocumentModuleLibraryPort;
  activity?: ActivityNotifier;
  /** The self-service link's claims (the training service checks the signature). */
  resolveSelfToken: (token: string) => Promise<{ organizationId: string; personId: string }>;
  now?: () => Date;
};

export type TrainingAssignmentService = ReturnType<typeof createTrainingAssignmentService>;

/** Who is learning: their person, and who to log as the actor. */
type Learner = { organizationId: string; person: TrainingPerson; actorId: string };

const OPEN: readonly string[] = TRAINING_OPEN_ASSIGNMENT_STATUSES;
const OPEN_GUARD = { status: { $in: [...TRAINING_OPEN_ASSIGNMENT_STATUSES] } };

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export function createTrainingAssignmentService(deps: TrainingAssignmentServiceDeps) {
  const clock = () => deps.now?.() ?? new Date();

  async function allowed(identity: SecurityIdentity, action: "read" | "create") {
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
          : "You need permission to manage training"
      );
    }
  }

  /** The matrix inputs (no sessions: requirements and cells don't use them). */
  async function loadModel(organizationId: string): Promise<{ M: TrainingModel; missingDueDays: number; autoAssign: boolean }> {
    const [settings, competencies, roles, people, records] = await Promise.all([
      deps.settings.getOrCreate(organizationId),
      deps.competencies.list(organizationId, { includeArchived: true }),
      deps.roles.list(organizationId),
      deps.people.list(organizationId),
      deps.records.list(organizationId),
    ]);
    return {
      M: {
        org: settings.orgName || "",
        settings: {
          leadDays: settings.leadDays,
          inductionDays: settings.inductionDays,
          reminderDays: settings.reminderDays,
          inviteSubject: settings.inviteSubject,
          inviteBody: settings.inviteBody,
          organiserEmail: settings.organiserEmail,
          allowSelfUpload: settings.allowSelfUpload,
          requireVerification: settings.requireVerification,
          selfTokenDays: settings.selfTokenDays,
          siteLabel: settings.siteLabel,
          sites: settings.sites,
          providers: settings.providers,
        },
        competencies,
        roles,
        people,
        records,
        sessions: [],
      },
      missingDueDays: settings.missingDueDays,
      autoAssign: settings.autoAssign,
    };
  }

  async function publishedByCid(organizationId: string): Promise<Map<string, TrainingCourseContent>> {
    const list = await deps.content.listCurrent(organizationId);
    return new Map(list.filter((c) => c.status === "published").map((c) => [c.cid, c]));
  }

  /**
   * Close open assignments the person no longer needs: a pass recorded any
   * other way (a certificate, a session) since the assignment was made.
   */
  async function reconcile(organizationId: string, M: TrainingModel, open: TrainingAssignment[]) {
    const today = isoDate(clock());
    let closed = 0;
    for (const a of open) {
      const person = M.people.find((p) => p.id === a.personId);
      if (!person) continue;
      const c = matrixRow(M, person, clock()).find((x) => x.req.comp.id === a.cid);
      if (!c?.rec || !(c.st === "ok" || c.st === "soon")) continue;
      if (c.rec.date < a.createdAt.slice(0, 10)) continue;
      const done = await deps.assignments.update(
        organizationId,
        a.id,
        { status: "passed", completedAt: today, recordId: c.rec.id },
        OPEN_GUARD
      );
      if (done) closed += 1;
    }
    return closed;
  }

  async function notify(
    organizationId: string,
    actorId: string,
    to: Array<string | null | undefined> | "admins",
    title: string,
    message: string,
    href: string,
    refId: string
  ) {
    await deps.activity?.notify({
      organizationId,
      actorId,
      to,
      title,
      message,
      href,
      referenceType: "notifications",
      referenceModuleId: refId,
    });
  }

  /** The person's manager is a name; find the member with that name, else tell the admins. */
  async function managerUserId(organizationId: string, person: TrainingPerson): Promise<string | null> {
    const name = person.manager?.trim().toLowerCase();
    if (!name) return null;
    const members = await deps.users.listOrgMembers(organizationId);
    const matches = members.filter((m) => m.name.trim().toLowerCase() === name);
    return matches.length === 1 ? matches[0]!.userId : null;
  }

  async function runAuto(organizationId: string, by: { name: string; id: string | null }) {
    const { M, missingDueDays } = await loadModel(organizationId);
    const all = await deps.assignments.list(organizationId);
    const open = all.filter((a) => OPEN.includes(a.status));
    await reconcile(organizationId, M, open);
    const stillOpen = (await deps.assignments.list(organizationId)).filter((a) => OPEN.includes(a.status));
    const published = await publishedByCid(organizationId);
    const drafts = autoAssignments({
      M,
      open: stillOpen,
      withContent: new Set([...published.values()].filter((c) => c.assessment || c.modules.length).map((c) => c.cid)),
      missingDueDays,
      now: clock(),
    });
    const created = await deps.assignments.createMany(
      organizationId,
      drafts.map((d) => ({ ...d, assignedBy: by.name, assignedById: by.id }))
    );
    for (const a of created) {
      const person = M.people.find((p) => p.id === a.personId);
      const comp = M.competencies.find((c) => c.id === a.cid);
      if (person?.userId && a.kind === "course") {
        await notify(organizationId, by.id ?? "system", [person.userId], `New training: ${comp?.name ?? "a course"}`, `Due ${a.due}. Open My training to start it.`, "/training/my", a.id);
      }
    }
    if (created.length) {
      await deps.settings.appendLog(organizationId, {
        t: histStamp(),
        by: by.name,
        what: `Auto-assign: ${created.length} course${created.length === 1 ? "" : "s"} assigned`,
      });
    }
    return { created: created.length, byReason: countByReason(created) };
  }

  /* ---------------------------------- Learner ---------------------------------- */

  async function learnerFromIdentity(identity: SecurityIdentity | null | undefined): Promise<Learner | null> {
    const { organizationId, subjectId } = requireOrgIdentity(identity);
    const person = await deps.people.findByUserId(organizationId, subjectId);
    if (!person || person.status === "Leaver") return null;
    return { organizationId, person, actorId: subjectId };
  }

  async function learnerFromToken(token: string): Promise<Learner> {
    const claims = await deps.resolveSelfToken(token);
    const person = await deps.people.findById(claims.organizationId, claims.personId);
    if (!person || person.status === "Leaver") throw new ForbiddenError("This person is no longer active");
    return { organizationId: claims.organizationId, person, actorId: person.userId ?? `self:${person.id}` };
  }

  async function requireLearner(identity: SecurityIdentity | null | undefined): Promise<Learner> {
    const l = await learnerFromIdentity(identity);
    if (!l) throw new NotFoundError("You're not in the training matrix yet");
    return l;
  }

  async function ownAssignment(l: Learner, id: string): Promise<TrainingAssignment> {
    const a = await deps.assignments.findById(l.organizationId, id);
    if (!a || a.personId !== l.person.id || a.status === "cancelled") throw new NotFoundError("Course not found");
    return a;
  }

  async function myAssignments(l: Learner) {
    const { M } = await loadModel(l.organizationId);
    const mine = await deps.assignments.list(l.organizationId, { personId: l.person.id });
    await reconcile(l.organizationId, M, mine.filter((a) => OPEN.includes(a.status)));
    const list = (await deps.assignments.list(l.organizationId, { personId: l.person.id })).filter(
      (a) => a.status !== "cancelled"
    );
    const published = await publishedByCid(l.organizationId);
    return {
      person: { id: l.person.id, name: l.person.name },
      assignments: list.map((a) => {
        const content = published.get(a.cid) ?? null;
        const comp = M.competencies.find((c) => c.id === a.cid);
        const max = content?.assessment?.attempts ?? null;
        return {
          ...a,
          course: comp?.name ?? "Course",
          content: content ? learnerView(content) : null,
          attemptsLeft: max == null ? null : Math.max(0, max - a.attemptsUsed),
        };
      }),
    };
  }

  function paperResponse(at: TrainingAttempt | AttemptState & { id: string }, content: TrainingCourseContent) {
    const a = content.assessment!;
    return {
      attemptId: at.id,
      n: at.n,
      of: a.attempts,
      passMark: a.passMark,
      timeLimitMin: a.timeLimitMin,
      startedAt: at.startedAt,
      paper: paperFor(at, content),
    };
  }

  async function begin(l: Learner, assignmentId: string) {
    const a = await ownAssignment(l, assignmentId);
    if (!OPEN.includes(a.status)) throw new ValidationAppError("This course is already closed");
    const open = await deps.attempts.findOpen(l.organizationId, a.id);
    if (open) {
      const v = await deps.content.findPublishedVersion(l.organizationId, open.cid, open.contentVersion);
      if (v?.assessment && !isLate(open.startedAt, v.assessment.timeLimitMin, clock())) {
        return paperResponse(open, v);
      }
      // Out of time: it is scored as it stands (late = 0) before anything else.
      if (v) await finish(l, open, {});
    }
    const fresh = await ownAssignment(l, assignmentId);
    const content = await deps.content.latestPublished(l.organizationId, fresh.cid);
    if (!content?.assessment) throw new ValidationAppError("This course has no assessment to take");
    const state = startAttempt({ assignment: fresh, content, now: clock() });
    const created = await deps.attempts.create(l.organizationId, state);
    const at = created ?? (await deps.attempts.findOpen(l.organizationId, fresh.id));
    if (!at) throw new ConflictError("Please try again");
    await deps.assignments.update(l.organizationId, fresh.id, { status: "in-progress" }, { status: { $in: ["assigned", "failed"] } });
    return paperResponse(at, content);
  }

  /**
   * A scored pass: a PDF certificate from the record, stored as the record's
   * file and filed in Document Management (Records). Never fails the pass.
   */
  async function issueCertificate(
    l: Learner,
    record: { id: string; date: string; score: number; passMark: number; contentVersion: number },
    comp: { name: string; months: number; basis?: string } | null,
    fallbackTitle: string
  ): Promise<void> {
    if (!deps.files.writeFile) return;
    try {
      const course = comp?.name ?? fallbackTitle;
      const orgName = deps.org ? await deps.org.getOrganizationName(l.organizationId) : "";
      const body = await renderTrainingCertificate({
        orgName: orgName || "Organisation",
        person: l.person.name,
        course,
        basis: comp?.basis ?? "",
        date: record.date,
        score: record.score,
        passMark: record.passMark,
        contentVersion: record.contentVersion,
        validUntil: comp?.months ? isoDate(addMonths(record.date, comp.months)) : null,
        reference: certificateReference(record.id),
      });
      const safeName = `${course} - ${l.person.name}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
      const meta = await deps.files.writeFile({
        organizationId: l.organizationId,
        fileName: `Certificate - ${safeName}.pdf`,
        body,
        contentType: "application/pdf",
      });
      if (!meta?.Key) return;
      const fileId = `${meta.Bucket}::${meta.Key}`;
      await deps.records.update(l.organizationId, record.id, { fileId });
      const storageInfo = storageInfoFromFileId(fileId);
      if (!storageInfo) return;
      await deps.documents?.registerDocument({
        organizationId: l.organizationId,
        createdBy: l.actorId,
        sourceModule: "training",
        sourceKey: trainingRecordLibraryKey(record.id),
        name: `${l.person.name} — ${course} — certificate`,
        storageInfo,
        purpose: "Document",
        sourceLabel: l.person.name,
        folderName: "Records",
      });
    } catch {
      // Non-fatal: the pass and its record stand without the PDF.
    }
  }

  /** The learner's own certificate for a passed course. */
  async function certificate(l: Learner, assignmentId: string) {
    const a = await ownAssignment(l, assignmentId);
    const record = a.recordId ? await deps.records.findById(l.organizationId, a.recordId) : null;
    const meta = storageInfoFromFileId(record?.fileId);
    if (!record || record.personId !== l.person.id || record.score == null || !meta) {
      throw new NotFoundError("No certificate for this course");
    }
    const comp = await deps.competencies.findById(l.organizationId, a.cid);
    const name = `Certificate - ${(comp?.name ?? "course").replace(/[\\/:*?"<>|]+/g, " ").trim()}.pdf`;
    return { url: await deps.files.createViewUrl({ ...meta, Name: name }), name };
  }

  async function finish(l: Learner, attempt: TrainingAttempt, answers: Record<string, number | null>) {
    const content = await deps.content.findPublishedVersion(l.organizationId, attempt.cid, attempt.contentVersion);
    if (!content?.assessment) throw new NotFoundError("Course not found");
    const result = submitAttempt({ ...attempt, status: "open" }, content, answers, clock());
    const saved = await deps.attempts.submit(l.organizationId, attempt.id, result);
    if (!saved) throw new ConflictError("This attempt has already been submitted");
    const a = await deps.assignments.findById(l.organizationId, attempt.assignmentId);
    if (!a) throw new NotFoundError("Course not found");
    const today = isoDate(clock());
    const outcome = applyResult(a, { ...result, n: attempt.n }, content, today);
    const comp = await deps.competencies.findById(l.organizationId, a.cid);
    const courseName = comp?.name ?? content.title;
    let recordId: string | null = null;
    if (outcome.record) {
      const r = outcome.record;
      const record = await deps.records.create(l.organizationId, {
        personId: r.personId,
        cid: r.cid,
        date: r.date,
        result: "Pass",
        provider: "iMS OS e-learning",
        ref: `Assessment ${r.score}%`,
        note: r.note,
        verifiedBy: r.verifiedBy,
        enteredById: l.actorId,
        toVerify: false,
        score: r.score,
        passMark: r.passMark,
        attemptId: attempt.id,
        contentVersion: r.contentVersion,
        t: histStamp(),
      });
      recordId = record.id;
      await issueCertificate(
        l,
        { id: record.id, date: r.date, score: r.score, passMark: r.passMark, contentVersion: r.contentVersion },
        comp,
        content.title
      );
      await deps.people.update(l.organizationId, l.person.id, {
        pushHist: { t: histStamp(), by: l.person.name, what: `${courseName}: Pass · scored ${r.score}% (pass mark ${r.passMark}%)` },
      });
    } else {
      await deps.people.update(l.organizationId, l.person.id, {
        pushHist: { t: histStamp(), by: l.person.name, what: `${courseName}: not passed · scored ${result.score}% (attempt ${attempt.n})` },
      });
    }
    await deps.assignments.update(
      l.organizationId,
      a.id,
      { ...outcome.assignment, recordId: recordId ?? a.recordId },
      { attemptsUsed: a.attemptsUsed }
    );
    if (outcome.needsSupport) {
      const manager = await managerUserId(l.organizationId, l.person);
      await notify(
        l.organizationId,
        l.actorId,
        manager ? [manager] : "admins",
        `${l.person.name} needs support: ${courseName}`,
        `Not passed after ${outcome.assignment.attemptsUsed} attempts (best ${outcome.assignment.bestScore}%). You can give another attempt from Assignments.`,
        "/training?view=assignments&status=needs-support",
        a.id
      );
    }
    const attemptsLeft = Math.max(0, content.assessment.attempts - outcome.assignment.attemptsUsed);
    return { ...feedbackFor(result, content, attemptsLeft), recordId, status: outcome.assignment.status };
  }

  async function submit(l: Learner, attemptId: string, answers: Record<string, number | null>) {
    const at = await deps.attempts.findById(l.organizationId, attemptId);
    if (!at || at.personId !== l.person.id) throw new NotFoundError("Attempt not found");
    if (at.status !== "open") throw new ConflictError("This attempt has already been submitted");
    return finish(l, at, answers);
  }

  /** A course with no assessment: the learner confirms they worked through it (self-attested). */
  async function complete(l: Learner, assignmentId: string) {
    const a = await ownAssignment(l, assignmentId);
    if (!OPEN.includes(a.status)) throw new ValidationAppError("This course is already closed");
    const content = await deps.content.latestPublished(l.organizationId, a.cid);
    if (!content) throw new ValidationAppError("This course has no content yet");
    if (content.assessment) throw new ValidationAppError("This course ends with an assessment");
    const today = isoDate(clock());
    const closed = await deps.assignments.update(l.organizationId, a.id, { status: "passed", completedAt: today }, OPEN_GUARD);
    if (!closed) throw new ConflictError("This course is already closed");
    const comp = await deps.competencies.findById(l.organizationId, a.cid);
    const record = await deps.records.create(l.organizationId, {
      personId: l.person.id,
      cid: a.cid,
      date: today,
      result: "Pass",
      provider: "iMS OS e-learning",
      ref: `Completed course v${content.version}`,
      verifiedBy: "",
      acknowledged: true,
      enteredById: l.actorId,
      toVerify: false,
      contentVersion: content.version,
      t: histStamp(),
    });
    await deps.assignments.update(l.organizationId, a.id, { recordId: record.id });
    await deps.people.update(l.organizationId, l.person.id, {
      pushHist: { t: histStamp(), by: l.person.name, what: `${comp?.name ?? content.title}: completed course v${content.version}` },
    });
    return { status: "passed" as const, recordId: record.id };
  }

  async function moduleFile(l: Learner, assignmentId: string, moduleId: string) {
    const a = await ownAssignment(l, assignmentId);
    const content = await deps.content.latestPublished(l.organizationId, a.cid);
    const m = content?.modules.find((x) => x.id === moduleId);
    const meta = storageInfoFromFileId(m?.fileId);
    if (!m || !meta) throw new NotFoundError("File not found");
    return { url: await deps.files.createViewUrl(meta), name: m.fileName || m.title };
  }

  return {
    /* ----------------------------- Admin ----------------------------- */
    async listAssignments(
      identity: SecurityIdentity | null | undefined,
      filter: { status?: TrainingAssignmentStatus; cid?: string; personId?: string }
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      if (await allowed(actor, "create")) {
        const { M } = await loadModel(organizationId);
        const open = (await deps.assignments.list(organizationId)).filter((a) => OPEN.includes(a.status));
        await reconcile(organizationId, M, open);
      }
      const all = await deps.assignments.list(organizationId);
      const counts: Partial<Record<TrainingAssignmentStatus, number>> = {};
      for (const a of all) counts[a.status] = (counts[a.status] ?? 0) + 1;
      const items = all.filter(
        (a) =>
          (!filter.status || a.status === filter.status) &&
          (!filter.cid || a.cid === filter.cid) &&
          (!filter.personId || a.personId === filter.personId)
      );
      return { items, counts };
    },

    async assign(
      identity: SecurityIdentity | null | undefined,
      input: { personIds: string[]; cid: string; due?: string; sessionId?: string | null }
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const comp = /^[a-f\d]{24}$/i.test(input.cid) ? await deps.competencies.findById(organizationId, input.cid) : null;
      if (!comp || comp.archived) throw new NotFoundError("Course not found");
      const today = isoDate(clock());
      if (input.due && input.due < today) throw new ValidationAppError("The due date can't be in the past");
      const people = (await deps.people.list(organizationId)).filter((p) => input.personIds.includes(p.id));
      const active = people.filter((p) => p.status !== "Leaver");
      if (!active.length) throw new ValidationAppError("Choose at least one active person");
      const settings = await deps.settings.getOrCreate(organizationId);
      const content = await deps.content.latestPublished(organizationId, comp.id);
      const who = actorName(actor);
      const created = await deps.assignments.createMany(
        organizationId,
        active.map((p) => ({
          personId: p.id,
          cid: comp.id,
          reason: input.sessionId ? "session" : "manual",
          sessionId: input.sessionId ?? null,
          due: input.due || isoDate(addDays(clock(), settings.missingDueDays)),
          kind: content ? "course" : "evidence",
          assignedBy: who,
          assignedById: actor.subjectId,
        }))
      );
      for (const a of created) {
        const p = active.find((x) => x.id === a.personId);
        if (p?.userId) {
          await notify(organizationId, actor.subjectId, [p.userId], `New training: ${comp.name}`, `Due ${a.due}.${a.kind === "course" ? " Open My training to start it." : ""}`, "/training/my", a.id);
        }
      }
      return {
        created: created.length,
        skipped: input.personIds.length - created.length,
        withAccount: created.filter((a) => active.find((p) => p.id === a.personId)?.userId).length,
        kind: content ? ("course" as const) : ("evidence" as const),
        assignments: created,
      };
    },

    async runAutoAssign(identity: SecurityIdentity | null | undefined) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      return runAuto(organizationId, { name: actorName(actor), id: actor.subjectId });
    },

    /** The nightly job: only when the organisation turned auto-assign on. */
    async runDailyAutoAssign(organizationId: string) {
      const settings = await deps.settings.getOrCreate(organizationId);
      if (!settings.autoAssign) return { created: 0, byReason: {}, skipped: true as const };
      return { ...(await runAuto(organizationId, { name: "Auto-assign", id: null })), skipped: false as const };
    },

    async updateAssignment(
      identity: SecurityIdentity | null | undefined,
      id: string,
      input: { due?: string; cancel?: boolean; grantAttempt?: boolean; note?: string }
    ) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "create");
      const a = await deps.assignments.findById(organizationId, id);
      if (!a) throw new NotFoundError("Assignment not found");
      if (input.cancel) {
        if (!OPEN.includes(a.status) && a.status !== "needs-support") throw new ValidationAppError("Only an open assignment can be cancelled");
        const done = await deps.assignments.update(organizationId, id, { status: "cancelled" }, { status: a.status });
        if (!done) throw new ConflictError("It changed a moment ago. Reload and try again");
        return done;
      }
      if (input.grantAttempt) {
        if (a.status !== "needs-support") throw new ValidationAppError("Another attempt can be given once all attempts are used");
        const note = input.note?.trim();
        if (!note) throw new ValidationAppError("Add a note on the support given");
        const attemptsUsed = Math.max(0, a.attemptsUsed - 1);
        try {
          const done = await deps.assignments.update(
            organizationId,
            id,
            { status: "failed", attemptsUsed, supportNote: note },
            { status: "needs-support" }
          );
          if (!done) throw new ConflictError("It changed a moment ago. Reload and try again");
          const person = await deps.people.findById(organizationId, a.personId);
          if (person?.userId) {
            await notify(organizationId, actor.subjectId, [person.userId], "You have another attempt", note, "/training/my", a.id);
          }
          return done;
        } catch (error) {
          if (isDuplicateKey(error)) throw new ConflictError("This person already has this course open");
          throw error;
        }
      }
      if (input.due) {
        if (!OPEN.includes(a.status)) throw new ValidationAppError("Only an open assignment can be rescheduled");
        if (input.due < isoDate(clock())) throw new ValidationAppError("The due date can't be in the past");
        const done = await deps.assignments.update(organizationId, id, { due: input.due }, OPEN_GUARD);
        if (!done) throw new ConflictError("It changed a moment ago. Reload and try again");
        return done;
      }
      throw new ValidationAppError("Nothing to change");
    },

    /* ------------------- Scores, insights and the 7.2 check (Phase 3) ------------------- */

    /** Scores on top of the matrix: per cell, per person and per course. Read-only. */
    async scores(identity: SecurityIdentity | null | undefined) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const [{ M }, assignments] = await Promise.all([
        loadModel(organizationId),
        deps.assignments.list(organizationId),
      ]);
      return scoreMatrix(M, assignments, clock());
    },

    /** One course: attempts, first-time pass rate, average and the most-missed questions (current version). */
    async insights(identity: SecurityIdentity | null | undefined, cid: string) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const comp = /^[a-f\d]{24}$/i.test(cid) ? await deps.competencies.findById(organizationId, cid) : null;
      if (!comp) throw new NotFoundError("Course not found");
      const content = await deps.content.latestPublished(organizationId, comp.id);
      if (!content?.assessment) {
        return { cid: comp.id, course: comp.name, insights: null };
      }
      const attempts = await deps.attempts.listSubmitted(organizationId, comp.id, content.version);
      return {
        cid: comp.id,
        course: comp.name,
        passMark: content.assessment.passMark,
        insights: courseInsights(attempts, content),
      };
    },

    /** "Mandatory assessments passed with a score" (ISO 7.2), with each gap and its reason. */
    async assessmentCheck(identity: SecurityIdentity | null | undefined) {
      const { identity: actor, organizationId } = requireOrgIdentity(identity);
      await assertAllowed(actor, "read");
      const [{ M }, published] = await Promise.all([loadModel(organizationId), publishedByCid(organizationId)]);
      const assessed = [...published.values()]
        .filter((c) => c.assessment)
        .map((c) => ({ cid: c.cid, passMark: c.assessment!.passMark, version: c.version }));
      return assessmentCheck({ ...M, assessed }, clock());
    },

    /** Publishing a course turns open "evidence" assignments for it into courses to take. */
    async onPublished(organizationId: string, cid: string) {
      return deps.assignments.switchToCourse(organizationId, cid);
    },

    async countNeedsSupport(organizationId: string) {
      return deps.assignments.countByStatus(organizationId, "needs-support");
    },

    /* ----------------------------- Learner (in the app) ----------------------------- */
    async me(identity: SecurityIdentity | null | undefined) {
      const l = await learnerFromIdentity(identity);
      if (!l) return { person: null, assignments: [] };
      return myAssignments(l);
    },
    async startAttempt(identity: SecurityIdentity | null | undefined, assignmentId: string) {
      return begin(await requireLearner(identity), assignmentId);
    },
    async submitAttempt(identity: SecurityIdentity | null | undefined, attemptId: string, answers: Record<string, number | null>) {
      return submit(await requireLearner(identity), attemptId, answers);
    },
    async completeCourse(identity: SecurityIdentity | null | undefined, assignmentId: string) {
      return complete(await requireLearner(identity), assignmentId);
    },
    async moduleFile(identity: SecurityIdentity | null | undefined, assignmentId: string, moduleId: string) {
      return moduleFile(await requireLearner(identity), assignmentId, moduleId);
    },
    async certificate(identity: SecurityIdentity | null | undefined, assignmentId: string) {
      return certificate(await requireLearner(identity), assignmentId);
    },

    /* ----------------------------- Learner (self-service link) ----------------------------- */
    async selfCourses(token: string) {
      return myAssignments(await learnerFromToken(token));
    },
    async selfStartAttempt(token: string, assignmentId: string) {
      return begin(await learnerFromToken(token), assignmentId);
    },
    async selfSubmitAttempt(token: string, attemptId: string, answers: Record<string, number | null>) {
      return submit(await learnerFromToken(token), attemptId, answers);
    },
    async selfCompleteCourse(token: string, assignmentId: string) {
      return complete(await learnerFromToken(token), assignmentId);
    },
    async selfModuleFile(token: string, assignmentId: string, moduleId: string) {
      return moduleFile(await learnerFromToken(token), assignmentId, moduleId);
    },
    async selfCertificate(token: string, assignmentId: string) {
      return certificate(await learnerFromToken(token), assignmentId);
    },
  };
}
