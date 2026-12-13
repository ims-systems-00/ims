import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { idempotencyMiddleware } from "../src/app/middleware/idempotency";

function app(options: Parameters<typeof idempotencyMiddleware>[0] = {}) {
  let created = 0;
  let failNext = false;
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    const user = req.get("x-user");
    req.identity = user ? ({ subjectId: user, organizationId: "org1" } as never) : null;
    next();
  });
  a.use(idempotencyMiddleware(options));
  a.post("/checks", async (_req, res) => {
    await new Promise((r) => setTimeout(r, 20));
    if (failNext) {
      failNext = false;
      res.status(400).json({ error: "bad" });
      return;
    }
    created += 1;
    res.status(201).json({ id: `check-${created}` });
  });
  return { a, count: () => created, failOnce: () => (failNext = true) };
}

describe("double-save guard (L7)", () => {
  it("runs an identical save once and replays the first result, even when both are in flight", async () => {
    const t = app();
    const body = { checkName: "MOT", result: "Pass" };
    const [one, two] = await Promise.all([
      request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k1").send(body),
      request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k1").send(body),
    ]);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.body).toEqual(one.body);
    expect(two.headers["idempotent-replay"]).toBe("true");
    expect(t.count()).toBe(1);
  });

  it("treats different keys, different users and keyless requests as different saves", async () => {
    const t = app();
    await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "a").send({ checkName: "MOT" });
    await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "b").send({ checkName: "MOT" });
    await request(t.a).post("/checks").set("x-user", "u2").set("Idempotency-Key", "a").send({ checkName: "MOT" });
    await request(t.a).post("/checks").set("x-user", "u1").send({ checkName: "MOT" });
    await request(t.a).post("/checks").set("x-user", "u1").send({ checkName: "MOT" });
    expect(t.count()).toBe(5);
  });

  it("runs the save again once the window has passed", async () => {
    let clock = 0;
    const t = app({ now: () => clock });
    await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    clock = 31_000;
    await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    expect(t.count()).toBe(2);
  });

  it("lets the user retry after a failed save", async () => {
    const t = app();
    t.failOnce();
    const first = await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    expect(first.status).toBe(400);
    const retry = await request(t.a).post("/checks").set("x-user", "u1").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    expect(retry.status).toBe(201);
    expect(t.count()).toBe(1);
  });

  it("leaves anonymous requests alone", async () => {
    const t = app();
    await request(t.a).post("/checks").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    await request(t.a).post("/checks").set("Idempotency-Key", "k").send({ checkName: "MOT" });
    expect(t.count()).toBe(2);
  });
});
