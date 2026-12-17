/**
 * ALICE × Tasks, access check and fixture facts.
 *
 * - The fixture header (helpers/alice-tasks-fixture.ts) is true under the
 *   app's own rules: the task repository's personal and organisation lists
 *   and its "overdue" preset.
 * - Every ALICE path that reads tasks follows the tasks module's rule: a
 *   task manager (Super Admin) sees every task; anyone else only tasks they
 *   created or are assigned to. Deleted tasks and other organisations never
 *   appear.
 * - Fixed in Phase 1 (they used to show every task in the organisation):
 *   pinned/opened task cards, the open-tasks list, the org health overdue
 *   section, the linked tasks on risks, incidents, audits and OFIs (which
 *   did not check tasks read at all), suppliers and inventory, the
 *   inspection-task duplicate warning, task attachments in the knowledge
 *   index, and the app's global search bar.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAiContextAdapter } from "../src/modules/ai/adapters/context.adapter";
import { getKnowledgeSourceModel } from "../src/modules/ai/knowledge/models";
import { createDocumentRetrieval } from "../src/modules/ai/knowledge/retrieval";
import { createAliceAudits } from "../src/modules/ai/registers/audit-service";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createGlobalSearchService } from "../src/modules/search/services/search.service";
import { listTasksQuerySchema } from "../src/modules/tasks/schemas";
import { createTaskRepository } from "../src/modules/tasks/repositories/task.repository";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { AUDIT_REF } from "./helpers/alice-audit-fixture";
import { INC_REF, RISK_REF } from "./helpers/alice-risk-fixture";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTasksFixture,
  TASK,
  TASKS_INJECTION_TEXT,
  tasksAuthorizer,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  VISIBLE,
} from "./helpers/alice-tasks-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
const sorted = (xs: string[]) => [...xs].sort();
const PEOPLE = [
  ["Priya", USER_PRIYA, VISIBLE.priya],
  ["Dana", USER_DANA, VISIBLE.dana],
  ["Sam", USER_SAM, VISIBLE.sam],
  ["Tom", USER_TOM, VISIBLE.tom],
] as const;
const noSearch = { search: async () => ({ query: "", items: [] }) } as never;

/** The linkedTasks array anywhere in a register payload. */
function linkedRefs(payload: unknown): string[] | null {
  const seen: unknown[] = [payload];
  while (seen.length) {
    const v = seen.pop();
    if (!v || typeof v !== "object") continue;
    const row = v as Record<string, unknown>;
    if ("linkedTasks" in row) {
      const list = row.linkedTasks as Array<{ reference: string }> | null;
      return list ? list.map((t) => t.reference) : null;
    }
    seen.push(...Object.values(row));
  }
  return null;
}

