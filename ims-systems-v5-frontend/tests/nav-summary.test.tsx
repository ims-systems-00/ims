import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { Package } from "lucide-react";
import * as api from "@/modules/nav-summary/api/nav-summary";
import { useChangedItems, markChanged, FLASH_MS, MOVE_MS } from "@/modules/nav-summary/lib/changed-store";
import { createNavSummaryRefresher, navSummaryKeys } from "@/modules/nav-summary/lib/refresh";
import { accessibleName, badgeText, healthTone } from "@/modules/nav-summary/lib/status";
import { statusFromLines } from "@/modules/nav-summary/lib/lines";
import type { NavStatus, NavSummary, NavSummaryItem } from "@/modules/nav-summary/types";
import * as stream from "@/modules/live-compliance/lib/live-stream";
import { useLiveComplianceStream } from "@/modules/live-compliance/hooks/use-live-compliance-stream";
import { SidebarNavItem } from "@/shared/layout/sidebar-nav-item";
import { SidebarNavCard } from "@/shared/layout/sidebar-nav-card";
import { useRef } from "react";
import {
  buildThemeTokensFromColors,
  deriveDarkThemeFromColors,
  deriveThemeFromPrimary,
  hexLuminance,
} from "@/shared/theme/color-utils";
import { themeOptions } from "@/shared/theme/presets";

