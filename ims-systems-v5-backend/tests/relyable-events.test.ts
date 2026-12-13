import { afterEach, describe, expect, it, vi } from "vitest";
import { createEventBus } from "../src/infrastructure/events/event-bus";
import {
  RELYABLE_SOURCE_MODULES,
  subscribeRelyableEvidence,
} from "../src/modules/relyable/services/relyable-events";
import { createLiveStreamHub, type LiveStreamEvent } from "../src/modules/live-compliance/services/live-stream-hub";

afterEach(() => {
  vi.useRealTimers();
});

const ORG = "6650a1b2c3d4e5f6a7b8c9d0";

function change(module: string) {
  return { organizationId: ORG, module, method: "POST", path: `/${module}`, actorUserId: "u1", at: new Date() };
}

describe("Relyable rating stays current (release 4 Dec 2026, L2 / L6)", () => {
  it("recalculates after risk, legal register, compliance and OFI saves too", () => {
    for (const module of ["risks", "legal-register", "compliance", "ofi"]) {
      expect(RELYABLE_SOURCE_MODULES).toContain(module);
    }
  });

  it("emits relyable.updated once the debounced aggregate finishes", async () => {
    vi.useFakeTimers();
    const bus = createEventBus();
    const aggregate = vi.fn().mockResolvedValue(undefined);
    const updated = vi.fn();
    bus.on("relyable.updated", updated);
    subscribeRelyableEvidence({ bus, service: { aggregate } });

    bus.emit("record.changed", change("risks"));
    bus.emit("record.changed", change("audits"));
    await vi.advanceTimersByTimeAsync(5_100);

    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(updated).toHaveBeenCalledTimes(1);
    expect(updated.mock.calls[0]![0].organizationId).toBe(ORG);
  });

  it("does not announce an update when the aggregate fails", async () => {
    vi.useFakeTimers();
    const bus = createEventBus();
    const updated = vi.fn();
    bus.on("relyable.updated", updated);
    subscribeRelyableEvidence({
      bus,
      service: { aggregate: vi.fn().mockRejectedValue(new Error("db")) },
      logger: { error: vi.fn() },
    });
    bus.emit("record.changed", change("training"));
    await vi.advanceTimersByTimeAsync(5_100);
    expect(updated).not.toHaveBeenCalled();
  });

  it("delivers relyable.updated to every member, not only compliance readers", () => {
    const hub = createLiveStreamHub();
    const got: LiveStreamEvent[] = [];
    hub.subscribe(ORG, { userId: "member", canReadCompliance: false, send: (e) => got.push(e) });
    hub.publish(ORG, { type: "relyable.updated", data: { at: "now" } });
    expect(got.map((e) => e.type)).toEqual(["relyable.updated"]);
  });
});
