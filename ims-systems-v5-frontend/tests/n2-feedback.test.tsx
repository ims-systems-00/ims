import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import toast, { Toaster } from "react-hot-toast";
import {
  clearMetricSources,
  deltaTone,
  metricDeltas,
  readMetrics,
  registerMetricSource,
} from "@/shared/lib/metrics";
import { applyHighlights, changedUrl, parseChanged } from "@/shared/lib/highlight";
import { useSheetAction, type SheetActionOptions } from "@/shared/hooks/use-sheet-action";
import { ChangedHighlighter } from "@/shared/components/changed-highlighter";
import type { ActionType } from "@/shared/lib/actions/registry";

/** Release 4 Dec 2026, N2: confirm, say what changed, go there, highlight it. */

// jsdom has no matchMedia; the Toaster asks for reduced motion.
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

let stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };

function registerRisks() {
  registerMetricSource("risks", {
    queryKey: ["test", "risk-stats"],
    fetch: async () => ({ ...stats }),
    read: (data) => data as Record<string, number>,
    labels: { total: "Total", open: "Open", escalated: "Escalated", mitigated: "Mitigated" },
  });
}

beforeEach(() => {
  stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };
  clearMetricSources();
  registerRisks();
});

afterEach(() => {
  cleanup();
  act(() => toast.remove());
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("metric and highlight helpers", () => {
  it("round-trips ?changed and rejects keys that are not plain", () => {
    const url = changedUrl("/risks", [{ key: "risks.open", from: 30, to: 31 }]);
    expect(url).toBe("/risks?changed=risks.open%3A30%3A31");
    const value = new URL(url, "http://x").searchParams.get("changed");
    expect(parseChanged(value)).toEqual([{ key: "risks.open", from: 30, to: 31 }]);
    expect(parseChanged('risks.open"]:1:2,risks.total:x:2,risks.total:1:2')).toEqual([
      { key: "risks.total", from: 1, to: 2 },
    ]);
  });

  it("lists only the numbers that moved, with labels and tone", async () => {
    const client = new QueryClient();
    const keys = ["risks.total", "risks.open", "risks.mitigated", "unknown.x"];
    const before = await readMetrics(client, keys);
    stats = { ...stats, open: 29, mitigated: 9 };
    const after = await readMetrics(client, keys, { fresh: true });
    const deltas = metricDeltas(keys, before, after);
    expect(deltas).toEqual([
      { key: "risks.open", label: "Open", from: 30, to: 29 },
      { key: "risks.mitigated", label: "Mitigated", from: 8, to: 9 },
    ]);
    expect(deltaTone(deltas[0]!)).toBe("good");
    expect(deltaTone(deltas[1]!)).toBe("good");
    expect(deltaTone({ key: "risks.open", from: 30, to: 31 })).toBe("bad");
    expect(deltaTone({ key: "risks.total", from: 40, to: 41 })).toBe("neutral");
  });

  it("outlines the tile, adds +1, and cleans up", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div data-metric="risks.open">Open 31</div>`;
    expect(applyHighlights(document, [{ key: "risks.open", from: 30, to: 31 }], 100)).toBe(1);
    const tile = document.querySelector<HTMLElement>('[data-metric="risks.open"]')!;
    expect(tile.classList.contains("ims-changed")).toBe(true);
    expect(tile.classList.contains("ims-changed-bad")).toBe(true);
    expect(tile.getAttribute("aria-description")).toBe("Changed from 30 to 31");
    expect(tile.querySelector(".ims-delta")?.textContent).toBe("+1");
    // Again: still one pill.
    applyHighlights(document, [{ key: "risks.open", from: 30, to: 31 }], 100);
    expect(tile.querySelectorAll(".ims-delta")).toHaveLength(1);
    vi.advanceTimersByTime(150);
    expect(tile.classList.contains("ims-changed")).toBe(false);
    expect(tile.querySelector(".ims-delta")).toBeNull();
    vi.useRealTimers();
  });
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function RisksPage() {
  return (
    <div>
      <Where />
      <div data-metric="risks.open">Open {stats.open}</div>
      <div data-metric="risks.total">Total {stats.total}</div>
    </div>
  );
}

function Runner<T>({ type, options }: { type: ActionType; options: SheetActionOptions<T> }) {
  const { run } = useSheetAction();
  return (
    <button type="button" onClick={() => void run(type, options)}>
      Go
    </button>
  );
}

function renderAt<T>(path: string, type: ActionType, options: SheetActionOptions<T>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Toaster />
        <ChangedHighlighter />
        <Routes>
          <Route path="/" element={<><Where /><Runner type={type} options={options} /></>} />
          <Route path="/risks" element={<><RisksPage /><Runner type={type} options={options} /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("useSheetAction (N2)", () => {
  it("saves, closes, lists what moved, then goes to the page and highlights the tile", async () => {
    const close = vi.fn();
    const save = vi.fn(async () => {
      stats = { ...stats, total: 41, open: 31 };
      return { reference: "RSK-0042" };
    });
    renderAt("/", "risk.raise", {
      save,
      fromSaved: (saved) => ({ ref: saved.reference }),
      close,
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));

    expect(await screen.findByText("Risk RSK-0042 raised")).toBeTruthy();
    expect(close).toHaveBeenCalledTimes(1);
    const lines = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(lines).toEqual(["Total 40 → 41", "Open 30 → 31"]);
    expect(screen.getByRole("button", { name: "See what changed" })).toBeTruthy();

    // ~650 ms later: on the Risks page, with the moved tiles outlined.
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/risks"), { timeout: 3000 });
    const open = document.querySelector<HTMLElement>('[data-metric="risks.open"]')!;
    await waitFor(() => expect(open.classList.contains("ims-changed")).toBe(true));
    expect(open.querySelector(".ims-delta")?.textContent).toBe("+1");
    // The parameter is dropped once applied, so a reload doesn't replay it.
    expect(screen.getByTestId("where").textContent).toBe("/risks");
  });

  it("highlights in place when already on the page", async () => {
    renderAt("/risks", "risk.escalate", {
      save: async () => {
        stats = { ...stats, escalated: 3, open: 29 };
        return {};
      },
      record: { ref: "RSK-0007" },
      confirmed: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Risk RSK-0007 escalated")).toBeTruthy();
    const open = document.querySelector<HTMLElement>('[data-metric="risks.open"]')!;
    await waitFor(() => expect(open.querySelector(".ims-delta")?.textContent).toBe("-1"));
    expect(screen.queryByRole("button", { name: "See what changed" })).toBeNull();
    expect(screen.getByTestId("where").textContent).toBe("/risks");
  });

  it("asks first when the action needs it, and saves nothing on cancel", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const save = vi.fn(async () => ({}));
    const close = vi.fn();
    renderAt("/", "risk.escalate", { save, close, record: { ref: "RSK-0007" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith("Escalate risk RSK-0007? Everyone in your organisation is alerted."));
    expect(save).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps the panel open and says what failed on error", async () => {
    const close = vi.fn();
    renderAt("/", "risk.update", {
      save: async () => {
        throw new Error("Owner is required");
      },
      close,
      errorMessage: "Unable to update risk",
    });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Owner is required")).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByTestId("where").textContent).toBe("/");
  });

  it("confirms in words when no numbers moved, and stays put", async () => {
    renderAt("/", "task.accept", { save: async () => ({}), record: { title: "Fix guard rail" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByText("Task accepted: Fix guard rail")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 800));
    expect(screen.getByTestId("where").textContent).toBe("/");
  });
});
