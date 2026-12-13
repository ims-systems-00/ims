import { describe, expect, it, vi } from "vitest";

vi.mock("../src/modules/training/lib/training-rules", async (original) => ({
  ...(await original<typeof import("../src/modules/training/lib/training-rules")>()),
  remindersDue: () => [
    { kind: "session", days: 1, sessionId: "s1", personId: "p1", rsvp: "pending" },
    { kind: "expiring", days: 14, personId: "p1", cid: "c1" },
    { kind: "expired", days: -1, personId: "p1", cid: "c1" },
  ],
}));

import { createTrainingService } from "../src/modules/training/services/training.service";

describe("training daily chase", () => {
  it("emails expired competence only, with a stable dedupe key", async () => {
    const send = vi.fn(async (_input: Record<string, unknown>) => undefined);
    const list = (rows: unknown[]) => ({ list: async () => rows });
    const service = createTrainingService({
      settings: { getOrCreate: async () => ({ orgName: "Org", selfTokenDays: 90 }) },
      competencies: list([{ id: "c1", name: "First aid" }]),
      roles: list([]),
      people: list([{ id: "p1", name: "Sam", email: "sam@x.com" }]),
      records: list([]),
      sessions: list([{ id: "s1", cid: "c1", date: "2026-12-01", attendees: ["p1"] }]),
      email: { send },
      clientUrl: "https://app.test",
      tokenSecret: "secret",
    } as never);

    await service.runDailyChase("o1");
    const second = await service.runDailyChase("o1");
    expect(second).toEqual({ sessionReminders: 0, expiring: 0, expired: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    const [a, b] = send.mock.calls.map(([m]) => m);
    expect(a).toMatchObject({ automated: true, to: ["sam@x.com"] });
    expect(a!.subject).toMatch(/has expired/);
    expect(a!.dedupeKey).toBeTruthy();
    expect(a!.dedupeKey).toBe(b!.dedupeKey);
  });
});
