import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import toast, { Toaster } from "react-hot-toast";
import { clearMetricSources, registerMetricSource } from "@/shared/lib/metrics";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { ChangedHighlighter } from "@/shared/components/changed-highlighter";
import { animateRaise } from "@/shared/celebrate/raise";

/** Release 4 Dec 2026, N3: raising a risk or an incident feels like something happened. */

let reducedMotion = false;
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: (query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  }),
});

let stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };
let rows: string[] = ["r-old"];
let notifyRows: () => void = () => undefined;

beforeEach(() => {
  reducedMotion = false;
  stats = { total: 40, open: 30, escalated: 2, mitigated: 8 };
  rows = ["r-old"];
  clearMetricSources();
  registerMetricSource("risks", {
    queryKey: ["test", "risk-stats"],
    fetch: async () => ({ ...stats }),
    read: (data) => data as Record<string, number>,
    labels: { total: "Total", open: "Open", escalated: "Escalated", mitigated: "Mitigated" },
  });
});

afterEach(() => {
  cleanup();
  act(() => toast.remove());
  document.body.innerHTML = "";
});

describe("animateRaise", () => {
  it("slides the row in and pops the tiles with +1", () => {
    document.body.innerHTML = `<table><tbody><tr id="row"><td>RSK-1</td></tr></tbody></table><div id="tile">Open 31</div>`;
    const row = document.getElementById("row")!;
    const tile = document.getElementById("tile")!;
    animateRaise("risk", row, [tile]);
    expect(row.classList.contains("ims-raised")).toBe(true);
    expect(row.classList.contains("ims-raised-risk")).toBe(true);
    expect(tile.classList.contains("ims-tile-pop")).toBe(true);
    expect(tile.querySelector(".ims-plus-risk")?.textContent).toBe("+1");
  });

  it("does not add a second +1 next to the N2 pill", () => {
    document.body.innerHTML = `<div id="tile">Open 31<span class="ims-delta">+1</span></div>`;
    const tile = document.getElementById("tile")!;
    animateRaise("incident", null, [tile]);
    expect(tile.classList.contains("ims-tile-pop")).toBe(true);
    expect(tile.querySelector(".ims-plus")).toBeNull();
  });

  it("moves nothing under reduced motion", () => {
    reducedMotion = true;
    document.body.innerHTML = `<div id="row"></div><div id="tile"></div>`;
    animateRaise("risk", document.getElementById("row"), [document.getElementById("tile")!]);
    expect(document.querySelector(".ims-raised, .ims-tile-pop, .ims-plus")).toBeNull();
  });
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

/** The list refetches after the save, so the new row arrives a moment later. */
function RisksPage() {
  const [, setTick] = useState(0);
  useEffect(() => {
    notifyRows = () => setTick((n) => n + 1);
  }, []);
  return (
    <div>
      <Where />
      <div data-metric="risks.open">Open {stats.open}</div>
      <div data-metric="risks.total">Total {stats.total}</div>
      <div data-metric="risks.mitigated">Mitigated {stats.mitigated}</div>
      <table>
        <tbody>
          {rows.map((id) => (
            <tr key={id} data-celebrate-id={id}>
              <td>{id}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RaiseButton() {
  const { run } = useSheetAction();
  return (
    <button
      type="button"
      onClick={() =>
        void run("risk.raise", {
          save: async () => {
            stats = { ...stats, total: 41, open: 31 };
            setTimeout(() => {
              rows = ["r-new", ...rows];
              act(() => notifyRows());
            }, 100);
            return { id: "r-new", reference: "RSK-0042" };
          },
          fromSaved: (saved) => ({ ref: saved.reference }),
          close: () => undefined,
        })
      }
    >
      Raise
    </button>
  );
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Toaster />
        <ChangedHighlighter />
        <Routes>
          <Route path="/" element={<><Where /><RaiseButton /></>} />
          <Route path="/risks" element={<><RisksPage /><RaiseButton /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const tile = (key: string) => document.querySelector<HTMLElement>(`[data-metric="${key}"]`)!;
const row = (id: string) => document.querySelector<HTMLElement>(`[data-celebrate-id="${id}"]`);

describe("raising a risk (N3)", () => {
  it("on the Risks page: shield icon, Open and Total pop, then the new row slides in", async () => {
    renderAt("/risks");
    fireEvent.click(screen.getByRole("button", { name: "Raise" }));
    expect(await screen.findByText("Risk RSK-0042 raised")).toBeTruthy();
    expect(document.querySelector('[data-raise-icon="risk"]')).toBeTruthy();

    await waitFor(() => expect(tile("risks.open").classList.contains("ims-tile-pop")).toBe(true));
    expect(tile("risks.total").classList.contains("ims-tile-pop")).toBe(true);
    expect(tile("risks.mitigated").classList.contains("ims-tile-pop")).toBe(false);
    // One "+1" per tile: the N2 pill.
    expect(tile("risks.open").querySelectorAll(".ims-delta, .ims-plus")).toHaveLength(1);

    await waitFor(() => expect(row("r-new")?.classList.contains("ims-raised-risk")).toBe(true));
    expect(row("r-old")?.classList.contains("ims-raised")).toBe(false);
  });

  it("from elsewhere: goes to Risks with ?raised and plays there", async () => {
    renderAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Raise" }));
    await screen.findByText("Risk RSK-0042 raised");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/risks"), { timeout: 3000 });
    expect(tile("risks.open").classList.contains("ims-tile-pop")).toBe(true);
    await waitFor(() => expect(row("r-new")?.classList.contains("ims-raised")).toBe(true));
  });

  it("under reduced motion: still says what changed, but nothing moves", async () => {
    reducedMotion = true;
    renderAt("/risks");
    fireEvent.click(screen.getByRole("button", { name: "Raise" }));
    await screen.findByText("Risk RSK-0042 raised");
    await waitFor(() => expect(tile("risks.open").classList.contains("ims-changed")).toBe(true));
    await waitFor(() => expect(row("r-new")).toBeTruthy());
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector(".ims-raised, .ims-tile-pop, .ims-plus")).toBeNull();
  });
});
