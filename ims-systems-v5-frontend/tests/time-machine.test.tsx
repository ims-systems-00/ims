import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import TimeMachineDock from "@/modules/time-machine/components/time-machine-dock";
import * as eventsApi from "@/modules/time-machine/api/time-machine";
import { TimeMachineHost, useTimeMachineStore } from "@/modules/time-machine";
import { impactBy, preventionSteps, forecastRows } from "@/modules/time-machine/lib/forecast";
import { addDays, dayAtPosition, forecastPath, positionOf, TODAY_AT, dayAtFraction, eventsAround, fractionOf, groupByDay, monthTicks, pointAsOf, ratingPath, todayUtc } from "@/modules/time-machine/lib/timeline";
import { RelyableRatingPanel, type RelyableDashboard, type RelyableForecast, type RelyableHistory } from "@/modules/relyable";
import * as relyableApi from "@/modules/relyable/api/relyable";
import { clearSessionCaches } from "@/security/clear-session-caches";

// The first render also loads every chunk, which is slow on a busy machine.
configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 15_000 });

const today = todayUtc();
const from = addDays(today, -365);
const point = (day: string, score: number) => ({
  day, score, band: "C" as const, capped: false, capReasons: [],
  modules: [{ id: "training", name: "Training", points: 100, max: 167 }],
  contributionsEstimated: false,
});
const recorded = addDays(today, -200);
const eventDay = addDays(today, -100);
const history: RelyableHistory = {
  from, to: today, firstRecordedOn: recorded, baseline: null, points: [point(recorded, 600)],
};
const dashboard = {
  rating: 773, band: "B", bandName: "Strong", tier: 2, verifiedRatio: 80, domains: {}, caps: [],
  scope: { family: "other", sizeBand: "1-10" }, listedCertifications: [], modelVersion: "1",
  computedAt: `${today}T00:00:00Z`, lastSyncedAt: null, weekDelta: null, weekDeltaReason: null,
  modules: [{ id: "training", name: "Training", emits: "", points: 150, max: 167, share: 100, gap: 17 }],
  raiseIt: [], nextBand: null, plan: null, nextRisks: [], riskIndicators: { clear: 6, total: 6 }, chainValid: true,
} as unknown as RelyableDashboard;

const ahead = (n: number) => addDays(today, n);
const fPoint = (n: number) => ({
  ...point(ahead(n), n >= 38 ? 699 : n >= 8 ? 767 : 773),
  bandName: "Strong", tier: 2, verifiedRatio: 80, capped: n >= 38, capReasons: n >= 38 ? ["EL insurance"] : [],
  modules: [{ id: "training", name: "Training", points: n >= 8 ? 144 : 150, max: 167 }],
});
const forecast: RelyableForecast = {
  from: today, to: ahead(90), baseline: fPoint(0),
  points: Array.from({ length: 90 }, (_, i) => fPoint(i + 1)),
  events: [
    { id: "f1", day: ahead(8), kind: "lapse", type: "training.competence", title: "Forklift expires for 2 people", href: "/training", steps: [{ day: ahead(8), points: 6 }] },
    { id: "f2", day: ahead(38), kind: "lapse", type: "fin.insurance.el", title: "EL insurance lapses", href: null, steps: [{ day: ahead(38), points: 68 }] },
  ],
  unavailable: [],
};

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>
  );
}

