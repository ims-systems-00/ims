import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";

const toastSuccess = vi.fn();
vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { success: (...args: unknown[]) => toastSuccess(...args) }),
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { StatusBadge } from "@/shared/components/status-badge";
import {
  AnimatedNumber,
  AnimatedValue,
  useCelebrate,
  CelebrationHost,
  LifecycleStepDot,
  resetMilestoneSession,
  celebrate,
  useCelebratePreferences,
  useMilestone,
} from "@/shared/celebrate";
import { useMilestoneQueue } from "@/shared/celebrate/milestone-store";

const ORG_A = "a".repeat(24);
const ORG_B = "b".repeat(24);

function setReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: reduce, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ims-v5-active-org-id", ORG_A);
  useMilestoneQueue.setState({ queue: [] });
  resetMilestoneSession();
  useCelebratePreferences.getState().setSoundOn(false);
  setReducedMotion(false);
  toastSuccess.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("celebrate moments", () => {
  it("medium adds tick, glow and stamp, and shows the toast", () => {
    const card = document.createElement("div");
    document.body.appendChild(card);
    celebrate.medium(card, { stamp: "Renewed", toast: "Policy renewed" });
    expect(card.querySelector(".cel-tick")).not.toBeNull();
    expect(card.querySelector(".cel-stamp")?.textContent).toBe("Renewed");
    expect(card.classList.contains("cel-glow")).toBe(true);
    expect(toastSuccess).toHaveBeenCalledWith("Policy renewed", expect.anything());
  });

  it("reduced motion skips tick and stamp but still shows the toast", () => {
    setReducedMotion(true);
    const card = document.createElement("div");
    celebrate.medium(card, { stamp: "Renewed", toast: "Policy renewed" });
    expect(card.querySelector(".cel-tick")).toBeNull();
    expect(card.querySelector(".cel-stamp")).toBeNull();
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("creates no AudioContext while sounds are muted, and one when on", () => {
    const ctor = vi.fn();
    vi.stubGlobal("AudioContext", ctor);
    celebrate.sound("chime");
    expect(ctor).not.toHaveBeenCalled();
    useCelebratePreferences.getState().setSoundOn(true);
    celebrate.sound("chime"); // the stub has no audio graph; playSound must swallow that
    expect(ctor).toHaveBeenCalledTimes(1);
  });

  it("persists sound preferences with the kit's storage keys", () => {
    useCelebratePreferences.getState().setSoundOn(false);
    useCelebratePreferences.getState().setVolume(1.7);
    expect(localStorage.getItem("ims.sound")).toBe("0");
    expect(localStorage.getItem("ims.vol")).toBe("1");
  });
});

describe("milestones", () => {
  const payload = { id: "training-matrix-100", title: "Training matrix complete", text: "Everyone is in date." };

  it("fires once per organisation", () => {
    expect(celebrate.milestone(payload)).toBe(true);
    expect(celebrate.milestone(payload)).toBe(false);
    expect(useMilestoneQueue.getState().queue).toHaveLength(1);

    localStorage.setItem("ims-v5-active-org-id", ORG_B);
    expect(celebrate.milestone(payload)).toBe(true);
  });

  it("useMilestone fires only on a false → true transition", () => {
    const { rerender } = renderHook(({ reached }) => useMilestone(reached, payload), {
      initialProps: { reached: true as boolean | undefined },
    });
    expect(useMilestoneQueue.getState().queue).toHaveLength(0); // already true on load

    const second = renderHook(({ reached }) => useMilestone(reached, { ...payload, id: "m2" }), {
      initialProps: { reached: undefined as boolean | undefined },
    });
    second.rerender({ reached: false });
    second.rerender({ reached: true });
    rerender({ reached: true });
    expect(useMilestoneQueue.getState().queue.map((m) => m.id)).toEqual(["m2"]);
  });

  it("useMilestone remembers across remounts within the session", () => {
    const p = { ...payload, id: "all-clear-org" };
    const first = renderHook(() => useMilestone(false, p)); // overdue seen on the dashboard
    first.unmount(); // user goes elsewhere and clears the last item
    renderHook(() => useMilestone(true, p)); // back on the dashboard
    expect(useMilestoneQueue.getState().queue.map((m) => m.id)).toEqual(["all-clear-org"]);
  });

  it("useMilestone keeps session memory per organisation", () => {
    const p = { ...payload, id: "toolkit-100:ISO 9001" };
    renderHook(() => useMilestone(false, p)).unmount();
    localStorage.setItem("ims-v5-active-org-id", ORG_B); // switched org
    renderHook(() => useMilestone(true, p)); // first observation for org B
    expect(useMilestoneQueue.getState().queue).toHaveLength(0);
  });

  it("CelebrationHost shows the queued banner and dismisses it", async () => {
    render(<CelebrationHost />);
    act(() => {
      celebrate.milestone({ ...payload, medal: "100" });
    });
    expect(await screen.findByText("Training matrix complete")).toBeInTheDocument();
    act(() => {
      screen.getByRole("button", { name: "Brilliant" }).click();
    });
    expect(useMilestoneQueue.getState().queue).toHaveLength(0);
  });
});

describe("AnimatedNumber", () => {
  it("shows the new value immediately with reduced motion", () => {
    setReducedMotion(true);
    const { rerender } = render(<AnimatedNumber value={16} />);
    expect(screen.getByText("16")).toBeInTheDocument();
    rerender(<AnimatedNumber value={6} />);
    expect(screen.getByText("6")).toBeInTheDocument();
  });
});

describe("phase 2 helpers", () => {
  it("finds rows by data-celebrate-id and ticks the first cell of a table row", () => {
    document.body.innerHTML =
      '<table><tbody><tr data-celebrate-id="t1"><td>REF</td><td>Title</td></tr></tbody></table>';
    const row = celebrate.target("t1");
    expect(row?.tagName).toBe("TR");
    celebrate.small(row, { settle: true });
    expect(row?.querySelector("td .cel-tick")).not.toBeNull();
    expect(celebrate.target("missing")).toBeNull();
    expect(celebrate.target(null)).toBeNull();
  });

  it("puts a compact stamp in the title cell of a table row", () => {
    document.body.innerHTML =
      '<table><tbody><tr data-celebrate-id="a1"><td>REF</td><td>Title</td></tr></tbody></table>';
    celebrate.medium(celebrate.target("a1"), { stamp: "Scheduled" });
    const stamp = document.querySelector(".cel-stamp--compact");
    expect(stamp?.textContent).toBe("Scheduled");
    expect(stamp?.parentElement?.textContent).toContain("Title");
  });

  it("settle resolves immediately with reduced motion", async () => {
    setReducedMotion(true);
    vi.useFakeTimers();
    const done = vi.fn();
    void celebrate.settle(5000).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("LifecycleStepDot pops only when a step turns done after mount", () => {
    const { container, rerender } = render(<LifecycleStepDot done={false} />);
    expect(container.querySelector(".cel-dot-pop")).toBeNull();
    rerender(<LifecycleStepDot done />);
    expect(container.querySelector(".cel-dot-pop")).not.toBeNull();

    cleanup();
    const already = render(<LifecycleStepDot done />);
    expect(already.container.querySelector(".cel-dot-pop")).toBeNull();
  });
});

describe("phase 4 polish", () => {
  it("AnimatedValue renders numbers and passes strings through", () => {
    render(
      <>
        <AnimatedValue value={12} />
        <AnimatedValue value="73%" />
      </>
    );
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("73%")).toBeInTheDocument();
  });

  it("StatusBadge slides in only when its label changes", () => {
    const { rerender } = render(<StatusBadge tone="warning">Open</StatusBadge>);
    expect(screen.getByText("Open")).not.toHaveClass("cel-swap");
    rerender(<StatusBadge tone="success">Closed</StatusBadge>);
    expect(screen.getByText("Closed")).toHaveClass("cel-swap");
  });

  it("mediumAt stamps the target, slides its status and refetches Relyable", async () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    document.body.innerHTML =
      '<section data-celebrate-id="ofi-header:1"><span data-celebrate-status>Implemented</span></section>';
    const { result } = renderHook(() => useCelebrate(), { wrapper });
    await act(() => result.current.mediumAt("ofi-header:1", { stamp: "Implemented", points: true }));
    const section = document.querySelector("section")!;
    expect(section.querySelector(".cel-stamp")?.textContent).toBe("Implemented");
    expect(section.querySelector("[data-celebrate-status]")).toHaveClass("cel-swap");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["relyable", "dashboard"] });
  });
});
