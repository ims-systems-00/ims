/**
 * ALICE's read-only layer over Training Courses (Phase 5): assignments, and a
 * course's results (the hub's Scores and Insights, and its gaps in the ISO 7.2
 * "mandatory assessments passed with a score" check).
 *
 * Same boundary as training-service.ts: the organisation and the `training`
 * read permission. Everything is computed with the training module's own rules
 * (scoreMatrix, courseInsights, assessmentCheck), so ALICE's numbers are the
 * hub's. Nothing here writes: the assignment service's list reconciles open
 * assignments, so the repositories are read directly instead.
 *
 * Never returned: correct answers, the answers anyone chose, or attempt papers.
 * Question text and support notes are organisation-written: fenced as record text.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import { assessmentCheck, findCompetency, todayUtc } from "../../training/lib/training-rules";
import { courseInsights, scoreMatrix } from "../../training/lib/course-rules";
import { createTrainingAssignmentRepository } from "../../training/repositories/training-assignment.repository";
import { createTrainingAttemptRepository } from "../../training/repositories/training-attempt.repository";
import { createTrainingContentRepository } from "../../training/repositories/training-content.repository";
import {
  TRAINING_ASSIGNMENT_REASONS,
  TRAINING_ASSIGNMENT_STATUSES,
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
  type TrainingAssignment,
  type TrainingAssignmentStatus,
  type TrainingCompetency,
  type TrainingPerson,
} from "../../training/types";
import { clampedInt } from "../tools/schemas";
import {
  courseCard,
  courseMatches,
  groupRows,
  loadTrainingReadOnly,
  personCard,
  resolveCourse,
  trainingCourseHref,
  trainingPersonHref,
  TRAINING_TEXT_NOTE,
} from "./training-service";
import { wordsMatch } from "./training-compile";
import { allows, appliedFilters, recordText, type RegisterResult } from "./service";
import { enumList, enumOne, text } from "./schemas";

const DAY = 86_400_000;
const CARD_CAP = 10;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The hub's labels (Assignments tab). */
export const ASSIGNMENT_STATUS_WORDS: Record<TrainingAssignmentStatus, string> = {
  assigned: "Assigned",
  "in-progress": "In progress",
  failed: "Not passed yet",
  passed: "Passed",
  "needs-support": "Needs support",
  cancelled: "Cancelled",
};
const REASON_WORDS: Record<(typeof TRAINING_ASSIGNMENT_REASONS)[number], string> = {
  role: "Role requirement",
  renewal: "Renewal",
  "new-starter": "New starter",
  manual: "Assigned by hand",
  session: "From a session",
};
const GAP_WHY: Record<string, string> = {
  "not-done": "not done",
  expired: "expired",
  "no-score": "no score on record (passed outside the online course)",
  "below-pass-mark": "scored below the pass mark",
};

