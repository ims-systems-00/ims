/**
 * N1 (release 4 Dec 2026): the organisation-wide Activity Log. Every write
 * is logged with who, what and which fields changed, hash-chained, and
 * readable, verifiable and exportable.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { DEV_STUB_ORGANIZATION_ID } from "../src/security";
import {
  getActivityLogHeadModel,
  getActivityLogModel,
} from "../src/modules/activity-log/repositories/activity-log.model";
import { createActivityLogStore } from "../src/modules/activity-log/repositories/activity-log.repository";
import { verifyActivityChain } from "../src/modules/activity-log/lib/chain";
import { CSV_COLUMNS } from "../src/modules/activity-log/lib/describe";

type Entry = {
  seq: number;
  module: string;
  action: string;
  text: string;
  source: string;
  record: { id: string | null; ref: string | null; title: string | null } | null;
  changes: { field: string; from: string | null; to: string | null }[];
  actor: { id: string | null; name: string } | null;
};

describe("Activity Log (N1)", () => {
  let ctx: TestContext;
  const api = () => request(ctx.app);

  beforeAll(async () => {
    ctx = await createTestApp();
  }, 60_000);
  afterAll(() => ctx?.cleanup());

  async function entries(query = ""): Promise<Entry[]> {
    const res = await api().get(`/api/v1/activity-log${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data.items as Entry[];
  }

  /** Entries are written after the response: wait for them. */
  async function until(check: (rows: Entry[]) => boolean, query = ""): Promise<Entry[]> {
    for (let i = 0; i < 100; i += 1) {
      const rows = await entries(query);
      if (check(rows)) return rows;
      await new Promise((r) => setTimeout(r, 20));
    }
    const rows = await entries(query);
    expect(check(rows), JSON.stringify(rows, null, 2)).toBe(true);
    return rows;
  }

  it("logs a raise and an edit with the record and the fields that changed; reads are not logged", async () => {
    const created = await api().post("/api/v1/risks").send({
      title: "Forklift tip-over",
      description: "Uneven floor in bay 3",
      type: "Hardware",
      likelihood: 3,
      consequence: 4,
      ownerId: "bbbbbbbbbbbbbbbbbbbbbbbb",
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const ref = created.body.data.reference as string;

    const raised = (await until((rows) => rows.some((e) => e.action === "raised"))).find(
      (e) => e.action === "raised"
    )!;
    expect(raised).toMatchObject({ module: "risks", source: "web", record: { id, ref, title: "Forklift tip-over" } });
    expect(raised.actor?.name).toBeTruthy();
    expect(raised.text).toContain(`raised ${ref} Forklift tip-over`);

    await api().get(`/api/v1/risks/${id}`).expect(200);
    const edit = await api().patch(`/api/v1/risks/${id}`).send({ title: "Forklift tip-over in bay 3" });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);

    const rows = await until((r) => r.some((e) => e.action === "updated" && e.module === "risks"));
    const updated = rows.find((e) => e.action === "updated" && e.module === "risks")!;
    expect(updated.record?.ref).toBe(ref);
    expect(updated.changes).toContainEqual({
      field: "title",
      from: "Forklift tip-over",
      to: "Forklift tip-over in bay 3",
    });
    // The GET left no entry.
    expect(rows.filter((e) => e.module === "risks")).toHaveLength(2);
  });

  it("filters, summarises and verifies the chain", async () => {
    const risks = await entries("?module=risks");
    expect(risks.every((e) => e.module === "risks")).toBe(true);
    expect((await entries("?q=bay%203")).length).toBeGreaterThan(0);

    const summary = await api().get("/api/v1/activity-log/summary");
    expect(summary.body.data.today).toBeGreaterThanOrEqual(2);
    expect(summary.body.data.byModule.risks).toBeGreaterThanOrEqual(2);

    const verify = await api().get("/api/v1/activity-log/verify");
    expect(verify.body.data).toMatchObject({ status: "intact" });
  });

  it("exports CSV and logs the export", async () => {
    const res = await api().get("/api/v1/activity-log/export.csv?module=risks");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    const [header, ...lines] = res.text.trim().split("\r\n");
    expect(header).toBe(CSV_COLUMNS.join(","));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect((await entries("?module=activity-log"))[0]).toMatchObject({ action: "exported" });
  });

  it("refuses edits and deletes through the model", async () => {
    await expect(getActivityLogModel().updateOne({}, { $set: { detail: "x" } })).rejects.toThrow(
      /cannot be edited or deleted/
    );
    await expect(getActivityLogModel().deleteMany({})).rejects.toThrow(/cannot be edited or deleted/);
  });

  it("reports a changed entry and a removed newest entry", async () => {
    const org = "0000000000000000000000a1";
    const store = createActivityLogStore();
    for (let i = 0; i < 3; i += 1) {
      await store.append({
        organizationId: org,
        actor: { id: "u1", name: "Ana Ruiz" },
        source: "web",
        module: "tasks",
        action: "created",
        record: { id: `t${i}`, ref: `TSK-000${i}`, title: "Check" },
        detail: "",
        changes: [],
      });
    }
    expect(verifyActivityChain(await store.chain(org), await store.head(org)).status).toBe("intact");

    // Bypass the model guards, as someone with database access would.
    const raw = getActivityLogModel().collection;
    await raw.updateOne({ organizationId: org, seq: 2 }, { $set: { detail: "edited" } });
    const altered = verifyActivityChain(await store.chain(org), await store.head(org));
    expect(altered).toMatchObject({ status: "broken", brokenAtSeq: 2 });
    expect(altered.status === "broken" && altered.reason).toMatch(/altered/);

    await raw.updateOne({ organizationId: org, seq: 2 }, { $set: { detail: "" } });
    await raw.deleteOne({ organizationId: org, seq: 3 });
    const removed = verifyActivityChain(await store.chain(org), await store.head(org));
    expect(removed.status === "broken" && removed.reason).toMatch(/latest 1 entries are missing/);
  });

  it("20 concurrent writes make one unbroken chain", async () => {
    const org = "0000000000000000000000a2";
    const store = createActivityLogStore();
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.append({
          organizationId: org,
          actor: null,
          source: "system",
          module: "system",
          action: "recalculated",
          record: null,
          detail: `run ${i}`,
          changes: [],
        })
      )
    );
    const chain = await store.chain(org);
    expect(chain.map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(verifyActivityChain(chain, await store.head(org)).status).toBe("intact");
    expect(await getActivityLogHeadModel().countDocuments({ organizationId: org })).toBe(1);
  });

  it("tells the app who may open the log (capabilities)", async () => {
    const res = await api().get("/api/v1/security/capabilities");
    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toEqual(
      expect.arrayContaining(["activity-log:read", "activity-log:export"])
    );
  });

  it("logs nothing for another organisation's reader", async () => {
    const other = await api().get("/api/v1/activity-log").set("x-org-id", "0000000000000000000000ff");
    expect(other.status).toBe(200);
    expect(other.body.data.items.every((e: { organizationId: string }) => e.organizationId !== DEV_STUB_ORGANIZATION_ID)).toBe(true);
  });
});
