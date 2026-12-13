/**
 * N1 Activity Log rules: classification, diffs, sentences, access.
 */
import { describe, expect, it } from "vitest";
import { classifyActivity, activityDiff, describeActivity } from "../src/modules/activity-log";
import { createActivityLogService } from "../src/modules/activity-log/services/activity-log.service";
import { createInMemoryActivityLogStore } from "../src/modules/activity-log/repositories/activity-log.repository";
import { verifyActivityChain } from "../src/modules/activity-log/lib/chain";
import { ForbiddenError } from "../src/shared";
import type { ActivityEntry } from "../src/modules/activity-log/types";

const ID = "aaaaaaaaaaaaaaaaaaaaaaaa";

describe("classify", () => {
  it.each([
    ["POST", "/risks", { module: "risks", action: "raised" }],
    ["POST", "/incidents", { module: "incidents", action: "raised" }],
    ["POST", "/tasks", { module: "tasks", action: "created" }],
    ["PATCH", `/risks/${ID}`, { module: "risks", action: "updated" }],
    ["POST", `/risks/${ID}/mitigate`, { module: "risks", action: "mitigated" }],
    ["POST", `/tasks/${ID}/complete`, { module: "tasks", action: "completed" }],
    ["DELETE", `/audits/${ID}`, { module: "audits", action: "deleted" }],
    ["POST", `/document-repositories/${ID}/nodes/${ID}/new-version`, { module: "documents", action: "versioned" }],
    ["POST", "/management-reviews", { module: "reviews", action: "created" }],
    ["POST", "/live-compliance/alice/tasks/draft/run", { module: "compliance", action: "alice_ran", source: "alice" }],
  ])("%s %s", (method, path, expected) => {
    expect(classifyActivity(method, path)).toEqual(expected);
  });

  it.each([
    ["POST", "/notifications/read"],
    ["POST", "/auth/refresh"],
    ["POST", "/files/upload-url"],
    ["POST", "/activity-log/anything"],
    ["POST", "/live-compliance/recalculate"],
  ])("skips %s %s", (method, path) => {
    expect(classifyActivity(method, path)).toBeNull();
  });
});

describe("diff", () => {
  it("lists changed fields, one level deep, without secrets or housekeeping", () => {
    const changes = activityDiff(
      {
        title: "A",
        currentScore: { likelihood: 2, consequence: 3 },
        password: "old",
        apiKey: "k1",
        updatedAt: new Date(1),
        dueDate: new Date("2026-12-01"),
      },
      {
        title: "B",
        currentScore: { likelihood: 4, consequence: 3 },
        password: "new",
        apiKey: "k2",
        updatedAt: new Date(2),
        dueDate: new Date("2026-12-09"),
      }
    );
    expect(changes).toEqual([
      { field: "title", from: "A", to: "B" },
      { field: "currentScore.likelihood", from: "2", to: "4" },
      { field: "dueDate", from: "2026-12-01", to: "2026-12-09" },
    ]);
  });

  it("is empty without both versions", () => {
    expect(activityDiff(null, { title: "x" })).toEqual([]);
  });
});

describe("describe", () => {
  const base = {
    id: "1",
    organizationId: "o",
    seq: 1,
    at: new Date(),
    source: "web",
    module: "inventory",
    record: { id: "a", ref: "NE-0601", title: "Forklift FLT-2" },
    detail: "",
    changes: [],
    backfilled: false,
    prevHash: "",
    hash: "",
  } as unknown as ActivityEntry;

  it("reads as a sentence", () => {
    expect(describeActivity({ ...base, actor: { id: "u", name: "Nuraz Zamal" }, action: "recorded", detail: "MOT (Pass)" })).toBe(
      "Nuraz Zamal recorded a result on NE-0601 Forklift FLT-2: MOT (Pass)"
    );
    expect(describeActivity({ ...base, actor: null, source: "system", action: "recalculated", record: null, module: "system", detail: "Nightly Relyable rating snapshot" })).toBe(
      "The system recalculated a system record: Nightly Relyable rating snapshot"
    );
  });
});

describe("access", () => {
  const identity = { subjectId: "u1", organizationId: "o1", displayName: "Sam Patel" };

  it("only admins read or export", async () => {
    const service = createActivityLogService({
      store: createInMemoryActivityLogStore(),
      access: { canView: async () => false },
    });
    await expect(service.list(identity, { limit: 10 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.exportCsv(identity, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.verify(identity)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("an admin pages with a seq cursor", async () => {
    const store = createInMemoryActivityLogStore();
    const service = createActivityLogService({ store, access: { canView: async () => true } });
    for (let i = 0; i < 5; i += 1) {
      await service.log({
        organizationId: "o1",
        actor: { id: "u1", name: "Sam Patel" },
        source: "web",
        module: "tasks",
        action: "created",
        record: { id: `t${i}`, ref: `TSK-${i}`, title: "Check" },
        detail: "",
        changes: [],
      });
    }
    const first = await service.list(identity, { limit: 2 });
    expect(first.items.map((e) => e.seq)).toEqual([5, 4]);
    expect(first.next).toBe(4);
    const second = await service.list(identity, { limit: 2, before: first.next! });
    expect(second.items.map((e) => e.seq)).toEqual([3, 2]);
    expect(verifyActivityChain(await store.chain("o1"), await store.head("o1")).status).toBe("intact");
  });
});