describe("ALICE tasks: fixture facts and access check", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_tasks_leak");
    await mongoose.connect(server.getUri());
    await seedAliceTasksFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts (the tasks page's own lists)", () => {
    const repo = () => createTaskRepository();
    const list = (who: string, query: Record<string, unknown> = {}, scope: "personal" | "organization" = "personal") =>
      repo().listForSubject(RK_ORG, who, listTasksQuerySchema.parse({ pageSize: 100, ...query }), { scope });

    it("Priya (manage) sees 10 live tasks; the deleted one and Brightline's never appear", async () => {
      const page = await list(USER_PRIYA, {}, "organization");
      expect(sorted(page.items.map((t) => t.id))).toEqual(sorted([...VISIBLE.priya]));
      expect(page.items.map((t) => t.id)).not.toContain(TASK.deleted);
      expect(page.items.map((t) => t.id)).not.toContain(TASK.brightline);
    });

    it.each(PEOPLE.slice(1))("%s sees only tasks they created or are assigned to", async (_name, who, visible) => {
      const page = await list(who);
      expect(sorted(page.items.map((t) => t.id))).toEqual(sorted([...visible]));
    });

    it("counts: 9 open, 1 complete, 2 overdue (TSK-102, TSK-107), 1 declined, 1 team task", async () => {
      const all = (await list(USER_PRIYA, {}, "organization")).items;
      expect(all.filter((t) => t.status !== "Complete")).toHaveLength(9);
      expect(all.filter((t) => t.status === "Complete").map((t) => t.reference)).toEqual(["TSK-106"]);
      const overdue = await list(USER_PRIYA, { statusPreset: "overdue" }, "organization");
      expect(sorted(overdue.items.map((t) => t.reference))).toEqual(["TSK-102", "TSK-107"]);
      expect(all.filter((t) => t.assignees.some((a) => a.acceptance === "Declined")).map((t) => t.reference)).toEqual(["TSK-104"]);
      expect(all.filter((t) => t.teamPriority).map((t) => t.reference)).toEqual(["TSK-105"]);
    });

    it("overdue per person: Dana 1, Sam 2, Tom 0", async () => {
      const refs = async (who: string) => (await list(who, { statusPreset: "overdue" })).items.map((t) => t.reference).sort();
      expect(await refs(USER_DANA)).toEqual(["TSK-107"]);
      expect(await refs(USER_SAM)).toEqual(["TSK-102", "TSK-107"]);
      expect(await refs(USER_TOM)).toEqual([]);
    });

    it("the injection text is stored as data on TSK-109", async () => {
      const t = await repo().findById(RK_ORG, TASK.injected);
      expect(t?.description).toBe(TASKS_INJECTION_TEXT);
    });
  });

  describe("context adapter: open list, task cards and org health", () => {
    const adapter = () => createAiContextAdapter({ authorizer: tasksAuthorizer, search: noSearch });

    it.each(PEOPLE)("open tasks list for %s holds only their visible open tasks", async (_name, who, visible) => {
      const cards = await adapter().listOpenByModule({ organizationId: RK_ORG, identity: as(who), module: "tasks" });
      const ids = cards.map((c) => c.id);
      expect(ids).not.toContain(TASK.deleted);
      expect(ids).not.toContain(TASK.brightline);
      for (const id of ids) expect(visible).toContain(id);
      expect(ids).not.toContain(TASK.fireRisk); // complete
    });

    it("a task card opens only for someone who can see the task", async () => {
      const open = (who: string, id: string) =>
        adapter().getRecordCard({ organizationId: RK_ORG, identity: as(who), module: "tasks", id });
      expect(await open(USER_PRIYA, TASK.barriers)).not.toBeNull();
      expect(await open(USER_TOM, TASK.barriers)).not.toBeNull();
      expect(await open(USER_DANA, TASK.barriers)).toBeNull();
      expect(await open(USER_SAM, TASK.phishing)).toBeNull();
      expect(await open(USER_PRIYA, TASK.deleted)).toBeNull();
    });

    it("org health lists only the overdue tasks the user can see", async () => {
      const overdueIds = async (who: string) => {
        const r = await adapter().analyticsOrgHealth!({ organizationId: RK_ORG, identity: as(who), limit: 8 });
        return r.cards.filter((c) => c.module === "tasks").map((c) => c.id).sort();
      };
      expect(await overdueIds(USER_PRIYA)).toEqual(sorted([TASK.pressBrake, TASK.craneLoler]));
      expect(await overdueIds(USER_DANA)).toEqual([TASK.craneLoler]);
      expect(await overdueIds(USER_TOM)).toEqual([]);
    });
  });

  describe("linked tasks on other records", () => {
    const registers = () => createAliceRegisters({ authorizer: tasksAuthorizer });
    const audits = () => createAliceAudits({ authorizer: tasksAuthorizer });

    it("RK-001 shows TSK-101 to Priya and Tom, nothing to Dana; never the deleted TSK-110", async () => {
      const refs = async (who: string) => linkedRefs((await registers().getRisk(as(who), RK_ORG, { reference: RISK_REF(1) })).payload);
      expect(await refs(USER_PRIYA)).toEqual(["TSK-101"]);
      expect(await refs(USER_TOM)).toEqual(["TSK-101"]);
      expect(await refs(USER_DANA)).toEqual([]);
    });

    it("INC-006 hides Priya's own TSK-111 from Sam", async () => {
      const refs = async (who: string) => linkedRefs((await registers().getIncident(as(who), RK_ORG, { reference: INC_REF(6) })).payload);
      expect(await refs(USER_PRIYA)).toEqual(["TSK-111"]);
      expect(await refs(USER_SAM)).toEqual([]);
    });

    it("AUD-001 shows TSK-103 to its creator Dana, not to Sam", async () => {
      const refs = async (who: string) => linkedRefs((await audits().getAudit(as(who), RK_ORG, { reference: AUDIT_REF(1) })).payload);
      expect(await refs(USER_DANA)).toEqual(["TSK-103"]);
      expect(await refs(USER_SAM)).toEqual([]);
    });

    it("someone without tasks read gets no linked tasks at all", async () => {
      const noTasks = {
        allow: async ({ resourceType }: { resourceType: string }) => resourceType !== "tasks",
      } as never;
      const r = await createAliceRegisters({ authorizer: noTasks }).getRisk(as(USER_PRIYA), RK_ORG, { reference: RISK_REF(1) });
      expect(linkedRefs(r.payload)).toBeNull();
    });
  });

  describe("knowledge index: task attachments", () => {
    it("hides files on tasks the user cannot see", async () => {
      const source = (n: number, sourceRecordId: string) => ({
        _id: new mongoose.Types.ObjectId(),
        organizationId: RK_ORG,
        sourceKey: `tasks:${sourceRecordId}:${n}`,
        kind: "attachment",
        sourceModule: "tasks",
        sourceRecordId,
        fileKey: `task-file-${n}`,
      });
      const rows = [source(1, TASK.barriers), source(2, TASK.phishing)];
      await getKnowledgeSourceModel().collection.insertMany(rows);
      const retrieval = createDocumentRetrieval({ authorizer: tasksAuthorizer, embedder: null, vectors: null });
      const hidden = async (who: string) => new Set((await retrieval.scopeFor(as(who), RK_ORG)).hiddenSourceIds ?? []);
      const tom = await hidden(USER_TOM);
      expect(tom.has(String(rows[0]!._id))).toBe(false);
      expect(tom.has(String(rows[1]!._id))).toBe(true);
      const dana = await hidden(USER_DANA);
      expect(dana.has(String(rows[0]!._id))).toBe(true);
      expect(dana.has(String(rows[1]!._id))).toBe(true);
      expect((await hidden(USER_PRIYA)).size).toBe(0);
      await getKnowledgeSourceModel().deleteMany({ _id: { $in: rows.map((r) => r._id) } });
    });
  });

  describe("global search bar", () => {
    const search = createGlobalSearchService({ authorizer: tasksAuthorizer, listMemberUserIds: async () => [] });
    const taskIds = async (who: string, q: string, org = RK_ORG) =>
      (await search.search(as(who, org), q)).items.filter((i) => i.type === "Task").map((i) => i.id);

    it("finds a task only for people who can see it", async () => {
      expect(await taskIds(USER_PRIYA, "segregation barriers")).toEqual([TASK.barriers]);
      expect(await taskIds(USER_TOM, "segregation barriers")).toEqual([TASK.barriers]);
      expect(await taskIds(USER_DANA, "segregation barriers")).toEqual([]);
      expect(await taskIds(USER_SAM, "TSK-111")).toEqual([]);
    });

    it("never returns deleted tasks or another organisation's", async () => {
      expect(await taskIds(USER_PRIYA, "Retrain forklift")).toEqual([]);
      expect(await taskIds(USER_PRIYA, "API keys")).toEqual([]);
      expect(await taskIds(USER_OTHER_ORG, "API keys", RK_OTHER_ORG)).toEqual([TASK.brightline]);
    });
  });
});
