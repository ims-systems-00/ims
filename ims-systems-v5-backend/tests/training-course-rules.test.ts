/**
 * Training Courses: content and scoring rules (lib/course-rules.ts).
 * Fixtures are built here; nothing comes from the handover's sample data.
 */
import { describe, expect, it } from "vitest";
import {
  applyResult,
  courseSummaries,
  feedbackFor,
  isLate,
  learnerView,
  nextVersion,
  normalizeDraft,
  paperFor,
  seededRnd,
  startAttempt,
  submitAttempt,
  validateContent,
  type AttemptAssignment,
} from "../src/modules/training/lib/course-rules";
import type {
  SaveCourseDraftInput,
  TrainingCourseContent,
} from "../src/modules/training/types";

const NOW = new Date("2026-12-15T10:00:00Z");

function draftInput(over: Partial<SaveCourseDraftInput> = {}): SaveCourseDraftInput {
  return {
    title: "Ladder safety",
    basis: "WAHR 2005",
    modules: [
      { id: "m1", type: "slides", title: "Before you climb", body: "Check the feet and the stiles.", minutes: 5 },
      { id: "m2", type: "link", title: "HSE guidance", url: "https://www.hse.gov.uk/work-at-height/", minutes: 3 },
    ],
    assessment: {
      passMark: 80,
      attempts: 2,
      shuffle: true,
      timeLimitMin: 0,
      questions: [
        { id: "q1", q: "How many points of contact?", opts: ["One", "Three", "Five"], a: 1, why: "Three points of contact." },
        { id: "q2", q: "Check the ladder when?", opts: ["Monthly", "Before each use"], a: 1, why: "" },
        { id: "q3", q: "Damaged rung?", opts: ["Use it carefully", "Take it out of use"], a: 1, why: "" },
        { id: "q4", q: "Over-reach?", opts: ["Never", "If quick"], a: 0, why: "" },
        { id: "q5", q: "Ladder angle?", opts: ["1 in 4", "1 in 10"], a: 0, why: "" },
      ],
    },
    ...over,
  };
}

function published(over: Partial<TrainingCourseContent> = {}): TrainingCourseContent {
  const body = normalizeDraft(draftInput(), { published: null, fallbackTitle: "Ladder safety" });
  return {
    id: "c1",
    organizationId: "o1",
    cid: "k1",
    status: "published",
    version: 1,
    publishedBy: "A",
    publishedById: "u1",
    publishedAt: NOW.toISOString(),
    updatedBy: "A",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...body,
    ...over,
  };
}

function assignment(over: Partial<AttemptAssignment> = {}): AttemptAssignment {
  return { id: "as1", personId: "p1", cid: "k1", status: "assigned", attemptsUsed: 0, ...over };
}

