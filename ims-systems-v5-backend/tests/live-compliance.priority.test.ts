import { describe, expect, it, vi } from "vitest";
import type { ControlHealth, ControlHealthRow } from "../src/modules/compliance";
import { buildAdvice } from "../src/modules/live-compliance/lib/advice-rules";
import { suggestWorkday } from "../src/modules/live-compliance/lib/dates";
import {
  familyOf,
  pickTop,
  projectReadiness,
  rankAdvice,
  stakeOf,
} from "../src/modules/live-compliance/lib/priority";
import {
  createLiveComplianceService,
  emptySnapshot,
} from "../src/modules/live-compliance/services/live-compliance.service";
import type { LiveClauseStorePort, SnapshotCollectorPort } from "../src/modules/live-compliance/ports";
import type { LiveComplianceRepository } from "../src/modules/live-compliance/repositories/live-compliance.repository";
import type {
  AdviceItem,
  ComplianceSnapshot,
  LiveClause,
} from "../src/modules/live-compliance/types";
import type { SecurityIdentity } from "../src/security";

const TODAY = "2026-11-26"; // a Thursday

function snapshot(overrides: Partial<ComplianceSnapshot> = {}): ComplianceSnapshot {
  return { ...emptySnapshot(TODAY, ["ISO 9001", "ISO 14001", "ISO 45001"]), ...overrides };
}

const clause = (
  standard: LiveClause["standard"],
  id: string,
  status: LiveClause["status"],
  title = `Clause ${id}`
): LiveClause => ({
  id: `${standard}-${id}`,
  standard,
  clause: id,
  title,
  module: null,
  live: true,
  status,
  detail: "",
  due: null,
  evaluatedAt: null,
});

const item = (overrides: Partial<AdviceItem>): AdviceItem => ({
  id: "x",
  module: "training",
  clause: "7.2",
  standards: ["ISO 9001"],
  severity: "med",
  due: null,
  title: "t",
  why: "w",
  action: { type: "navigate", label: "Open", href: "/" },
  ...overrides,
});

describe("suggestWorkday", () => {
  it("books a week before the deadline, never too soon, never at a weekend", () => {
    expect(suggestWorkday(TODAY, "2026-12-21")).toBe("2026-12-14"); // Monday
    // A week before falls before today + 3 → today + 3 (Sunday) → Monday.
    expect(suggestWorkday(TODAY, "2026-11-30")).toBe("2026-11-30");
    expect(suggestWorkday(TODAY, null)).toBe("2026-12-03");
  });
});

describe("v2 detectors", () => {
  it("adds advice for gaps that used to leave a clause red with nothing to do", () => {
    const advice = buildAdvice(
      snapshot({
        inventory: {
          tracked: true,
          assetCount: 1,
          checks: [
            { assetId: "a1", tag: "T1", name: "Torque wrench", category: "Tools", measuring: true, stage: "In service", checkName: "Calibration", basis: "", nextDue: null, lastResult: null },
          ],
        },
        audits: { ...emptySnapshot(TODAY, []).audits, tracked: true },
        reviews: { ...emptySnapshot(TODAY, []).reviews, tracked: true },
        objectives: { tracked: true, count: 0 },
        legal: { tracked: true, lastReviewedOn: null, reviewIntervalMonths: 12, duties: [{ id: "d1", name: "Waste", hasEvidence: true }] },
        risks: {
          tracked: true,
          reviewTracked: false,
          reviewedPatternAreas: [],
          items: [{ id: "r1", reference: "RSK-1", title: "Falls", nextReviewDate: null, area: null, score: 20 }],
        },
        tasks: {
          tracked: true,
          items: [{ id: "t1", reference: "TSK-1", name: "Fix rail", due: "2026-11-01", assigneeIds: ["u1"], sourceModule: null }],
        },
      })
    );
    const byId = Object.fromEntries(advice.map((a) => [a.id, a]));
    expect(byId["cal-never-a1-Calibration"]).toMatchObject({ clause: "7.1.5", severity: "high", fix: { kind: "inventory.check" } });
    expect(byId["audit-none"]).toMatchObject({ clause: "9.2", fix: { kind: "audit.schedule" } });
    expect(byId["mr-none"]).toMatchObject({ clause: "9.3", fix: { kind: "review.schedule" } });
    expect(byId["objectives-none"]).toMatchObject({ clause: "6.2", fix: { kind: "objective.create" } });
    expect(byId["legal-review-never"]).toMatchObject({ clause: "6.1.3", fix: { kind: "legal.review" } });
    expect(byId["risk-noreview-r1"]).toMatchObject({ fix: { kind: "risk.review", params: { riskId: "r1" } } });
    expect(byId["task-t1"]).toMatchObject({ module: "tasks", severity: "med", ownerUserIds: ["u1"], fix: { kind: "task.complete" } });
  });

  it("gives every item a fix and links the tender bid by q", () => {
    const advice = buildAdvice(
      snapshot({
        tenders: {
          tracked: true,
          items: [
            {
              id: "b1",
              buyer: "Council",
              title: "Repairs",
              due: "2026-12-01",
              blank: 2,
              allApproved: false,
              signedOff: false,
              cannotComply: 1,
              certificatesExpiring: [{ id: "c9", name: "SSIP", expires: "2026-11-29" }],
            },
          ],
        },
      })
    );
    expect(advice.every((a) => a.fix)).toBe(true);
    const byId = Object.fromEntries(advice.map((a) => [a.id, a]));
    expect(byId["tender-due-b1-2026-12-01"]!.action).toMatchObject({ href: "/tender?q=b1" });
    expect(byId["tender-req-b1"]).toMatchObject({ severity: "high", fix: { kind: "tender.requirements" } });
    expect(byId["tender-cert-b1-c9-2026-11-29"]).toMatchObject({
      fix: { kind: "certificate.renew", params: { certificateId: "c9", bidId: "b1" } },
    });
  });
});

