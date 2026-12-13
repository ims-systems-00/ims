/**
 * Release 4 Dec 2026, "Live updates rounds 1 and 2": acceptance tests ported
 * from the handover kit (ims-os-kit/tests/actions.test.js, A1–A10) onto the
 * v5 rules. Dates and references follow the real records in the kit.
 */
import { describe, expect, it } from "vitest";
import { evaluateClauses } from "../src/modules/live-compliance/lib/clause-rules";
import { buildAdvice } from "../src/modules/live-compliance/lib/advice-rules";
import { emptySnapshot } from "../src/modules/live-compliance/services/live-compliance.service";
import {
  auditsSnapshotFromDocs,
  incidentsSnapshotFromDocs,
  reviewsSnapshotFromDocs,
} from "../src/modules/live-compliance/adapters/collectors";
import { countIncidents } from "../src/modules/incidents/lib/incident-counts";
import { calibrationOverview } from "../src/modules/inventory/lib/inventory-rules";
import type { ComplianceSnapshot } from "../src/modules/live-compliance/types";

const TODAY = "2026-12-04";
const snap = (overrides: Partial<ComplianceSnapshot> = {}, today = TODAY): ComplianceSnapshot => ({
  ...emptySnapshot(today, ["ISO 9001", "ISO 14001", "ISO 45001"]),
  ...overrides,
});
const clause = (s: ComplianceSnapshot, key: string) => evaluateClauses(s).get(key)!;

/* ------------------------------ L1: audits ------------------------------ */
const audits = [
  { _id: "666ac256", reference: "AUD-33", type: "Internal", startDate: new Date("2024-10-01"), completed: { status: true, on: new Date("2024-10-10T14:17:57Z") } },
  { _id: "66fe892a", reference: "AUD-38", type: "External", startDate: new Date("2024-11-01"), completed: { status: false } },
];
const booked = { _id: "6b12ac73", reference: "AUD-MX8XSCWT-II0V", type: "Internal", startDate: new Date("2026-12-11"), completed: { status: false } };

describe("L1 internal audit (A1–A3)", () => {
  it("A1 before booking: overdue, Schedule audit, clause 9.2 lapsed", () => {
    const s = snap({ audits: auditsSnapshotFromDocs(audits as never, TODAY) });
    const item = buildAdvice(s).find((a) => a.clause === "9.2")!;
    expect(item.title).toBe("Internal audit overdue");
    expect(item.action).toMatchObject({ label: "Schedule audit" });
    expect(clause(s, "ISO 9001|9.2").status).toBe("lapsed");
  });

  it("A2 booking changes the item at once; 9.2 at risk until completed", () => {
    const s = snap({ audits: auditsSnapshotFromDocs([...audits, booked] as never, TODAY) });
    const items = buildAdvice(s).filter((a) => a.clause === "9.2");
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe("audit-booked-6b12ac73");
    expect(items[0]!.title).toBe("Internal audit booked for 11 Dec 2026");
    expect(items[0]!.action).toMatchObject({ label: "Open audit", href: "/audits/internal?audit=6b12ac73" });
    expect(clause(s, "ISO 9001|9.2").status).toBe("risk");
  });

  it("A3 a booked date that passes is overdue again; completing it clears it", () => {
    const later = "2026-12-15";
    const missed = snap({ audits: auditsSnapshotFromDocs([...audits, booked] as never, later) }, later);
    expect(buildAdvice(missed).find((a) => a.clause === "9.2")!.title).toMatch(/booked for 11 Dec 2026 and not completed/);
    expect(clause(missed, "ISO 9001|9.2").status).toBe("lapsed");

    const done = { ...booked, completed: { status: true, on: new Date("2026-12-11T15:00:00Z") } };
    const cleared = snap({ audits: auditsSnapshotFromDocs([...audits, done] as never, later) }, later);
    expect(buildAdvice(cleared).some((a) => a.clause === "9.2")).toBe(false);
    expect(clause(cleared, "ISO 9001|9.2").status).toBe("sus");
  });
});

/* ---------------------------- L22: reviews ---------------------------- */
describe("L22 management reviews", () => {
  const held = { _id: "mr1", title: "2026 review", date: new Date("2026-03-01"), interval: "Annually", completed: { status: true, on: new Date("2026-03-02") } };
  const overdue = Array.from({ length: 35 }, (_, i) => ({
    _id: `old${i}`,
    title: `Monthly review ${i + 1}`,
    date: new Date(Date.UTC(2023, i, 1)),
    interval: "Monthly",
    completed: { status: false },
  }));

  it("35 overdue scheduled reviews are not 'Sustained' and reach the brief as one item", () => {
    const s = snap({ reviews: reviewsSnapshotFromDocs([held, ...overdue] as never, TODAY) });
    expect(clause(s, "ISO 9001|9.3").status).toBe("risk");
    expect(clause(s, "ISO 9001|9.3").detail).toMatch(/35 scheduled reviews overdue/);
    const items = buildAdvice(s).filter((a) => a.id.startsWith("mr-overdue"));
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("35 scheduled management reviews overdue");
    expect(items[0]!.severity).toBe("high");
  });

  it("sustained once nothing is overdue", () => {
    const s = snap({ reviews: reviewsSnapshotFromDocs([held] as never, TODAY) });
    expect(clause(s, "ISO 9001|9.3").status).toBe("sus");
  });
});

