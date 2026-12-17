/**
 * Training Courses, Phase 4: the iMS standard library. Content checks run on
 * the real library; behaviour tests build their own courses.
 */
import { describe, expect, it } from "vitest";
import {
  libraryContent,
  librarySummaries,
  normalizeDraft,
  validateContent,
} from "../src/modules/training/lib/course-rules";
import { DEFAULT_COMPETENCIES } from "../src/modules/training/lib/training-rules";
import {
  STANDARD_COURSES,
  availableCourses,
  type StandardCourse,
} from "../src/modules/training/lib/standard-courses";
import type { TrainingCourseContent } from "../src/modules/training/types";

function course(over: Partial<StandardCourse> = {}): StandardCourse {
  return {
    key: "std-test",
    matches: "fire",
    title: "Test course",
    version: 1,
    months: 12,
    basis: "Basis",
    standard: "Std",
    minutes: 10,
    modules: [
      { id: "m1", type: "slides", title: "Locked text", minutes: 5, body: "Text" },
      { id: "m2", type: "document", title: "Your policy", minutes: 3, body: "Attach yours", orgEditable: true },
    ],
    assessment: {
      passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0,
      questions: [
        { id: "q1", q: "One?", opts: ["a", "b"], a: 0, why: "w" },
        { id: "q2", q: "Two?", opts: ["a", "b"], a: 1, why: "w" },
        { id: "q3", q: "Three?", opts: ["a", "b"], a: 0, why: "w" },
      ],
    },
    review: null,
    ...over,
  };
}

function published(body: ReturnType<typeof libraryContent>, version = 1): TrainingCourseContent {
  return {
    ...body, id: `k${version}`, organizationId: "o", cid: "c1", status: "published", version,
    publishedBy: "x", publishedAt: "", createdAt: "", updatedAt: "",
  } as TrainingCourseContent;
}

