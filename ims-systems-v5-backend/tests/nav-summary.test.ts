import { afterEach, describe, expect, it, vi } from "vitest";
import { summarise } from "../src/modules/nav-summary/lib/summary-rules";
import type { NavFacts, NavFactsProviders } from "../src/modules/nav-summary/ports";
import { createNavFactsProviders } from "../src/modules/nav-summary/adapters/module-facts.adapter";
import { createNavSummaryService } from "../src/modules/nav-summary/services/nav-summary.service";
import { NAV_SUMMARY_IDS, type NavSummaryId } from "../src/modules/nav-summary/types";
import { ForbiddenError } from "../src/shared";

const NOW = new Date("2026-11-30T12:00:00Z");
const empty: NavFacts = {
  tender: { open: 0, dueSoon: 0, dueNow: 0, questions: 0, ready: 0 },
  compliance: { standards: [], lapsed: 0, atRisk: 0, inPlace: 0 },
  documents: { withReviewDate: 0, pastReview: 0, reviewDueSoon: 0 },
  inventory: { active: 0, withOverdue: 0, overdueChecks: 0, dueSoon: 0, quarantined: 0 },
  training: { required: 0, inDate: 0, expired: 0, dueSoon: 0, missing: 0 },
  risks: { total: 0, open: 0, high: 0, withReviewDate: 0, pastReview: 0 },
  incidents: { total: 0, open: 0, p1: 0, escalated: 0, notInvestigated: 0 },
  audits: { completed: 0, overdue: 0, needsDate: 0, upcoming: 0, next: null },
  reviews: { overdue: 0, needsDate: 0, upcoming: 0, next: null },
  ofi: { total: 0, open: 0 },
  suppliers: { live: 0, approved: 0, docsExpired: 0, docsSoon: 0, docsMissing: 0, evaluationsOverdue: 0 },
  tasks: { dueThisWeek: 0, dueNow: 0, overdue: 0, todayDone: 0, todayTotal: 0 },
};
function item<K extends NavSummaryId>(id: K, facts: Partial<NavFacts[K]>) {
  return summarise(id, { ...empty[id], ...facts }, NOW);
}
/** The visible parts only: grey line, badge, health. */
function seen<K extends NavSummaryId>(id: K, facts: Partial<NavFacts[K]>) {
  const { sub, badge, health, progress } = item(id, facts);
  return JSON.parse(JSON.stringify({ sub, badge, health, progress }));
}
const red = (value: number) => ({ kind: "count", value, tone: "bad" });
const amber = (value: number) => ({ kind: "count", value, tone: "warn" });

