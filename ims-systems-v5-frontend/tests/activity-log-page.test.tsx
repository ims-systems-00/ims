/**
 * N1 (release 4 Dec 2026): the Activity Log page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ActivityEntry } from "@/modules/activity-log/types";

const listActivity = vi.fn();
const verifyActivityLog = vi.fn();
vi.mock("@/modules/activity-log/api/activity-log", () => ({
  listActivity: (...args: unknown[]) => listActivity(...args),
  getActivitySummary: async () => ({ today: 3, people: 2, records: 2, automated: 1, byModule: { risks: 2, system: 1 } }),
  verifyActivityLog: () => verifyActivityLog(),
  exportActivityCsv: vi.fn(),
}));

const { ActivityLogPage } = await import("@/modules/activity-log");
const { duplicateSeqs, groupByDay, filterQuery } = await import("@/modules/activity-log/lib/format");
const { filterNavigationSections } = await import("@/shared/navigation/filter-by-permission");
const { navigationSections } = await import("@/shared/navigation/config");
const { permissionAllowed } = await import("@/modules/security/hooks/use-security-capabilities");

function entry(seq: number, over: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: `e${seq}`,
    organizationId: "o1",
    seq,
    at: new Date().toISOString(),
    actor: { id: "u1", name: "Ana Ruiz" },
    source: "web",
    module: "risks",
    action: "raised",
    record: { id: `r${seq}`, ref: `RK-000${seq}`, title: "Forklift tip-over" },
    detail: "",
    changes: [],
    backfilled: false,
    prevHash: "a".repeat(64),
    hash: "b".repeat(64),
    text: `Ana Ruiz raised RK-000${seq} Forklift tip-over`,
    ...over,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ActivityLogPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Activity Log page", () => {
  it("shows entries as sentences with what changed, and the chain check", async () => {
    verifyActivityLog.mockResolvedValue({ status: "intact", checked: 2 });
    listActivity.mockResolvedValue({
      items: [
        entry(2, {
          action: "updated",
          text: "Ana Ruiz updated RK-0001 Forklift tip-over",
          changes: [{ field: "title", from: "Forklift", to: "Forklift tip-over" }],
        }),
        entry(1),
      ],
      next: null,
    });
    renderPage();
    expect(await screen.findByText("Ana Ruiz raised RK-0001 Forklift tip-over")).toBeInTheDocument();
    expect(screen.getByText("1 field changed")).toBeInTheDocument();
    expect(await screen.findByText(/All 2 entries are intact/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Today" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /updated RK-0001/ }));
    const table = screen.getByRole("table", { name: "What changed" });
    expect(within(table).getByText("Forklift tip-over")).toBeInTheDocument();
  });

  it("filters by module", async () => {
    verifyActivityLog.mockResolvedValue({ status: "intact", checked: 1 });
    listActivity.mockResolvedValue({ items: [entry(1)], next: null });
    renderPage();
    await screen.findByText("Ana Ruiz raised RK-0001 Forklift tip-over");
    await userEvent.click(screen.getByRole("button", { name: "Incidents" }));
    await waitFor(() => expect(listActivity).toHaveBeenLastCalledWith({ module: "incidents" }, undefined));
  });

  it("a live entry slides in at the top", async () => {
    verifyActivityLog.mockResolvedValue({ status: "intact", checked: 1 });
    listActivity.mockResolvedValue({ items: [entry(1)], next: null });
    const client = renderPage();
    await screen.findByText("Ana Ruiz raised RK-0001 Forklift tip-over");

    listActivity.mockResolvedValue({ items: [entry(2), entry(1)], next: null });
    await act(() => client.invalidateQueries({ queryKey: ["activity-log"] }));
    const fresh = await screen.findByText("Ana Ruiz raised RK-0002 Forklift tip-over");
    expect(fresh.closest("li")).toHaveClass("ims-al-new");
    expect(screen.getByText("Ana Ruiz raised RK-0001 Forklift tip-over").closest("li")).not.toHaveClass("ims-al-new");
  });

  it("warns when the chain is broken", async () => {
    verifyActivityLog.mockResolvedValue({
      status: "broken",
      checked: 4,
      brokenAtSeq: 5,
      reason: "Entry #5 was altered after it was recorded",
    });
    listActivity.mockResolvedValue({ items: [], next: null });
    renderPage();
    expect(await screen.findByText("Tampering detected")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Entry #5 was altered after it was recorded. Entries from #5 onward cannot be trusted."
    );
  });
});

describe("Activity Log helpers", () => {
  it("flags the same save twice within 30 s", () => {
    const t = Date.now();
    const rows = [
      entry(3, { at: new Date(t + 20_000).toISOString(), action: "updated" }),
      entry(2, { at: new Date(t).toISOString(), action: "updated", record: { id: "r3", ref: null, title: null } }),
    ];
    rows[0]!.record = { id: "r3", ref: null, title: null };
    expect([...duplicateSeqs(rows)]).toEqual([3]);
  });

  it("groups by day and builds the query", () => {
    const now = new Date(2026, 11, 8, 12);
    const groups = groupByDay(
      [entry(2, { at: new Date(2026, 11, 8, 9).toISOString() }), entry(1, { at: new Date(2026, 11, 7, 9).toISOString() })],
      now
    );
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday"]);
    expect(filterQuery({ q: " bay ", module: "risks", actor: "automatic" }).toString()).toBe(
      "q=bay&module=risks&actor=automatic"
    );
  });

  it("the sidebar entry needs activity-log:read", () => {
    const ids = (perms: string[]) =>
      filterNavigationSections(navigationSections, (p) => permissionAllowed(p, perms, "auth0-openfga"))
        .flatMap((s) => s.items)
        .map((i) => i.id);
    expect(ids(["users:read"])).not.toContain("activity-log");
    expect(ids(["users:read", "activity-log:read"])).toContain("activity-log");
  });
});
