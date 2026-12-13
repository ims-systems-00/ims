/**
 * The "Incidents" row used to score food hygiene, safety inspections and fire
 * tests, none of which incidents feed. These pin down the fix: incident
 * handling is scored from incident records, items nothing can record never
 * count against anyone, and every row holds only what it says.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  applicability,
  compute,
  contributions,
  defaultScope,
  raiseCandidates,
  registerEvidenceFromFacts,
  type ScoreEvidenceItem,
} from "../src/modules/relyable/lib/relyable-rules";
import {
  aggregateIncidentEvidence,
  aggregateIncidentHandling,
  aggregateInventoryEvidence,
  incidentGapNames,
  incidentStanding,
  type IncidentHandlingRow,
} from "../src/modules/relyable/lib/collectors-aggregate";
import { describeRaise } from "../src/modules/relyable/lib/raise-guide";
import { whatIf } from "../src/modules/relyable/lib/relyable-rules";
import type { ScheduleRow } from "../src/modules/inventory/types";

const now = new Date("2026-12-11T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function incident(over: Partial<IncidentHandlingRow> = {}): IncidentHandlingRow {
  return {
    reference: "INC-1",
    priority: "P3",
    incidentType: "Near miss",
    raisedOn: daysAgo(40),
    resolved: { status: true, on: daysAgo(30) },
    investigation: null,
    ...over,
  };
}

function scope() {
  const s = defaultScope({ sic: ["25620"], employees: 120 });
  s.attrs.premises = 1;
  s.attrs.employs = 1;
  return s;
}

describe("incident handling measure", () => {
  it("counts an incident resolved inside its priority's target", () => {
    expect(incidentStanding(incident(), now)).toBe("onTime");
  });

  it("leaves an open incident inside its target out of the score", () => {
    const fresh = incident({ priority: "P1", raisedOn: daysAgo(3), resolved: { status: false, on: null } });
    expect(incidentStanding(fresh, now)).toBe("pending");
    expect(aggregateIncidentHandling([incident(), fresh], now)).toMatchObject({ ok: 1, total: 1, pending: 1, score: 1 });
  });

  it("flags an open incident past its target as overdue", () => {
    const late = incident({ priority: "P1", raisedOn: daysAgo(10), resolved: { status: false, on: null } });
    expect(incidentStanding(late, now)).toBe("overdue");
  });

  it("gives half credit to an incident resolved after its target", () => {
    const late = incident({ priority: "P2", raisedOn: daysAgo(60), resolved: { status: true, on: daysAgo(30) } });
    expect(incidentStanding(late, now)).toBe("late");
    expect(aggregateIncidentHandling([incident(), late], now).score).toBe(0.75);
  });

  it("needs an investigation with a root cause for a major injury", () => {
    expect(incidentStanding(incident({ incidentType: "Major injury" }), now)).toBe("investigation");
    const blank = incident({ incidentType: "Major injury", investigation: { status: "done", rootCause: "  " } });
    expect(incidentStanding(blank, now)).toBe("investigation");
    const done = incident({ incidentType: "Major injury", investigation: { status: "done", rootCause: "Guard removed" } });
    expect(incidentStanding(done, now)).toBe("onTime");
  });

  it("scores the last 12 months, plus anything still open however old", () => {
    const rows = [
      incident(),
      incident({ reference: "INC-OLD", raisedOn: daysAgo(400), resolved: { status: true, on: daysAgo(399) } }),
      incident({ reference: "INC-STALE", raisedOn: daysAgo(500), resolved: { status: false, on: null } }),
    ];
    expect(aggregateIncidentHandling(rows, now)).toMatchObject({ ok: 1, total: 2, overdue: 1, score: 0.5 });
  });

  it("names only incidents the org can still act on, overdue first", () => {
    const rows = [
      incident({ reference: "INC-LATE", priority: "P2", raisedOn: daysAgo(60), resolved: { status: true, on: daysAgo(30) } }),
      incident({ reference: "INC-INV", incidentType: "Dangerous occurrence" }),
      incident({ reference: "INC-OPEN", priority: "P1", raisedOn: daysAgo(20), resolved: { status: false, on: null } }),
    ];
    expect(incidentGapNames(rows, now)[0]!.names).toEqual([
      "INC-OPEN (overdue)",
      "INC-INV (needs investigation)",
    ]);
  });
});

/**
 * Replays the reported case: an org with mostly overdue incidents raises and
 * resolves new ones, and resolves old overdue ones. Every resolve must raise
 * the rating; raising an incident must not move it.
 */