/* -------------------------- L12 / L23: incidents ------------------------- */
describe("L12 / L23 incidents", () => {
  it("one definition: open excludes escalated, unresolved is both, missing investigation is not investigated", () => {
    expect(
      countIncidents([
        { resolved: false, escalated: false, priority: "P1", investigationStatus: null },
        { resolved: false, escalated: true, priority: "P2", investigationStatus: "in_progress" },
        { resolved: true, escalated: false, priority: "P1", investigationStatus: null },
      ])
    ).toEqual({ total: 3, open: 1, escalated: 1, unresolved: 2, resolved: 1, p1: 1, notInvestigated: 1 });
  });

  it("an old open P1 reaches the brief as high, now", () => {
    const s = snap({
      incidents: incidentsSnapshotFromDocs([
        { _id: "i1", reference: "INC-0007", title: "Forklift collision", priority: "P1", raisedOn: new Date("2026-11-10"), resolved: { status: false }, investigation: { status: "in_progress" } },
      ] as never),
    });
    const item = buildAdvice(s).find((a) => a.id === "inc-p1-i1")!;
    expect(item.severity).toBe("high");
    expect(item.title).toBe('INC-0007: P1 "Forklift collision" open for 24 days');
    expect(item.action).toMatchObject({ label: "Open incident", href: "/incidents?incident=i1" });
  });
});

/* ------------------------------ L11: calibration ------------------------------ */
describe("L11 calibration", () => {
  it("a calibration check makes it measuring equipment, and quarantined is not calibrated", () => {
    const rows = [
      { assetId: "a1", tag: "TW-02", stage: "In service", checkName: "Calibration", state: "ok" },
      { assetId: "a1", tag: "TW-02", stage: "In service", checkName: "Visual check", state: "over" },
      { assetId: "a2", tag: "GA-01", stage: "Quarantined", checkName: "Annual calibration", state: "ok" },
      { assetId: "a3", tag: "FL-01", stage: "In service", checkName: "LOLER", state: "over" },
    ] as never;
    expect(calibrationOverview(rows)).toEqual({ instruments: 2, outOfCalibration: ["GA-01"] });
  });

  it("clause 7.1.5 agrees with the module", () => {
    const check = (stage: string, nextDue: string | null) => ({
      assetId: "a2", tag: "GA-01", name: "Gas analyser", category: "Plant", measuring: true,
      stage, checkName: "Annual calibration", basis: "", nextDue, lastResult: "Pass",
    });
    const s = (stage: string, nextDue: string | null) => snap({ inventory: { tracked: true, assetCount: 1, checks: [check(stage, nextDue)] } });
    expect(clause(s("In service", "2027-06-01"), "ISO 9001|7.1.5").status).toBe("sus");
    expect(clause(s("Quarantined", "2027-06-01"), "ISO 9001|7.1.5").status).toBe("risk");
    expect(clause(s("In service", null), "ISO 9001|7.1.5").detail).toMatch(/never calibrated/);
  });
});

/* ------------------------------ L31: OFIs ------------------------------- */
describe("L31 improvements (OFI) and clause 10.3", () => {
  const ofi = (items: Array<{ id: string; ownerId: string | null; lastUpdated: string }>) => ({
    tracked: true,
    items: items.map((o) => ({ ...o, reference: `OFI-${o.id}`, title: `Improve ${o.id}` })),
  });

  it("an unowned OFI puts 10.3 at risk and asks for an owner", () => {
    const s = snap({ ofi: ofi([{ id: "1", ownerId: null, lastUpdated: "2026-12-01" }]) });
    expect(clause(s, "ISO 9001|10.3")).toMatchObject({ status: "risk" });
    expect(clause(s, "ISO 9001|10.3").detail).toMatch(/without an owner: OFI-1/);
    const item = buildAdvice(s).find((a) => a.id === "ofi-owner-1")!;
    expect(item.module).toBe("ofi");
    expect(item.action).toMatchObject({ label: "Assign an owner", href: "/ofi?ofi=1" });
  });

  it("many unowned OFIs are one grouped item", () => {
    const s = snap({
      ofi: ofi(["1", "2", "3", "4", "5"].map((id) => ({ id, ownerId: null, lastUpdated: "2026-12-01" }))),
    });
    const items = buildAdvice(s).filter((a) => a.id.startsWith("ofi-owner-"));
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("5 improvements have no owner");
  });

  it("an owned OFI untouched for 60+ days has stalled; recent and owned is sustained", () => {
    const stale = snap({ ofi: ofi([{ id: "9", ownerId: "u1", lastUpdated: "2026-09-01" }]) });
    expect(clause(stale, "ISO 9001|10.3").status).toBe("risk");
    expect(buildAdvice(stale).find((a) => a.id === "ofi-stale-9")?.severity).toBe("low");
    const fine = snap({ ofi: ofi([{ id: "9", ownerId: "u1", lastUpdated: "2026-11-20" }]) });
    expect(clause(fine, "ISO 9001|10.3").status).toBe("sus");
    expect(buildAdvice(fine).some((a) => a.module === "ofi")).toBe(false);
  });
});
