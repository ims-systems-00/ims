/**
 * Training Courses: pure rules for course content and scored attempts.
 *
 * Ported from the iMS OS Training Courses handover (engine.js), with these
 * changes: content is normalised and checked on the server (ids, locks, limits);
 * a draft that drops a locked iMS module or question is refused, not only one
 * that edits it; shuffling uses a cryptographic source unless a test passes one.
 * Who needs a course (assignments, the matrix) stays in training-rules.ts.
 */
import { randomBytes, randomInt } from "node:crypto";
import { ValidationAppError } from "../../../shared";
import type { ContentBody } from "../repositories/training-content.repository";
import { activePeople, addDays, isoDate, matrixRow } from "./training-rules";
import type { StandardCourse } from "./standard-courses";
import {
  TRAINING_MODULE_TYPES,
  type SaveCourseDraftInput,
  type TrainingAssignment,
  type TrainingAssignmentReason,
  type TrainingAssignmentStatus,
  type TrainingAttempt,
  type TrainingCompetency,
  type TrainingModel,
  type TrainingAssessment,
  type TrainingCourseContent,
  type TrainingCourseLearnerView,
  type TrainingCourseModule,
  type TrainingCourseQuestion,
  type TrainingCourseSummary,
} from "../types";

export const COURSE_DEFAULTS = {
  passMark: 80,
  attempts: 3,
  shuffle: true,
  timeLimitMin: 0,
} as const;

export const COURSE_LIMITS = {
  modules: 30,
  questions: 50,
  minQuestions: 3,
  options: 8,
  attempts: 10,
  timeLimitMin: 240,
  minutes: 600,
} as const;

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function newId(prefix: "m" | "q"): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

function trimText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/* ----------------------------------- Drafts ----------------------------------- */

function sameModule(a: TrainingCourseModule, b: TrainingCourseModule): boolean {
  return (
    a.type === b.type &&
    a.title === b.title &&
    a.body === b.body &&
    a.url === b.url &&
    (a.fileId ?? null) === (b.fileId ?? null) &&
    a.minutes === b.minutes &&
    a.items.length === b.items.length &&
    a.items.every((x, i) => x === b.items[i])
  );
}

function sameQuestion(a: TrainingCourseQuestion, b: TrainingCourseQuestion): boolean {
  return (
    a.q === b.q &&
    a.a === b.a &&
    a.why === b.why &&
    a.opts.length === b.opts.length &&
    a.opts.every((x, i) => x === b.opts[i])
  );
}

/**
 * Turn what the editor sent into a draft body. Ids are kept when valid and
 * unique, otherwise made here. `locked` and `org` never come from the browser:
 * they are copied from the published version. On iMS library content, every
 * locked module and question must still be there, unchanged, and the pass mark
 * may go up but not down.
 */