export const queryTrainingAssignmentsArgsSchema = z.object({
  person: text(120),
  course: text(120),
  /** Default: the open ones (assigned, in progress, not passed yet) plus needs support. */
  status: enumList(TRAINING_ASSIGNMENT_STATUSES),
  overdue: z.boolean().optional(),
  /** Open assignments due within N days (overdue included). */
  dueWithinDays: clampedInt(1, 365).optional(),
  reason: enumList(TRAINING_ASSIGNMENT_REASONS),
  groupBy: enumOne(["course", "status", "person", "reason"] as const),
  sort: enumOne(["due_asc", "person_asc", "score_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});

export const getTrainingCourseResultsArgsSchema = z.object({
  course: text(200),
  id: text(40),
});

export function createAliceTrainingCourses(deps: { authorizer: Authorizer; now?: () => Date }) {
  const assignmentsRepo = createTrainingAssignmentRepository();
  const attemptsRepo = createTrainingAttemptRepository();
  const contentRepo = createTrainingContentRepository();

  const today = (): Date => {
    if (!deps.now) return todayUtc();
    const t = deps.now();
    return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  };
  const forbidden = (): RegisterResult => ({
    status: "forbidden",
    payload: {
      status: "forbidden",
      message: "You do not have access to Training & competency. Do not guess at anyone's training.",
    },
    cards: [],
  });
  const canRead = (identity: SecurityIdentity) => allows(deps.authorizer, identity, "training");

  /** Published content with an assessment, by course id (current version only). */
  async function assessedContent(organizationId: string) {
    const current = await contentRepo.listCurrent(organizationId);
    return new Map(current.filter((c) => c.status === "published" && c.assessment).map((c) => [c.cid, c]));
  }

  // ── query_training_assignments ───────────────────────────────────────────

  async function queryAssignments(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = queryTrainingAssignmentsArgsSchema.parse(raw ?? {});
    if (!(await canRead(identity))) return forbidden();
    const [{ M }, all, assessed] = await Promise.all([
      loadTrainingReadOnly(organizationId),
      assignmentsRepo.list(organizationId),
      assessedContent(organizationId),
    ]);
    const at = today();
    const todayIso = iso(at);
    const isOpen = (a: TrainingAssignment) => (TRAINING_OPEN_ASSIGNMENT_STATUSES as readonly string[]).includes(a.status);
    const until = args.dueWithinDays != null ? iso(new Date(at.getTime() + args.dueWithinDays * DAY)) : null;
    const statuses: readonly TrainingAssignmentStatus[] =
      args.status ?? (args.overdue || until ? TRAINING_OPEN_ASSIGNMENT_STATUSES : [...TRAINING_OPEN_ASSIGNMENT_STATUSES, "needs-support"]);
    const people = new Map(M.people.map((p) => [p.id, p]));
    const rows = all
      .map((a) => ({ a, p: people.get(a.personId), comp: findCompetency(M, a.cid) }))
      .filter((x): x is { a: TrainingAssignment; p: TrainingPerson; comp: TrainingCompetency | undefined } => Boolean(x.p))
      .filter(({ a, p, comp }) => {
        if (!statuses.includes(a.status)) return false;
        if (args.person && !wordsMatch(p.name, args.person)) return false;
        if (args.course && !(comp && courseMatches(comp, args.course))) return false;
        if (args.reason && !args.reason.includes(a.reason)) return false;
        if (args.overdue && !(isOpen(a) && a.due < todayIso)) return false;
        if (until && !(isOpen(a) && a.due <= until)) return false;
        return true;
      });
    const total = rows.length;
    const status = total ? "ok" : "zero_results";
    const counts: Partial<Record<string, number>> = {};
    for (const a of all) counts[ASSIGNMENT_STATUS_WORDS[a.status]] = (counts[ASSIGNMENT_STATUS_WORDS[a.status]] ?? 0) + 1;
    const base = {
      status,
      module: "training_assignments",
      total,
      filters: appliedFilters(args),
      countsByStatus: counts,
      assignmentWords:
        "An assignment is a course someone has been asked to complete by a due date. Online courses (\"course\") are " +
        "taken in iMS OS and a pass writes the training record; \"evidence\" assignments have no published content and " +
        "are closed by a certificate or a session. Not passed yet = failed an attempt with attempts left; Needs support " +
        "= out of attempts, waiting for a manager to give another. Overdue = still open after the due date.",
    };
    if (args.groupBy) {
      const key = (x: (typeof rows)[number]) =>
        args.groupBy === "course"
          ? x.comp?.name ?? "(unknown course)"
          : args.groupBy === "status"
            ? ASSIGNMENT_STATUS_WORDS[x.a.status]
            : args.groupBy === "reason"
              ? REASON_WORDS[x.a.reason]
              : x.p.name;
      const groups = groupRows(rows, key, (x) => (args.groupBy === "person" ? x.comp?.name ?? "?" : x.p.name));
      return { status, payload: { ...base, groupedBy: args.groupBy, groups, note: TRAINING_TEXT_NOTE }, cards: [] };
    }
    const sorted = [...rows].sort((x, y) =>
      args.sort === "person_asc"
        ? x.p.name.localeCompare(y.p.name) || x.a.due.localeCompare(y.a.due)
        : args.sort === "score_asc"
          ? (x.a.bestScore ?? 101) - (y.a.bestScore ?? 101) || x.a.due.localeCompare(y.a.due)
          : x.a.due.localeCompare(y.a.due) || x.p.name.localeCompare(y.p.name)
    );
    const shown = sorted.slice(0, args.limit);
    return {
      status,
      payload: {
        ...base,
        shown: shown.length,
        ...(total > shown.length ? { more: `${total - shown.length} more match; say so, do not list them as all.` } : {}),
        assignments: shown.map(({ a, p, comp }) => {
          const content = assessed.get(a.cid);
          return {
            person: p.name,
            course: comp?.name ?? "(unknown course)",
            status: ASSIGNMENT_STATUS_WORDS[a.status],
            kind: a.kind,
            reason: REASON_WORDS[a.reason],
            due: a.due,
            ...(isOpen(a) && a.due < todayIso ? { overdue: true } : {}),
            ...(a.kind === "course" && content?.assessment
              ? {
                  attempts: `${a.attemptsUsed} of ${content.assessment.attempts} used`,
                  passMark: content.assessment.passMark,
                }
              : {}),
            ...(a.bestScore != null ? { bestScore: a.bestScore } : {}),
            ...(a.completedAt ? { completed: a.completedAt.slice(0, 10) } : {}),
            ...(a.supportNote ? { supportNote: recordText("supportNote", a.supportNote, 300) } : {}),
            href: trainingPersonHref(p.id),
          };
        }),
        note: TRAINING_TEXT_NOTE,
      },
      cards: [...new Map(shown.map((x) => [x.p.id, x.p])).values()].slice(0, CARD_CAP).map((p) => personCard(M, p, at)),
    };
  }

  // ── get_training_course_results ──────────────────────────────────────────

  async function courseResults(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = getTrainingCourseResultsArgsSchema.parse(raw ?? {});
    if (!(await canRead(identity))) return forbidden();
    const [{ M }, assignments, assessed] = await Promise.all([
      loadTrainingReadOnly(organizationId),
      assignmentsRepo.list(organizationId),
      assessedContent(organizationId),
    ]);
    const at = today();
    const scores = scoreMatrix(M, assignments, at);
    const check = assessmentCheck({ ...M, assessed: [...assessed.values()].map((c) => ({ cid: c.cid, passMark: c.assessment!.passMark, version: c.version })) }, at);
    const checkLine =
      check.status === "not-applicable"
        ? "The ISO 7.2 check \"mandatory assessments passed with a score\" does not apply yet: no mandatory course has a published scored assessment."
        : `ISO 7.2 check "mandatory assessments passed with a score": ${check.met} of ${check.need} (${check.status === "pass" ? "Pass" : "Gap"}).`;

    // No course named: the scored courses, as the Insights picker lists them.
    if (!args.course && !args.id) {
      const courses = [...assessed.values()]
        .map((c) => ({ c, comp: findCompetency(M, c.cid) }))
        .filter((x): x is { c: (typeof x)["c"]; comp: TrainingCompetency } => Boolean(x.comp && !x.comp.archived))
        .sort((x, y) => x.comp.name.localeCompare(y.comp.name));
      const status = courses.length ? "ok" : "zero_results";
      return {
        status,
        payload: {
          status,
          module: "training_course_results",
          total: courses.length,
          check: checkLine,
          courses: courses.map(({ c, comp }) => {
            const s = scores.courses.find((x) => x.cid === comp.id);
            return {
              course: comp.name,
              version: c.version,
              questions: c.assessment!.questions.length,
              passMark: c.assessment!.passMark,
              scored: s?.scored ?? 0,
              ...(s?.avgScore != null ? { avgScore: s.avgScore } : {}),
              gapsInCheck: check.gaps.filter((g) => g.cid === comp.id).length,
              href: trainingCourseHref(comp.id),
            };
          }),
          ...(courses.length ? {} : { empty: "No course has a published scored assessment yet." }),
          note: TRAINING_TEXT_NOTE,
        },
        cards: courses.slice(0, CARD_CAP).map(({ comp }) => courseCard(M, comp, at)),
      };
    }

    const found = resolveCourse(M, args.course ?? "", args.id);
    if (!found) {
      return {
        status: "not_found",
        payload: { status: "not_found", message: `No course "${args.course ?? args.id}" in this organisation's training catalogue.` },
        cards: [],
      };
    }
    if ("clarify" in found) {
      return {
        status: "clarify",
        payload: { status: "clarify", message: `Which course do you mean: ${found.clarify.join("; ")}?`, options: found.clarify },
        cards: [],
      };
    }
    const { comp } = found;
    const content = assessed.get(comp.id);
    if (!content?.assessment) {
      return {
        status: "zero_results",
        payload: {
          status: "zero_results",
          module: "training_course_results",
          course: comp.name,
          message: `${comp.name} has no published scored assessment, so there are no scores or insights. It is completed by a certificate, a session or a policy acknowledgement.`,
          check: checkLine,
          href: trainingCourseHref(comp.id),
        },
        cards: [courseCard(M, comp, at)],
      };
    }
    const attempts = await attemptsRepo.listSubmitted(organizationId, comp.id, content.version);
    const insights = courseInsights(attempts, content);
    const s = scores.courses.find((x) => x.cid === comp.id);
    const people = new Map(M.people.map((p) => [p.id, p]));
    const belowPassPeople = scores.people
      .map((row) => ({ row, cell: row.cells[comp.id] }))
      .filter((x) => x.cell && x.cell.score != null && x.cell.score < (x.cell.passMark ?? content.assessment!.passMark))
      .map((x) => people.get(x.row.personId))
      .filter((p): p is TrainingPerson => Boolean(p));
    const belowPass = belowPassPeople.map((p) => p.name);
    const gaps = check.gaps.filter((g) => g.cid === comp.id);
    // Cards for the people the answer may name (check gaps first), so their names and links are known.
    const named = [...new Map([
      ...gaps.slice(0, 25).map((g) => people.get(g.personId)).filter((p): p is TrainingPerson => Boolean(p)),
      ...belowPassPeople.slice(0, 25),
    ].map((p) => [p.id, p])).values()];
    return {
      status: "ok",
      payload: {
        status: "ok",
        module: "training_course_results",
        course: comp.name,
        version: content.version,
        source: content.source === "library" ? "iMS standard library" : "the organisation's own content",
        modules: content.modules.length,
        questions: content.assessment.questions.length,
        passMark: content.assessment.passMark,
        attemptsAllowed: content.assessment.attempts,
        scores: { scored: s?.scored ?? 0, ...(s?.avgScore != null ? { avgScore: s.avgScore } : {}) },
        ...(belowPass.length ? { latestScoreBelowPassMark: belowPass.slice(0, 25) } : {}),
        insights: insights
          ? {
              attempts: insights.attempts,
              firstAttempts: insights.firstAttempts,
              ...(insights.firstTimePassRate != null ? { firstTimePassRate: insights.firstTimePassRate } : {}),
              ...(insights.avgScore != null ? { avgScore: insights.avgScore } : {}),
              passed: insights.passed,
              mostMissed: insights.mostMissed.slice(0, 5).map((q) => ({
                question: recordText("question", q.q, 300),
                missed: `${q.missed} of ${q.seen}`,
                ...(q.commonWrong ? { commonWrongAnswer: recordText("option", q.commonWrong, 200) } : {}),
              })),
            }
          : null,
        insightsWords:
          "Insights count submitted attempts on the current version only. First-time pass rate is the share of people " +
          "whose first attempt passed. These are the hub's own figures (Insights tab): use them as given.",
        check: checkLine,
        checkGaps: gaps.slice(0, 25).map((g) => ({
          person: g.person,
          why: GAP_WHY[g.why] ?? g.why,
          ...(g.score != null ? { score: g.score } : {}),
          href: trainingPersonHref(g.personId),
        })),
        href: trainingCourseHref(comp.id),
        note: TRAINING_TEXT_NOTE,
      },
      cards: [courseCard(M, comp, at), ...named.slice(0, CARD_CAP).map((p) => personCard(M, p, at))],
    };
  }

  return { queryAssignments, courseResults };
}