beforeEach(() => {
  useTimeMachineStore.getState().reset();
  vi.spyOn(relyableApi, "getRelyableDashboard").mockResolvedValue(dashboard);
  vi.spyOn(relyableApi, "getRelyableHistory").mockResolvedValue(history);
  vi.spyOn(relyableApi, "getRelyableForecast").mockResolvedValue(forecast);
  vi.spyOn(eventsApi, "getUpcomingEvents").mockResolvedValue({
    events: [{ id: "u", day: addDays(today, 60), kind: "review", module: "audits", title: "Audit scheduled: 9001", href: "/audits?audit=1" }],
    unavailable: [], truncated: false,
  });
  vi.spyOn(eventsApi, "getTimelineEvents").mockResolvedValue({
    events: [{ id: "e", day: eventDay, kind: "lapse", module: "tender", title: "ISO expired", href: "/tender" }],
    unavailable: ["training"], truncated: false,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("timeline helpers", () => {
  it("round-trips days and fractions, and clamps", () => {
    expect(dayAtFraction(fractionOf(eventDay, from, today), from, today)).toBe(eventDay);
    expect(dayAtFraction(-1, from, today)).toBe(from);
    expect(dayAtFraction(2, from, today)).toBe(today);
  });
  it("uses the last recorded rating, never an interpolated one", () => {
    const h = { ...history, points: [point("2026-01-10", 100), point("2026-01-20", 200)] };
    expect(pointAsOf(h, "2026-01-09")).toBeNull();
    expect(pointAsOf(h, "2026-01-15")?.score).toBe(100);
    expect(pointAsOf({ ...h, baseline: point("2025-12-01", 50) }, "2026-01-01")?.score).toBe(50);
  });
  it("draws steps and nothing without history", () => {
    expect(ratingPath({ ...history, points: [] })).toBe("");
    expect(ratingPath(history)).toMatch(/^M\d+ 40 H1000$/);
  });
  it("lists months, groups and ranks events", () => {
    expect(monthTicks("2025-11-27", "2026-02-02").map((t) => t.day)).toEqual(["2025-12-01", "2026-01-01", "2026-02-01"]);
    const e = (id: string, day: string) => ({ id, day, kind: "risk" as const, module: "m", title: id });
    const list = [e("a", "2026-01-01"), e("b", "2026-01-09"), e("c", "2026-01-01"), e("z", "2026-06-01")];
    expect(groupByDay(list)[0]!.events).toHaveLength(2);
    expect(eventsAround(list, "2026-01-08").map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
});

describe("TimeMachineDock", () => {
  it("jumps to a marker and shows that date's rating and change", async () => {
    renderWith(<TimeMachineDock />);
    fireEvent.click(await screen.findByRole("button", { name: /ISO expired/ }));
    expect(useTimeMachineStore.getState().day).toBe(eventDay);
    expect(await screen.findByText("600")).toBeInTheDocument();
    expect(screen.getByText(/today 773 \(\+173\)/)).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === "SPAN" && el.textContent === "-50 vs today")).toBeInTheDocument();
    expect(screen.getByText(/could not be loaded: training/)).toBeInTheDocument();
  });

  it("moves by keyboard and stays in range", async () => {
    renderWith(<TimeMachineDock />);
    const slider = await screen.findByRole("slider", { name: "Date" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(useTimeMachineStore.getState().day).toBe(addDays(today, -1));
    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(useTimeMachineStore.getState().day).toBe(addDays(today, -31));
    fireEvent.keyDown(slider, { key: "End" });
    expect(useTimeMachineStore.getState()).toMatchObject({ day: null, future: ahead(90) });
    fireEvent.keyDown(slider, { key: "Home" });
    expect(useTimeMachineStore.getState().day).toBe(from);
    expect(await screen.findByText(/No rating recorded yet/)).toBeInTheDocument();
  });

  it("only commits when a drag ends, with no requests while dragging", async () => {
    renderWith(<TimeMachineDock />);
    const slider = await screen.findByRole("slider", { name: "Date" });
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({ left: 0, width: 547.5 } as DOMRect);
    await waitFor(() => expect(relyableApi.getRelyableHistory).toHaveBeenCalledTimes(1));
    fireEvent.pointerDown(slider, { button: 0, clientX: 200, pointerId: 1 });
    for (let x = 200; x > 100; x -= 10) fireEvent.pointerMove(slider, { clientX: x, pointerId: 1 });
    expect(useTimeMachineStore.getState().day).toBeNull();
    fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
    expect(useTimeMachineStore.getState().day).toBe(addDays(from, 100));
    expect(relyableApi.getRelyableHistory).toHaveBeenCalledTimes(1);
    expect(eventsApi.getTimelineEvents).toHaveBeenCalledTimes(1);
  });

  it("offers a retry when history fails, and Escape closes", async () => {
    vi.mocked(relyableApi.getRelyableHistory).mockRejectedValueOnce(new Error("x"));
    useTimeMachineStore.getState().toggle();
    renderWith(<TimeMachineDock />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(relyableApi.getRelyableHistory).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(useTimeMachineStore.getState().open).toBe(false);
  });

  it("filters markers by kind", async () => {
    renderWith(<TimeMachineDock />);
    await screen.findByRole("button", { name: /ISO expired/ });
    fireEvent.click(screen.getByRole("button", { name: "Expiry or lapse" }));
    expect(screen.queryByRole("button", { name: /ISO expired/ })).toBeNull();
  });
});

describe("forecast", () => {
  const scale = { from, today, to: addDays(today, 90) };

  it("maps both directions on one slider, meeting at today", () => {
    expect(positionOf(today, scale)).toBeCloseTo(TODAY_AT);
    expect(positionOf(scale.to, scale)).toBeCloseTo(1);
    for (const d of [from, addDays(today, -1), today, ahead(1), ahead(45), scale.to]) {
      expect(dayAtPosition(positionOf(d, scale), scale)).toBe(d);
    }
    expect(forecastPath(forecast)).toMatch(/^M0 23.* H1000$/);
  });

  it("adds up impact by day and ranks what to prevent", () => {
    expect(impactBy(forecast.events[1]!, ahead(37))).toBe(0);
    expect(impactBy(forecast.events[1]!, ahead(38))).toBe(68);
    expect(preventionSteps(forecast).map((s) => s.id)).toEqual(["f2", "f1"]);
    expect(forecastRows(forecast, [], ahead(10)).map((r) => r.hit)).toEqual([true, false]);
  });

  it("joins one lapse that feeds two kinds of evidence", () => {
    const twin = { ...forecast.events[0]!, id: "f1b", type: "training.licence", steps: [{ day: ahead(8), points: 4 }] };
    const rows = forecastRows({ ...forecast, events: [...forecast.events, twin] }, [], ahead(10));
    expect(rows.map((r) => r.impactNow)).toEqual([10, 0]);
  });

  it("shows the forecast without telling the top bar it is in the past", async () => {
    renderWith(<TimeMachineDock />);
    fireEvent.click(await screen.findByRole("button", { name: "In 30 days" }));
    expect(useTimeMachineStore.getState()).toMatchObject({ day: null, future: ahead(30) });
    expect(await screen.findByText(/Today 773 → 767 \(-6\) if nothing changes/)).toBeInTheDocument();
    expect(screen.getByText("30 days ahead · if nothing changes")).toBeInTheDocument();
    const cards = screen.getByRole("region", { name: "Forecast events" }).querySelectorAll("li");
    expect([...cards].map((c) => c.getAttribute("data-hit"))).toEqual(["true", "false", "false"]);
    expect(cards[2]).toHaveTextContent("Scheduled date");
    expect(document.querySelector(".tm-dock")).toHaveAttribute("data-mode", "future");
  });

  it("drags into the future without requests", async () => {
    renderWith(<TimeMachineDock />);
    const slider = await screen.findByRole("slider", { name: "Date" });
    await screen.findByRole("button", { name: /EL insurance/ });
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({ left: 0, width: 270 } as DOMRect);
    fireEvent.pointerDown(slider, { button: 0, clientX: 180, pointerId: 1 });
    for (let x = 180; x <= 220; x += 5) fireEvent.pointerMove(slider, { clientX: x, pointerId: 1 });
    expect(useTimeMachineStore.getState().future).toBeNull();
    fireEvent.pointerUp(slider, { clientX: 220, pointerId: 1 });
    expect(useTimeMachineStore.getState().future).toBe(ahead(40));
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Forecast for"));
    expect(screen.getByText("Capped: EL insurance")).toBeInTheDocument();
    expect(relyableApi.getRelyableForecast).toHaveBeenCalledTimes(1);
  });

  it("Prevent this returns to today with the ranked actions", async () => {
    renderWith(<TimeMachineDock />);
    fireEvent.click(await screen.findByRole("button", { name: "In 90 days" }));
    fireEvent.click(await screen.findByRole("button", { name: "Prevent this" }));
    expect(useTimeMachineStore.getState()).toMatchObject({ day: null, future: null, preventing: true });
    const list = screen.getByRole("region", { name: "Prevent the forecast drop" });
    expect(list).toHaveTextContent("2 items stop the forecast drop of 74 points");
    expect([...list.querySelectorAll("li")].map((l) => l.textContent)).toEqual([
      expect.stringMatching(/EL insurance.*saves 68/), expect.stringMatching(/Forklift.*saves 6/),
    ]);
  });

  it("L returns to today, and a failed forecast leaves the past working", async () => {
    vi.mocked(relyableApi.getRelyableForecast).mockRejectedValue(new Error("x"));
    renderWith(<TimeMachineDock />);
    fireEvent.click(await screen.findByRole("button", { name: "In 30 days" }));
    expect(await screen.findByText(/Unable to load the forecast/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "l" });
    expect(useTimeMachineStore.getState().future).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /ISO expired/ }));
    expect(await screen.findByText("600")).toBeInTheDocument();
  });

  it("the dashboard panel is labelled as a forecast and hides Sync", async () => {
    renderWith(<RelyableRatingPanel forecastFor={ahead(40)} />);
    expect(await screen.findByText("What each module would contribute")).toBeInTheDocument();
    expect(screen.getByText("Forecast")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sync/i })).toBeNull();
  });
});

describe("open and close", () => {
  it("stays mounted, inert and on its date during exit, then unmounts", async () => {
    useTimeMachineStore.setState({ open: true, day: eventDay });
    renderWith(<TimeMachineHost />);
    const shell = (await screen.findByRole("slider", { name: "Date" })).closest(".tm-shell")!;
    const label = screen.getByRole("slider", { name: "Date" }).getAttribute("aria-valuetext");
    act(() => useTimeMachineStore.getState().close());
    expect(shell).toHaveAttribute("data-state", "closed");
    expect(shell).toHaveAttribute("inert");
    expect(shell.querySelector(".tm-rail")).toHaveAttribute("aria-valuetext", label);
    await waitFor(() => expect(document.querySelector(".tm-shell")).toBeNull());
  });

  it("reopening during exit keeps the same dock", async () => {
    useTimeMachineStore.setState({ open: true });
    renderWith(<TimeMachineHost />);
    const shell = (await screen.findByRole("slider", { name: "Date" })).closest(".tm-shell")!;
    act(() => useTimeMachineStore.getState().close());
    act(() => useTimeMachineStore.getState().toggle());
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(document.querySelector(".tm-shell")).toBe(shell);
    expect(shell).toHaveAttribute("data-state", "open");
  });
});

describe("past mode elsewhere", () => {
  it("hides Sync and raise actions on the Relyable panel", async () => {
    vi.spyOn(relyableApi, "getRelyableSnapshot").mockResolvedValue({
      asOf: eventDay, recordedAt: `${recorded}T10:00:00Z`, score: 600, raw: 650, band: "C",
      bandName: "Developing", tier: 1, verifiedRatio: 50, domains: {}, caps: [],
      modules: [{ id: "training", name: "Training", points: 100, max: 167, share: 100, gap: 67 }],
      modelVersion: "1", contributionsEstimated: true,
    });
    renderWith(<RelyableRatingPanel asOf={eventDay} />);
    expect(await screen.findByText(/estimated using your current scope/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sync/i })).toBeNull();
    expect(screen.queryByText(/what would raise it/i)).toBeNull();
  });

  it("resets on sign-out", () => {
    useTimeMachineStore.setState({ open: true, day: eventDay });
    clearSessionCaches(new QueryClient());
    expect(useTimeMachineStore.getState()).toMatchObject({ open: false, day: null });
  });
});