describe("resolving incidents raises the rating", () => {
  const overdue = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      incident({ reference: `INC-O${i}`, priority: "P2", raisedOn: daysAgo(150), resolved: { status: false, on: null } })
    );
  const rate = (rows: IncidentHandlingRow[]) =>
    compute({
      scope: scope(),
      items: [
        ...registerEvidenceFromFacts({}, "2026-12-11"),
        ...(aggregateIncidentEvidence(rows, true, now) as ScoreEvidenceItem[]),
      ],
      now,
    }).raw;

  it("raising a new incident does not move the rating", () => {
    const before = [...overdue(20), ...Array.from({ length: 6 }, (_, i) => incident({ reference: `INC-H${i}` }))];
    const raised = incident({ reference: "INC-NEW", priority: "P1", raisedOn: daysAgo(0), resolved: { status: false, on: null } });
    expect(rate([...before, raised])).toBe(rate(before));
  });

  it("resolving a new incident on time raises it", () => {
    const base = [...overdue(20), ...Array.from({ length: 6 }, (_, i) => incident({ reference: `INC-H${i}` }))];
    const open = incident({ reference: "INC-NEW", priority: "P1", raisedOn: daysAgo(0), resolved: { status: false, on: null } });
    const resolved = { ...open, resolved: { status: true, on: now } };
    expect(rate([...base, resolved])).toBeGreaterThan(rate([...base, open]));
  });

  it("resolving an overdue incident raises the item every time, and the rating overall", () => {
    const itemScore = (rows: IncidentHandlingRow[]) =>
      compute({
        scope: scope(),
        items: [
          ...registerEvidenceFromFacts({}, "2026-12-11"),
          ...(aggregateIncidentEvidence(rows, true, now) as ScoreEvidenceItem[]),
        ],
        now,
      }).explain.find((x) => x.type === "incident.handling")!.score;
    let rows = overdue(20);
    const start = rate(rows);
    let lastItem = itemScore(rows);
    let lastRate = start;
    for (let i = 0; i < 5; i += 1) {
      rows = rows.map((r, j) => (j === i ? { ...r, resolved: { status: true, on: now } } : r));
      expect(itemScore(rows)).toBeGreaterThan(lastItem);
      // One of 20 at half credit is under a rating point: it may round away,
      // but the rating never goes down.
      expect(rate(rows)).toBeGreaterThanOrEqual(lastRate);
      lastItem = itemScore(rows);
      lastRate = rate(rows);
    }
    expect(lastRate).toBeGreaterThan(start);
  });

  it("a first on-time incident never lowers the rating of an all-overdue org", () => {
    const rows = overdue(5);
    const withOne = [...rows, incident({ reference: "INC-GOOD" })];
    expect(rate(withOne)).toBeGreaterThan(rate(rows));
  });
});

