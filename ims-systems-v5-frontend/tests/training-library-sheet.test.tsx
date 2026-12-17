import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TrainingLibrary, TrainingLibraryCourse } from "@/modules/training/types";

let library: TrainingLibrary | undefined;
const run = vi.fn(async () => ({ status: "saved" }));

vi.mock("@/modules/training/hooks/use-training", () => ({
  useTrainingLibraryQuery: () => ({ data: library, isLoading: false }),
  useAdoptLibraryCourseMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateLibraryCourseMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/shared/hooks/use-sheet-action", () => ({
  useSheetAction: () => ({ run, pending: false }),
}));

const { TrainingLibrarySheet } = await import("@/modules/training/components/training-library-sheet");

function course(over: Partial<TrainingLibraryCourse>): TrainingLibraryCourse {
  return {
    key: "std-a", title: "Course A", basis: "Basis", standard: "Std", version: 1, months: 12, minutes: 20,
    modules: 4, questions: 6, passMark: 80, practical: null, reviewed: false, review: null,
    cid: null, course: null, status: "available", adoptedVersion: null, ...over,
  };
}

afterEach(() => {
  cleanup();
  library = undefined;
  run.mockClear();
});

const comps = [
  { id: "c1", name: "Fire safety", archived: false },
  { id: "c2", name: "Spare course", archived: false },
] as never[];

describe("Training standard library sheet", () => {
  it("says nothing is offered until reviewed", () => {
    library = { libraryVersion: "2026.12", preview: false, courses: [] };
    render(<TrainingLibrarySheet open onOpenChange={() => undefined} competencies={[]} summaries={[]} canEdit />);
    expect(screen.getByText("No standard courses yet")).toBeTruthy();
    expect(screen.queryByText("Preview: not yet reviewed")).toBeNull();
  });

  it("shows each course's status, and marks a preview as not reviewed", () => {
    library = {
      libraryVersion: "2026.12",
      preview: true,
      courses: [
        course({ key: "std-fire", title: "Fire awareness", cid: "c1", course: "Fire safety" }),
        course({ key: "std-hs", title: "H&S induction", status: "adopted", cid: "c3", course: "Induction", adoptedVersion: 1 }),
        course({ key: "std-mh", title: "Manual handling", status: "update-available", version: 2, cid: "c4", course: "MH", adoptedVersion: 1 }),
      ],
    };
    render(<TrainingLibrarySheet open onOpenChange={() => undefined} competencies={comps} summaries={[]} canEdit />);
    expect(screen.getByText("Preview: not yet reviewed")).toBeTruthy();
    expect(screen.getByText("Attaches to Fire safety")).toBeTruthy();
    expect(screen.getByText("Adopted")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update to v2" })).toBeTruthy();
  });

  it("adopts with a pass mark that can only be raised, and an own section", async () => {
    library = { libraryVersion: "2026.12", preview: false, courses: [course({ key: "std-fire", title: "Fire awareness", cid: "c1", course: "Fire safety", reviewed: true, review: { reviewedBy: "A Reviewer", role: "CMIOSH", reviewedOn: "2027-01-10" } })] };
    render(<TrainingLibrarySheet open onOpenChange={() => undefined} competencies={comps} summaries={[]} canEdit />);
    expect(screen.getByText(/Reviewed by A Reviewer, CMIOSH/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adopt" }));

    const select = screen.getByLabelText("Course") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.text)).toEqual(["Fire safety", "Spare course", "New course: Fire awareness"]);

    const pass = screen.getByLabelText("Pass mark (%)");
    fireEvent.change(pass, { target: { value: "70" } });
    expect(screen.getByText("Between 80 and 100")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Adopt and publish" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(pass, { target: { value: "90" } });

    fireEvent.click(screen.getByRole("button", { name: /Add module/ }));
    expect(screen.getByText("Give each of your modules a title.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Adopt and publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a course whose match has its own content defaults to a new course", () => {
    library = { libraryVersion: "2026.12", preview: false, courses: [course({ key: "std-gdpr", title: "GDPR", status: "has-own-content", cid: "c9", course: "Our GDPR" })] };
    render(<TrainingLibrarySheet open onOpenChange={() => undefined} competencies={comps} summaries={[]} canEdit />);
    expect(screen.getByText(/Our GDPR already has its own content/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adopt" }));
    const select = screen.getByLabelText("Course") as HTMLSelectElement;
    expect(select.value).toBe("__new");
    expect([...select.options].map((o) => o.text)).not.toContain("Our GDPR");
  });
});
