import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MyTrainingAssignment, TrainingCourseModule } from "@/modules/training/types";

const mutateAsync = vi.fn();
vi.mock("@/modules/training/hooks/use-training", () => ({
  useDraftCourseQuestionsMutation: () => ({ mutateAsync, isPending: false }),
}));
const openCert = vi.fn();
vi.mock("@/modules/training/lib/certificate", () => ({ openCourseCertificate: (...a: unknown[]) => openCert(...a) }));
vi.mock("@/shared/lib/toast", () => ({ notify: { success: vi.fn(), info: vi.fn(), fromError: vi.fn() } }));

const { CourseQuestionDraftPanel } = await import("@/modules/training/components/course-question-draft-panel");
const { MyCoursesSection } = await import("@/modules/training/components/my-courses-section");

const mod = (over: Partial<TrainingCourseModule>): TrainingCourseModule => ({
  id: "m1", type: "slides", title: "Alarms", body: "", url: "", fileId: null, fileName: "", items: [], minutes: 0, locked: false, org: false, ...over,
});

afterEach(() => {
  cleanup();
  mutateAsync.mockReset();
  openCert.mockReset();
});

describe("Draft questions with ALICE", () => {
  it("is off until a module has text or a file", () => {
    render(<CourseQuestionDraftPanel cid="c1" modules={[mod({ type: "video", url: "https://x" })]} beforeDraft={async () => true} onDrafted={() => undefined} />);
    expect((screen.getByRole("button", { name: /Draft questions with ALICE/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves first, drafts from the chosen modules, and hands the drafts to the editor", async () => {
    const beforeDraft = vi.fn(async () => true);
    const onDrafted = vi.fn();
    const drafted = [{ q: "Where do you go?", opts: ["Assembly point", "Desk"], a: 0, why: "" }];
    mutateAsync.mockResolvedValue({ questions: drafted, sources: ["Alarms"], skipped: [{ module: "Plan", reason: "This PDF has no text layer" }], truncated: false });
    render(
      <CourseQuestionDraftPanel
        cid="c1"
        modules={[mod({ body: "Text" }), mod({ id: "m2", title: "Plan", type: "document", fileId: "b::k", fileName: "plan.pdf" }), mod({ id: "m3", title: "Clip", type: "video" })]}
        beforeDraft={beforeDraft}
        onDrafted={onDrafted}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Draft questions with ALICE/ }));
    expect(screen.getByText(/Check every question and answer before you save/)).toBeTruthy();
    expect(screen.getByText("no text or file to read")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Plan/)); // untick the plan
    fireEvent.click(screen.getByRole("button", { name: "Draft" }));
    await waitFor(() => expect(onDrafted).toHaveBeenCalledWith(drafted));
    expect(beforeDraft).toHaveBeenCalled();
    expect(mutateAsync).toHaveBeenCalledWith({ moduleIds: ["m1"], count: 5 });
    expect(screen.getByText(/Plan: This PDF has no text layer/)).toBeTruthy();
  });

  it("does not draft when saving fails", async () => {
    render(<CourseQuestionDraftPanel cid="c1" modules={[mod({ body: "Text" })]} beforeDraft={async () => false} onDrafted={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /Draft questions with ALICE/ }));
    fireEvent.click(screen.getByRole("button", { name: "Draft" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe("My training certificates", () => {
  const done = (over: Partial<MyTrainingAssignment>) =>
    ({ id: "a1", course: "Ladder safety", status: "passed", due: "2026-12-01", completedAt: "2026-12-10", lastScore: 90, kind: "course", ...over }) as MyTrainingAssignment;

  it("offers a certificate for courses passed with a score, not for completions", () => {
    const channel = { kind: "me" } as const;
    render(
      <MyCoursesSection
        assignments={[done({}), done({ id: "a2", course: "Read the policy", lastScore: null })]}
        onOpen={() => undefined}
        evidenceHint=""
        channel={channel}
      />
    );
    const buttons = screen.getAllByRole("button", { name: /Certificate/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(openCert).toHaveBeenCalledWith(channel, "a1");
  });
});
