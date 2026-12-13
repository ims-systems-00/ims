/**
 * R2 (release 4 Dec 2026): a training result was "verified" by whoever
 * entered it. Now someone else verifies; without a verifier the result
 * waits (still counted) and the brief lists it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { needsVerification } from "../src/modules/training/lib/training-rules";

const ORG = "0000000000000000000000d2";

describe("training result verification (R2)", () => {
  let ctx: TestContext;
  const api = (method: "get" | "post", path: string) =>
    request(ctx.app)[method](`/api/v1/training${path}`).set("x-org-id", ORG);

  beforeAll(async () => {
    ctx = await createTestApp();
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("is never verified by the person entering it", async () => {
    const comp = await api("post", "/competencies").send({ name: "Manual handling", months: 36, evidence: "Attendance record" });
    expect(comp.status, JSON.stringify(comp.body)).toBeLessThan(300);
    const person = await api("post", "/people").send({ name: "Sam Field", site: "Main" });
    expect(person.status, JSON.stringify(person.body)).toBeLessThan(300);
    const personId = person.body.data.id as string;
    const cid = comp.body.data.id as string;

    const entered = await api("post", "/records").send({ personId, cid });
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    const record = entered.body.data;
    expect(record.verifiedBy).toBe("");
    expect(record.verifiedById).toBeNull();
    expect(record.toVerify).toBe(false);
    expect(needsVerification(record)).toBe(true);
    const me = record.enteredById as string;
    expect(me).toBeTruthy();

    const self = await api("post", "/records").send({ personId, cid, verifierId: me });
    expect(self.status).toBe(400);
    expect(self.body.error?.message ?? JSON.stringify(self.body)).toMatch(/someone else/i);

    const stranger = await api("post", "/records").send({ personId, cid, verifierId: "not-a-member" });
    expect(stranger.status).toBe(400);

    const verify = await api("post", `/records/${record.id}/verify`).send({});
    expect(verify.status).toBe(403);
  });

  it("older records with a verifier name, and acknowledgements, are not waiting", () => {
    const base = { toVerify: false, verifiedById: null, acknowledged: false };
    expect(needsVerification({ ...base, verifiedBy: "Alex (legacy)" })).toBe(false);
    expect(needsVerification({ ...base, verifiedBy: "", acknowledged: true })).toBe(false);
    expect(needsVerification({ ...base, verifiedBy: "", toVerify: true })).toBe(true);
  });
});

describe("brief lists results awaiting verification (R2)", () => {
  it("adds one training item while results wait", async () => {
    const { buildAdvice } = await import("../src/modules/live-compliance/lib/advice-rules");
    const { emptySnapshot } = await import("../src/modules/live-compliance/services/live-compliance.service");
    const base = emptySnapshot("2026-12-08", ["ISO 9001"]);
    const training = {
      tracked: true,
      peopleCount: 3,
      setUp: true,
      gaps: [],
      rolesWithoutRequirements: [],
      acknowledgements: [],
      awaitingVerification: 2,
    };
    const item = buildAdvice({ ...base, training }).find((a) => a.id === "training-verify");
    expect(item?.title).toBe("2 training results awaiting verification");
    expect(buildAdvice({ ...base, training: { ...training, awaitingVerification: 0 } }).some((a) => a.id === "training-verify")).toBe(false);
  });
});
