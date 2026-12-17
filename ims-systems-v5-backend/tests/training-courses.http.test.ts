/**
 * Training Courses, Phase 1: course content drafts, publishing versions, and
 * the public self-service page no longer carrying policy quiz answers.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const ORG = "0000000000000000000000c7";

describe("training course content", () => {
  let ctx: TestContext;
  let cid = "";
  const api = (method: "get" | "post" | "put" | "delete", path: string) =>
    request(ctx.app)[method](`/api/v1/training${path}`).set("x-org-id", ORG);

  const course = {
    title: "Ladder safety",
    basis: "WAHR 2005",
    modules: [
      { type: "slides", title: "Before you climb", body: "Check the feet and stiles.", minutes: 5 },
      { type: "link", title: "HSE guidance", url: "https://www.hse.gov.uk/work-at-height/", minutes: 3 },
    ],
    assessment: {
      passMark: 80,
      attempts: 3,
      shuffle: true,
      timeLimitMin: 0,
      questions: [
        { q: "How many points of contact?", opts: ["One", "Three"], a: 1, why: "Three points." },
        { q: "Check the ladder when?", opts: ["Monthly", "Before each use"], a: 1 },
        { q: "A damaged rung?", opts: ["Use it carefully", "Take it out of use"], a: 1 },
      ],
    },
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const comp = await api("post", "/competencies").send({ name: "Ladder safety", months: 12, evidence: "Assessment" });
    expect(comp.status, JSON.stringify(comp.body)).toBeLessThan(300);
    cid = comp.body.data.id;
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("starts empty", async () => {
    const res = await api("get", `/competencies/${cid}/content`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ cid, canManage: true, published: null, draft: null, versions: [] });
    const list = await api("get", "/courses");
    expect(list.body.data).toEqual([]);
  });

  it("saves an unfinished draft and says what is missing", async () => {
    const res = await api("put", `/competencies/${cid}/content`).send({
      modules: [{ type: "checklist", title: "Site checks" }],
      assessment: null,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.draft.title).toBe("Ladder safety");
    expect(res.body.data.errors).toEqual([expect.stringMatching(/checklist item/)]);

    const publish = await api("post", `/competencies/${cid}/content/publish`).send({});
    expect(publish.status).toBe(400);
    expect(publish.body.error.message).toMatch(/checklist item/);
  });

  it("refuses a malformed body", async () => {
    const res = await api("put", `/competencies/${cid}/content`).send({ modules: [{ type: "podcast", title: "x" }], assessment: null });
    expect(res.status).toBe(400);
  });

  it("publishes version 1, then version 2; the draft is gone and the course points at it", async () => {
    const save = await api("put", `/competencies/${cid}/content`).send(course);
    expect(save.body.data.errors).toEqual([]);
    const v1 = await api("post", `/competencies/${cid}/content/publish`).send({});
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v1.body.data.content).toMatchObject({ version: 1, status: "published", title: "Ladder safety" });

    const again = await api("post", `/competencies/${cid}/content/publish`).send({});
    expect(again.status).toBe(400);
    expect(again.body.error.message).toMatch(/Save a draft first/);

    const edited = { ...course, assessment: { ...course.assessment, passMark: 90 } };
    await api("put", `/competencies/${cid}/content`).send(edited);
    const v2 = await api("post", `/competencies/${cid}/content/publish`).send({});
    expect(v2.body.data).toMatchObject({ content: { version: 2 }, previousVersion: 1 });

    const view = await api("get", `/competencies/${cid}/content`);
    expect(view.body.data.draft).toBeNull();
    expect(view.body.data.published.version).toBe(2);
    expect(view.body.data.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    const comps = await api("get", "/competencies");
    const comp = comps.body.data.find((c: { id: string }) => c.id === cid);
    expect(comp.contentId).toBe(v2.body.data.content.id);
    expect(comp.evidence).toBe("Assessment");

    const list = await api("get", "/courses");
    expect(list.body.data).toEqual([
      expect.objectContaining({ cid, hasDraft: false, published: expect.objectContaining({ version: 2, questions: 3, passMark: 90, modules: 2, minutes: 8 }) }),
    ]);

    const log = await api("get", "/log");
    expect(log.body.data.map((e: { what: string }) => e.what)).toContain(
      'Published "Ladder safety" course version 2 (2 modules, 3 questions, pass mark 90%)'
    );
  });

  it("discards a draft without touching the published version", async () => {
    await api("put", `/competencies/${cid}/content`).send({ ...course, title: "Changed" });
    const del = await api("delete", `/competencies/${cid}/content/draft`);
    expect(del.body.data).toEqual({ ok: true, removed: true });
    const view = await api("get", `/competencies/${cid}/content`);
    expect(view.body.data.draft).toBeNull();
    expect(view.body.data.published.title).toBe("Ladder safety");
  });

  it("404s an unknown course", async () => {
    const res = await api("get", "/competencies/0000000000000000000000ff/content");
    expect(res.status).toBe(404);
  });

  it("the public self-service page carries no policy quiz answers", async () => {
    const policy = await api("post", "/competencies").send({
      name: "Our quality policy",
      months: 12,
      evidence: "Acknowledgement",
      quiz: [{ q: "Who owns quality?", opts: ["Only QA", "Everyone"], a: 1 }],
    });
    expect(policy.status, JSON.stringify(policy.body)).toBeLessThan(300);
    const role = await api("post", "/roles").send({ name: "Staff", mandatory: [policy.body.data.id] });
    expect(role.status, JSON.stringify(role.body)).toBeLessThan(300);
    const person = await api("post", "/people").send({ name: "Jo Bloggs", site: "Main", roles: [role.body.data.id] });
    expect(person.status, JSON.stringify(person.body)).toBeLessThan(300);
    const link = await api("post", `/people/${person.body.data.id}/self-token`).send({});
    expect(link.status, JSON.stringify(link.body)).toBeLessThan(300);

    const view = await request(ctx.app).get(`/api/v1/training/public/self/${link.body.data.token}`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const comp = view.body.data.competencies.find((c: { id: string }) => c.id === policy.body.data.id);
    expect(comp.quiz).toEqual([{ q: "Who owns quality?", opts: ["Only QA", "Everyone"] }]);
    const cell = view.body.data.cells.find((c: { req: { cid: string } }) => c.req.cid === policy.body.data.id);
    expect(cell.req.comp.quiz).toEqual([{ q: "Who owns quality?", opts: ["Only QA", "Everyone"] }]);
    expect(JSON.stringify(view.body.data)).not.toMatch(/"a":\s*\d/);

    // The server still checks the answers.
    const wrong = await request(ctx.app)
      .post(`/api/v1/training/public/self/${link.body.data.token}/acknowledge`)
      .send({ cid: policy.body.data.id, answers: [0] });
    expect(wrong.status).toBe(400);
    const right = await request(ctx.app)
      .post(`/api/v1/training/public/self/${link.body.data.token}/acknowledge`)
      .send({ cid: policy.body.data.id, answers: [1] });
    expect(right.status, JSON.stringify(right.body)).toBeLessThan(300);
  });
});