describe("nav-summary rules", () => {
  it.each(NAV_SUMMARY_IDS.filter((id) => id !== "tasks"))(
    "%s shows only its label when empty",
    (id) => expect(item(id, {})).toEqual({ id })
  );

  it.each([
    ["tender", { open: 1, questions: 8, ready: 5, dueSoon: 1 }, { sub: "1 bid due in 7 days · 1 open bid", health: 62, badge: amber(1) }],
    ["tender", { open: 2, dueSoon: 2, dueNow: 1 }, { sub: "1 bid due today or late · 1 bid due in 7 days", badge: red(1) }],
    ["tender", { open: 2 }, { sub: "2 bids in progress" }],
    ["documents", { withReviewDate: 24, pastReview: 4, reviewDueSoon: 2 }, { sub: "4 reviews overdue · 2 reviews due in 30 days", health: 83, badge: red(4) }],
    ["documents", { withReviewDate: 24, reviewDueSoon: 1 }, { sub: "1 review due in 30 days", health: 100, badge: amber(1) }],
    ["documents", { withReviewDate: 2 }, { sub: "All within review", health: 100 }],
    ["inventory", { active: 10, withOverdue: 1, overdueChecks: 2, quarantined: 1, dueSoon: 2 }, { sub: "2 checks overdue · 1 quarantined", health: 90, badge: red(2) }],
    ["inventory", { active: 10, quarantined: 1, dueSoon: 2 }, { sub: "1 quarantined · 2 checks due soon", health: 100, badge: amber(3) }],
    ["inventory", { active: 3 }, { sub: "No checks overdue", health: 100 }],
    ["training", { required: 100, inDate: 93, expired: 2, dueSoon: 5, missing: 5 }, { sub: "2 expired · 5 expiring soon", health: 93, badge: red(2) }],
    ["training", { required: 100, inDate: 100, missing: 3 }, { sub: "100% in date", health: 100 }],
    ["risks", { total: 9, open: 7, high: 1, withReviewDate: 4, pastReview: 1 }, { sub: "1 review overdue · 1 high", health: 75, badge: red(1) }],
    ["risks", { total: 9, open: 7, high: 2 }, { sub: "2 high · 7 open", badge: amber(2) }],
    ["risks", { total: 2 }, { sub: "None open" }],
    // P1s, not every open incident.
    ["incidents", { total: 3, open: 3, p1: 1, notInvestigated: 2 }, { sub: "1 P1 open · 2 not investigated", badge: red(1) }],
    ["incidents", { total: 3, open: 1, notInvestigated: 1 }, { sub: "1 not investigated · 1 open", badge: amber(1) }],
    ["incidents", { total: 3, open: 1 }, { sub: "1 open" }],
    ["audits", { completed: 3, overdue: 1, needsDate: 2, next: NOW }, { sub: "1 audit overdue · 2 need a date", health: 50, badge: red(1) }],
    // Undated audits count against health (L9).
    ["audits", { completed: 1, needsDate: 1 }, { sub: "1 needs a date", health: 50, badge: amber(1) }],
    ["audits", { completed: 1, upcoming: 1, next: new Date("2027-01-14T00:00:00Z") }, { sub: "Next 14 Jan 2027", health: 100 }],
    ["reviews", { upcoming: 1, next: new Date("2026-12-31T00:00:00Z") }, { sub: "Next due 31 Dec" }],
    ["reviews", { overdue: 35, upcoming: 2 }, { sub: "35 reviews overdue · 2 upcoming", badge: red(35) }],
    ["ofi", { total: 6, open: 5 }, { sub: "5 open" }],
    ["suppliers", { live: 10, approved: 8, docsExpired: 2, docsMissing: 1, evaluationsOverdue: 1, docsSoon: 2 }, { sub: "2 documents expired · 1 document missing", health: 80, badge: red(4) }],
    ["suppliers", { live: 10, approved: 8, docsSoon: 1 }, { sub: "1 document expiring soon", health: 80, badge: amber(1) }],
    ["suppliers", { live: 10, approved: 8 }, { sub: "8 of 10 approved", health: 80 }],
    ["tasks", {}, { sub: "Nothing due this week", progress: { done: 0, total: 0 } }],
    ["tasks", { dueThisWeek: 5, dueNow: 2, todayDone: 3, todayTotal: 5 }, { sub: "5 due this week", progress: { done: 3, total: 5 }, badge: amber(5) }],
    ["tasks", { dueThisWeek: 5, dueNow: 2, overdue: 1 }, { sub: "1 overdue · 4 due this week", progress: { done: 0, total: 0 }, badge: red(1) }],
  ] as const)("%s %j", (id, facts, expected) => {
    expect(seen(id as NavSummaryId, facts as never)).toEqual(expected);
  });

  it("never sends a dot: every badge is a count", () => {
    for (const id of NAV_SUMMARY_IDS) {
      const facts = Object.fromEntries(
        Object.entries(empty[id]).map(([k, v]) => [k, typeof v === "number" ? 3 : v])
      );
      const badge = summarise(id, facts as never, NOW).badge;
      if (badge) expect(badge.kind).toBe("count");
    }
  });

  it("sends the breakdown and status the hover card reads", () => {
    expect(item("inventory", { active: 4, withOverdue: 1, overdueChecks: 1, dueSoon: 2 })).toMatchObject({
      status: "action",
      lines: [
        { key: "overdueChecks", label: "check overdue", count: 1, tone: "bad" },
        { key: "dueSoon", label: "checks due soon", count: 2, tone: "soon" },
      ],
    });
    expect(item("audits", { completed: 1, needsDate: 1 }).status).toBe("soon");
    expect(item("ofi", { total: 1, open: 1 })).toMatchObject({ status: "ok", lines: [{ key: "open", tone: "info" }] });
  });

  it("compliance shows the weakest standard when nothing has lapsed", () => {
    const standards = [
      { name: "ISO 9001", sustained: 23, total: 25 },
      { name: "ISO 45001", sustained: 1, total: 2 },
    ];
    expect(seen("compliance", { standards, inPlace: 24 })).toEqual({
      sub: "ISO 45001 · 50% sustained",
      health: 50,
    });
    expect(seen("compliance", { standards, lapsed: 3, atRisk: 1, inPlace: 24 })).toEqual({
      sub: "3 clauses lapsed · 1 clause at risk",
      health: 50,
      badge: red(3),
    });
  });

  it("never rounds up to 100%", () => {
    expect(item("training", { required: 1000, inDate: 999 }).health).toBe(99);
  });
});