describe("the iMS standard library content", () => {
  it("every course is valid once adopted, with unique keys and module/question ids", () => {
    expect(new Set(STANDARD_COURSES.map((c) => c.key)).size).toBe(STANDARD_COURSES.length);
    for (const c of STANDARD_COURSES) {
      expect(validateContent(libraryContent(c)), c.key).toEqual([]);
      expect(new Set(c.modules.map((m) => m.id)).size, c.key).toBe(c.modules.length);
      expect(new Set(c.assessment.questions.map((q) => q.id)).size, c.key).toBe(c.assessment.questions.length);
      for (const m of c.modules) if (m.url) expect(m.url, c.key).toMatch(/^https:\/\//);
    }
  });

  it("every course attaches to a course in the default catalogue", () => {
    const keys = new Set(DEFAULT_COMPETENCIES.map((c) => c.key));
    for (const c of STANDARD_COURSES) expect(keys.has(c.matches), c.matches).toBe(true);
  });

  it("nothing is offered until a competent person has reviewed it (decision 1)", () => {
    expect(STANDARD_COURSES.every((c) => c.review === null)).toBe(true);
    expect(availableCourses(STANDARD_COURSES)).toEqual([]);
    expect(availableCourses(STANDARD_COURSES, { preview: true })).toHaveLength(STANDARD_COURSES.length);
    const reviewed = course({ review: { reviewedBy: "A Person", role: "CMIOSH", reviewedOn: "2027-01-10" } });
    expect(availableCourses([course(), reviewed]).map((c) => c.review?.reviewedBy)).toEqual(["A Person"]);
  });
});

describe("libraryContent", () => {
  it("locks the iMS modules and questions, leaves the policy document open, and adds the organisation's section", () => {
    const body = libraryContent(course(), {
      passMark: 90,
      orgSection: [{ type: "toolbox-talk", title: "Our site rules", body: "Sign in at reception." }],
    });
    expect(body).toMatchObject({ source: "library", libraryKey: "std-test", libraryVersion: "1" });
    expect(body.modules.map((m) => [m.title, m.locked, m.org])).toEqual([
      ["Locked text", true, false],
      ["Your policy", false, false],
      ["Our site rules", false, true],
    ]);
    expect(body.assessment!.questions.every((q) => q.locked)).toBe(true);
    expect(body.assessment!.passMark).toBe(90);
    // Asking for a lower pass mark keeps the standard one.
    expect(libraryContent(course(), { passMark: 50 }).assessment!.passMark).toBe(80);
  });

  it("after adopting, drafts can't change or remove iMS content or lower the pass mark", () => {
    const pub = published(libraryContent(course()));
    const asInput = {
      title: pub.title,
      modules: pub.modules.map((m) => ({ ...m })),
      assessment: { ...pub.assessment!, questions: pub.assessment!.questions.map((q) => ({ ...q })) },
    };
    const ctx = { published: pub, fallbackTitle: "x" };
    expect(() => normalizeDraft({ ...asInput, modules: asInput.modules.slice(1) }, ctx)).toThrow(/can't be removed/);
    expect(() =>
      normalizeDraft({ ...asInput, modules: [{ ...asInput.modules[0]!, body: "Changed" }, asInput.modules[1]!] }, ctx)
    ).toThrow(/can't be changed/);
    expect(() => normalizeDraft({ ...asInput, assessment: { ...asInput.assessment, passMark: 70 } }, ctx)).toThrow(/raised, not lowered/);
    // The policy document is the organisation's to replace.
    const ok = normalizeDraft(
      { ...asInput, modules: [asInput.modules[0]!, { ...asInput.modules[1]!, body: "", fileId: "file-1", fileName: "policy.pdf" }] },
      ctx
    );
    expect(ok.modules[1]).toMatchObject({ fileId: "file-1", locked: false });
  });

  it("a library update brings new iMS content and keeps the organisation's section, questions, policy file and pass mark", () => {
    const v1 = libraryContent(course(), { passMark: 85, orgSection: [{ type: "slides", title: "Ours", body: "Local" }] });
    const pub = published({
      ...v1,
      modules: v1.modules.map((m) => (m.id === "m2" ? { ...m, body: "", fileId: "policy-file", fileName: "policy.pdf" } : m)),
      assessment: {
        ...v1.assessment!,
        questions: [...v1.assessment!.questions, { id: "q-own", q: "Ours?", opts: ["x", "y"], a: 0, why: "", locked: false }],
      },
    });
    const v2 = course({
      version: 2,
      modules: [...course().modules, { id: "m3", type: "slides", title: "New in v2", minutes: 2, body: "More" }],
    });
    const next = libraryContent(v2, { keep: pub });
    expect(next.libraryVersion).toBe("2");
    expect(next.modules.map((m) => m.title)).toEqual(["Locked text", "Your policy", "New in v2", "Ours"]);
    expect(next.modules.find((m) => m.title === "Your policy")).toMatchObject({ fileId: "policy-file", locked: false });
    expect(next.assessment!.questions.map((q) => q.id)).toEqual(["q1", "q2", "q3", "q-own"]);
    expect(next.assessment!.passMark).toBe(85);
  });
});

describe("librarySummaries", () => {
  const comps = [
    { id: "c1", key: "fire", name: "Fire safety", archived: false },
    { id: "c2", key: "gdpr", name: "GDPR", archived: false },
  ];
  it("shows each course as available, adopted, update available or already covered by the organisation's own content", () => {
    const fire = course();
    const gdpr = course({ key: "std-gdpr", matches: "gdpr" });
    const coshh = course({ key: "std-coshh", matches: "coshh" });
    const adopted = { ...published(libraryContent(fire)), cid: "c1" };
    const own = { ...published(libraryContent(gdpr)), cid: "c2", source: "org" as const, libraryKey: null };
    expect(librarySummaries([fire, gdpr, coshh], comps, [adopted, own]).map((s) => [s.key, s.status, s.cid])).toEqual([
      ["std-test", "adopted", "c1"],
      ["std-gdpr", "has-own-content", "c2"],
      ["std-coshh", "available", null],
    ]);
    const newer = course({ version: 2 });
    expect(librarySummaries([newer], comps, [adopted])[0]).toMatchObject({ status: "update-available", adoptedVersion: 1 });
  });
});