export function normalizeDraft(
  input: SaveCourseDraftInput,
  ctx: { published: TrainingCourseContent | null; fallbackTitle: string }
): ContentBody {
  const pub = ctx.published;
  const pubModules = new Map((pub?.modules ?? []).map((m) => [m.id, m]));
  const pubQuestions = new Map((pub?.assessment?.questions ?? []).map((q) => [q.id, q]));
  const isLibrary = pub?.source === "library";

  if (input.modules.length > COURSE_LIMITS.modules) {
    throw new ValidationAppError(`A course can have up to ${COURSE_LIMITS.modules} modules`);
  }

  const moduleIds = new Set<string>();
  const modules: TrainingCourseModule[] = input.modules.map((m) => {
    let id = typeof m.id === "string" && ID_RE.test(m.id) && !moduleIds.has(m.id) ? m.id : newId("m");
    if (moduleIds.has(id)) id = newId("m");
    moduleIds.add(id);
    const before = pubModules.get(id);
    const items = (m.items ?? [])
      .map((x) => trimText(x, 300))
      .filter(Boolean)
      .slice(0, 30);
    return {
      id,
      type: m.type,
      title: trimText(m.title, 200),
      body: trimText(m.body, 20_000),
      url: trimText(m.url, 2000),
      fileId: typeof m.fileId === "string" && m.fileId.trim() ? m.fileId.trim() : null,
      fileName: trimText(m.fileName, 300),
      items,
      minutes: Math.max(0, Math.min(COURSE_LIMITS.minutes, Math.round(Number(m.minutes) || 0))),
      locked: Boolean(before?.locked),
      org: before ? before.org : isLibrary,
    };
  });

  let assessment: TrainingAssessment | null = null;
  if (input.assessment) {
    const src = input.assessment;
    if (src.questions.length > COURSE_LIMITS.questions) {
      throw new ValidationAppError(`An assessment can have up to ${COURSE_LIMITS.questions} questions`);
    }
    const qIds = new Set<string>();
    const questions: TrainingCourseQuestion[] = src.questions.map((q) => {
      let id = typeof q.id === "string" && ID_RE.test(q.id) && !qIds.has(q.id) ? q.id : newId("q");
      if (qIds.has(id)) id = newId("q");
      qIds.add(id);
      const before = pubQuestions.get(id);
      return {
        id,
        q: trimText(q.q, 1000),
        opts: (q.opts ?? []).map((o) => trimText(o, 300)).slice(0, COURSE_LIMITS.options),
        a: Number.isInteger(q.a) ? q.a : -1,
        why: trimText(q.why, 2000),
        locked: Boolean(before?.locked),
      };
    });
    assessment = {
      passMark: Math.round(Number(src.passMark)),
      attempts: Math.round(Number(src.attempts)),
      shuffle: src.shuffle !== false,
      timeLimitMin: Math.max(0, Math.round(Number(src.timeLimitMin) || 0)),
      questions,
    };
  }

  if (pub) {
    for (const before of pub.modules.filter((m) => m.locked)) {
      const now = modules.find((m) => m.id === before.id);
      if (!now) {
        throw new ValidationAppError(
          `"${before.title}" is iMS standard content and can't be removed. Add your own section instead`
        );
      }
      if (!sameModule(before, now)) {
        throw new ValidationAppError(
          `"${before.title}" is iMS standard content and can't be changed. Add your own section instead`
        );
      }
    }
    const lockedQs = (pub.assessment?.questions ?? []).filter((q) => q.locked);
    if (lockedQs.length && !assessment) {
      throw new ValidationAppError("The iMS standard assessment can't be removed");
    }
    for (const before of lockedQs) {
      const now = assessment?.questions.find((q) => q.id === before.id);
      if (!now) throw new ValidationAppError("iMS standard questions can't be removed");
      if (!sameQuestion(before, now)) {
        throw new ValidationAppError("iMS standard questions can't be changed. Add your own instead");
      }
    }
    if (isLibrary && pub.assessment && assessment && assessment.passMark < pub.assessment.passMark) {
      throw new ValidationAppError(
        `The pass mark of a standard course can be raised, not lowered (it is ${pub.assessment.passMark}%)`
      );
    }
  }

  return {
    source: pub?.source ?? "org",
    libraryKey: pub?.libraryKey ?? null,
    libraryVersion: pub?.libraryVersion ?? null,
    title: trimText(input.title, 200) || pub?.title || ctx.fallbackTitle,
    basis: trimText(input.basis, 500) || (input.basis === "" ? "" : pub?.basis ?? ""),
    modules,
    assessment,
  };
}

/* --------------------------------- Validation --------------------------------- */

function moduleLabel(m: TrainingCourseModule, i: number): string {
  return m.title ? `"${m.title}"` : `Module ${i + 1}`;
}