describe("normalizeDraft", () => {
  it("keeps valid ids, makes ids for new or duplicate items, never trusts locked/org from the browser", () => {
    const body = normalizeDraft(
      draftInput({
        modules: [
          { id: "m1", type: "slides", title: "A", body: "x" },
          { id: "m1", type: "slides", title: "B", body: "y" },
          { type: "checklist", title: "C", items: [" one ", "", "two"] },
          { id: "bad id!", type: "document", title: "D", body: "z", locked: true } as never,
        ],
      }),
      { published: null, fallbackTitle: "Fallback" }
    );
    const ids = body.modules.map((m) => m.id);
    expect(ids[0]).toBe("m1");
    expect(new Set(ids).size).toBe(4);
    expect(body.modules[2]!.items).toEqual(["one", "two"]);
    expect(body.modules.every((m) => !m.locked && !m.org)).toBe(true);
    expect(body.source).toBe("org");
  });

  it("uses the course name when no title is given", () => {
    const body = normalizeDraft(draftInput({ title: "  " }), { published: null, fallbackTitle: "Ladder safety" });
    expect(body.title).toBe("Ladder safety");
  });

  describe("on iMS library content", () => {
    const lib = () => {
      const p = published({ source: "library", libraryKey: "std-x", libraryVersion: "2026.12" });
      p.modules[0]!.locked = true;
      p.assessment!.questions[0]!.locked = true;
      return p;
    };

    it("refuses removing a locked module", () => {
      const input = draftInput();
      input.modules = input.modules.filter((m) => m.id !== "m1");
      expect(() => normalizeDraft(input, { published: lib(), fallbackTitle: "x" })).toThrow(/can't be removed/);
    });

    it("refuses changing a locked module or question", () => {
      const a = draftInput();
      a.modules[0]!.body = "Changed";
      expect(() => normalizeDraft(a, { published: lib(), fallbackTitle: "x" })).toThrow(/can't be changed/);
      const b = draftInput();
      b.assessment!.questions[0]!.a = 0;
      expect(() => normalizeDraft(b, { published: lib(), fallbackTitle: "x" })).toThrow(/questions can't be changed/);
    });

    it("refuses lowering the pass mark, allows raising it, and marks new items as the org's own", () => {
      const low = draftInput();
      low.assessment!.passMark = 70;
      expect(() => normalizeDraft(low, { published: lib(), fallbackTitle: "x" })).toThrow(/raised, not lowered/);
      const ok = draftInput();
      ok.assessment!.passMark = 90;
      ok.modules.push({ type: "toolbox-talk", title: "Our site rules", body: "Sign the ladder register." });
      const body = normalizeDraft(ok, { published: lib(), fallbackTitle: "x" });
      expect(body.assessment!.passMark).toBe(90);
      expect(body.modules[0]!.locked).toBe(true);
      expect(body.modules.at(-1)!.org).toBe(true);
      expect(body.modules.at(-1)!.locked).toBe(false);
      expect(body.source).toBe("library");
    });
  });
});

describe("validateContent", () => {
  const body = (over: Partial<SaveCourseDraftInput> = {}) =>
    normalizeDraft(draftInput(over), { published: null, fallbackTitle: "x" });

  it("passes a complete course", () => {
    expect(validateContent(body())).toEqual([]);
  });

  it("a course without an assessment is allowed", () => {
    expect(validateContent(body({ assessment: null }))).toEqual([]);
  });

  it("says what is missing, in words", () => {
    const errors = validateContent(
      body({
        modules: [
          { type: "link", title: "Guide", url: "http://insecure.example" },
          { type: "checklist", title: "" },
          { type: "video", title: "Clip" },
        ],
        assessment: {
          passMark: 80,
          attempts: 3,
          shuffle: true,
          timeLimitMin: 0,
          questions: [
            { q: "", opts: ["A", "A"], a: -1 },
            { q: "One option", opts: ["Only"], a: 0 },
          ],
        },
      })
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/https/),
        "Module 2 needs a title.",
        expect.stringMatching(/checklist item/),
        expect.stringMatching(/video link or file/),
        expect.stringMatching(/at least 3 questions/),
        "Question 1 needs its question text.",
        "Question 1 has the same option twice.",
        "Question 1 has no correct answer chosen.",
        "Question 2 needs at least two options.",
      ])
    );
  });

  it("needs at least one module", () => {
    expect(validateContent(body({ modules: [] }))).toContain("Add at least one module.");
  });
});

describe("versions and summaries", () => {
  it("next version is one more than the newest", () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([{ version: 1 }, { version: 3 }])).toBe(4);
  });

  it("summarises the newest published version and whether a draft waits", () => {
    const v1 = published({ id: "a", version: 1 });
    const v2 = published({ id: "b", version: 2 });
    const draft = published({ id: "d", status: "draft", version: 0 });
    const [row] = courseSummaries([v1, draft, v2]);
    expect(row).toMatchObject({ cid: "k1", hasDraft: true, published: { id: "b", version: 2, questions: 5, passMark: 80, minutes: 8 } });
  });
});

describe("learner view", () => {
  it("never carries questions, answers or explanations", () => {
    const view = learnerView(published());
    const json = JSON.stringify(view);
    expect(view.assessment).toEqual({ passMark: 80, attempts: 2, timeLimitMin: 0, count: 5 });
    expect(json).not.toContain("Three points of contact");
    expect(json).not.toContain("How many points of contact");
    expect(json).not.toContain("publishedById");
  });
});