describe("incident evidence on the ledger", () => {
  it("emits nothing for an org that has never had incidents", () => {
    expect(aggregateIncidentEvidence([], false, now)).toEqual([]);
  });

  it("writes an idle row when incidents age out, which then scores nothing", () => {
    const [idle] = aggregateIncidentEvidence([], true, now);
    expect(idle).toMatchObject({ type: "incident.handling", payload: { idle: true } });
    const base = registerEvidenceFromFacts({}, "2026-12-11");
    const without = compute({ scope: scope(), items: base, now });
    const withIdle = compute({
      scope: scope(),
      items: [...base, { ...idle!, observedAt: idle!.observedAt } as ScoreEvidenceItem],
      now,
    });
    expect(withIdle.score).toBe(without.score);
    expect(withIdle.explain.some((x) => x.type === "incident.handling")).toBe(false);
  });

  it("raises the rating when incidents are handled well, and not when there are none", () => {
    const base = registerEvidenceFromFacts({}, "2026-12-11");
    const none = compute({ scope: scope(), items: base, now });
    const handled = aggregateIncidentEvidence([incident(), incident({ reference: "INC-2" })], false, now);
    const good = compute({ scope: scope(), items: [...base, ...(handled as ScoreEvidenceItem[])], now });
    const poorRows = [incident(), incident({ reference: "INC-2", priority: "P1", raisedOn: daysAgo(20), resolved: { status: false, on: null } })];
    const poor = compute({
      scope: scope(),
      items: [...base, ...(aggregateIncidentEvidence(poorRows, false, now) as ScoreEvidenceItem[])],
      now,
    });
    expect(good.score).toBeGreaterThan(none.score);
    expect(poor.score).toBeLessThan(good.score);
  });

  it("never suggests recording incidents, only handling the ones held", () => {
    const base = registerEvidenceFromFacts({}, "2026-12-11");
    expect(raiseCandidates({ scope: scope(), items: base })).not.toContain("incident.handling");
    const partial = aggregateIncidentEvidence(
      [incident({ priority: "P1", raisedOn: daysAgo(20), resolved: { status: false, on: null } })],
      false,
      now
    ) as ScoreEvidenceItem[];
    const items = [...base, ...partial];
    expect(raiseCandidates({ scope: scope(), items })).toContain("incident.handling");
    const task = describeRaise(whatIf({ scope: scope(), items, now }, "incident.handling"), items, now);
    expect(task.title).toBe("Close out overdue incidents");
    expect(task.action).toEqual({ kind: "link", href: "/incidents?status=Open", cta: "Review open incidents" });
  });
});

describe("rows only score what they say", () => {
  it("the incidents row holds incident records only", () => {
    expect(MODULES.incidents!.name).toBe("Incident management");
    expect(MODULES.incidents!.types).toEqual(["incident.handling"]);
    expect(MODULES.documents!.types).toContain("food.hygiene");
    expect(MODULES.inventory!.types).toEqual(expect.arrayContaining(["fire.test", "safety.inspection"]));
  });

  it("items no module records are optional, never a 0 against the org", () => {
    const ap = applicability(scope());
    for (const t of ["safety.inspection", "infosec.mfa"]) expect(ap.items[t]).toBe("optional");
    const snap = compute({ scope: scope(), items: registerEvidenceFromFacts({}, "2026-12-11"), now });
    const inventory = contributions(snap, scope()).modules.find((m) => m.id === "inventory")!;
    const inspection = inventory.items.find((i) => i.type === "safety.inspection")!;
    expect(inspection).toMatchObject({ available: false, max: 0 });
    expect(snap.explain.some((x) => x.type === "safety.inspection")).toBe(false);
  });

  it("still counts an unsourced item when evidence arrives through the API", () => {
    const items: ScoreEvidenceItem[] = [
      ...registerEvidenceFromFacts({}, "2026-12-11"),
      { type: "safety.inspection", status: "valid", observedAt: "2026-12-10", level: 2 },
    ];
    const snap = compute({ scope: scope(), items, now });
    const inventory = contributions(snap, scope()).modules.find((m) => m.id === "inventory")!;
    expect(inventory.items.find((i) => i.type === "safety.inspection")).toMatchObject({ available: true });
    expect(snap.explain.find((x) => x.type === "safety.inspection")?.score).toBeGreaterThan(0);
  });

  it("fire safety checks come from Inventory's Fire & safety equipment", () => {
    const row = (state: ScheduleRow["state"], name: string): ScheduleRow => ({
      assetId: name, tag: name, name, category: "Fire & safety", stage: "in-use" as ScheduleRow["stage"],
      checkName: "Visual check", basis: "", intervalMonths: 1, lastDate: null, lastResult: null,
      lastRef: null, nextDue: null, state,
    });
    const fire = aggregateInventoryEvidence([row("ok", "Ext 1"), row("over", "Ext 2")], now)
      .find((e) => e.type === "fire.test");
    expect(fire).toMatchObject({ status: "partial", payload: { ok: 1, total: 2 }, source: "module:inventory" });
  });
});
