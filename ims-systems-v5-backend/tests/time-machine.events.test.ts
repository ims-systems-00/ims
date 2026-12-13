import { describe, expect, it, vi } from "vitest";
import {
  certificateEvents,
  documentEvents,
  incidentEvents,
  managementReviewEvents,
  ratingEvents,
  trainingEvents,
  type TimelineDocument,
} from "../src/modules/time-machine/lib/events";
import { createTimeMachineService } from "../src/modules/time-machine/services/time-machine.service";
import type { TimelineSource } from "../src/modules/time-machine/ports";
import type { TimelineEvent } from "../src/modules/time-machine/types";

const range = { from: "2026-01-01", to: "2026-06-30" };
const today = "2026-07-01";
const on = (d: string) => new Date(`${d}T12:00:00.000Z`);
const open = { status: false, on: null };

function doc(
  id: string,
  created: string,
  over: Partial<TimelineDocument> & { review?: string; approved?: string } = {}
): TimelineDocument {
  const { review, approved, ...rest } = over;
  return {
    id,
    name: "H&S Policy",
    reference: id,
    repositoryId: "r1",
    parentNodeId: null,
    status: "Published",
    createdOn: on(created),
    documentData: {
      threadId: "t1",
      reviewDate: review ? on(review) : null,
      authorisation: approved
        ? [{ status: "Approved", handledOn: on(approved) }]
        : [],
    },
    ...rest,
  };
}

describe("timeline event mapping", () => {
  it("dates a management review by when it was completed", () => {
    const row = { id: "1", reference: "MR-1", title: "Annual", date: on("2026-02-01") };
    expect(managementReviewEvents([{ ...row, completed: open }], range)).toEqual([]);
    const [event] = managementReviewEvents(
      [{ ...row, completed: { status: true, on: on("2026-02-09") } }],
      range
    );
    expect(event?.day).toBe("2026-02-09");
  });

  it("keeps major incidents only and prefers the occurred date", () => {
    const row = {
      id: "1", reference: "INC-1", title: "Hand injury", priority: "P4",
      raisedOn: on("2026-03-05"), occurredOn: on("2026-03-03"), resolved: open,
    };
    expect(incidentEvents([row], range)).toEqual([]);
    const events = incidentEvents(
      [{ ...row, incidentType: "Major injury", resolved: { status: true, on: on("2026-03-20") } }],
      range
    );
    expect(events.map((e) => e.day)).toEqual(["2026-03-03", "2026-03-20"]);
  });

  it("does not lapse a document superseded by its due date", () => {
    const events = documentEvents(
      [doc("v1", "2025-01-01", { review: "2026-03-01", status: "Archived" }), doc("v2", "2026-02-10")],
      range, today
    );
    expect(events.map((e) => e.kind)).toEqual(["renewal"]);
  });

  it("lapses when the newer version arrived late, counting approval", () => {
    const events = documentEvents(
      [
        doc("v1", "2025-01-01", { review: "2026-03-01", status: "Archived" }),
        doc("v2", "2026-02-10", { approved: "2026-03-15" }),
      ],
      range, today
    );
    expect(events.map((e) => [e.kind, e.day])).toEqual(
      expect.arrayContaining([["lapse", "2026-03-01"], ["renewal", "2026-03-15"]])
    );
  });

  it("says nothing about an archived document with no successor, or a future date", () => {
    expect(
      documentEvents([doc("a", "2025-01-01", { review: "2026-03-01", status: "Archived" })], range, today)
    ).toEqual([]);
    expect(
      documentEvents([doc("a", "2025-01-01", { review: "2026-06-30" })], range, "2026-06-30")
    ).toEqual([]);
  });

  it("folds bulk uploads into one event", () => {
    const docs = Array.from({ length: 6 }, (_, i) =>
      doc(`d${i}`, "2026-04-01", { documentData: { threadId: `t${i}` } })
    );
    const events = documentEvents(docs, range, today);
    expect(events.map((e) => e.title)).toEqual(["6 documents published"]);
  });

  it("reports an expiry only once it has passed", () => {
    const cert = { id: "c", name: "ISO 9001", issued: "2023-05-01", expires: "2026-05-01" };
    expect(certificateEvents([cert], range, today).map((e) => e.kind)).toEqual(["lapse"]);
    expect(certificateEvents([cert], range, "2026-04-01")).toEqual([]);
  });

  it("groups training and never names people", () => {
    const rec = { cid: "c", date: "2026-02-02", result: "Pass", toVerify: false, personId: "Ryan" };
    const events = trainingEvents(
      [rec, rec, { ...rec, result: "Fail" }, { ...rec, toVerify: true }],
      [{ id: "c", name: "First aid" }], range
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.title).toBe("First aid: 2 training records");
    expect(JSON.stringify(events)).not.toContain("Ryan");
  });

  it("marks band changes and caps between consecutive ratings", () => {
    const p = (day: string, band: "B" | "C", capped: boolean) => ({
      day, band, capped, score: 1, capReasons: [], modules: [], contributionsEstimated: false,
    });
    const events = ratingEvents({
      baseline: p("2025-12-01", "B", false),
      points: [p("2026-01-01", "B", false), p("2026-02-01", "C", true)],
    });
    expect(events.map((e) => e.title)).toEqual(["Relyable band B to C", "Rating cap applied"]);
  });
});

describe("timeline service", () => {
  const identity = { subjectId: "u", organizationId: "o" } as never;
  const event = (over: Partial<TimelineEvent>): TimelineEvent => ({
    id: "x", day: "2026-01-01", kind: "risk", module: "m", title: "t", ...over,
  });
  const source = (key: string, collect: TimelineSource["collect"]): TimelineSource => ({
    key, resource: key, collect,
  });

  it("skips denied sources and isolates failing ones", async () => {
    const denied = vi.fn(async () => [event({ id: "secret" })]);
    const result = await createTimeMachineService({
      authorizer: { allow: async (c) => c.resourceType !== "denied" },
      sources: [
        source("denied", denied),
        source("broken", async () => { throw new Error("boom"); }),
        source("ok", async () => [event({ id: "ok" })]),
      ],
    }).listEvents(identity, range);
    expect(denied).not.toHaveBeenCalled();
    expect(result.events.map((e) => e.id)).toEqual(["ok"]);
    expect(result.unavailable).toEqual(["broken"]);
  });

  it("keeps the most important events when truncating", async () => {
    const many = Array.from({ length: 600 }, (_, i) => event({ id: `r${i}` }));
    const result = await createTimeMachineService({
      authorizer: { allow: async () => true },
      sources: [source("a", async () => [...many, event({ id: "lapse", kind: "lapse" })])],
    }).listEvents(identity, range);
    expect(result.truncated).toBe(true);
    expect(result.events).toHaveLength(500);
    expect(result.events.some((e) => e.id === "lapse")).toBe(true);
  });

  it("refuses callers without dashboard access", async () => {
    await expect(
      createTimeMachineService({ authorizer: { allow: async () => false }, sources: [] })
        .listEvents(identity, range)
    ).rejects.toThrow();
  });
});