describe("attempts", () => {
  it("the paper is shuffled, has no answers, and maps shown options back to the originals", () => {
    const content = published();
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(7) });
    expect(at.n).toBe(1);
    expect(at.contentVersion).toBe(1);
    const paper = paperFor(at, content);
    expect(paper).toHaveLength(5);
    expect(JSON.stringify(paper)).not.toMatch(/"a":|"why":/);
    // Answer every question correctly by finding the right option on the paper.
    const answers = Object.fromEntries(
      paper.map((p) => {
        const q = content.assessment!.questions.find((x) => x.id === p.id)!;
        return [p.id, p.opts.indexOf(q.opts[q.a]!)];
      })
    );
    const result = submitAttempt(at, content, answers, NOW);
    expect(result).toMatchObject({ score: 100, passed: true, right: 5, total: 5, late: false });
  });

  it("does not shuffle when shuffle is off", () => {
    const content = published();
    content.assessment!.shuffle = false;
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(3) });
    expect(at.order).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    expect(at.optOrder.q1).toEqual([0, 1, 2]);
  });

  it("unanswered and out-of-range answers are wrong", () => {
    const content = published();
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(1) });
    const result = submitAttempt(at, content, { q1: 99, q2: -1 }, NOW);
    expect(result.items.find((i) => i.id === "q1")).toMatchObject({ chosen: null, correct: false });
    expect(result.score).toBe(0);
  });

  it("a late paper scores 0, with one minute of grace", () => {
    expect(isLate("2026-12-15T10:00:00Z", 10, new Date("2026-12-15T10:10:59Z"))).toBe(false);
    expect(isLate("2026-12-15T10:00:00Z", 10, new Date("2026-12-15T10:11:01Z"))).toBe(true);
    expect(isLate("2026-12-15T10:00:00Z", 0, new Date("2027-01-01T00:00:00Z"))).toBe(false);
  });

  it("refuses a second submit, a closed assignment, and no attempts left", () => {
    const content = published();
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(1) });
    const done = submitAttempt(at, content, {}, NOW);
    expect(() => submitAttempt(done as never, content, {}, NOW)).toThrow(/already been submitted/);
    expect(() => startAttempt({ assignment: assignment({ status: "passed" }), content, now: NOW })).toThrow(/closed/);
    expect(() => startAttempt({ assignment: assignment({ attemptsUsed: 2 }), content, now: NOW })).toThrow(/No attempts left/);
  });

  it("answers are revealed only after a pass or the last attempt", () => {
    const content = published();
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(1) });
    const failed = submitAttempt(at, content, {}, NOW);
    expect(feedbackFor(failed, content, 1).review.some((r) => "answer" in r)).toBe(false);
    const last = feedbackFor(failed, content, 0);
    expect(last.review.find((r) => r.id === "q1")).toMatchObject({ answer: "Three", why: "Three points of contact." });
  });

  it("a pass closes the assignment and gives a scored record; the last fail needs support", () => {
    const content = published();
    const at = startAttempt({ assignment: assignment(), content, now: NOW, rnd: seededRnd(1) });
    const pass = { ...submitAttempt(at, content, {}, NOW), score: 100, passed: true };
    const ok = applyResult(assignment(), pass, content, "2026-12-15");
    expect(ok.assignment.status).toBe("passed");
    expect(ok.record).toMatchObject({ result: "Pass", score: 100, passMark: 80, contentVersion: 1, verifiedBy: "iMS OS (scored assessment)" });

    const fail = submitAttempt(at, content, {}, NOW);
    const first = applyResult(assignment(), fail, content, "2026-12-15");
    expect(first).toMatchObject({ record: null, needsSupport: false, assignment: { status: "failed", attemptsUsed: 1 } });
    const second = applyResult(assignment({ attemptsUsed: 1, scores: [0] }), fail, content, "2026-12-15");
    expect(second).toMatchObject({ needsSupport: true, assignment: { status: "needs-support", attemptsUsed: 2, scores: [0, 0] } });
  });
});
