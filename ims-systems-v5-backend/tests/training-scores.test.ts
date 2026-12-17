/**
 * Training Courses, Phase 3: the "passed with a score" check (and its
 * readiness line), the score matrix, course insights and the 7.2 clause
 * detail. Fixtures are built here.
 */
import { describe, expect, it } from "vitest";
import { courseInsights, scoreMatrix } from "../src/modules/training/lib/course-rules";
import { assessmentCheck, DEFAULT_SETTINGS, readiness } from "../src/modules/training/lib/training-rules";
import { trainingSnapshotFromModel } from "../src/modules/live-compliance/adapters/collectors";
import type {
  TrainingAssignment,
  TrainingCompetency,
  TrainingCourseContent,
  TrainingModel,
  TrainingPerson,
  TrainingRecord,
} from "../src/modules/training/types";

const NOW = new Date("2026-12-15T09:00:00Z");

function comp(id: string, months = 12): TrainingCompetency {
  return {
    id, organizationId: "o", key: id, name: id.toUpperCase(), months, evidence: "Assessment",
    basis: "", covers: [], quiz: [], description: "", provider: "", archived: false, custom: true,
    createdAt: "", updatedAt: "",
  };
}

function person(id: string, over: Partial<TrainingPerson> = {}): TrainingPerson {
  return {
    id, organizationId: "o", name: id, roles: ["op"], site: "S", manager: "", start: "2024-01-01",
    email: "", status: "Active", end: "", extra: [], exempt: [], external: false, company: "",
    userId: null, hist: [{ t: "x", by: "x", what: "x" }], createdAt: "", updatedAt: "", ...over,
  };
}

function rec(personId: string, cid: string, date: string, score?: number, passMark?: number): TrainingRecord {
  return {
    id: `${personId}-${cid}-${date}`, organizationId: "o", personId, cid, date, result: "Pass", provider: "",
    ref: "r", fileId: null, verifiedBy: "x", verifiedById: null, verifiedAt: null, enteredById: null,
    acknowledged: false, note: "", toVerify: false, t: "", createdAt: "", updatedAt: "",
    ...(score != null ? { score } : {}),
    ...(passMark != null ? { passMark } : {}),
  };
}

function model(people: TrainingPerson[], records: TrainingRecord[] = [], assessed?: TrainingModel["assessed"]): TrainingModel {
  return {
    org: "o",
    settings: { ...DEFAULT_SETTINGS, leadDays: 60, inductionDays: 14 },
    competencies: [comp("fire"), comp("gdpr"), comp("forklift", 36)],
    roles: [
      { id: "op", organizationId: "o", key: "op", name: "Operator", mandatory: ["fire", "gdpr"], desirable: ["forklift"], description: "", createdAt: "", updatedAt: "" },
    ],
    people,
    records,
    sessions: [],
    ...(assessed ? { assessed } : {}),
  };
}

const FIRE = [{ cid: "fire", passMark: 80, version: 2 }];

describe("assessmentCheck", () => {
  it("does not apply without a scored course, and readiness keeps its 10 checks", () => {
    const M = model([person("ann")], [rec("ann", "fire", "2026-06-01")]);
    expect(assessmentCheck(M, NOW)).toMatchObject({ need: 0, value: null, status: "not-applicable", gaps: [] });
    const checks = readiness(M, NOW);
    expect(checks).toHaveLength(10);
    expect(checks.some((c) => c.id === "assessments")).toBe(false);
  });

  it("gives each gap its reason; only the scored course counts", () => {
    const M = model(
      [person("ann"), person("bob"), person("cat"), person("dan"), person("eve")],
      [
        rec("ann", "fire", "2026-06-01", 90, 80), // met
        rec("bob", "fire", "2026-06-01"), // in date, no score (certificate)
        rec("cat", "fire", "2026-06-01", 60, 70), // below the pass mark it was taken against
        rec("dan", "fire", "2025-06-01", 95, 80), // expired
        // eve: not done
      ],
      FIRE
    );
    const r = assessmentCheck(M, NOW);
    expect(r.need).toBe(5);
    expect(r.met).toBe(1);
    expect(r.value).toBe(20);
    expect(r.status).toBe("fail");
    expect(r.gaps.map((g) => [g.person, g.why])).toEqual([
      ["dan", "expired"],
      ["eve", "not-done"],
      ["cat", "below-pass-mark"],
      ["bob", "no-score"],
    ]);
    expect(r.gaps.find((g) => g.person === "cat")).toMatchObject({ score: 60, passMark: 70 });
  });

  it("leaves out exemptions, leavers, desirable courses and new starters still in their induction window", () => {
    const M = model(
      [
        person("ex", { exempt: [{ cid: "fire", reason: "office", by: "x", date: "2026-01-01" }] }),
        person("gone", { status: "Leaver", end: "2026-01-01" }),
        person("new", { start: "2026-12-10" }),
      ],
      [],
      [...FIRE, { cid: "forklift", passMark: 70, version: 1 }]
    );
    expect(assessmentCheck(M, NOW)).toMatchObject({ need: 0, gaps: [] });
  });

  it("adds the readiness line only when a mandatory course has a scored assessment", () => {
    const passing = model([person("ann")], [rec("ann", "fire", "2026-06-01", 90, 80), rec("ann", "gdpr", "2026-06-01")], FIRE);
    const line = readiness(passing, NOW).find((c) => c.id === "assessments");
    expect(line).toMatchObject({ ok: true, text: "Mandatory assessments passed with a score", basis: expect.stringContaining("1 of 1") });
    const failing = model([person("ann")], [rec("ann", "fire", "2026-06-01")], FIRE);
    expect(readiness(failing, NOW).find((c) => c.id === "assessments")?.ok).toBe(false);
  });
});

