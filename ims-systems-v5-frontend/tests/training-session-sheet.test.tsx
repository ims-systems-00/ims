import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { nextWorkingDaySlot, todayIso } from "@/modules/training/lib/training-display";
import { describeAction, fillTemplate } from "@/shared/lib/actions/registry";

const createSession = vi.fn();
const idle = () => ({ mutateAsync: vi.fn(), isPending: false });
const people = [
  { id: "p1", name: "T. Begum", email: "" },
  { id: "p2", name: "Sam Patel", email: "" },
  { id: "p3", name: "Ana Ruiz", email: "" },
];

vi.mock("@/modules/training/hooks/use-training", () => ({
  // New arrays on every call, like a real refetch: the form must not reset.
  useCompetenciesQuery: () => ({ data: [{ id: "c1", name: "RPE face-fit test", archived: false }] }),
  usePeopleQuery: () => ({ data: people.map((p) => ({ ...p })) }),
  useTrainingSettingsQuery: () => ({ data: { providers: ["In house"] } }),
  useTrainingGapsQuery: () => ({
    data: [
      { personId: "p2", cid: "c1", st: "over" },
      { personId: "p3", cid: "c1", st: "soon" },
    ],
  }),
  useSessionQuery: () => ({ data: undefined }),
  useCreateSessionMutation: () => ({ mutateAsync: createSession, isPending: false }),
  useUpdateSessionMutation: idle,
  useCompleteSessionMutation: idle,
  useCancelSessionMutation: idle,
  useInviteSessionMutation: idle,
  useAddSessionAttachmentMutation: idle,
  useRemoveSessionAttachmentMutation: idle,
}));

const { TrainingSessionSheet } = await import("@/modules/training/components/training-session-sheet");

afterEach(() => {
  cleanup();
  createSession.mockReset();
});

function Sheet({ attendees, onOpenChange = () => undefined }: { attendees: string[]; onOpenChange?: (open: boolean) => void }) {
  return (
    <TrainingSessionSheet
      open
      mode="create"
      draft={{ cid: "c1", attendees: [...attendees] }}
      onOpenChange={onOpenChange}
      onModeChange={() => undefined}
    />
  );
}

function renderSheet(onOpenChange?: (open: boolean) => void) {
  const client = new QueryClient();
  const view = (attendees: string[]) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Sheet attendees={attendees} onOpenChange={onOpenChange} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(view(["p1"]));
  return { ...result, rerenderWith: (attendees: string[]) => result.rerender(view(attendees)) };
}

describe("Plan session form (L18)", () => {
  it("keeps ticks and typing across re-renders and refetches", async () => {
    const { rerenderWith } = renderSheet();
    const sam = screen.getByRole("checkbox", { name: /Sam Patel/ }) as HTMLInputElement;
    const begum = screen.getByRole("checkbox", { name: /T. Begum/ }) as HTMLInputElement;
    expect(begum.checked).toBe(true);

    fireEvent.click(sam);
    const note = document.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "Bring RPE masks" } });
    // Same link, new array (what the hub did on every render before the fix).
    rerenderWith(["p1"]);

    expect((screen.getByRole("checkbox", { name: /Sam Patel/ }) as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Bring RPE masks");
  });

  it("offers to select everyone due for the course", () => {
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "Select everyone due (2)" }));
    for (const name of [/Sam Patel/, /Ana Ruiz/, /T. Begum/]) {
      expect((screen.getByRole("checkbox", { name }) as HTMLInputElement).checked).toBe(true);
    }
    expect(screen.queryByRole("button", { name: /Select everyone due/ })).toBeNull();
  });

  it("closes and confirms what was booked after saving", async () => {
    createSession.mockResolvedValue({ id: "s1" });
    const onOpenChange = vi.fn();
    renderSheet(onOpenChange);
    fireEvent.click(screen.getByRole("button", { name: "Plan session" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession.mock.calls[0]![0]).toMatchObject({ cid: "c1", attendees: ["p1"], provider: "In house" });
  });
});

describe("session default time (L19)", () => {
  it("is today 09:00 before nine on a weekday", () => {
    expect(nextWorkingDaySlot(new Date(2026, 11, 7, 8, 30))).toEqual({ date: "2026-12-07", time: "09:00" });
  });
  it("moves to tomorrow once nine has passed", () => {
    expect(nextWorkingDaySlot(new Date(2026, 11, 7, 12, 14))).toEqual({ date: "2026-12-08", time: "09:00" });
  });
  it("skips the weekend", () => {
    expect(nextWorkingDaySlot(new Date(2026, 11, 4, 12, 14)).date).toBe("2026-12-07"); // Friday afternoon -> Monday
    expect(nextWorkingDaySlot(new Date(2026, 11, 5, 8, 0)).date).toBe("2026-12-07"); // Saturday -> Monday
  });
  it("uses the local date, not UTC", () => {
    expect(todayIso(new Date(2026, 11, 7, 23, 59))).toBe("2026-12-07");
  });
});

describe("action confirmations (L20)", () => {
  it("fills placeholders and drops missing ones cleanly", () => {
    expect(describeAction("risk.raise", { ref: "RK-0037" }).done).toBe("Risk RK-0037 raised");
    expect(describeAction("risk.raise").done).toBe("Risk raised");
    expect(fillTemplate("{title} recorded{next}", { title: "MOT", next: ". Next due 4 Jan 2027" })).toBe(
      "MOT recorded. Next due 4 Jan 2027"
    );
    expect(describeAction("training.session.complete").confirm).toMatch(/Pass records/);
  });
});