/** What still stops a draft from being published, in words for the editor. Empty = ready. */
export function validateContent(c: Pick<ContentBody, "title" | "modules" | "assessment">): string[] {
  const errors: string[] = [];
  if (!c.title.trim()) errors.push("Give the course a title.");
  if (!c.modules.length) errors.push("Add at least one module.");
  c.modules.forEach((m, i) => {
    const label = moduleLabel(m, i);
    if (!TRAINING_MODULE_TYPES.includes(m.type)) errors.push(`${label} has an unknown type.`);
    if (!m.title.trim()) errors.push(`Module ${i + 1} needs a title.`);
    if (m.url && !/^https:\/\/\S+$/i.test(m.url)) errors.push(`${label} needs a link starting https://.`);
    if (m.type === "link" && !m.url) errors.push(`${label} needs a link.`);
    if (m.type === "video" && !m.url && !m.fileId) errors.push(`${label} needs a video link or file.`);
    if (m.type === "document" && !m.body && !m.fileId && !m.url) {
      errors.push(`${label} needs text, a file or a link.`);
    }
    if ((m.type === "slides" || m.type === "toolbox-talk") && !m.body && !m.fileId) {
      errors.push(`${label} needs text or a file.`);
    }
    if (m.type === "checklist" && !m.items.length) errors.push(`${label} needs at least one checklist item.`);
  });
  const a = c.assessment;
  if (a) {
    if (!(a.passMark >= 1 && a.passMark <= 100)) errors.push("Pass mark must be between 1 and 100%.");
    if (!(a.attempts >= 1 && a.attempts <= COURSE_LIMITS.attempts)) {
      errors.push(`Allow between 1 and ${COURSE_LIMITS.attempts} attempts.`);
    }
    if (!(a.timeLimitMin >= 0 && a.timeLimitMin <= COURSE_LIMITS.timeLimitMin)) {
      errors.push(`Time limit must be 0 (none) to ${COURSE_LIMITS.timeLimitMin} minutes.`);
    }
    if (a.questions.length < COURSE_LIMITS.minQuestions) {
      errors.push(`An assessment needs at least ${COURSE_LIMITS.minQuestions} questions.`);
    }
    a.questions.forEach((q, i) => {
      const n = `Question ${i + 1}`;
      if (!q.q.trim()) errors.push(`${n} needs its question text.`);
      if (q.opts.length < 2) errors.push(`${n} needs at least two options.`);
      if (q.opts.some((o) => !o.trim())) errors.push(`${n} has an empty option.`);
      if (new Set(q.opts.map((o) => o.trim().toLowerCase())).size !== q.opts.length) {
        errors.push(`${n} has the same option twice.`);
      }
      if (!(Number.isInteger(q.a) && q.a >= 0 && q.a < q.opts.length)) {
        errors.push(`${n} has no correct answer chosen.`);
      }
    });
  }
  return errors;
}

/** The next version number: one more than the newest published version. */
export function nextVersion(versions: ReadonlyArray<{ version: number }>): number {
  return Math.max(0, ...versions.map((v) => v.version)) + 1;
}

/* --------------------------------- Read models -------------------------------- */

/** Never send answers, explanations or question text to a learner before an attempt. */
export function learnerView(c: TrainingCourseContent): TrainingCourseLearnerView {
  const { assessment, publishedById: _p, updatedBy: _u, ...rest } = c;
  return {
    ...rest,
    modules: c.modules.map((m) => ({ ...m, items: [...m.items] })),
    assessment: assessment
      ? {
          passMark: assessment.passMark,
          attempts: assessment.attempts,
          timeLimitMin: assessment.timeLimitMin,
          count: assessment.questions.length,
        }
      : null,
  };
}

export function courseMinutes(c: Pick<ContentBody, "modules">): number {
  return c.modules.reduce((sum, m) => sum + (m.minutes || 0), 0);
}

/** One line per course for the Courses tab: the live version, and whether a draft waits. */
export function courseSummaries(list: readonly TrainingCourseContent[]): TrainingCourseSummary[] {
  const by = new Map<string, TrainingCourseSummary>();
  for (const c of list) {
    const row = by.get(c.cid) ?? { cid: c.cid, published: null, hasDraft: false };
    if (c.status === "draft") row.hasDraft = true;
    else if (!row.published || c.version > row.published.version) {
      row.published = {
        id: c.id,
        version: c.version,
        publishedAt: c.publishedAt,
        publishedBy: c.publishedBy,
        modules: c.modules.length,
        minutes: courseMinutes(c),
        questions: c.assessment?.questions.length ?? 0,
        passMark: c.assessment?.passMark ?? null,
      };
    }
    by.set(c.cid, row);
  }
  return [...by.values()];
}

