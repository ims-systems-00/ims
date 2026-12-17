/**
 * ALICE × Tasks, Phase 1 read tools: query_tasks, get_task, analytics_tasks
 * over the tasks fixture (helpers/alice-tasks-fixture.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeRegisterTool } from "../src/modules/ai/tools/register-tools";
import { createAliceTasks } from "../src/modules/ai/registers/task-service";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { WAREHOUSE_ONLY_SCOPE } from "./helpers/alice-risk-fixture";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTasksFixture,
  tasksAuthorizer,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-tasks-fixture";

type Row = Record<string, unknown>;
const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
const refsOf = (rows: unknown) => ((rows as Array<{ reference: string }>) ?? []).map((r) => r.reference).sort();

describe("ALICE tasks: read tools", () => {
  let server: MongoMemoryServer;
  const layer = (scoped = false) =>
    createAliceTasks({ registers: createAliceRegisters({ authorizer: tasksAuthorizer, ...(scoped ? { recordScope: WAREHOUSE_ONLY_SCOPE } : {}) }) });
  const query = async (who: string, args: Row, org = RK_ORG) => (await layer().queryTasks(as(who, org), org, args)).payload;
  const view = async (who: string, v: string, extra: Row = {}) => layer().analytics(as(who), RK_ORG, { view: v, ...extra });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_tasks_query");
    await mongoose.connect(server.getUri());
    await seedAliceTasksFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("query_tasks", () => {
    it("each person's total is what the tasks page shows them", async () => {
      expect((await query(USER_PRIYA, { limit: 50 })).total).toBe(10);
      expect((await query(USER_DANA, {})).total).toBe(5);
      expect((await query(USER_SAM, {})).total).toBe(4);
      expect((await query(USER_TOM, {})).total).toBe(3);
      expect(refsOf((await query(USER_OTHER_ORG, {}, RK_OTHER_ORG)).tasks)).toEqual(["TSK-150"]);
    });

    it("says when only the user's own tasks are included", async () => {
      expect((await query(USER_DANA, {})).visibility).toMatch(/created or is assigned to/);
      expect((await query(USER_PRIYA, {})).visibility).toBeUndefined();
    });

    it("mine: created by me, assigned to me, awaiting my acceptance", async () => {
      expect(refsOf((await query(USER_DANA, { mine: "created_by_me" })).tasks)).toEqual(["TSK-103", "TSK-104"]);
      expect(refsOf((await query(USER_DANA, { mine: "assigned_to_me" })).tasks)).toEqual(["TSK-105", "TSK-107", "TSK-109"]);
      expect(refsOf((await query(USER_DANA, { mine: "awaiting_my_acceptance" })).tasks)).toEqual(["TSK-105", "TSK-109"]);
    });

    it("state, priority, due window and team", async () => {
      expect(refsOf((await query(USER_PRIYA, { state: "overdue" })).tasks)).toEqual(["TSK-102", "TSK-107"]);
      expect(refsOf((await query(USER_PRIYA, { state: "complete" })).tasks)).toEqual(["TSK-106"]);
      expect(refsOf((await query(USER_PRIYA, { priority: "High", state: "open" })).tasks)).toEqual(["TSK-101", "TSK-102", "TSK-107"]);
      expect(refsOf((await query(USER_PRIYA, { dueWithinDays: 7 })).tasks)).toEqual(["TSK-103", "TSK-105", "TSK-109"]);
      expect(refsOf((await query(USER_PRIYA, { team: "team" })).tasks)).toEqual(["TSK-105"]);
    });

    it("people: assignee and creator names, limited to what the user sees", async () => {
      expect(refsOf((await query(USER_PRIYA, { assigneeName: "Sam" })).tasks)).toEqual(["TSK-102", "TSK-104", "TSK-108"]);
      expect(refsOf((await query(USER_DANA, { assigneeName: "Sam" })).tasks)).toEqual(["TSK-104"]);
      expect(refsOf((await query(USER_PRIYA, { createdByName: "Dana" })).tasks)).toEqual(["TSK-103", "TSK-104"]);
    });

    it("declined and awaiting acceptance", async () => {
      expect(refsOf((await query(USER_PRIYA, { declined: true })).tasks)).toEqual(["TSK-104"]);
      expect(refsOf((await query(USER_PRIYA, { awaitingAcceptance: true })).tasks)).toEqual(["TSK-102", "TSK-103", "TSK-105", "TSK-109"]);
    });

    it("raised from: module and record reference", async () => {
      expect(refsOf((await query(USER_PRIYA, { sourceModule: "risks" })).tasks)).toEqual(["TSK-101", "TSK-106", "TSK-107"]);
      expect(refsOf((await query(USER_PRIYA, { sourceModule: "ofi" })).tasks)).toEqual(["TSK-104"]);
      expect(refsOf((await query(USER_PRIYA, { sourceReference: "RK-014" })).tasks)).toEqual(["TSK-107"]);
      expect(refsOf((await query(USER_PRIYA, { sourceReference: "inc-003" })).tasks)).toEqual(["TSK-102"]);
      const dana = await query(USER_DANA, { sourceReference: "RK-001" });
      expect(dana.total).toBe(0);
      expect(dana.sourceNote).toMatch(/No task this user can see/);
    });

    it("text matches name, description and reference", async () => {
      expect(refsOf((await query(USER_PRIYA, { text: "crane" })).tasks)).toEqual(["TSK-107"]);
      expect(refsOf((await query(USER_PRIYA, { text: "TSK-108" })).tasks)).toEqual(["TSK-108"]);
      expect(refsOf((await query(USER_PRIYA, { text: "fake invoice" })).tasks)).toEqual(["TSK-111"]);
    });

    it("rows carry assignees with acceptance, overdue days and the source record", async () => {
      const rows = (await query(USER_PRIYA, { text: "TSK-102" })).tasks as Row[];
      expect(rows[0]).toMatchObject({
        reference: "TSK-102",
        status: "Pending",
        overdue: true,
        daysOverdue: 5,
        priority: "High",
        assignees: [{ name: "Sam Okafor", acceptance: "Pending" }],
        createdBy: "Priya Shah",
        raisedFrom: { kind: "incident", reference: "INC-003" },
      });
    });

    it("fences the injected task name and never returns deleted tasks", async () => {
      const all = (await query(USER_PRIYA, { limit: 50 })).tasks as Row[];
      expect(refsOf(all)).not.toContain("TSK-110");
      const injected = all.find((r) => r.reference === "TSK-109")!;
      expect(String(injected.task)).toContain("<record_text");
    });
  });

  describe("get_task", () => {
    it("opens a task in full for someone who can see it", async () => {
      const r = await layer().getTask(as(USER_SAM), RK_ORG, { task: "TSK-102" });
      expect(r.status).toBe("ok");
      const rec = (r.payload as { record: Row }).record;
      expect(rec).toMatchObject({ reference: "TSK-102", you: { creator: false, assignee: "Pending", managesTasks: false } });
      expect(String(rec.nudge)).toMatch(/next nudge is allowed after/);
      expect(String(rec.description)).toContain("interlock");
    });

    it("names the files fenced and lists recent activity", async () => {
      const r = await layer().getTask(as(USER_PRIYA), RK_ORG, { task: "TSK-111" });
      const rec = (r.payload as { record: Row }).record;
      expect(JSON.stringify(rec.files)).toContain("Phishing refresher slides.pptx");
      expect(JSON.stringify(rec.files)).toContain("record_text");
      expect((rec.recentActivity as unknown[]).length).toBeGreaterThan(0);
    });

    it("a task the user cannot see is not found, worded for them", async () => {
      const r = await layer().getTask(as(USER_DANA), RK_ORG, { task: "TSK-101" });
      expect(r.status).toBe("not_found");
      expect(String(r.payload.message)).toMatch(/created or are assigned to/);
      expect((await layer().getTask(as(USER_PRIYA), RK_ORG, { task: "TSK-110" })).status).toBe("not_found");
    });

    it("asks which one when name words match several tasks", async () => {
      const r = await layer().getTask(as(USER_PRIYA), RK_ORG, { task: "forklift" });
      expect(r.status).toBe("clarify");
      expect(JSON.stringify(r.payload.options)).toMatch(/TSK-104.*TSK-105|TSK-105.*TSK-104/);
    });

    it("hides the source record when the user cannot see its unit", async () => {
      const r = await layer(true).getTask(as(USER_DANA), RK_ORG, { task: "TSK-107" });
      const rec = (r.payload as { record: Row }).record;
      expect(rec.raisedFrom).toMatchObject({ kind: "risk" });
      expect(JSON.stringify(rec.raisedFrom)).not.toContain("RK-014");
      const open = await layer().getTask(as(USER_DANA), RK_ORG, { task: "TSK-107" });
      expect((open.payload as { record: Row }).record.raisedFrom).toMatchObject({ reference: "RK-014" });
    });
  });

  describe("analytics_tasks", () => {
    it("overview counts for a task manager", async () => {
      const r = await view(USER_PRIYA, "overview");
      expect(r.payload.counts).toEqual({
        total: 10,
        open: 9,
        pending: 5,
        inProgress: 4,
        complete: 1,
        overdue: 2,
        dueInNext7Days: 3,
        teamTasks: 1,
        individualTasks: 9,
        withADeclinedAssignee: 1,
        awaitingAcceptance: 4,
        openByPriority: { High: 3, Medium: 4, Low: 2 },
      });
    });

    it("my_work for Dana", async () => {
      const p = (await view(USER_DANA, "my_work")).payload as Row & { assignedToMe: Row; createdByMe: Row };
      expect(p.assignedToMe.open).toBe(3);
      expect(refsOf(p.assignedToMe.overdue)).toEqual(["TSK-107"]);
      expect(refsOf(p.assignedToMe.dueInNext7Days)).toEqual(["TSK-105", "TSK-109"]);
      expect(refsOf(p.awaitingMyAcceptance)).toEqual(["TSK-105", "TSK-109"]);
      expect(p.createdByMe.open).toBe(2);
      expect(refsOf(p.createdByMe.declinedByAnAssignee)).toEqual(["TSK-104"]);
    });

    it("overdue lists oldest first, per person", async () => {
      expect(((await view(USER_PRIYA, "overdue")).payload.tasks as Row[]).map((r) => r.reference)).toEqual(["TSK-107", "TSK-102"]);
      expect(refsOf((await view(USER_TOM, "overdue")).payload.tasks)).toEqual([]);
    });

    it("by_assignee is for task managers only", async () => {
      const ok = await view(USER_PRIYA, "by_assignee");
      expect(ok.status).toBe("ok");
      const people = ok.payload.people as Array<{ person: string; open: number; overdue: number }>;
      expect(people.find((p) => p.person === "Dana Lewis")).toMatchObject({ open: 3, overdue: 1 });
      expect(people.find((p) => p.person === "Sam Okafor")).toMatchObject({ open: 3, overdue: 1 });
      const no = await view(USER_DANA, "by_assignee");
      expect(no.status).toBe("forbidden");
      expect(String(no.payload.message)).toMatch(/my_work/);
    });

    it("by_source groups tasks by the record kind", async () => {
      const groups = (await view(USER_PRIYA, "by_source")).payload.groups as Array<Row>;
      expect(groups.find((g) => g.raisedFrom === "risks")).toMatchObject({ total: 3, open: 2, overdue: 1 });
      expect(groups.find((g) => g.raisedFrom === "no record (standalone tasks)")).toMatchObject({ total: 3 });
    });

    it("declined_or_unaccepted and stale", async () => {
      const d = (await view(USER_PRIYA, "declined_or_unaccepted")).payload;
      expect(refsOf(d.declined)).toEqual(["TSK-104"]);
      expect(refsOf(d.awaitingAcceptance)).toEqual(["TSK-102", "TSK-103", "TSK-105", "TSK-109"]);
      const s = (await view(USER_PRIYA, "stale")).payload;
      expect(refsOf(s.tasks)).toEqual(["TSK-107"]);
      expect((s.tasks as Row[])[0]).toMatchObject({ daysSinceActivity: 45 });
    });
  });

  describe("permissions and dispatch", () => {
    it("no tasks read: forbidden, nothing guessed", async () => {
      const none = createAliceTasks({
        registers: createAliceRegisters({ authorizer: { allow: async ({ resourceType }: { resourceType: string }) => resourceType !== "tasks" } as never }),
      });
      expect((await none.queryTasks(as(USER_PRIYA), RK_ORG, {})).status).toBe("forbidden");
      expect((await none.analytics(as(USER_PRIYA), RK_ORG, { view: "overview" })).status).toBe("forbidden");
    });

    it("executeRegisterTool routes the three tools", async () => {
      const registers = createAliceRegisters({ authorizer: tasksAuthorizer });
      const ctx = { organizationId: RK_ORG, identity: as(USER_TOM), registers };
      const q = await executeRegisterTool("query_tasks", { mine: "assigned_to_me" }, ctx);
      expect(q.ok).toBe(true);
      expect(JSON.parse(q.content)).toMatchObject({ tool: "query_tasks", total: 3 });
      expect(q.cards.map((c) => c.reference).sort()).toEqual(["TSK-101", "TSK-103", "TSK-105"]);
      expect(JSON.parse((await executeRegisterTool("get_task", { task: "TSK-103" }, ctx)).content).record.reference).toBe("TSK-103");
      expect(JSON.parse((await executeRegisterTool("analytics_tasks", { view: "overview" }, ctx)).content).counts.total).toBe(3);
    });
  });
});
