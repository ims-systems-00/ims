/**
 * Training Courses, Phase 4: the iMS standard library on the real API. The
 * library is unreviewed, so it is only offered on a preview server
 * (TRAINING_LIBRARY_PREVIEW, never in production).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const ORG = "0000000000000000000000c9";

type Summary = { key: string; status: string; cid: string | null; course: string | null; passMark: number; reviewed: boolean };

describe("training standard library (preview server)", () => {
  let ctx: TestContext;
  const api = (method: "get" | "post" | "put", path: string) =>
    request(ctx.app)[method](`/api/v1/training${path}`).set("x-org-id", ORG);
  const find = async (key: string): Promise<Summary> => {
    const res = await api("get", "/library");
    return res.body.data.courses.find((c: Summary) => c.key === key);
  };

  beforeAll(async () => {
    ctx = await createTestApp({ TRAINING_LIBRARY_PREVIEW: "true" });
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("lists every course as a preview, attached to the matching course where there is one", async () => {
    await api("post", "/competencies").send({ name: "Fire safety awareness", key: "fire", months: 12, evidence: "Certificate" });
    const res = await api("get", "/library");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ preview: true, libraryVersion: expect.any(String) });
    expect(res.body.data.courses).toHaveLength(8);
    expect(res.body.data.courses.every((c: Summary) => !c.reviewed)).toBe(true);
    expect(await find("std-fire")).toMatchObject({ status: "available", course: "Fire safety awareness" });
  });

  it("adopts onto the matching course, locked, with the organisation's section and a raised pass mark", async () => {
    const low = await api("post", "/library/std-fire/adopt").send({ passMark: 10 });
    expect(low.status).toBe(400);

    const res = await api("post", "/library/std-fire/adopt").send({
      passMark: 95,
      orgSection: [{ type: "toolbox-talk", title: "Our assembly point", body: "The front car park." }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({ created: false, competency: { name: "Fire safety awareness" } });
    expect(res.body.data.content).toMatchObject({ source: "library", libraryKey: "std-fire", status: "published", version: 1 });
    expect(res.body.data.content.assessment.passMark).toBe(95);
    const mods = res.body.data.content.modules as Array<{ title: string; locked: boolean; org: boolean }>;
    expect(mods.at(-1)).toMatchObject({ title: "Our assembly point", locked: false, org: true });
    expect(mods.slice(0, -1).some((m) => m.locked)).toBe(true);

    expect(await find("std-fire")).toMatchObject({ status: "adopted", cid: res.body.data.competency.id });

    // A draft can't remove the iMS content.
    const cid = res.body.data.competency.id;
    const edit = await api("put", `/competencies/${cid}/content`).send({
      modules: [{ type: "slides", title: "Mine only", body: "x" }],
      assessment: res.body.data.content.assessment,
    });
    expect(edit.status).toBe(400);
  });

  it("refuses to adopt twice, and to replace a course's own content", async () => {
    const again = await api("post", "/library/std-fire/adopt").send({});
    expect(again.status).toBe(409);

    const comp = await api("post", "/competencies").send({ name: "Our GDPR", key: "gdpr", months: 12, evidence: "Assessment" });
    const cid = comp.body.data.id;
    await api("put", `/competencies/${cid}/content`).send({
      modules: [{ type: "slides", title: "Our own", body: "x" }],
      assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: [] },
    });
    expect(await find("std-gdpr")).toMatchObject({ status: "has-own-content", cid });
    const res = await api("post", "/library/std-gdpr/adopt").send({});
    expect(res.status).toBe(409);

    // ...but it can go on a new course of its own.
    const fresh = await api("post", "/library/std-gdpr/adopt").send({ newCourse: true });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    expect(fresh.body.data).toMatchObject({ created: true });
    expect(fresh.body.data.competency.id).not.toBe(cid);
  });

  it("creates a new course when nothing matches", async () => {
    const res = await api("post", "/library/std-coshh/adopt").send({});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.created).toBe(true);
    const comps = await api("get", "/competencies");
    const items = (comps.body.data.items ?? comps.body.data) as Array<{ id: string; evidence: string }>;
    expect(items.find((c) => c.id === res.body.data.competency.id)).toMatchObject({ evidence: "Assessment" });
  });

  it("update: not adopted is 404, already current is 400; unknown keys are 404", async () => {
    expect((await api("post", "/library/std-mh/update").send({})).status).toBe(404);
    expect((await api("post", "/library/std-fire/update").send({})).status).toBe(400);
    expect((await api("post", "/library/std-nope/adopt").send({})).status).toBe(404);
    expect((await api("post", "/library/BAD_KEY!/adopt").send({})).status).toBe(400);
  });
});

describe("training standard library (normal server)", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("offers nothing until the courses are reviewed", async () => {
    const list = await request(ctx.app).get("/api/v1/training/library").set("x-org-id", ORG);
    expect(list.status).toBe(200);
    expect(list.body.data).toMatchObject({ preview: false, courses: [] });
    const adopt = await request(ctx.app).post("/api/v1/training/library/std-fire/adopt").set("x-org-id", ORG).send({});
    expect(adopt.status).toBe(404);
  });
});