const ORG_KEY = navSummaryKeys.org(null);
const summary = (...items: NavSummaryItem[]): NavSummary => ({ items, generatedAt: "t" });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useChangedItems.setState({ changed: {}, moves: {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("status helpers", () => {
  it.each([[100, "good"], [90, "good"], [89, "warn"], [70, "warn"], [69, "bad"], [0, "bad"]])(
    "%i is %s",
    (health, tone) => expect(healthTone(health as number)).toBe(tone)
  );

  it("caps badges and names items for screen readers", () => {
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
    expect(accessibleName("Risks")).toBe("Risks");
    const two: NavStatus = { sub: "93% in date", badge: { kind: "count", value: 2 } };
    expect(accessibleName("Training", two)).toBe("Training, 93% in date, 2 need attention");
    expect(accessibleName("Training", { ...two, badge: { kind: "count", value: 1 } })).toBe(
      "Training, 93% in date, 1 needs attention"
    );
    // Already in the status line: not said twice.
    expect(accessibleName("Incidents", { sub: "3 open", badge: { kind: "count", value: 3 } })).toBe(
      "Incidents, 3 open"
    );
    expect(accessibleName("Inventory", { sub: "1 check overdue", badge: { kind: "dot" } })).toBe(
      "Inventory, 1 check overdue"
    );
  });
});

describe("client-side badge rule (Growth)", () => {
  it("counts late work in red, else due-soon in amber, never a dot", () => {
    expect(
      statusFromLines([
        ["dueNow", "bad", 1, "tender due today or late", "tenders due today or late"],
        ["dueSoon", "soon", 2, "tender due in 7 days", "tenders due in 7 days"],
        ["open", "info", 5, "open"],
      ])
    ).toMatchObject({
      sub: "1 tender due today or late · 2 tenders due in 7 days",
      badge: { kind: "count", value: 1, tone: "bad" },
      status: "action",
    });
    expect(statusFromLines([["soon", "soon", 3, "document expiring soon", "documents expiring soon"]])).toMatchObject({
      sub: "3 documents expiring soon",
      badge: { kind: "count", value: 3, tone: "warn" },
      status: "soon",
    });
  });

  it("keeps the calm line and no badge when nothing is due", () => {
    const s = statusFromLines([["open", "info", 2, "open"], ["dueNow", "bad", 0, "due"]], { calm: "2 open · next due 9 Dec", health: 80 });
    expect(s).toEqual({ sub: "2 open · next due 9 Dec", health: 80, status: "ok", lines: [{ key: "open", tone: "info", count: 2, label: "open" }] });
  });
});

describe("live refresh", () => {
  function setup(data?: NavSummary) {
    const client = new QueryClient();
    if (data) client.setQueryData(ORG_KEY, data);
    const get = vi.spyOn(api, "getNavSummary");
    const items = () => client.getQueryData<NavSummary>(ORG_KEY)?.items;
    return { client, get, items, refresher: createNavSummaryRefresher(client) };
  }
  const settle = () => vi.advanceTimersByTimeAsync(1_100);
  const changed = () => Object.keys(useChangedItems.getState().changed);

  it("fetches only changed items, merges them and flashes real changes", async () => {
    const t = setup(summary({ id: "risks", sub: "7 open" }, { id: "ofi", sub: "1 open" }, { id: "tasks", sub: "5 due this week" }));
    t.get.mockResolvedValue(summary({ id: "risks", sub: "6 open" }, { id: "ofi", sub: "1 open" }));
    t.refresher.refresh(["risks"]);
    t.refresher.refresh(["ofi", "risks"]);
    await settle();
    expect(t.get).toHaveBeenCalledTimes(1);
    expect(t.get).toHaveBeenCalledWith(["risks", "ofi"]);
    expect(t.items()).toEqual(
      expect.arrayContaining([
        { id: "risks", sub: "6 open" },
        { id: "ofi", sub: "1 open" },
        { id: "tasks", sub: "5 due this week" },
      ])
    );
    expect(changed()).toEqual(["risks"]);
    await vi.advanceTimersByTimeAsync(FLASH_MS);
    expect(changed()).toEqual([]);
  });

  it("records how the badge moved, for the 3 → 2 chip", async () => {
    const badge = (value: number) => ({ kind: "count" as const, value, tone: "bad" as const });
    const t = setup(summary({ id: "inventory", sub: "3 checks overdue", badge: badge(3) }));
    t.get.mockResolvedValue(summary({ id: "inventory", sub: "2 checks overdue", badge: badge(2) }));
    t.refresher.refresh(["inventory"]);
    await settle();
    expect(useChangedItems.getState().moves.inventory).toMatchObject({ from: 3, to: 2 });
  });

  it("drops an item the server no longer returns, without a flash", async () => {
    const t = setup(summary({ id: "risks", sub: "7 open" }));
    t.get.mockResolvedValue(summary());
    t.refresher.refresh(["risks"]);
    await settle();
    expect(t.items()).toEqual([]);
    expect(changed()).toEqual([]);
  });

  it("ignores a slow older response", async () => {
    const t = setup(summary({ id: "risks", sub: "1 open" }));
    let slow!: (s: NavSummary) => void;
    t.get.mockReturnValueOnce(new Promise((r) => (slow = r)));
    t.refresher.refresh(["risks"]);
    await settle();
    t.get.mockResolvedValueOnce(summary({ id: "risks", sub: "3 open" }));
    t.refresher.refresh(["risks"]);
    await settle();
    slow(summary({ id: "risks", sub: "2 open" }));
    await settle();
    expect(t.items()).toEqual([{ id: "risks", sub: "3 open" }]);
  });

  it("keeps the old values when a refresh fails", async () => {
    const t = setup(summary({ id: "risks", sub: "1 open" }));
    t.get.mockRejectedValue(new Error("offline"));
    t.refresher.refresh(["risks"]);
    await settle();
    expect(t.items()).toEqual([{ id: "risks", sub: "1 open" }]);
  });

  it("rereads everything when there is nothing to merge into", async () => {
    const t = setup();
    const invalidate = vi.spyOn(t.client, "invalidateQueries");
    t.refresher.refresh(["risks"]);
    await settle();
    expect(t.get).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ORG_KEY });
  });

  it("does nothing after stop", async () => {
    const t = setup(summary({ id: "risks" }));
    t.refresher.refresh(["risks"]);
    t.refresher.stop();
    await settle();
    expect(t.get).not.toHaveBeenCalled();
  });
});

describe("stream → sidebar", () => {
  // The stream waits for an active organisation before connecting (L5).
  const STREAM_ORG = "6650a1b2c3d4e5f6a7b8c9d0";
  beforeEach(() => window.localStorage.setItem("ims-v5-active-org-id", STREAM_ORG));
  afterEach(() => window.localStorage.removeItem("ims-v5-active-org-id"));

  it("refreshes named items, and catches up only on reconnect, without flashing", async () => {
    const client = new QueryClient();
    client.setQueryData(navSummaryKeys.org(STREAM_ORG), summary({ id: "risks", sub: "1 open" }));
    const get = vi.spyOn(api, "getNavSummary").mockResolvedValue(summary({ id: "risks", sub: "2 open" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    let emit!: (e: stream.LiveStreamEvent) => void;
    vi.spyOn(stream, "connectLiveStream").mockImplementation(({ onEvent }) => {
      emit = onEvent;
      return new Promise(() => undefined);
    });
    function Harness() {
      useLiveComplianceStream(true);
      return null;
    }
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
    const navReads = () =>
      invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "nav-summary").length;
    emit({ type: "ready", data: { at: "1" } });
    expect(navReads()).toBe(0);
    emit({ type: "ready", data: { at: "2" } });
    expect(navReads()).toBe(1);
    expect(useChangedItems.getState().changed).toEqual({});
    emit({ type: "module.summary.changed", data: { modules: ["risks"] } });
    await vi.advanceTimersByTimeAsync(1_100);
    expect(get).toHaveBeenCalledWith(["risks"]);
    expect(Object.keys(useChangedItems.getState().changed)).toEqual(["risks"]);
  });
});

describe("sidebar row", () => {
  const item = { id: "inventory", label: "Inventory", href: "/inventory", icon: Package };
  const status: NavStatus = { sub: "1 check overdue", health: 94, badge: { kind: "count", value: 120, tone: "bad" } };
  function row(props: Partial<Parameters<typeof SidebarNavItem>[0]> = {}) {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/"]}>
          <SidebarNavItem item={item} pathname="/" {...props} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("without data shows only its label", () => {
    const { container } = row();
    expect(screen.getByRole("link", { name: "Inventory" })).toHaveTextContent(/^Inventory$/);
    expect(container.querySelector(".ims-sb-ring, .ims-sb-badge, .ims-sb-sub")).toBeNull();
  });

  it("expanded shows status and badge, no ring", () => {
    const { container } = row({ status });
    const link = screen.getByRole("link", { name: "Inventory, 1 check overdue, 120 need attention" });
    expect(link).toHaveTextContent("1 check overdue");
    expect(container.querySelector(".ims-sb-badge")).toHaveTextContent("99+");
    expect(container.querySelector(".ims-sb-ring")).toBeNull();
  });

  it("collapsed shows ring and badge, keeps its name, and feeds the tooltip", () => {
    const { container } = row({ status, collapsed: true });
    const link = screen.getByRole("link", { name: /Inventory, 1 check overdue/ });
    expect(container.querySelector(".ims-sb-ring.is-good .ims-sb-ring-arc")).toHaveAttribute("stroke-dasharray", "94 100");
    expect(link.dataset).toMatchObject({ navLabel: "Inventory", navSub: "1 check overdue", navHealth: "94" });
  });

  it("shows a 0% ring, but no ring when health is unknown", () => {
    const { container, unmount } = row({ status: { health: 0 }, collapsed: true });
    expect(container.querySelector(".ims-sb-ring.is-bad")).not.toBeNull();
    unmount();
    expect(row({ status: { sub: "x" }, collapsed: true }).container.querySelector(".ims-sb-ring")).toBeNull();
  });

  it("groups carry status too", () => {
    row({ item: { ...item, href: undefined, children: [{ id: "c", label: "Child", href: "/c" }] }, status });
    const group = screen.getByRole("button", { name: /^Expand Inventory, 1 check overdue/ });
    fireEvent.click(group);
    expect(screen.getByRole("button", { name: /^Collapse Inventory/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Child" })).toBeInTheDocument();
  });

  it("flashes once on a live change, never on mount", async () => {
    const { container } = row({ status });
    expect(container.querySelector(".ims-sb-flash")).toBeNull();
    act(() => markChanged([{ id: "inventory" }]));
    expect(container.querySelector(".ims-sb-flash")).not.toBeNull();
    expect(container.querySelector(".ims-sb-badge.is-popping")).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(FLASH_MS + 50));
    expect(container.querySelector(".ims-sb-flash")).toBeNull();
  });

  it("says what moved: 3 → 2 in green, 2 → 3 in red", async () => {
    const { container } = row({ status });
    act(() => markChanged([{ id: "inventory", move: { from: 3, to: 2 } }]));
    expect(container.querySelector(".ims-sb-move.is-better")?.textContent).toBe("3 → 2");
    expect(container.querySelector(".ims-sb-flash.is-better")).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(MOVE_MS + 50));
    expect(container.querySelector(".ims-sb-move")).toBeNull();
    act(() => markChanged([{ id: "inventory", move: { from: 2, to: 3 } }]));
    expect(container.querySelector(".ims-sb-move.is-worse")?.textContent).toBe("2 → 3");
  });

  it("items with a breakdown are marked for the hover card", () => {
    const lines = [{ key: "overdueChecks", label: "check overdue", count: 1, tone: "bad" as const }];
    const { container } = row({ status: { ...status, status: "action", lines } });
    const link = container.querySelector("[data-nav-card]");
    expect(link?.getAttribute("data-nav-card")).toBe("inventory");
    expect(link?.getAttribute("aria-label")).toMatch(/^Inventory, Needs action, /);
  });
});

describe("sidebar hover card", () => {
  const status: NavStatus = {
    sub: "2 checks overdue · 1 quarantined",
    badge: { kind: "count", value: 2, tone: "bad" },
    status: "action",
    lines: [
      { key: "overdueChecks", label: "checks overdue", count: 2, tone: "bad" },
      { key: "quarantined", label: "quarantined", count: 1, tone: "soon" },
    ],
  };
  function Sidebar() {
    const ref = useRef<HTMLElement>(null);
    return (
      <>
        <aside ref={ref}>
          <SidebarNavItem item={{ id: "inventory", label: "Inventory", href: "/inventory", icon: Package }} pathname="/" status={status} />
        </aside>
        <SidebarNavCard rootRef={ref} statuses={{ inventory: status }} />
      </>
    );
  }
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/"]}>
          <Sidebar />
        </MemoryRouter>
      </QueryClientProvider>
    );

  it("opens on hover with each line linking to where the items are", async () => {
    mount();
    fireEvent.pointerOver(screen.getByRole("link", { name: /^Inventory/ }), { pointerType: "mouse" });
    await act(() => vi.advanceTimersByTimeAsync(300));
    const card = screen.getByRole("dialog", { name: "Inventory: details" });
    expect(card).toHaveTextContent("Needs action");
    expect(screen.getByRole("link", { name: "2 checks overdue" })).toHaveAttribute("href", "/inventory?view=schedule");
    expect(screen.getByRole("link", { name: "1 quarantined" })).toHaveAttribute("href", "/inventory?view=register");
  });

  it("Escape closes it", async () => {
    mount();
    const link = screen.getByRole("link", { name: /^Inventory/ });
    fireEvent.pointerOver(link, { pointerType: "mouse" });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(link, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("status colours", () => {
  const ratio = (a: string, b: string) => {
    const [x, y] = [hexLuminance(a), hexLuminance(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };
  const custom = ["#FFFFFF", "#000000", "#FFEB3B", "#808080", "#E91E63"].map((hex) => ({
    id: `custom ${hex}`,
    colors: deriveThemeFromPrimary(hex)!,
  }));
  const themes = [
    ...themeOptions,
    ...custom.map((t) => ({ ...t, darkColors: deriveDarkThemeFromColors(t.colors) })),
  ].flatMap((t) => [
    { name: t.id, appearance: "light" as const, colors: t.colors },
    { name: t.id, appearance: "dark" as const, colors: t.darkColors },
  ]);
  it.each(themes)("readable on $name ($appearance)", ({ colors, appearance }) => {
    const tokens = buildThemeTokensFromColors(colors, appearance);
    for (const tone of ["good", "warn", "bad"]) {
      expect(ratio(tokens[`--sidebar-${tone}`]!, tokens["--sidebar"]!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