describe("priority", () => {
  it("knows what is at stake", () => {
    expect(stakeOf(item({ id: "fail-a1", module: "inventory", clause: "8.1" }))).toBe("safety");
    expect(stakeOf(item({ id: "tender-due-b", module: "tender", clause: "" }))).toBe("bid");
    expect(stakeOf(item({ id: "legal-review-x", module: "compliance", clause: "6.1.3" }))).toBe("legal");
    expect(stakeOf(item({ id: "task-1", module: "tasks", clause: "" }))).toBe("housekeeping");
    expect(stakeOf(item({ id: "tr-a-b" }))).toBe("certification");
  });

  it("projects a readiness gain only when the item is the last thing on a red clause", () => {
    const clauses = [
      clause("ISO 9001", "7.2", "lapsed"),
      clause("ISO 9001", "7.5", "risk"),
      ...Array.from({ length: 8 }, (_, i) => clause("ISO 9001", `9.${i}`, "sus")),
    ];
    const a = item({ id: "a" });
    expect(projectReadiness(a, clauses, [a])).toEqual([
      { standard: "ISO 9001", effect: "gain", clauses: 1, percent: 10 },
    ]);
    // Two open items on 7.2: fixing one does not turn it green.
    expect(projectReadiness(a, clauses, [a, item({ id: "b" })])).toEqual([]);
    const doc = item({ id: "d", clause: "7.5" });
    expect(projectReadiness(doc, clauses, [doc])).toEqual([
      { standard: "ISO 9001", effect: "protect", clauses: 1, percent: 10 },
    ]);
  });

  it("ranks overdue safety and certification above housekeeping and keeps the top 3 varied", () => {
    const clauses = [clause("ISO 9001", "7.2", "lapsed"), clause("ISO 9001", "8.1", "sus")];
    const items = [
      item({ id: "task-1", module: "tasks", clause: "", severity: "med", due: "2026-10-01", fix: { kind: "task.complete", params: {} } }),
      item({ id: "tr-1", severity: "high", due: "2026-11-01", fix: { kind: "training.book", params: { personName: "Sam", competencyName: "Forklift" } } }),
      item({ id: "tr-2", severity: "high", due: "2026-11-02", fix: { kind: "training.book", params: {} } }),
      item({ id: "tr-3", severity: "high", due: "2026-11-03", fix: { kind: "training.book", params: {} } }),
      item({ id: "fail-a", module: "inventory", clause: "8.1", severity: "high", fix: { kind: "inventory.quarantine", params: { assetName: "Hoist" } } }),
      item({ id: "doc-1", module: "documents", clause: "7.5", severity: "low", due: "2026-12-20", fix: { kind: "document.review", params: {} } }),
    ];
    const ranked = rankAdvice(items, clauses, items, TODAY);
    const top = pickTop(ranked, 3);
    expect(top.map((t) => t.item.id)).toEqual(["tr-1", "fail-a", "task-1"]);
    expect(top[0]!.similar).toBe(2);
    expect(top[0]!.impact.headline).toContain("finding against clause 7.2");
    expect(top[0]!.impact.ifIgnored).toContain("Sam");
    expect(familyOf(items[1]!)).toBe("training.book");
  });
});

