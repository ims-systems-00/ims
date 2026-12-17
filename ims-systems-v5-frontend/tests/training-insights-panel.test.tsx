import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TrainingAssessmentCheck, TrainingCourseInsights } from "@/modules/training/types";

let summaries: unknown[] = [];
let check: TrainingAssessmentCheck = { need: 0, met: 0, value: null, status: "not-applicable", gaps: [] };
let insights: TrainingCourseInsights | undefined;

vi.mock("@/modules/training/hooks/use-training", () => ({
  useCourseSummariesQuery: () => ({ data: summaries, isLoading: false }),
  useCompetenciesQuery: () => ({ data: [{ id: "c1", name: "Ladder safety" }, { id: "c2", name: "Site rules" }], isLoading: false }),
  useAssessmentCheckQuery: () => ({ data: check, isLoading: false }),
  useCourseInsightsQuery: (cid: string | null) => ({ data: cid ? insights : undefined, isLoading: false }),
}));

const { TrainingInsightsPanel } = await import("@/modules/training/components/training-insights-panel");

afterEach(() => {
  cleanup();
  summaries = [];
  check = { need: 0, met: 0, value: null, status: "not-applicable", gaps: [] };
  insights = undefined;
});

describe("Training insights", () => {
  it("starts empty: no scored course, and the 7.2 check does not apply yet", () => {
    // A published course without questions is not a scored course.
    summaries = [{ cid: "c2", published: { questions: 0 }, hasDraft: false }];
    render(<TrainingInsightsPanel onOpenPerson={() => undefined} />);
    expect(screen.getByText("No scored courses yet")).toBeTruthy();
    expect(screen.getByText(/applies once a course that is mandatory/)).toBeTruthy();
  });

  it("shows a course's results and the check's gaps with their reasons", () => {
    summaries = [{ cid: "c1", published: { questions: 3 }, hasDraft: false }];
    insights = {
      cid: "c1",
      course: "Ladder safety",
      passMark: 80,
      insights: {
        version: 2, attempts: 3, firstAttempts: 2, firstTimePassRate: 50, avgScore: 67, passed: 1,
        mostMissed: [{ id: "q1", q: "Check the ladder when?", seen: 3, missed: 2, missRate: 67, commonWrong: "Monthly" }],
      },
    };
    check = {
      need: 2, met: 1, value: 50, status: "fail",
      gaps: [{ personId: "p2", person: "Jo Bloggs", cid: "c1", course: "Ladder safety", why: "no-score", score: null, passMark: 80 }],
    };
    const onOpenPerson = vi.fn();
    render(<TrainingInsightsPanel onOpenPerson={onOpenPerson} />);
    expect(screen.getByText("50%")).toBeTruthy(); // first-time pass rate
    expect(screen.getByText("Check the ladder when?")).toBeTruthy();
    expect(screen.getByText("Monthly")).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByText("No score on record")).toBeTruthy();
    fireEvent.click(screen.getByText("Jo Bloggs"));
    expect(onOpenPerson).toHaveBeenCalledWith("p2");
  });
});