function assignment(personId: string, cid: string, status: TrainingAssignment["status"]): TrainingAssignment {
  return {
    id: `${personId}-${cid}`, organizationId: "o", personId, cid, reason: "role", sessionId: null, status,
    due: "2027-01-01", kind: "course", attemptsUsed: 1, bestScore: 50, lastScore: 50, scores: [50],
    completedAt: null, recordId: null, assignedBy: "x", assignedById: null, supportNote: "", createdAt: "", updatedAt: "",
  };
}

describe("scoreMatrix", () => {
  it("shows scores from the latest record, open assignments, and averages over scored records only", () => {
    const M = model(
      [person("ann"), person("bob")],
      [
        rec("ann", "fire", "2025-01-01", 60, 80),
        rec("ann", "fire", "2026-06-01", 90, 80),
        rec("ann", "gdpr", "2026-06-01", 70, 70),
        rec("bob", "fire", "2026-06-01"),
      ],
      FIRE
    );
    const out = scoreMatrix(M, [assignment("bob", "gdpr", "needs-support"), assignment("ann", "gdpr", "passed")], NOW);
    const ann = out.people.find((p) => p.personId === "ann")!;
    expect(ann.cells.fire).toMatchObject({ score: 90, passMark: 80, assignment: null });
    expect(ann.avgScore).toBe(80);
    const bob = out.people.find((p) => p.personId === "bob")!;
    expect(bob.cells.fire).toBeUndefined(); // a record without a score and no assignment: nothing to show
    expect(bob.cells.gdpr).toMatchObject({ score: null, assignment: { status: "needs-support" } });
    expect(bob.failed).toBe(1);
    expect(bob.avgScore).toBeNull();
    expect(out.courses.find((c) => c.cid === "fire")).toEqual({ cid: "fire", avgScore: 90, scored: 1 });
  });
});

describe("courseInsights", () => {
  const content = {
    version: 2,
    assessment: {
      passMark: 80, attempts: 3, shuffle: false, timeLimitMin: 0,
      questions: [
        { id: "q1", q: "One?", opts: ["a", "b", "c"], a: 0, why: "", locked: false },
        { id: "q2", q: "Two?", opts: ["x", "y"], a: 1, why: "", locked: false },
      ],
    },
  } as unknown as TrainingCourseContent;
  const att = (n: number, score: number, passed: boolean, items: Array<[string, number | null, boolean]>, contentVersion = 2) => ({
    n, score, passed, contentVersion, status: "submitted" as const,
    items: items.map(([id, chosen, correct]) => ({ id, chosen, correct })),
  });

  it("counts the current version only, with first-time pass rate and the common wrong answer", () => {
    const out = courseInsights(
      [
        att(1, 100, true, [["q1", 0, true], ["q2", 1, true]]),
        att(1, 50, false, [["q1", 2, false], ["q2", 1, true]]),
        att(2, 50, false, [["q1", 2, false], ["q2", 1, true]]),
        att(1, 0, false, [["q1", 1, false], ["q2", 0, false]], 1), // old version: ignored
      ],
      content
    )!;
    expect(out).toMatchObject({ version: 2, attempts: 3, firstAttempts: 2, firstTimePassRate: 50, avgScore: 67, passed: 1 });
    expect(out.mostMissed).toEqual([{ id: "q1", q: "One?", seen: 3, missed: 2, missRate: 67, commonWrong: "c" }]);
  });

  it("is null for a course without an assessment", () => {
    expect(courseInsights([], { version: 1, assessment: null } as unknown as TrainingCourseContent)).toBeNull();
  });
});

describe("Live Compliance snapshot", () => {
  it("adds the assessment figures only when a scored course applies", () => {
    const today = "2026-12-15";
    const without = trainingSnapshotFromModel(model([person("ann")], [rec("ann", "fire", "2026-06-01")]), today);
    expect(without.assessments).toBeUndefined();
    const withCourse = trainingSnapshotFromModel(
      model([person("ann"), person("bob")], [rec("ann", "fire", "2026-06-01"), rec("bob", "fire", "2026-06-01", 85, 80)], FIRE),
      today
    );
    expect(withCourse.assessments).toEqual({
      need: 2,
      met: 1,
      value: 50,
      unscored: 1,
      examples: [{ personName: "ann", competencyName: "FIRE", why: "no-score" }],
    });
  });
});
