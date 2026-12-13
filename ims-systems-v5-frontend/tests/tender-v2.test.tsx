import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import toast, { Toaster } from "react-hot-toast";
import type { ReactNode } from "react";
import type { TenderGap, TenderQuestionnaire } from "@/modules/tender/types";

/** Release 4 Dec 2026, N4: Tender v2 behind the tender_v2 flag. */

if (typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
}

const api = vi.hoisted(() => ({
  getTenderFlags: vi.fn(),
  signOffTender: vi.fn(),
  withdrawTenderSignOff: vi.fn(),
  listTenderGaps: vi.fn(),
  makeTenderGapTask: vi.fn(),
  runTenderAliceBid: vi.fn(),
}));

vi.mock("@/modules/tender/api/tender", async (orig) => ({
  ...(await orig<typeof import("@/modules/tender/api/tender")>()),
  ...api,
}));

const { TenderV2Panel } = await import("@/modules/tender/components/tender-v2-panel");
const { useTenderFlags } = await import("@/modules/tender/hooks/use-tender");

const bid = (p: Partial<TenderQuestionnaire> = {}) =>
  ({
    id: "t1",
    buyer: "Halden",
    title: "Onboarding",
    status: "drafting",
    questions: [],
    exports: [],
    signoff: null,
    ...p,
  }) as unknown as TenderQuestionnaire;

const gap = (p: Partial<TenderGap> = {}): TenderGap => ({
  key: "q:q1",
  kind: "answer",
  ref: "1",
  text: "Answer question 1",
  severity: "blocker",
  fixHref: "/tender?bid=t1",
  taskId: null,
  ...p,
});

function wrap(children: ReactNode, path = "/tender") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Toaster />
        {children}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.listTenderGaps.mockResolvedValue({ items: [] });
});

afterEach(() => {
  cleanup();
  act(() => toast.remove());
  vi.restoreAllMocks();
});

describe("useTenderFlags", () => {
  const flags = (path: string) =>
    renderHook(() => useTenderFlags(), { wrapper: ({ children }) => wrap(children, path) });

  it("is on when the server says so", async () => {
    api.getTenderFlags.mockResolvedValue({ tender_v2: true, reason: "setting" });
    const { result } = flags("/tender");
    await waitFor(() => expect(result.current.v2).toBe(true));
    expect(api.getTenderFlags).toHaveBeenCalledWith({ classic: false });
  });

  it("?classic=1 hides v2, and a failed flags call means classic", async () => {
    api.getTenderFlags.mockResolvedValue({ tender_v2: true, reason: "env" });
    const classic = flags("/tender?classic=1");
    await waitFor(() => expect(api.getTenderFlags).toHaveBeenCalledWith({ classic: true }));
    expect(classic.result.current.v2).toBe(false);

    api.getTenderFlags.mockRejectedValue(new Error("Server unavailable"));
    const failed = flags("/tender");
    await waitFor(() => expect(failed.result.current.loading).toBe(false));
    expect(failed.result.current.v2).toBe(false);
  });
});

describe("TenderV2Panel", () => {
  it("signs off after confirming, and says so", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    api.signOffTender.mockResolvedValue(bid({ signoff: { by: "u1", name: "Dana", at: "2026-12-08T10:00:00Z", rev: 3 } }));
    render(wrap(<TenderV2Panel Q={bid()} canEdit />));
    fireEvent.click(screen.getByRole("button", { name: "Sign off" }));
    await waitFor(() => expect(api.signOffTender).toHaveBeenCalledWith("t1", {}));
    expect(ask).toHaveBeenCalledWith("Sign off Halden: Onboarding? Answers are locked and the bid can be exported.");
    expect(await screen.findByText("Halden: Onboarding signed off")).toBeTruthy();
  });

  it("does not sign off when the director cancels", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(wrap(<TenderV2Panel Q={bid()} canEdit />));
    fireEvent.click(screen.getByRole("button", { name: "Sign off" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.signOffTender).not.toHaveBeenCalled();
  });

  it("shows a signed-off bid as locked, with the fingerprint of each file handed out", () => {
    render(
      wrap(
        <TenderV2Panel
          Q={bid({
            signoff: { by: "u1", name: "Dana Director", at: "2026-12-08T10:00:00Z", rev: 3, note: "Pricing checked" },
            exports: [
              { t: "2026-12-08T11:00:00Z", by: "Dana Director", format: "docx", questions: 4, approved: 4, sha256: "a".repeat(64), name: "Halden - Onboarding.docx" },
              { t: "2026-12-01T11:00:00Z", by: "Sam", format: "xlsx", questions: 4, approved: 2 },
            ],
          })}
          canEdit
        />
      )
    );
    expect(screen.getByText(/Answers are locked/)).toBeTruthy();
    expect(screen.getByText("“Pricing checked”")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign off" })).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw sign-off" })).toBeTruthy();
    expect(screen.getByText("Halden - Onboarding.docx")).toBeTruthy();
    expect(screen.getByText(`${"a".repeat(16)}…`)).toBeTruthy();
    // Files from before v2 have no hash and are not listed.
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("turns a gap into a task, then links to it", async () => {
    api.listTenderGaps.mockResolvedValueOnce({ items: [gap()] }).mockResolvedValue({ items: [gap({ taskId: "task-9" })] });
    api.makeTenderGapTask.mockResolvedValue({ gap: gap({ taskId: "task-9" }), taskId: "task-9", created: true });
    render(wrap(<TenderV2Panel Q={bid()} canEdit />));
    fireEvent.click(await screen.findByRole("button", { name: "Make a task" }));
    await waitFor(() => expect(api.makeTenderGapTask).toHaveBeenCalledWith("t1", { key: "q:q1" }));
    const link = await screen.findByRole("link", { name: "Task created" });
    expect(link.getAttribute("href")).toBe("/tasks?task=task-9");
    expect(screen.queryByRole("button", { name: "Make a task" })).toBeNull();
  });

  it("says when the rules answered because ALICE was unavailable", async () => {
    api.runTenderAliceBid.mockResolvedValue({
      verdict: "no-bid",
      headline: "clear 1 blocker first",
      reasons: ["1 mandatory requirement(s) marked cannot comply"],
      engine: "rules",
    });
    render(wrap(<TenderV2Panel Q={bid()} canEdit />));
    fireEvent.click(screen.getByRole("button", { name: "Explain bid / no-bid" }));
    const view = await screen.findByTestId("tender-decision");
    expect(view.textContent).toContain("Not ready to bid: clear 1 blocker first");
    expect(view.textContent).toContain("ALICE was unavailable, so this is the rules' own check.");
    expect(api.runTenderAliceBid).toHaveBeenCalledWith("t1", "decision");
  });

  it("read-only people see the state but no buttons", async () => {
    api.listTenderGaps.mockResolvedValue({ items: [gap()] });
    render(wrap(<TenderV2Panel Q={bid()} canEdit={false} />));
    expect(await screen.findByText("Answer question 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign off" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make a task" })).toBeNull();
  });
});