describe("nav-summary service", () => {
  afterEach(() => vi.useRealTimers());
  const alice = { subjectId: "a", organizationId: "org1" };
  function setup(overrides: Partial<NavFactsProviders> = {}) {
    const providers = Object.fromEntries(
      NAV_SUMMARY_IDS.map((id) => [id, vi.fn().mockResolvedValue(empty[id])])
    ) as unknown as NavFactsProviders;
    Object.assign(providers, overrides);
    const logger = { warn: vi.fn() };
    let time = NOW.getTime();
    const service = createNavSummaryService({ providers, logger, now: () => new Date(time) });
    return { service, providers, logger, advance: (ms: number) => (time += ms) };
  }
  const ids = (s: { items: Array<{ id: string }> }) => s.items.map((i) => i.id);

  it("omits forbidden modules without logging", async () => {
    const { service, logger } = setup({ risks: vi.fn().mockRejectedValue(new ForbiddenError()) });
    expect(ids(await service.getSummary(alice))).toEqual(NAV_SUMMARY_IDS.filter((i) => i !== "risks"));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("omits and logs a failing module, then retries it", async () => {
    const risks = vi.fn().mockRejectedValueOnce(new Error("db")).mockResolvedValue(empty.risks);
    const { service, logger } = setup({ risks });
    expect(ids(await service.getSummary(alice))).not.toContain("risks");
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(ids(await service.getSummary(alice))).toContain("risks");
  });

  it("survives a provider that throws synchronously", async () => {
    const { service } = setup({ ofi: () => { throw new Error("sync"); } });
    expect((await service.getSummary(alice)).items).toHaveLength(NAV_SUMMARY_IDS.length - 1);
  });

  it("caches per user, per organisation and per module, for 30s", async () => {
    const { service, providers, advance } = setup();
    await service.getSummary(alice, ["risks"]);
    await service.getSummary(alice, ["risks"]);
    expect(providers.risks).toHaveBeenCalledTimes(1);
    await service.getSummary({ ...alice, subjectId: "b" }, ["risks"]);
    await service.getSummary({ ...alice, organizationId: "org2" }, ["risks"]);
    expect(providers.risks).toHaveBeenCalledTimes(3);
    expect(providers.ofi).not.toHaveBeenCalled();
    advance(30_001);
    await service.getSummary(alice, ["risks"]);
    expect(providers.risks).toHaveBeenCalledTimes(4);
  });

  it("does not cache a read that was in flight during a change", async () => {
    let release!: (f: NavFacts["ofi"]) => void;
    const ofi = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockResolvedValue({ total: 2, open: 2 });
    const { service } = setup({ ofi });
    const stale = service.getSummary(alice, ["ofi"]);
    service.invalidate("org1");
    release({ total: 1, open: 1 });
    await stale;
    expect((await service.getSummary(alice, ["ofi"])).items[0]?.sub).toBe("2 open");
  });

  it("requires a session with an organisation", async () => {
    const { service } = setup();
    await expect(service.getSummary(null)).rejects.toMatchObject({ statusCode: 401 });
    await expect(service.getSummary({ subjectId: "a" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("nav-summary adapters", () => {
  it("counts a lapsed clause once across standards, and only my tasks", async () => {
    const list = vi.fn().mockResolvedValue({ total: 1 });
    const deny = { allow: vi.fn().mockResolvedValue(false) };
    const providers = createNavFactsProviders({
      authorizer: deny,
      tasks: { list },
      liveCompliance: {
        health: async () => ({
          standards: [{ standard: "ISO 9001", sustained: 1, total: 2 }],
          clauses: [
            { clause: "7.2", status: "lapsed" },
            { clause: "7.2", status: "lapsed" },
            { clause: "8.1", status: "risk" },
          ],
        }),
      },
    } as never);
    const me = { subjectId: "me", organizationId: "org1" };
    expect(await providers.compliance(me)).toMatchObject({ lapsed: 1, atRisk: 1, inPlace: 0 });
    await providers.tasks(me);
    for (const [, query] of list.mock.calls) {
      expect(query).toMatchObject({ assigneeId: "me" });
      expect(["complete", "incomplete"]).toContain(query.statusPreset);
    }
    // By due date: overdue 2 open / 4 done; by today 4 open / 7 done; week 9 open.
    const startToday = new Date().setUTCHours(0, 0, 0, 0);
    list.mockImplementation(async (_: unknown, q: { statusPreset: string; dueBefore: Date }) => {
      const days = Math.floor((q.dueBefore.getTime() - startToday) / 86_400_000);
      const open = days < 0 ? 2 : days === 0 ? 4 : 9;
      const done = days < 0 ? 4 : 7;
      return { total: q.statusPreset === "complete" ? done : open };
    });
    expect(await providers.tasks(me)).toEqual({ dueThisWeek: 9, dueNow: 4, overdue: 2, todayDone: 3, todayTotal: 5 });
    // The two adapters that read models directly still enforce permissions.
    await expect(providers.training(me)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(providers.documents(me)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
