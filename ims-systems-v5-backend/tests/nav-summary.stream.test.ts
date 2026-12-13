import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/infrastructure/events/event-bus";
import { createLiveStreamController } from "../src/modules/live-compliance/controllers/live-stream.controller";
import { createLiveComplianceRuntime } from "../src/modules/live-compliance/services/live-compliance-runtime";
import { createLiveComplianceService } from "../src/modules/live-compliance/services/live-compliance.service";
import {
  createLiveStreamHub,
  type LiveStreamEvent,
} from "../src/modules/live-compliance/services/live-stream-hub";
import { modulesAffectedBy, NAV_ONLY_RECORD_MODULES } from "../src/modules/nav-summary/lib/affected-modules";
import { createNavSummaryRuntime } from "../src/modules/nav-summary/services/nav-summary-runtime";

const CLAUSE: LiveStreamEvent = {
  type: "clause.status.changed",
  data: { standard: "ISO 9001", clause: "7.2", title: "Competence", module: "training", from: "sus", to: "lapsed", detail: "Sam Patel: CSCS expired" },
};
const RESTRICTED: LiveStreamEvent[] = [
  CLAUSE,
  { type: "health.updated", data: { evaluatedAt: "x", source: "event" } },
  { type: "advice.updated", data: { newAdviceIds: ["a"] } },
  { type: "activity.created", data: { count: 1 } },
];
const SUMMARY: LiveStreamEvent = { type: "module.summary.changed", data: { modules: ["risks"] } };

function change(module: string, organizationId = "org1") {
  return { organizationId, module, method: "POST", path: `/${module}`, actorUserId: "u", at: new Date() };
}

afterEach(() => vi.useRealTimers());