describe("top issues and verify", () => {
  const rows: ControlHealthRow[] = [
    { id: "c75", name: "ISO 9001", clause: "7.5", title: "Documented information", state: "Implemented", health: null, responsibleUserId: null, accountableUserId: null },
    { id: "c84", name: "ISO 9001", clause: "8.4", title: "External providers", state: "Not implemented", health: null, responsibleUserId: "buyer", accountableUserId: null },
  ];
  const store: LiveClauseStorePort = {
    provisionedToolkits: async () => ["ISO 9001"],
    listRows: async () => rows.map((r) => ({ ...r })),
    applyHealth: async (_o, updates: Array<{ id: string; health: ControlHealth }>) => {
      for (const u of updates) rows.find((r) => r.id === u.id)!.health = u.health;
    },
  };
  const repo = {
    listAdviceStates: async () => [],
    syncAdvice: async (_o: string, items: Array<{ id: string }>) => items.map((i) => i.id),
    addActivity: async () => undefined,
  } as unknown as LiveComplianceRepository;
  let reviewDate = "2026-11-20";
  const collector: SnapshotCollectorPort = {
    collect: async () => ({
      documents: {
        tracked: true,
        items: [{ id: "p1", repositoryId: "r", name: "Quality policy", purpose: "Policy", reviewDate, ownerUserIds: ["me"] }],
      },
      suppliers: {
        tracked: true,
        items: [{ id: "s1", name: "Acme", approved: true, issues: [{ kind: "eval", text: "No evaluation recorded", docType: null, docId: null, due: null }] }],
      },
    }),
  };
  const make = (isAdmin: boolean, allow: (resource: string) => boolean = () => true) =>
    createLiveComplianceService({
      authorizer: { allow: vi.fn(async ({ resourceType }) => allow(resourceType)) },
      repository: repo,
      clauses: store,
      collectors: [collector],
      now: () => new Date(`${TODAY}T09:00:00Z`),
      staleMs: 0,
      people: { isAdmin: async () => isAdmin },
    });
  const as = (userId: string) => ({ subjectId: userId, organizationId: "org" }) as SecurityIdentity;

  it("shows admins the organisation's issues and others only what they own and can fix", async () => {
    const admin = await make(true).topIssues(as("admin"));
    expect(admin.scope).toBe("all");
    expect(admin.top.map((t) => t.id).sort()).toEqual(["doc-p1-2026-11-20", "sup-s1-eval-eval"]);
    const doc = admin.top.find((t) => t.id.startsWith("doc-"))!;
    expect(doc).toMatchObject({
      fix: { kind: "document.review", params: { nodeId: "p1" } },
      impact: { stake: "certification" },
      clauses: [{ standard: "ISO 9001", clause: "7.5", status: "lapsed" }],
    });
    expect(admin.readiness[0]).toMatchObject({ standard: "ISO 9001", compliant: 0, total: 2 });

    const member = await make(false).topIssues(as("me"));
    expect(member.scope).toBe("mine");
    expect(member.top.map((t) => t.id)).toEqual(["doc-p1-2026-11-20"]);

    // No permission on Document Management: nothing to offer.
    const blocked = await make(false, (r) => r !== "document-management").topIssues(as("me"));
    expect(blocked.top).toEqual([]);
  });

  it("verifies a fix: resolved, clause health now and readiness to compare", async () => {
    reviewDate = "2026-11-20";
    const service = make(true);
    const before = await service.topIssues(as("admin"));
    expect(before.readiness[0]!.compliant).toBe(0);

    reviewDate = "2027-11-20"; // the document was reviewed
    const after = await service.verifyFix(as("admin"), "doc-p1-2026-11-20", "7.5");
    expect(after.outcome).toBe("resolved");
    expect(after.item).toBeNull();
    expect(after.clauses).toEqual([
      { standard: "ISO 9001", clause: "7.5", title: "Documented information", status: "sus" },
    ]);
    expect(after.readiness[0]).toMatchObject({ compliant: 1, total: 2, percentage: 50 });
    expect(after.next?.id).toBe("sup-s1-eval-eval");

    const again = await service.verifyFix(as("admin"), "sup-s1-eval-eval");
    expect(again.outcome).toBe("unchanged");
    expect(again.clauses[0]).toMatchObject({ clause: "8.4" });
  });
});
