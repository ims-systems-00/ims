import { describe, expect, it } from "vitest";
import { buildForecast, type ForecastItem } from "../src/modules/relyable/lib/forecast";
import { compute, defaultScope, TYPES, applicability } from "../src/modules/relyable/lib/relyable-rules";
import { inventoryLapses, trainingLapses } from "../src/modules/relyable/lib/upcoming-lapses";
import { createRelyableService } from "../src/modules/relyable/services/relyable.service";
import type { UpcomingLapse } from "../src/modules/relyable/types";

const now = new Date("2026-12-01T09:00:00Z");
const scope = defaultScope({ sic: ["25620"], employees: 50 });
const day = (n: number) => new Date(now.getTime() + n * 864e5).toISOString().slice(0, 10);

/** Full marks on everything, all read from modules so nothing ages. */
function full(): ForecastItem[] {
  return Object.keys(TYPES)
    .filter((t) => applicability(scope).items[t] !== "na")
    .map((type) => ({
      type, status: "valid", observedAt: day(0), validUntil: null, level: 3,
      payload: { ok: 10, total: 10 }, source: "module:test",
    }));
}
const replace = (type: string, over: Partial<ForecastItem>) =>
  full().map((i) => (i.type === type ? { ...i, ...over } : i));
const lapse = (over: Partial<UpcomingLapse>): UpcomingLapse => ({
  id: "l", type: "training.competence", day: day(8), count: 2, effect: "lost",
  title: "Forklift expires for 2 people", resource: "training", href: "/training", ...over,
});
const run = (items: ForecastItem[], lapses: UpcomingLapse[] = []) =>
  buildForecast({ scope, facts: {}, items, lapses, now, days: 90 });

describe("buildForecast", () => {
  it("starts from exactly today's rating and stays flat when nothing is due", () => {
    const f = run(full());
    expect(f.baseline.score).toBe(compute({ scope, items: full(), now }).score);
    expect(f.points).toHaveLength(90);
    expect(new Set(f.points.map((p) => p.score))).toEqual(new Set([f.baseline.score]));
    expect(f.events).toEqual([]);
  });

  it("drops on the day a record lapses, not before", () => {
    const f = run(full(), [lapse({})]);
    expect(f.points[6]!.score).toBe(f.baseline.score);
    expect(f.points[7]!.day).toBe(day(8));
    expect(f.points[7]!.score).toBeLessThan(f.baseline.score);
    expect(f.events[0]).toMatchObject({ day: day(8), kind: "lapse", title: "Forklift expires for 2 people" });
  });

  it("matches the real engine on the day mandatory evidence runs out, with its cap", () => {
    const items = replace("fin.insurance.el", { validUntil: day(38), source: "api" });
    const f = run(items);
    const real = compute({ scope, items, now: new Date(now.getTime() + 38 * 864e5) });
    expect(f.points[37]!.score).toBe(real.score);
    expect(f.points[37]).toMatchObject({ capped: true });
    expect(f.points[36]!.capped).toBe(false);
    expect(f.events.map((e) => e.title)).toEqual(["Employers' liability insurance lapses"]);
  });

  it("decays only evidence nobody re-reads, as a single event", () => {
    const f = run(replace("fire.test", { source: "api" }));
    expect(f.events).toHaveLength(1);
    expect(f.events[0]).toMatchObject({ kind: "decay", type: "fire.test" });
    expect(f.events[0]!.steps.length).toBeGreaterThan(1);
  });

  it("attributes every lost point: steps always sum to the drop", () => {
    const items = full().map((i) =>
      i.type === "fin.insurance.el" ? { ...i, validUntil: day(20), source: "api" }
      : i.type === "cert.iso9001" ? { ...i, validUntil: day(20), source: "api" }
      : ["fire.test", "safety.inspection", "infosec.mfa"].includes(i.type) ? { ...i, source: "api" }
      : i
    );
    const f = run(items, [
      lapse({}), lapse({ id: "b", type: "asset.loler", day: day(20), count: 4 }),
      lapse({ id: "c", type: "training.induction", day: day(33), count: 3, effect: "added" }),
    ]);
    for (const p of f.points) {
      const lost = f.events.flatMap((e) => e.steps).filter((s) => s.day <= p.day).reduce((n, s) => n + s.points, 0);
      expect(f.baseline.score - p.score).toBe(lost);
    }
    expect(f.points.at(-1)!.score).toBeLessThan(f.baseline.score);
  });

  it("lists a lapse that costs nothing, and ignores types with no evidence", () => {
    const items = full().filter((i) => i.type !== "training.competence");
    const f = run(items, [lapse({})]);
    expect(f.events[0]!.steps).toEqual([]);
    expect(f.points.at(-1)!.score).toBe(f.baseline.score);
  });
});

