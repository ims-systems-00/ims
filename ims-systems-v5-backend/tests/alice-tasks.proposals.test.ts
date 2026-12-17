/**
 * ALICE task drafts (Phase 2), on real Mongo (the tasks fixture), through the
 * real chat executor.
 *
 * - The 4 draft tools are offered to the model (Phase 3); the old
 *   propose_create_task is hidden and turns into propose_task_create.
 * - Each draft is checked as the real save would be: tasks create / update
 *   (Super Admin or Head of Service under OpenFGA), the creator-or-assignee
 *   rule for every change (even for a task manager), creator-only fields,
 *   completed tasks locked, the nudge cooldown and declined assignees, the
 *   module's zod body schemas.
 * - ALICE asks for what is missing, and never drafts deleting, accepting,
 *   declining, files or reopening.
 * - Nothing is written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { REGISTER_TOOL_NAMES } from "../src/modules/ai/tools/register-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { TASK_PROPOSAL_TOOLS } from "../src/modules/ai/tools/task-tools";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { RISK_ID, WAREHOUSE_ONLY_SCOPE } from "./helpers/alice-risk-fixture";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTasksFixture,
  TASK,
  tasksAuthorizer,
  UNIT_WAREHOUSE,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-tasks-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const DAY = 86_400_000;
const isoIn = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const snapshot = async () => JSON.stringify(await getTaskModel().find({}).sort({ _id: 1 }).lean());

describe("ALICE task drafts", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: tasksAuthorizer });
  const scoped = createAliceRegisters({ authorizer: tasksAuthorizer, recordScope: WAREHOUSE_ONLY_SCOPE });

  async function run(name: string, args: Record<string, unknown>, identity = as(USER_PRIYA), regs = registers): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), {
      organizationId: identity.organizationId!,
      identity,
      context: new NoOpAiContextAdapter(),
      registers: regs,
    });
    return { ...JSON.parse(res.content), _meta: res.meta, _ok: res.ok };
  }
  const draftOf = (p: Payload) => p._meta.payload as Payload;
  const warnings = (p: Payload) => (p.warnings as string[]).join(" | ");

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_tasks_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceTasksFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("the 4 draft tools are offered to the model; none deletes, accepts, declines or touches files", () => {
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of TASK_PROPOSAL_TOOLS.keys()) {
      expect(REGISTER_TOOL_NAMES.has(n)).toBe(true);
      expect(offered).toContain(n);
    }
    expect(offered).not.toContain("propose_create_task");
    expect([...TASK_PROPOSAL_TOOLS.keys()].join(" ")).not.toMatch(/delete|accept|decline|attach|file|reopen/);
  });

  it("the old propose_create_task becomes the checked create draft (it asks who the task is for)", async () => {
    const p = await run("propose_create_task", { name: "Check the fire doors", priority: "High", dueDate: isoIn(7), notes: "All three floors" });
    expect(p.tool).toBe("propose_task_create");
    expect(p.status).not.toBe("draft");
    expect(JSON.stringify(p)).toMatch(/who|assign|team/i);
  });

  describe("create", () => {
    it("asks for the name and due date rather than inventing them", async () => {
      const p = await run("propose_task_create", {});
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/what the task is/);
      expect(p.message).toMatch(/due today/);
    });

    it("drafts a task for Sam linked to RK-014, with the module's fields", async () => {
      const p = await run("propose_task_create", { name: "Chase the crane engineer", dueDate: isoIn(5), priority: "High", assigneeNames: ["Sam"], sourceReference: "RK-014" }, as(USER_DANA));
      expect(p.status).toBe("draft_ready");
      expect(p.kind).toBe("create_task");
      const d = draftOf(p);
      expect(d.module).toBe("tasks");
      expect(d.fields).toMatchObject({
        name: "Chase the crane engineer",
        dueDate: isoIn(5),
        priority: "High",
        teamPriority: false,
        assigneeIds: [USER_SAM],
        source: { moduleType: "risks", moduleId: RISK_ID(14) },
      });
      expect(warnings(p)).toMatch(/Sam Okafor will be notified/);
      expect(warnings(p)).toMatch(/linked to risk RK-014/);
      expect(warnings(p)).toMatch(/needs a description/);
      expect(p._meta.requiresUiConfirmation).toBe(true);
    });

    it("a team task assigns the unit; named people and a team together get a question", async () => {
      const p = await run("propose_task_create", { name: "Clear the fire exits", dueDate: isoIn(3), teamUnitName: "Warehouse" });
      expect(draftOf(p).fields).toMatchObject({ teamPriority: true, businessUnitId: UNIT_WAREHOUSE });
      expect(warnings(p)).toMatch(/every member of Warehouse/);
      const both = await run("propose_task_create", { name: "X", dueDate: isoIn(3), teamUnitName: "Warehouse", assigneeNames: ["Sam"] });
      expect(both.status).toBe("invalid");
      expect(both.message).toMatch(/not both/);
    });

    it("warns of a past due date, a default priority and an open task with the same name", async () => {
      const p = await run("propose_task_create", { name: "Order spill kits for the yard", dueDate: isoIn(-2) }, as(USER_SAM));
      expect(warnings(p)).toMatch(/in the past/);
      expect(warnings(p)).toMatch(/sets Medium/);
      expect(warnings(p)).toMatch(/TSK-108/);
    });

    it("links only records the user can see", async () => {
      const hidden = await run("propose_task_create", { name: "X", dueDate: isoIn(3), sourceReference: "RK-014" }, as(USER_DANA), scoped);
      expect(hidden.status).toBe("not_found");
      const other = await run("propose_task_create", { name: "X", dueDate: isoIn(3), sourceReference: "RK-014" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(other.status).toBe("not_found");
    });

    it("a Basic user cannot create tasks", async () => {
      const p = await run("propose_task_create", { name: "X", dueDate: isoIn(3) }, as(USER_TOM));
      expect(p.status).toBe("forbidden");
      expect(p.message).toMatch(/Head of Service or Super Admin/);
    });
  });

  describe("edit", () => {
    it("only the creator moves the due date; an assignee is told who can", async () => {
      const p = await run("propose_task_update", { task: "TSK-107", dueDate: isoIn(7) }, as(USER_DANA));
      expect(p.status).toBe("blocked");
      expect(p.message).toMatch(/Only the creator of TSK-107 \(Sam Okafor\)/);
    });

    it("an assignee may change the description", async () => {
      const p = await run("propose_task_update", { task: "TSK-107", description: "Insurer's engineer booked for next week." }, as(USER_DANA));
      expect(p.kind).toBe("update_task");
      expect(draftOf(p).fields).toEqual({ description: "Insurer's engineer booked for next week." });
      expect(draftOf(p).record).toMatchObject({ reference: "TSK-107", href: `/tasks?task=${TASK.craneLoler}` });
    });

    it("the creator moves an overdue task's date: no longer overdue, calendar moves", async () => {
      const p = await run("propose_task_update", { task: "TSK-107", dueDate: isoIn(7) }, as(USER_SAM));
      expect(draftOf(p).fields).toEqual({ dueDate: isoIn(7) });
      expect(warnings(p)).toMatch(/no longer is/);
      expect(warnings(p)).toMatch(/calendar entry moves/);
    });

    it("a task manager who is not involved cannot change a task; a hidden task is not found", async () => {
      const p = await run("propose_task_update", { task: "TSK-103", name: "Renamed" }, as(USER_PRIYA));
      expect(p.status).toBe("blocked");
      expect(p.message).toMatch(/Only the creator or an assignee/);
      expect((await run("propose_task_update", { task: "TSK-101", name: "Renamed" }, as(USER_DANA))).status).toBe("not_found");
    });

    it("completed tasks are locked; no-op changes are refused", async () => {
      const locked = await run("propose_task_update", { task: "TSK-106", name: "Renamed" }, as(USER_PRIYA));
      expect(locked.status).toBe("blocked");
      expect(locked.message).toMatch(/locked/);
      const same = await run("propose_task_update", { task: "TSK-107", priority: "High" }, as(USER_SAM));
      expect(same.status).toBe("invalid");
      expect(same.message).toMatch(/Nothing to change/);
    });

    it("team task: adding one person is refused; naming the full list makes it individual and resets acceptance", async () => {
      const add = await run("propose_task_update", { task: "TSK-105", addAssigneeNames: ["Sam"] });
      expect(add.status).toBe("invalid");
      expect(add.message).toMatch(/team task/);
      const p = await run("propose_task_update", { task: "TSK-105", assigneeNames: ["Tom"] });
      expect(draftOf(p).fields).toEqual({ assigneeIds: [USER_TOM], teamPriority: false, businessUnitId: null });
      expect(warnings(p)).toMatch(/Dana Lewis will no longer be assigned/);
      expect(warnings(p)).toMatch(/Tom Reid had accepted and would need to accept again/);
      expect(warnings(p)).toMatch(/individual task/);
    });

    it("adding an assignee notifies them; taking off someone not assigned is refused", async () => {
      const p = await run("propose_task_update", { task: "TSK-103", addAssigneeNames: ["Sam"] }, as(USER_DANA));
      expect(draftOf(p).fields).toEqual({ assigneeIds: [USER_TOM, USER_SAM] });
      expect(warnings(p)).toMatch(/Sam Okafor will be notified/);
      const bad = await run("propose_task_update", { task: "TSK-103", removeAssigneeNames: ["Sam"] }, as(USER_DANA));
      expect(bad.status).toBe("invalid");
      expect(bad.message).toMatch(/not assigned/);
    });
  });

  describe("complete", () => {
    it("an assignee completes an overdue task: the creator is notified, the task locks", async () => {
      const p = await run("propose_task_complete", { task: "TSK-102" }, as(USER_SAM));
      expect(p.kind).toBe("complete_task");
      expect(p.changes).toEqual([{ field: "status", label: "Status", before: "Pending", after: "Complete" }]);
      expect(warnings(p)).toMatch(/Priya Shah, who created it, will be notified/);
      expect(warnings(p)).toMatch(/locks the task/);
      expect(warnings(p)).toMatch(/overdue/);
      expect(warnings(p)).toMatch(/never accepted/);
    });

    it("already complete, not involved, or a Basic user: no draft", async () => {
      expect((await run("propose_task_complete", { task: "TSK-106" })).status).toBe("blocked");
      expect((await run("propose_task_complete", { task: "TSK-103" })).status).toBe("blocked");
      const tom = await run("propose_task_complete", { task: "TSK-101" }, as(USER_TOM));
      expect(tom.status).toBe("forbidden");
      expect(tom.message).toMatch(/Head of Service or Super Admin/);
    });
  });

  describe("nudge", () => {
    it("drafts a reminder to the assignees who have not declined", async () => {
      const p = await run("propose_task_nudge", { task: "TSK-107" }, as(USER_SAM));
      expect(p.kind).toBe("nudge_task");
      expect(p.changes[0]).toMatchObject({ label: "Reminder to", after: "Dana Lewis" });
      expect(warnings(p)).toMatch(/24 hours/);
    });

    it("respects the 24 hour cooldown and declined assignees", async () => {
      const cool = await run("propose_task_nudge", { task: "TSK-102" }, as(USER_SAM));
      expect(cool.status).toBe("blocked");
      expect(cool.message).toMatch(/next nudge is allowed after/);
      const declined = await run("propose_task_nudge", { task: "TSK-104" }, as(USER_DANA));
      expect(declined.status).toBe("blocked");
      expect(declined.message).toMatch(/everyone assigned declined/);
    });
  });

  it("refuses deleting, accepting, declining, files and reopening", async () => {
    for (const extra of [{ delete: true }, { accept: true }, { decline: true }, { attachments: ["a.pdf"] }, { status: "Pending" }]) {
      const p = await run("propose_task_update", { task: "TSK-107", ...extra }, as(USER_SAM));
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/ALICE does not do this/);
    }
  });

  it("asks which task when name words match several", async () => {
    const p = await run("propose_task_nudge", { task: "forklift" });
    expect(p.status).toBe("clarify");
  });

  it("nothing was written", async () => {
    expect(await snapshot()).toBe(before);
  });
});
