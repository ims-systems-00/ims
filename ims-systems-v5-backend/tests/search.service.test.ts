import { describe, expect, it } from "vitest";
import { createGlobalSearchService } from "../src/modules/search/services/search.service";
import type { SecurityIdentity } from "../src/security";

const identity = { subjectId: "u1", organizationId: "org1" } as SecurityIdentity;

const counter = (docs: Record<string, unknown>[]) => ({
  find: () => ({
    limit: () => ({ lean: async () => docs }),
  }),
});

describe("Global search (F-07)", () => {
  it("returns matches only for resources the caller can read", async () => {
    const service = createGlobalSearchService({
      authorizer: {
        allow: async (input: { resourceType: string }) =>
          input.resourceType !== "incidents",
      } as never,
      counters: {
        risks: counter([{ _id: "r1", title: "Fire risk", reference: "RSK-1", businessUnitId: "bu1" }]),
        incidents: counter([{ _id: "i1", title: "Fire incident", reference: "INC-1" }]),
        audits: counter([]),
        suppliers: counter([]),
        documents: counter([{ _id: "d1", name: "Fire policy", reference: "DOC-1" }]),
        tasks: counter([{ _id: "t1", name: "Fire drill task", reference: "TSK-1" }]),
        users: counter([]),
      },
      listMemberUserIds: async () => [],
    });
    const result = await service.search(identity, "fire");
    const types = result.items.map((i) => i.type);
    expect(types).toContain("Risk");
    expect(types).toContain("Document");
    expect(types).toContain("Task");
    expect(types).not.toContain("Incident");
    expect(result.items.find((i) => i.type === "Risk")?.route).toBe(
      "/risks?risk=r1",
    );
    expect(result.items.find((i) => i.type === "Document")?.route).toBe(
      "/documents",
    );
    expect(result.items.find((i) => i.type === "Task")?.route).toBe(
      "/tasks?task=t1",
    );
  });

  it("deep-links audits by type and documents by repository node", async () => {
    const service = createGlobalSearchService({
      authorizer: { allow: async () => true } as never,
      counters: {
        risks: counter([]),
        incidents: counter([]),
        audits: counter([
          {
            _id: "a1",
            title: "ISO audit",
            reference: "AUD-1",
            type: "External",
          },
        ]),
        suppliers: counter([
          { _id: "s1", name: "Acme Supplies", reference: "SUP-1" },
        ]),
        documents: counter([
          {
            _id: "d1",
            name: "Policy",
            reference: "DOC-1",
            repositoryId: "repo1",
          },
        ]),
        users: counter([]),
      },
      listMemberUserIds: async () => [],
    });
    const result = await service.search(identity, "ISO");
    expect(result.items.find((i) => i.type === "Audit")?.route).toBe(
      "/audits/external?audit=a1",
    );
    const all = await service.search(identity, "Acme");
    expect(all.items.find((i) => i.type === "Supplier")?.route).toBe(
      "/suppliers?supplier=s1",
    );
    const docs = await service.search(identity, "Policy");
    expect(docs.items.find((i) => i.type === "Document")?.route).toBe(
      "/documents/repositories/repo1/nodes/d1",
    );
  });

  it("searches the supplier list without unit scope, like the hub (the ASL has no units)", async () => {
    const filters: Record<string, Record<string, unknown>> = {};
    const capture = (name: string, docs: Record<string, unknown>[]) => ({
      find: (filter: Record<string, unknown>) => {
        filters[name] = filter;
        return { limit: () => ({ lean: async () => docs }) };
      },
    });
    const service = createGlobalSearchService({
      authorizer: { allow: async () => true } as never,
      scopeSources: {
        findRole: async () => "Head of Service",
        listUnitIds: async () => ["bu1"],
      } as never,
      counters: {
        risks: capture("risks", []),
        suppliers: capture("suppliers", [{ _id: "s1", name: "Acme Supplies", reference: "SUP-1" }]),
      },
      listMemberUserIds: async () => [],
    });
    const result = await service.search(identity, "Acme");
    expect(result.items.find((i) => i.type === "Supplier")?.route).toBe("/suppliers?supplier=s1");
    expect(JSON.stringify(filters.suppliers)).not.toContain("businessUnitId");
    expect(filters.suppliers).toMatchObject({ organizationId: "org1", deletedAt: null });
    // Unit-scoped modules keep their scope.
    expect(JSON.stringify(filters.risks)).toContain("businessUnitId");
  });

  it("keeps the search words when unit scope applies (both use $or)", async () => {
    const filters: Record<string, Record<string, unknown>> = {};
    const capture = (name: string) => ({
      find: (filter: Record<string, unknown>) => {
        filters[name] = filter;
        return { limit: () => ({ lean: async () => [] }) };
      },
    });
    const service = createGlobalSearchService({
      authorizer: { allow: async () => true } as never,
      scopeSources: { findRole: async () => "Head of Service", listUnitIds: async () => ["bu1"] } as never,
      counters: { risks: capture("risks") },
      listMemberUserIds: async () => [],
    });
    await service.search(identity, "Fire");
    const json = JSON.stringify(filters.risks);
    expect(json).toContain("Fire");
    expect(json).toContain("businessUnitId");
  });

  it("shows a non-manager only tasks they created or are assigned to", async () => {
    const filters: Record<string, Record<string, unknown>> = {};
    const capture = (name: string) => ({
      find: (filter: Record<string, unknown>) => {
        filters[name] = filter;
        return { limit: () => ({ lean: async () => [] }) };
      },
    });
    const make = (manage: boolean) =>
      createGlobalSearchService({
        authorizer: {
          allow: async (input: { action: string }) => input.action === "read" || manage,
        } as never,
        scopeSources: { findRole: async () => "Head of Service", listUnitIds: async () => ["bu1"] } as never,
        counters: { tasks: capture("tasks") },
        listMemberUserIds: async () => [],
      });
    await make(false).search(identity, "drill");
    const own = JSON.stringify(filters.tasks);
    expect(own).toContain('"createdBy":"u1"');
    expect(own).toContain('"assignees.userId":"u1"');
    expect(own).toContain("drill");
    // Tasks have no units: the tasks page does not scope them by unit.
    expect(own).not.toContain("businessUnitId");

    await make(true).search(identity, "drill");
    expect(JSON.stringify(filters.tasks)).not.toContain("createdBy");
  });

  it("short queries return nothing", async () => {
    const service = createGlobalSearchService({
      authorizer: { allow: async () => true } as never,
      counters: {},
      listMemberUserIds: async () => [],
    });
    expect(await service.search(identity, "a")).toEqual({ query: "a", items: [] });
  });
});