describe("upcoming lapses", () => {
  const window = { today: day(0), to: day(90) };
  const model = (over: object = {}) => ({
    settings: { leadDays: 60, inductionDays: 14 },
    competencies: [{ id: "c1", key: "flt", name: "Forklift", months: 12, evidence: "Licence / card" }],
    roles: [{ id: "all", key: "all", mandatory: ["c1"], desirable: [] }],
    people: ["p1", "p2"].map((id) => ({ id, name: `Name ${id}`, status: "Active", roles: [], extra: [], exempt: [], start: "2020-01-01" })),
    records: ["p1", "p2"].map((personId) => ({ personId, cid: "c1", date: "2026-01-10", result: "Pass", toVerify: false })),
    sessions: [], log: [], ...over,
  }) as never;
  const session = (over: object = {}) => ({ cid: "c1", date: "2027-01-05", status: "Planned", attendees: ["p1"], rsvp: {}, ...over });

  it("groups people, names nobody, and lapses the day after expiry", () => {
    const out = trainingLapses(model(), window);
    expect(out.map((l) => [l.type, l.day, l.count])).toEqual([
      ["training.competence", "2027-01-11", 2], ["training.licence", "2027-01-11", 2],
    ]);
    expect(out[0]!.title).toBe("Forklift expires for 2 people");
    expect(JSON.stringify(out)).not.toContain("Name p1");
  });

  it("treats a booked renewal as done, unless declined, cancelled or too late", () => {
    const count = (s: object) => trainingLapses(model({ sessions: [session(s)] }), window)[0]!.count;
    expect(count({})).toBe(1);
    expect(count({ rsvp: { p1: { status: "declined" } } })).toBe(2);
    expect(count({ status: "Cancelled" })).toBe(2);
    expect(count({ date: "2027-01-12" })).toBe(2);
  });

  it("reports only checks currently in date and due inside the window", () => {
    const row = (over: object) => ({ assetId: "a", name: "Hoist H-02", category: "Lifting equipment", checkName: "LOLER", state: "ok", nextDue: "2027-01-12", ...over });
    const out = inventoryLapses([row({}), row({ state: "over", nextDue: "2026-11-01" }), row({ nextDue: "2027-06-01" }), row({ category: "IT" })] as never, window);
    expect(out.map((l) => [l.day, l.title])).toEqual([["2027-01-13", "LOLER overdue: Hoist H-02"]]);
  });
});

describe("getForecast", () => {
  const today = new Date().toISOString().slice(0, 10);
  const make = (allow: (r: string) => boolean, failing = false) =>
    createRelyableService({
      settings: { getOrCreate: async () => ({ scope, facts: {} }) },
      evidence: { current: async () => full().map((i) => ({ ...i, observedAt: today, id: i.type })) },
      snapshots: new Proxy({}, { get: () => () => { throw new Error("forecast must not touch snapshots"); } }),
      authorizer: { allow: async (c: { resourceType: string }) => allow(c.resourceType) },
      lapses: [
        { key: "training", upcoming: async () => [lapse({ day: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) })] },
        ...(failing ? [{ key: "inventory", upcoming: async () => { throw new Error("x"); } }] : []),
      ],
    } as never);
  const identity = { subjectId: "u", organizationId: "o" } as never;

  it("hides record names without module access but keeps the points", async () => {
    const open = await make(() => true).getForecast(identity, 90);
    const hidden = await make((r) => r === "relyable").getForecast(identity, 90);
    expect(open.events[0]!.title).toContain("Forklift");
    expect(JSON.stringify(hidden)).not.toMatch(/Forklift|"\/training"/);
    expect(hidden.points.map((p) => p.score)).toEqual(open.points.map((p) => p.score));
  });

  it("reports unreadable modules and refuses without access", async () => {
    expect((await make(() => true, true).getForecast(identity, 90)).unavailable).toEqual(["inventory"]);
    await expect(make(() => false).getForecast(identity, 90)).rejects.toThrow();
  });
});
