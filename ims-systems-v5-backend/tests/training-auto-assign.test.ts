/**
 * Training Courses, Phase 2: auto-assign follows the matrix rules exactly
 * (exemptions, induction grace, extra courses, Pre-start, renewals, leavers).
 * Fixtures are built here.
 */
import { describe, expect, it } from "vitest";
import { autoAssignments, countByReason } from "../src/modules/training/lib/course-rules";
import { DEFAULT_SETTINGS } from "../src/modules/training/lib/training-rules";
import type {
  TrainingCompetency,
  TrainingModel,
  TrainingPerson,
  TrainingRecord,
} from "../src/modules/training/types";

const NOW = new Date("2026-12-15T09:00:00Z");

function comp(id: string, months: number): TrainingCompetency {
  return {
    id, organizationId: "o", key: id, name: id.toUpperCase(), months, evidence: "Assessment",
    basis: "", covers: [], quiz: [], description: "", provider: "", archived: false, custom: true,
    createdAt: "", updatedAt: "",
  };
}

function person(id: string, over: Partial<TrainingPerson> = {}): TrainingPerson {
  return {
    id, organizationId: "o", name: id, roles: ["op"], site: "S", manager: "", start: "2024-01-01",
    email: "", status: "Active", end: "", extra: [], exempt: [], external: false, company: "",
    userId: null, hist: [], createdAt: "", updatedAt: "", ...over,
  };
}

function rec(personId: string, cid: string, date: string): TrainingRecord {
  return {
    id: `${personId}-${cid}`, organizationId: "o", personId, cid, date, result: "Pass", provider: "",
    ref: "", fileId: null, verifiedBy: "x", verifiedById: null, verifiedAt: null, enteredById: null,
    acknowledged: false, note: "", toVerify: false, t: "", createdAt: "", updatedAt: "",
  };
}

function model(people: TrainingPerson[], records: TrainingRecord[] = []): TrainingModel {
  return {
    org: "o",
    settings: { ...DEFAULT_SETTINGS, leadDays: 60, inductionDays: 14 },
    competencies: [comp("fire", 12), comp("gdpr", 12), comp("forklift", 36), { ...comp("old", 12), archived: true }],
    roles: [
      { id: "op", organizationId: "o", key: "op", name: "Operator", mandatory: ["fire", "old"], desirable: ["forklift"], description: "", createdAt: "", updatedAt: "" },
    ],
    people,
    records,
    sessions: [],
  };
}

const run = (M: TrainingModel, open: { personId: string; cid: string }[] = [], withContent = new Set(["fire"])) =>
  autoAssignments({ M, open, withContent, missingDueDays: 30, now: NOW });

describe("autoAssignments", () => {
  it("assigns a never-done mandatory course, due after missingDueDays; desirable and archived are left out", () => {
    const out = run(model([person("ann")]));
    expect(out).toEqual([{ personId: "ann", cid: "fire", reason: "role", due: "2027-01-14", kind: "course" }]);
  });

  it("uses 'evidence' when the course has no published content", () => {
    const out = run(model([person("ann")]), [], new Set());
    expect(out[0]!.kind).toBe("evidence");
  });

  it("an in-date course is not assigned; one due soon is a renewal due on its expiry", () => {
    expect(run(model([person("ann")], [rec("ann", "fire", "2026-06-01")]))).toEqual([]);
    const soon = run(model([person("ann")], [rec("ann", "fire", "2026-01-20")]));
    expect(soon).toEqual([expect.objectContaining({ reason: "renewal", due: "2027-01-20" })]);
  });

  it("an expired course is a renewal due today", () => {
    const out = run(model([person("ann")], [rec("ann", "fire", "2025-06-01")]));
    expect(out).toEqual([expect.objectContaining({ reason: "renewal", due: "2026-12-15" })]);
  });

  it("a new starter in the induction window is due at the end of it", () => {
    const out = run(model([person("new", { start: "2026-12-10" })]));
    expect(out).toEqual([expect.objectContaining({ reason: "new-starter", due: "2026-12-24" })]);
  });

  it("exempt courses are never assigned; extra courses are; Pre-start counts; leavers don't", () => {
    const out = run(
      model([
        person("ex", { exempt: [{ cid: "fire", reason: "office", by: "x", date: "2026-01-01" }] }),
        person("extra", { roles: [], extra: ["gdpr"] }),
        person("pre", { status: "Pre-start", start: "2027-01-05" }),
        person("gone", { status: "Leaver", end: "2026-11-01" }),
      ])
    );
    expect(out.map((a) => `${a.personId}:${a.cid}`).sort()).toEqual(["extra:gdpr", "pre:fire"]);
  });

  it("skips a course the person already has open", () => {
    expect(run(model([person("ann")]), [{ personId: "ann", cid: "fire" }])).toEqual([]);
  });

  it("counts by reason", () => {
    expect(countByReason([{ reason: "role" }, { reason: "role" }, { reason: "renewal" }])).toEqual({ role: 2, renewal: 1 });
  });
});