/* ----------------------------------- Attempts ---------------------------------- */
// Scored on the server. The browser gets shuffled questions and options with no
// answers, and sends back the index of the option it showed.

export const OPEN_ASSIGNMENT_STATUSES = ["assigned", "in-progress", "failed"] as const;

export type AttemptAssignment = {
  id: string;
  personId: string;
  cid: string;
  status: string;
  attemptsUsed: number;
  bestScore?: number | null;
  scores?: number[];
};

export type AttemptState = {
  assignmentId: string;
  personId: string;
  cid: string;
  contentVersion: number;
  n: number;
  order: string[];
  optOrder: Record<string, number[]>;
  startedAt: string;
  status: "open" | "submitted";
};

export type AttemptItem = { id: string; chosen: number | null; correct: boolean };

export type AttemptResult = AttemptState & {
  status: "submitted";
  submittedAt: string;
  items: AttemptItem[];
  right: number;
  total: number;
  score: number;
  passMark: number;
  passed: boolean;
  late: boolean;
};

/** A source of numbers in [0, 1). Defaults to crypto; tests pass a seeded one. */
export type Rnd = () => number;
const cryptoRnd: Rnd = () => randomInt(0, 2 ** 31) / 2 ** 31;

export function seededRnd(seed: number): Rnd {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

function shuffled<T>(arr: readonly T[], rnd: Rnd): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function startAttempt(input: {
  assignment: AttemptAssignment;
  content: TrainingCourseContent;
  now: Date;
  rnd?: Rnd;
}): AttemptState {
  const { assignment, content } = input;
  const a = content.assessment;
  if (!a) throw new ValidationAppError("This course has no assessment");
  if (!(OPEN_ASSIGNMENT_STATUSES as readonly string[]).includes(assignment.status)) {
    throw new ValidationAppError("This course is already closed");
  }
  if (assignment.attemptsUsed >= a.attempts) {
    throw new ValidationAppError("No attempts left. Your manager has been asked to help");
  }
  const rnd = input.rnd ?? cryptoRnd;
  const ids = a.questions.map((q) => q.id);
  const order = a.shuffle ? shuffled(ids, rnd) : ids;
  const optOrder = Object.fromEntries(
    a.questions.map((q) => {
      const idx = q.opts.map((_, i) => i);
      return [q.id, a.shuffle ? shuffled(idx, rnd) : idx];
    })
  );
  return {
    assignmentId: assignment.id,
    personId: assignment.personId,
    cid: assignment.cid,
    contentVersion: content.version,
    n: assignment.attemptsUsed + 1,
    order,
    optOrder,
    startedAt: input.now.toISOString(),
    status: "open",
  };
}

/** The paper the browser gets: shuffled, without answers or explanations. */
export function paperFor(
  attempt: Pick<AttemptState, "order" | "optOrder">,
  content: TrainingCourseContent
): Array<{ id: string; q: string; opts: string[] }> {
  const qs = content.assessment?.questions ?? [];
  return attempt.order.flatMap((id) => {
    const q = qs.find((x) => x.id === id);
    if (!q) return [];
    return [{ id, q: q.q, opts: (attempt.optOrder[id] ?? []).map((i) => q.opts[i] ?? "") }];
  });
}

/** One minute of grace on the time limit; a late paper scores 0. */
export function isLate(startedAt: string, timeLimitMin: number, now: Date): boolean {
  if (!timeLimitMin) return false;
  return now.getTime() - new Date(startedAt).getTime() > (timeLimitMin + 1) * 60_000;
}

/** answers: question id → index of the option as shown on the paper. */
export function submitAttempt(
  attempt: AttemptState,
  content: TrainingCourseContent,
  answers: Record<string, number | null | undefined>,
  now: Date
): AttemptResult {
  if (attempt.status !== "open") throw new ValidationAppError("This attempt has already been submitted");
  const a = content.assessment;
  if (!a) throw new ValidationAppError("This course has no assessment");
  const late = isLate(attempt.startedAt, a.timeLimitMin, now);
  const items: AttemptItem[] = attempt.order.map((id) => {
    const q = a.questions.find((x) => x.id === id);
    const shown = answers?.[id];
    const map = attempt.optOrder[id] ?? [];
    const chosen =
      Number.isInteger(shown) && (shown as number) >= 0 && (shown as number) < map.length
        ? map[shown as number]!
        : null;
    return { id, chosen, correct: !!q && chosen === q.a };
  });
  const right = items.filter((i) => i.correct).length;
  const total = items.length;
  const score = late || !total ? 0 : Math.round((right / total) * 100);
  return {
    ...attempt,
    status: "submitted",
    submittedAt: now.toISOString(),
    items,
    right,
    total,
    score,
    passMark: a.passMark,
    passed: score >= a.passMark,
    late,
  };
}

/** What the learner sees. Correct answers only after a pass, or when no attempts are left. */
export function feedbackFor(result: AttemptResult, content: TrainingCourseContent, attemptsLeft: number) {
  const reveal = result.passed || attemptsLeft === 0;
  const qs = content.assessment?.questions ?? [];
  return {
    score: result.score,
    passMark: result.passMark,
    passed: result.passed,
    late: result.late,
    right: result.right,
    total: result.total,
    attemptsLeft,
    review: result.items.map((i) => {
      const q = qs.find((x) => x.id === i.id);
      return {
        id: i.id,
        q: q?.q ?? "",
        correct: i.correct,
        ...(reveal && !i.correct && q ? { answer: q.opts[q.a] ?? "", why: q.why } : {}),
      };
    }),
  };
}

/**
 * Apply a submitted attempt to its assignment. A pass closes it and gives the
 * training record to write; the last failed attempt sets it to needs-support.
 */
export function applyResult(
  assignment: AttemptAssignment,
  result: AttemptResult,
  content: TrainingCourseContent,
  today: string
) {
  const used = assignment.attemptsUsed + 1;
  const max = content.assessment?.attempts ?? 1;
  const best = Math.max(assignment.bestScore ?? 0, result.score);
  const scores = [...(assignment.scores ?? []), result.score];
  if (result.passed) {
    return {
      assignment: { attemptsUsed: used, bestScore: best, lastScore: result.score, scores, status: "passed" as const, completedAt: today },
      record: {
        personId: assignment.personId,
        cid: assignment.cid,
        date: today,
        result: "Pass" as const,
        score: result.score,
        passMark: result.passMark,
        contentVersion: result.contentVersion,
        verifiedBy: "iMS OS (scored assessment)",
        note: `Scored ${result.score}% (pass mark ${result.passMark}%), attempt ${used} of ${max}`,
      },
      needsSupport: false,
    };
  }
  const status = used >= max ? ("needs-support" as const) : ("failed" as const);
  return {
    assignment: { attemptsUsed: used, bestScore: best, lastScore: result.score, scores, status, completedAt: null },
    record: null,
    needsSupport: status === "needs-support",
  };
}

/* ---------------------------------- Assignments --------------------------------- */
// Who needs a course comes from the matrix rules (training-rules.ts), so an
// assignment never disagrees with the matrix: exempt items are never assigned,
// the induction window gives a new-starter due date, Pre-start people count.

export type AssignmentDraft = {
  personId: string;
  cid: string;
  reason: TrainingAssignmentReason;
  due: string;
  kind: "course" | "evidence";
};

export function autoAssignments(input: {
  M: TrainingModel;
  /** Person + course pairs that already have an open assignment. */
  open: ReadonlyArray<{ personId: string; cid: string }>;
  /** Courses with published content (assigned as "course", others as "evidence"). */
  withContent: ReadonlySet<string>;
  missingDueDays: number;
  now: Date;
}): AssignmentDraft[] {
  const { M, now } = input;
  const today = isoDate(now);
  const openKeys = new Set(input.open.map((a) => `${a.personId}:${a.cid}`));
  const inductionDays = M.settings?.inductionDays ?? 14;
  const out: AssignmentDraft[] = [];
  for (const person of activePeople(M)) {
    for (const c of matrixRow(M, person, now)) {
      if (c.req.level !== "mandatory" || c.st === "ok" || c.st === "na") continue;
      const cid = c.req.comp.id;
      if (openKeys.has(`${person.id}:${cid}`)) continue;
      let reason: TrainingAssignmentReason;
      let due: string;
      if (c.st === "soon" || c.st === "over") {
        reason = "renewal";
        due = c.next && c.next > today ? c.next : today;
      } else if (c.st === "grace" && person.start) {
        reason = "new-starter";
        due = isoDate(addDays(person.start, inductionDays));
      } else {
        reason = "role";
        due = isoDate(addDays(now, input.missingDueDays));
      }
      out.push({ personId: person.id, cid, reason, due, kind: input.withContent.has(cid) ? "course" : "evidence" });
      openKeys.add(`${person.id}:${cid}`);
    }
  }
  return out;
}

export function countByReason(list: ReadonlyArray<{ reason: TrainingAssignmentReason }>) {
  const by: Partial<Record<TrainingAssignmentReason, number>> = {};
  for (const a of list) by[a.reason] = (by[a.reason] ?? 0) + 1;
  return by;
}

/* ------------------------- Scores and insights (Phase 3) ------------------------- */

export type ScoreCellAssignment = {
  id: string;
  status: TrainingAssignmentStatus;
  due: string;
  attemptsUsed: number;
  lastScore: number | null;
};

export type ScoreCell = {
  /** Score on the latest valid record (null: no record, or one without a score). */
  score: number | null;
  passMark: number | null;
  /** The open (or needs-support) assignment for this course, if any. */
  assignment: ScoreCellAssignment | null;
};

export type ScoreMatrix = {
  people: Array<{
    personId: string;
    avgScore: number | null;
    scored: number;
    /** Courses this person failed and still has open (failed or needs support). */
    failed: number;
    cells: Record<string, ScoreCell>;
  }>;
  courses: Array<{ cid: string; avgScore: number | null; scored: number }>;
};

const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/**
 * Scores on top of the matrix: the same people and cells as the matrix (our
 * requirements and latest-record rules), each with the score on its record and
 * any open assignment. Averages count only records that carry a score.
 */
export function scoreMatrix(
  M: TrainingModel,
  assignments: readonly TrainingAssignment[],
  now?: Date
): ScoreMatrix {
  const live = new Map<string, TrainingAssignment>();
  for (const a of assignments) {
    if (a.status === "cancelled" || a.status === "passed") continue;
    live.set(`${a.personId}:${a.cid}`, a);
  }
  const byCourse = new Map<string, number[]>();
  const people = activePeople(M).map((p) => {
    const cells: Record<string, ScoreCell> = {};
    const scores: number[] = [];
    let failed = 0;
    for (const c of matrixRow(M, p, now)) {
      const cid = c.req.comp.id;
      const a = live.get(`${p.id}:${cid}`) ?? null;
      const score = c.rec?.score ?? null;
      if (score == null && !a) continue;
      cells[cid] = {
        score,
        passMark: score == null ? null : (c.rec?.passMark ?? null),
        assignment: a
          ? { id: a.id, status: a.status, due: a.due, attemptsUsed: a.attemptsUsed, lastScore: a.lastScore }
          : null,
      };
      if (score != null) {
        scores.push(score);
        byCourse.set(cid, [...(byCourse.get(cid) ?? []), score]);
      }
      if (a && (a.status === "failed" || a.status === "needs-support")) failed += 1;
    }
    return { personId: p.id, avgScore: mean(scores), scored: scores.length, failed, cells };
  });
  const courses = (M.competencies || [])
    .filter((c) => !c.archived)
    .map((c) => {
      const s = byCourse.get(c.id) ?? [];
      return { cid: c.id, avgScore: mean(s), scored: s.length };
    });
  return { people, courses };
}

export type CourseInsights = {
  version: number;
  attempts: number;
  /** People who took a first attempt, and the % of them who passed it. */
  firstAttempts: number;
  firstTimePassRate: number | null;
  avgScore: number | null;
  passed: number;
  mostMissed: Array<{
    id: string;
    q: string;
    seen: number;
    missed: number;
    missRate: number;
    /** The wrong option picked most often (null when only skipped). */
    commonWrong: string | null;
  }>;
};

/**
 * Per course, from submitted attempts on the current version only (questions
 * change between versions). Admin and reader view: never sent to learners.
 */
export function courseInsights(
  attempts: readonly Pick<TrainingAttempt, "n" | "items" | "score" | "passed" | "contentVersion" | "status">[],
  content: TrainingCourseContent
): CourseInsights | null {
  const a = content.assessment;
  if (!a) return null;
  const results = attempts.filter(
    (x) => x.status === "submitted" && x.contentVersion === content.version && x.score != null
  );
  const stat = new Map(
    a.questions.map((q) => [q.id, { seen: 0, missed: 0, wrong: new Map<number, number>() }])
  );
  for (const r of results) {
    for (const i of r.items) {
      const s = stat.get(i.id);
      if (!s) continue;
      s.seen += 1;
      if (!i.correct) {
        s.missed += 1;
        if (i.chosen != null) s.wrong.set(i.chosen, (s.wrong.get(i.chosen) ?? 0) + 1);
      }
    }
  }
  const mostMissed = a.questions
    .map((q) => {
      const s = stat.get(q.id)!;
      const top = [...s.wrong.entries()].sort((x, y) => y[1] - x[1])[0];
      return {
        id: q.id,
        q: q.q,
        seen: s.seen,
        missed: s.missed,
        missRate: s.seen ? Math.round((s.missed / s.seen) * 100) : 0,
        commonWrong: top ? (q.opts[top[0]] ?? null) : null,
      };
    })
    .filter((x) => x.seen > 0 && x.missed > 0)
    .sort((x, y) => y.missRate - x.missRate || y.seen - x.seen)
    .slice(0, 10);
  const first = results.filter((r) => r.n === 1);
  return {
    version: content.version,
    attempts: results.length,
    firstAttempts: first.length,
    firstTimePassRate: first.length ? Math.round((first.filter((r) => r.passed).length / first.length) * 100) : null,
    avgScore: mean(results.map((r) => r.score as number)),
    passed: results.filter((r) => r.passed).length,
    mostMissed,
  };
}

/* ------------------------- Standard library (Phase 4) ------------------------- */

export type LibraryOrgModuleInput = SaveCourseDraftInput["modules"][number];

/**
 * The content to publish for a standard course: the iMS modules and questions
 * locked (a policy document the organisation supplies is not), then the
 * organisation's own section. The pass mark can be raised, never lowered.
 *
 * Adopting: `orgSection` and `passMark` come from the adopt sheet.
 * Updating to a new library version: `keep` is the current published version,
 * whose own section, own questions, title, settings and supplied policy
 * documents carry over onto the new iMS content.
 */
export function libraryContent(
  course: StandardCourse,
  opts: { passMark?: number; orgSection?: LibraryOrgModuleInput[]; keep?: TrainingCourseContent | null } = {}
): ContentBody {
  const keep = opts.keep ?? null;
  const used = new Set<string>();
  const freshId = (prefix: "m" | "q", wanted?: string) => {
    let id = wanted && ID_RE.test(wanted) && !used.has(wanted) ? wanted : newId(prefix);
    while (used.has(id)) id = newId(prefix);
    used.add(id);
    return id;
  };

  const ims: TrainingCourseModule[] = course.modules.map((m) => {
    const kept = m.orgEditable ? keep?.modules.find((x) => x.id === m.id && !x.locked) : undefined;
    if (kept) return { ...kept, id: freshId("m", m.id), org: false, locked: false };
    return {
      id: freshId("m", m.id),
      type: m.type,
      title: m.title,
      body: m.body ?? "",
      url: m.url ?? "",
      fileId: null,
      fileName: "",
      items: [...(m.items ?? [])],
      minutes: m.minutes,
      locked: !m.orgEditable,
      org: false,
    };
  });

  const own: TrainingCourseModule[] = keep
    ? keep.modules.filter((m) => m.org).map((m) => ({ ...m, id: freshId("m", m.id), org: true, locked: false }))
    : (opts.orgSection ?? []).slice(0, COURSE_LIMITS.modules - ims.length).map((m) => ({
        id: freshId("m"),
        type: m.type,
        title: trimText(m.title, 200),
        body: trimText(m.body, 20_000),
        url: trimText(m.url, 2000),
        fileId: typeof m.fileId === "string" && m.fileId.trim() ? m.fileId.trim() : null,
        fileName: trimText(m.fileName, 300),
        items: (m.items ?? []).map((x) => trimText(x, 300)).filter(Boolean).slice(0, 30),
        minutes: Math.max(0, Math.min(COURSE_LIMITS.minutes, Math.round(Number(m.minutes) || 0))),
        locked: false,
        org: true,
      }));

  const a = course.assessment;
  const imsQuestions: TrainingCourseQuestion[] = a.questions.map((x) => ({
    id: freshId("q", x.id),
    q: x.q,
    opts: [...x.opts],
    a: x.a,
    why: x.why,
    locked: true,
  }));
  const ownQuestions: TrainingCourseQuestion[] = (keep?.assessment?.questions ?? [])
    .filter((x) => !x.locked)
    .map((x) => ({ ...x, id: freshId("q", x.id) }));
  const asked = opts.passMark ?? keep?.assessment?.passMark ?? 0;

  return {
    source: "library",
    libraryKey: course.key,
    libraryVersion: String(course.version),
    title: keep?.title || course.title,
    basis: course.basis,
    modules: [...ims, ...own],
    assessment: {
      passMark: Math.min(100, Math.max(a.passMark, Math.round(asked) || 0)),
      attempts: keep?.assessment?.attempts ?? a.attempts,
      shuffle: keep?.assessment?.shuffle ?? a.shuffle,
      timeLimitMin: keep?.assessment?.timeLimitMin ?? a.timeLimitMin,
      questions: [...imsQuestions, ...ownQuestions],
    },
  };
}

export type LibraryCourseStatus = "available" | "adopted" | "update-available" | "has-own-content";

export type LibraryCourseSummary = {
  key: string;
  title: string;
  basis: string;
  standard: string;
  version: number;
  months: number;
  minutes: number;
  modules: number;
  questions: number;
  passMark: number;
  practical: string | null;
  /** Reviewed by a competent person (false only on a preview server). */
  reviewed: boolean;
  review: StandardCourse["review"];
  /** The course column it attaches to (or is adopted on), if there is one. */
  cid: string | null;
  course: string | null;
  status: LibraryCourseStatus;
  adoptedVersion: number | null;
};

/** One line per library course, with where it stands for this organisation. */
export function librarySummaries(
  courses: readonly StandardCourse[],
  competencies: ReadonlyArray<Pick<TrainingCompetency, "id" | "key" | "name" | "archived">>,
  current: readonly TrainingCourseContent[]
): LibraryCourseSummary[] {
  return courses.map((c) => {
    const adopted = current.find((x) => x.status === "published" && x.source === "library" && x.libraryKey === c.key);
    const column = adopted
      ? competencies.find((x) => x.id === adopted.cid)
      : competencies.find((x) => !x.archived && x.key === c.matches);
    const hasOther = !adopted && column ? current.some((x) => x.cid === column.id) : false;
    const adoptedVersion = adopted ? Number(adopted.libraryVersion) || 0 : null;
    return {
      key: c.key,
      title: c.title,
      basis: c.basis,
      standard: c.standard,
      version: c.version,
      months: c.months,
      minutes: c.minutes,
      modules: c.modules.length,
      questions: c.assessment.questions.length,
      passMark: c.assessment.passMark,
      practical: c.practical ?? null,
      reviewed: c.review != null,
      review: c.review,
      cid: column?.id ?? null,
      course: column?.name ?? null,
      status: adopted
        ? (adoptedVersion ?? 0) < c.version
          ? "update-available"
          : "adopted"
        : hasOther
          ? "has-own-content"
          : "available",
      adoptedVersion,
    };
  });
}