describe("stream privacy", () => {
  it.each([false, undefined])("withholds compliance events when canReadCompliance is %s", (can) => {
    const hub = createLiveStreamHub();
    const send = vi.fn();
    hub.subscribe("org1", { userId: "u", canReadCompliance: can as boolean, send });
    for (const event of RESTRICTED) expect(hub.publish("org1", event)).toBe(0);
    // Unknown future events are restricted until someone decides otherwise.
    hub.publish("org1", { type: "future.event", data: {} } as never);
    expect(send).not.toHaveBeenCalled();
    hub.publish("org1", SUMMARY);
    hub.publish("org1", { type: "notification.created", data: { count: 1 } }, ["u"]);
    expect(send.mock.calls.map(([e]) => e.type)).toEqual(["module.summary.changed", "notification.created"]);
  });

  it("delivers everything to compliance readers, only in their organisation", () => {
    const hub = createLiveStreamHub();
    const mine = vi.fn();
    const other = vi.fn();
    hub.subscribe("org1", { userId: "u", canReadCompliance: true, send: mine });
    hub.subscribe("org2", { userId: "u", canReadCompliance: true, send: other });
    for (const event of [...RESTRICTED, SUMMARY]) hub.publish("org1", event);
    expect(mine).toHaveBeenCalledTimes(5);
    expect(other).not.toHaveBeenCalled();
  });

  it.each([
    ["without", false],
    ["with", true],
  ])("over HTTP, %s compliance:read", async (_label, allowed) => {
    const allow = vi.fn().mockResolvedValue(allowed);
    const service = createLiveComplianceService({
      authorizer: { allow },
      repository: {} as never,
      clauses: {} as never,
      collectors: [],
    });
    const hub = createLiveStreamHub();
    const app = express();
    app.use((req, _res, next) => {
      req.identity = { subjectId: "u", organizationId: "org1" };
      next();
    });
    app.get("/stream", createLiveStreamController({ service, hub }).stream);
    const server = app.listen(0);
    let text = "";
    const req = http.get({ port: (server.address() as AddressInfo).port, path: "/stream" }, (res) =>
      res.on("data", (chunk) => (text += String(chunk)))
    );
    req.on("error", () => undefined);
    await vi.waitFor(() => expect(hub.subscriberCount("org1")).toBe(1), 5_000);
    hub.publish("org1", CLAUSE);
    hub.publish("org1", SUMMARY);
    await vi.waitFor(() => expect(text).toContain("module.summary.changed"), 5_000);
    expect(text.includes("Sam Patel")).toBe(allowed);
    expect(allow).toHaveBeenCalledWith(
      expect.objectContaining({ action: "read", resourceType: "compliance", organizationId: "org1" })
    );
    req.destroy();
    server.closeAllConnections();
    server.close();
  });

  it("still refuses callers without a session, an organisation, or a working authorizer", async () => {
    const build = (allow: () => Promise<boolean>) =>
      createLiveComplianceService({ authorizer: { allow }, repository: {} as never, clauses: {} as never, collectors: [] });
    const ok = build(async () => true);
    await expect(ok.streamAccess(null)).rejects.toMatchObject({ statusCode: 401 });
    await expect(ok.streamAccess({ subjectId: "u" })).rejects.toMatchObject({ statusCode: 403 });
    const broken = build(async () => { throw new Error("fga down"); });
    await expect(broken.streamAccess({ subjectId: "u", organizationId: "o" })).rejects.toThrow("fga down");
  });

  it("still requires compliance:read to read compliance itself", async () => {
    const service = createLiveComplianceService({
      authorizer: { allow: async () => false }, repository: {} as never, clauses: {} as never, collectors: [],
    });
    await expect(service.health({ subjectId: "u", organizationId: "o" })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("nav-summary runtime", () => {
  function setup() {
    vi.useFakeTimers();
    const bus = createEventBus();
    const invalidate = vi.fn();
    const publish = vi.fn();
    const runtime = createNavSummaryRuntime({ bus, invalidate, publish });
    runtime.attach();
    return { bus, invalidate, publish, runtime };
  }

  it("batches a burst into one event per organisation, ids only", () => {
    const { bus, publish, invalidate } = setup();
    bus.emit("record.changed", change("ofi"));
    bus.emit("record.changed", change("ofi"));
    bus.emit("record.changed", change("tender"));
    bus.emit("record.changed", change("ofi", "org2"));
    expect(invalidate).toHaveBeenCalledTimes(4);
    expect(publish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(publish.mock.calls).toEqual([
      ["org1", ["tender", "ofi", "tasks"]],
      ["org2", ["ofi", "tasks"]],
    ]);
  });

  it("keeps publishing during constant edits", () => {
    const { bus, publish } = setup();
    for (let i = 0; i < 30; i++) {
      bus.emit("record.changed", change("risks"));
      vi.advanceTimersByTime(100);
    }
    expect(publish.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("ignores unrelated writes, announces explicit changes, stops cleanly", () => {
    const { bus, publish, runtime, invalidate } = setup();
    bus.emit("record.changed", change("kpi-objectives"));
    vi.advanceTimersByTime(5_000);
    expect(publish).not.toHaveBeenCalled();
    runtime.announce("org1", ["compliance"]);
    expect(invalidate).toHaveBeenLastCalledWith("org1");
    vi.advanceTimersByTime(1_000);
    expect(publish).toHaveBeenCalledWith("org1", ["compliance"]);
    bus.emit("record.changed", change("risks"));
    runtime.stop();
    vi.advanceTimersByTime(5_000);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(bus.listenerCount("record.changed")).toBe(0);
  });

  it("maps mount prefixes to nav items", () => {
    expect(modulesAffectedBy("document-trees")).toEqual(["documents"]);
    expect(modulesAffectedBy("assets")).toEqual(["inventory"]);
    expect(modulesAffectedBy("growth")).toEqual(["tender"]);
    expect(modulesAffectedBy("constructor")).toEqual([]);
    for (const module of NAV_ONLY_RECORD_MODULES) expect(modulesAffectedBy(module)).not.toEqual([]);
  });
});

describe("live-compliance runtime", () => {
  it("does not recalculate clauses for sidebar-only writes", () => {
    vi.useFakeTimers();
    const bus = createEventBus();
    const runtime = createLiveComplianceRuntime({
      service: {} as never,
      repository: {} as never,
      bus,
      listOrganizationIds: async () => [],
      ignoreModules: NAV_ONLY_RECORD_MODULES,
    });
    runtime.attach();
    for (const module of NAV_ONLY_RECORD_MODULES) bus.emit("record.changed", change(module));
    expect(runtime.pendingCount()).toBe(0);
    bus.emit("record.changed", change("risks"));
    expect(runtime.pendingCount()).toBe(1);
    runtime.stop();
  });
});
