import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const api = "/api/v1";

describe("Certificate upload and the Relyable rating", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });

  const refresh = async () => {
    const res = await request(ctx.app).post(`${api}/relyable/refresh`);
    expect(res.status).toBe(200);
    return res.body.data.rating as { before: number; after: number };
  };

  it("raises the rating when stored and withdraws it when deleted", async () => {
    await refresh();
    const created = await request(ctx.app)
      .post(`${api}/tender/library/certificates`)
      .send({
        name: "Employers' liability",
        kind: "insurance",
        evidenceType: "fin.insurance.el",
        expires: "2099-01-01",
        fileName: "el.pdf",
        fileMeta: { Name: "el.pdf", Bucket: "b", Key: "k" },
      });
    expect(created.status).toBe(201);
    expect(created.body.data.evidenceType).toBe("fin.insurance.el");

    const up = await refresh();
    expect(up.after).toBeGreaterThan(up.before);
    const dash = await request(ctx.app).get(`${api}/relyable/dashboard`);
    expect(dash.body.data.rating).toBe(up.after);
    expect(dash.body.data.chainValid).toBe(true);

    // Editing elsewhere without the type keeps what it proves.
    const id = created.body.data.id;
    await request(ctx.app)
      .put(`${api}/tender/library/certificates/${id}`)
      .send({ name: "EL renamed" });
    expect((await refresh()).after).toBe(up.after);

    await request(ctx.app).delete(`${api}/tender/library/certificates/${id}`);
    expect((await refresh()).after).toBe(up.before);
  });

  it("rejects an unknown evidence type", async () => {
    const res = await request(ctx.app)
      .post(`${api}/tender/library/certificates`)
      .send({ name: "x", evidenceType: "register.hse" });
    expect(res.status).toBe(400);
  });
});
