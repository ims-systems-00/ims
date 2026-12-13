import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { getRiskModel } from "../src/modules/risks/repositories/risk.model";
import { createRiskRepository } from "../src/modules/risks/repositories/risk.repository";
import { createIncidentRepository } from "../src/modules/incidents/repositories/incident.repository";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { createAuditRepository } from "../src/modules/audits/repositories/audit.repository";
import { getAuditModel } from "../src/modules/audits/repositories/audit.model";
import { createManagementReviewRepository } from "../src/modules/management-reviews/repositories/management-review.repository";
import { getManagementReviewModel } from "../src/modules/management-reviews/repositories/management-review.model";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { getTrainingPersonModel } from "../src/modules/training/repositories/training-person.model";
import { getTrainingSettingsModel } from "../src/modules/training/repositories/training-settings.model";

const ORG = "000000000000000000000001";
const OTHER = "000000000000000000000099";
const past = new Date(Date.now() - 5 * 86_400_000);
const future = new Date(Date.now() + 20 * 86_400_000);
const yes = { status: true, by: "u", on: past };
const no = { status: false, by: null, on: null };
const score = (total: number) => ({ likelihood: 1, consequence: total, total });

describe("GET /api/v1/nav-summary", () => {
  let ctx: TestContext;
  const get = (query = "", org = ORG) =>
    request(ctx.app).get(`/api/v1/nav-summary${query}`).set("x-org-id", org);

  beforeAll(async () => {
    ctx = await createTestApp();
  }, 120_000);
  afterAll(() => ctx?.cleanup());
  beforeEach(async () => {
    // Raw collections: these tests need only the fields the facts read.
    for (const m of [getRiskModel(), getIncidentModel(), getAuditModel(), getManagementReviewModel(), getDocumentTreeModel()]) {
      await m.collection.deleteMany({});
    }
  });

  it("answers for an empty organisation, every module, privately", async () => {
    const res = await get("", "0000000000000000000000aa");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const items = res.body.data.items as Array<{ id: string; health?: number }>;
    expect(items.map((i) => i.id)).toEqual([
      "tender", "compliance", "documents", "inventory", "training", "risks",
      "incidents", "audits", "reviews", "ofi", "suppliers", "tasks",
    ]);
    expect(items.filter((i) => i.health !== undefined)).toEqual([]);
  });

  it("filters by module and rejects unknown ones", async () => {
    const res = await get("?modules=risks,ofi,risks");
    expect(res.body.data.items.map((i: { id: string }) => i.id)).toEqual(["risks", "ofi"]);
    expect((await get("?modules=secrets")).status).toBe(400);
  });

  it("does not leak counts across organisations, and refreshes after a write", async () => {
    const orgA = "0000000000000000000000bb";
    await get("?modules=risks", orgA);
    await getRiskModel().collection.insertOne({
      organizationId: orgA, reference: "R-A", deletedAt: null, currentScore: score(20),
      mitigated: no, accepted: no, escalated: no,
    } as never);
    // Any watched write drops the 30s cache for that organisation.
    const write = await request(ctx.app)
      .post("/api/v1/training/competencies")
      .set("x-org-id", orgA)
      .send({ name: "First aid", months: 36, evidence: "Certificate" });
    expect(write.status, JSON.stringify(write.body)).toBeLessThan(400);
    expect((await get("?modules=risks", orgA)).body.data.items[0].sub).toBe("1 high · 1 open");
    expect((await get("?modules=risks", OTHER)).body.data.items[0].sub).toBeUndefined();
  });

  it("does not sync training members or create settings on read", async () => {
    const org = "0000000000000000000000cc";
    await get("?modules=training", org);
    expect(await getTrainingPersonModel().countDocuments({ organizationId: org })).toBe(0);
    expect(await getTrainingSettingsModel().countDocuments({ organizationId: org })).toBe(0);
  });

  it("risks: ignores closed risks, counts escalated apart from open, like the risks page (R1)", async () => {
    const base = { organizationId: ORG, deletedAt: null, mitigated: no, accepted: no, escalated: no };
    await getRiskModel().collection.insertMany([
      { ...base, reference: "1", currentScore: score(20), nextReviewDate: past },
      { ...base, reference: "2", currentScore: score(4), nextReviewDate: future, escalated: yes },
      { ...base, reference: "3", currentScore: score(25), nextReviewDate: past, mitigated: yes },
      { ...base, reference: "4", currentScore: score(25), deletedAt: past },
    ] as never[]);
    expect(await createRiskRepository().navFacts(ORG, { mode: "all" } as never, new Date())).toEqual({
      total: 3, open: 1, escalated: 1, high: 1, withReviewDate: 2, pastReview: 1,
    });
    const stats = await createRiskRepository().stats(ORG, { mode: "all" } as never);
    expect(stats).toMatchObject({ open: 1, escalated: 1, mitigated: 1 });
  });

  it("incidents, audits and reviews", async () => {
    const base = { organizationId: ORG, deletedAt: null };
    await getIncidentModel().collection.insertMany([
      { ...base, reference: "1", resolved: no, escalated: yes, priority: "P1" },
      { ...base, reference: "2", resolved: yes, escalated: no, priority: "P1" },
    ] as never[]);
    const dated = (field: string) => [
      { ...base, reference: "1", completed: yes, [field]: past },
      { ...base, reference: "2", completed: no, [field]: past },
      { ...base, reference: "3", completed: no, [field]: future },
      // Imported without a date: needs a date, never overdue.
      { ...base, reference: "4", completed: no, [field]: null },
      { ...base, reference: "5", completed: no },
    ];
    await getAuditModel().collection.insertMany(dated("startDate") as never[]);
    await getManagementReviewModel().collection.insertMany(dated("date") as never[]);
    const all = { mode: "all" } as never;
    // "open" excludes escalated, as on the incidents page (L12).
    expect(await createIncidentRepository().navFacts(ORG, all)).toEqual({ total: 2, open: 0, p1: 1, escalated: 1, notInvestigated: 1 });
    const want = { completed: 1, overdue: 1, needsDate: 2, upcoming: 1, next: future };
    expect(await createAuditRepository().navFacts(ORG, all, new Date())).toEqual(want);
    expect(await createManagementReviewRepository().navFacts(ORG, all, new Date())).toEqual(want);
    // The page stat cards use the same rule as the sidebar.
    const stats = { total: 5, scheduled: 4, completed: 1, upcoming: 1, overdue: 1, needsDate: 2 };
    expect(await createAuditRepository().stats(ORG, all)).toMatchObject(stats);
    expect(await createManagementReviewRepository().stats(ORG, all)).toEqual(stats);
    // And the list filters return exactly what the cards count.
    for (const [schedule, n] of [["upcoming", 1], ["overdue", 1], ["needs-date", 2]] as const) {
      const q = { page: 1, pageSize: 20, schedule };
      expect((await createAuditRepository().list(ORG, q, all)).total).toBe(n);
      expect((await createManagementReviewRepository().list(ORG, q, all)).total).toBe(n);
    }
  });

  it("documents: only published documents with a review date", async () => {
    const org = "0000000000000000000000dd";
    const base = { organizationId: org, type: "document", status: "Published", deletedAt: null };
    await getDocumentTreeModel().collection.insertMany([
      // Unique references: the tree's (organisation, reference) index is unique.
      { ...base, reference: "DOC-1", documentData: { reviewDate: past } },
      { ...base, reference: "DOC-2", documentData: { reviewDate: future } },
      { ...base, reference: "DOC-3", documentData: { reviewDate: null } },
      { ...base, reference: "DOC-4", status: "Archived", documentData: { reviewDate: past } },
    ] as never[]);
    expect((await get("?modules=documents", org)).body.data.items[0]).toMatchObject({
      sub: "1 review overdue · 1 review due in 30 days", health: 50, badge: { kind: "count", value: 1, tone: "bad" },
    });
  });

  it("users with different list scopes get different counts", async () => {
    const base = { organizationId: ORG, deletedAt: null, mitigated: no, accepted: no, escalated: no, currentScore: score(4) };
    await getRiskModel().collection.insertMany([
      { ...base, reference: "1", businessUnitId: "unit-a" },
      { ...base, reference: "2", businessUnitId: "unit-b" },
      { ...base, reference: "3", businessUnitId: null },
    ] as never[]);
    const total = async (scope: unknown) =>
      (await createRiskRepository().navFacts(ORG, scope as never, new Date())).total;
    const units = (businessUnitIds: string[], includeUnassigned: boolean) =>
      ({ mode: "businessUnits", businessUnitIds, includeUnassigned });
    expect(await total({ mode: "all" })).toBe(3);
    expect(await total(units(["unit-a"], false))).toBe(1);
    expect(await total(units(["unit-a"], true))).toBe(2);
  });

  it("pushes a write to open streams of that organisation only, then serves fresh counts", async () => {
    const orgA = "0000000000000000000000e1";
    const server = ctx.app.listen(0);
    const { port } = server.address() as AddressInfo;
    const open = (org: string) => {
      const out = { text: "" };
      http
        .get({ port, path: "/api/v1/live-compliance/stream", headers: { "x-org-id": org } }, (res) =>
          res.on("data", (chunk) => (out.text += String(chunk)))
        )
        .on("error", () => undefined);
      return out;
    };
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
      expect(check()).toBe(true);
    };
    try {
      const a = open(orgA);
      const b = open(OTHER);
      await until(() => a.text.includes("event: ready") && b.text.includes("event: ready"));
      expect((await get("?modules=tasks", orgA)).body.data.items[0].sub).toBe("Nothing due this week");

      const write = await request(ctx.app).post("/api/v1/tasks").set("x-org-id", orgA).send({
        name: "Check extinguishers",
        description: "Monthly check",
        priority: "Medium",
        dueDate: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        teamPriority: false,
        assigneeIds: ["dev-stub-user"],
      });
      expect(write.status, JSON.stringify(write.body)).toBe(201);

      await until(() => a.text.includes('event: module.summary.changed\ndata: {"modules":["tasks"]}'));
      expect(a.text).not.toContain("Check extinguishers");
      expect(a.text).not.toContain("health.updated");
      expect(b.text).not.toContain("module.summary.changed");
      const fresh = (await get("?modules=tasks", orgA)).body.data.items[0];
      expect(fresh.sub, JSON.stringify(write.body.data.assignees)).toBe("1 due this week");

      // R5: completing the task takes it off "due this week".
      const id = write.body.data.id as string;
      expect((await request(ctx.app).post(`/api/v1/tasks/${id}/accept`).set("x-org-id", orgA)).status).toBe(200);
      const done = await request(ctx.app).post(`/api/v1/tasks/${id}/complete`).set("x-org-id", orgA);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect((await get("?modules=tasks", orgA)).body.data.items[0].sub).toBe("Nothing due this week");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
