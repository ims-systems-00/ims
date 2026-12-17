import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { outcomePoints, specOf } from "@/shared/lib/actions/registry";
import type { MyTrainingAssignment, TrainingCourseModule } from "@/modules/training/types";

const startAttempt = vi.fn();
const submitAttempt = vi.fn();
const completeCourse = vi.fn();

vi.mock("@/modules/training/hooks/use-training", () => ({
  useStartAttemptMutation: () => ({ mutateAsync: startAttempt, isPending: false }),
  useSubmitAttemptMutation: () => ({ mutateAsync: submitAttempt, isPending: false, isSuccess: false }),
  useCompleteCourseMutation: () => ({ mutateAsync: completeCourse, isPending: false }),
}));

const { CoursePlayer } = await import("@/modules/training/components/course-player");
const { MyCoursesSection } = await import("@/modules/training/components/my-courses-section");

afterEach(() => {
  cleanup();
  startAttempt.mockReset();
  submitAttempt.mockReset();
  completeCourse.mockReset();
});

function mod(over: Partial<TrainingCourseModule>): TrainingCourseModule {
  return {
    id: "m1",
    type: "slides",
    title: "Module",
    body: "",
    url: "",
    fileId: null,
    fileName: "",
    items: [],
    minutes: 5,
    locked: false,
    org: true,
    ...over,
  };
}

function assignment(over: Partial<MyTrainingAssignment> = {}, withAssessment = true): MyTrainingAssignment {
  return {
    id: "a1",
    organizationId: "o1",
    personId: "p1",
    cid: "c1",
    reason: "manual",
    sessionId: null,
    status: "assigned",
    due: "2030-01-31",
    kind: "course",
    attemptsUsed: 0,
    bestScore: null,
    lastScore: null,
    scores: [],
    completedAt: null,
    recordId: null,
    assignedBy: "Admin",
    assignedById: null,
    supportNote: "",
    createdAt: "",
    updatedAt: "",
    course: "Course A",
    attemptsLeft: withAssessment ? 2 : null,
    content: {
      id: "k1",
      organizationId: "o1",
      cid: "c1",
      status: "published",
      version: 1,
      source: "org",
      libraryKey: null,
      libraryVersion: null,
      title: "Course A",
      basis: "",
      modules: [
        mod({ id: "m1", title: "Read this", body: "Body text" }),
        mod({ id: "m2", type: "checklist", title: "Confirm", items: ["Point one", "Point two"] }),
      ],
      assessment: withAssessment ? { passMark: 80, attempts: 2, timeLimitMin: 0, count: 2 } : null,
      publishedBy: null,
      publishedAt: null,
      createdAt: "",
      updatedAt: "",
    },
    ...over,
  };
}

function renderPlayer(a: MyTrainingAssignment) {
  const onExit = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CoursePlayer channel={{ kind: "me" }} assignment={a} onExit={onExit} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { onExit };
}

const PAPER = {
  attemptId: "at1",
  n: 1,
  of: 2,
  passMark: 80,
  timeLimitMin: 0,
  startedAt: new Date().toISOString(),
  paper: [
    { id: "q1", q: "First question?", opts: ["A1", "B1"] },
    { id: "q2", q: "Second question?", opts: ["A2", "B2"] },
  ],
};

describe("Course player", () => {
  it("works through the modules, then sends the answers as shown and shows the pass", async () => {
    window.scrollTo = vi.fn();
    startAttempt.mockResolvedValue(PAPER);
    submitAttempt.mockResolvedValue({
      score: 100, passMark: 80, passed: true, late: false, right: 2, total: 2, attemptsLeft: 1,
      review: [], recordId: "r1", status: "passed",
    });
    renderPlayer(assignment());

    fireEvent.click(screen.getByRole("button", { name: /Start course/ }));
    expect(screen.getByText("Body text")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));

    // The checklist must be ticked before moving on.
    const go = screen.getByRole("button", { name: /Go to the assessment/ }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Point one" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Point two" }));
    expect(go.disabled).toBe(false);
    fireEvent.click(go);

    await screen.findByText("First question?");
    expect(startAttempt).toHaveBeenCalledWith("a1");
    fireEvent.click(screen.getByRole("radio", { name: "B1" }));
    fireEvent.click(screen.getByRole("radio", { name: "A2" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit answers/ }));

    await screen.findByText("You passed");
    expect(submitAttempt).toHaveBeenCalledWith({ attemptId: "at1", answers: { q1: 1, q2: 0 } });
  });

  it("offers another try without revealing answers while attempts are left", async () => {
    window.scrollTo = vi.fn();
    startAttempt.mockResolvedValue(PAPER);
    submitAttempt.mockResolvedValue({
      score: 50, passMark: 80, passed: false, late: false, right: 1, total: 2, attemptsLeft: 1,
      review: [{ id: "q1", q: "First question?", correct: false }, { id: "q2", q: "Second question?", correct: true }],
      recordId: null, status: "failed",
    });
    renderPlayer(assignment({ status: "failed", attemptsUsed: 1, bestScore: 40 }));

    // A failed course can go straight back to the assessment.
    fireEvent.click(screen.getByRole("button", { name: /Try the assessment again/ }));
    await screen.findByText("First question?");
    fireEvent.click(screen.getByRole("radio", { name: "A1" }));
    fireEvent.click(screen.getByRole("radio", { name: "A2" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit answers/ }));

    await screen.findByText("Not passed this time");
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
    expect(screen.getByText(/Answers are shown once you pass/)).toBeTruthy();
    expect(screen.queryByText(/^Answer:/)).toBeNull();
  });

  it("completes a course without an assessment once the learner confirms", async () => {
    window.scrollTo = vi.fn();
    completeCourse.mockResolvedValue({ status: "passed", recordId: "r1" });
    const a = assignment({}, false);
    a.content!.modules = [mod({ id: "m1", title: "Only module", body: "Read me" })];
    renderPlayer(a);

    fireEvent.click(screen.getByRole("button", { name: /Start course/ }));
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    const complete = screen.getByRole("button", { name: /Complete course/ }) as HTMLButtonElement;
    expect(complete.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(complete);

    await waitFor(() => expect(completeCourse).toHaveBeenCalledWith("a1"));
    await screen.findByText("Course completed");
  });
});

describe("My courses list", () => {
  it("offers to start open courses only, and explains needs-support", () => {
    const onOpen = vi.fn();
    render(
      <MyCoursesSection
        assignments={[
          assignment({ id: "a1", course: "Open course" }),
          assignment({ id: "a2", course: "Stuck course", status: "needs-support" }),
          assignment({ id: "a3", course: "Done course", status: "passed", lastScore: 90, completedAt: "2026-12-01" }),
        ]}
        onOpen={onOpen}
        evidenceHint="upload a certificate"
      />
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
    expect(screen.getByText(/Your manager will be in touch/)).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
    expect(screen.getByText("90%")).toBeTruthy();
  });
});

describe("Assignment outcome copy", () => {
  it("leaves out reasons with no assignments", () => {
    const points = outcomePoints(specOf("training.assign.auto").outcome!.points, {
      made: "3 courses",
      role: "2 courses",
      renewal: undefined,
      newStarter: "1 course",
      none: false,
    });
    expect(points[0]).toBe("3 courses assigned from the training matrix");
    expect(points.some((p) => p.includes("renewals"))).toBe(false);
    expect(points.some((p) => p.includes("Nobody needed"))).toBe(false);
  });
});
