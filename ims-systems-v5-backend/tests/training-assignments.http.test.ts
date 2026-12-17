/**
 * Training Courses, Phase 2: assignments and learning end to end, on the real
 * API. The development identity ("dev-stub-user") is linked to a person, so
 * the same user is both the admin and the learner here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const ORG = "0000000000000000000000c8";
const ME = "dev-stub-user";

const QUESTIONS = [
  { q: "How many points of contact?", opts: ["One", "Three"], a: 1 },
  { q: "Check the ladder when?", opts: ["Monthly", "Before each use"], a: 1 },
  { q: "A damaged rung?", opts: ["Use it carefully", "Take it out of use"], a: 1 },
];

type Paper = { attemptId: string; paper: Array<{ id: string; q: string; opts: string[] }> };

/** Answers for a paper: all right, or all wrong. */
function answersFor(p: Paper, right: boolean): Record<string, number> {
  return Object.fromEntries(
    p.paper.map((item) => {
      const q = QUESTIONS.find((x) => x.q === item.q)!;
      const correct = item.opts.indexOf(q.opts[q.a]!);
      return [item.id, right ? correct : 1 - correct];
    })
  );
}

describe("training assignments and learning", () => {
  let ctx: TestContext;
  let cid = "";
  let meId = "";
  let otherId = "";
  let assignmentId = "";
  const api = (method: "get" | "post" | "put" | "patch" | "delete", path: string) =>
    request(ctx.app)[method](`/api/v1/training${path}`).set("x-org-id", ORG);

  beforeAll(async () => {
    ctx = await createTestApp();
    const comp = await api("post", "/competencies").send({ name: "Ladder safety", months: 12, evidence: "Assessment" });
    cid = comp.body.data.id;
    const role = await api("post", "/roles").send({ name: "Fitter", mandatory: [cid] });
    const roleId = role.body.data.id;
    const me = await api("post", "/people").send({ name: "Sam Field", site: "Main", roles: [roleId], start: "2024-01-01", userId: ME, manager: "Nobody Known" });
    const other = await api("post", "/people").send({ name: "Jo Bloggs", site: "Main", roles: [roleId], start: "2024-01-01" });
    expect(me.status, JSON.stringify(me.body)).toBeLessThan(300);
    meId = me.body.data.id;
    otherId = other.body.data.id;
    await api("put", `/competencies/${cid}/content`).send({
      modules: [{ type: "slides", title: "Before you climb", body: "Check the feet." }],
      assessment: { passMark: 80, attempts: 2, shuffle: true, timeLimitMin: 0, questions: QUESTIONS },
    });
    const pub = await api("post", `/competencies/${cid}/content/publish`).send({});
    expect(pub.status, JSON.stringify(pub.body)).toBe(201);
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("auto-assign creates one course per gap, and never twice", async () => {
    const run = await api("post", "/assignments/auto").send({});
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body.data).toEqual({ created: 2, byReason: { role: 2 } });
    const again = await api("post", "/assignments/auto").send({});
    expect(again.body.data.created).toBe(0);

    const list = await api("get", "/assignments");
    expect(list.body.data.counts).toEqual({ assigned: 2 });
    const mine = list.body.data.items.find((a: { personId: string }) => a.personId === meId);
    expect(mine).toMatchObject({ cid, kind: "course", reason: "role", status: "assigned", attemptsUsed: 0 });
    assignmentId = mine.id;

    const dup = await api("post", "/assignments").send({ personIds: [meId], cid });
    expect(dup.body.data).toMatchObject({ created: 0, skipped: 1 });
  });

  it("My training lists my course without answers", async () => {
    const res = await api("get", "/me/courses");
    expect(res.status).toBe(200);
    expect(res.body.data.person).toEqual({ id: meId, name: "Sam Field" });
    expect(res.body.data.assignments).toHaveLength(1);
    const a = res.body.data.assignments[0];
    expect(a).toMatchObject({ course: "Ladder safety", attemptsLeft: 2, content: { version: 1, assessment: { count: 3, passMark: 80 } } });
    expect(JSON.stringify(res.body.data)).not.toContain("Take it out of use");
  });

  it("a paper carries no answers, and reopening gives the same paper", async () => {
    const first = await api("post", "/me/attempts").send({ assignmentId });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.data).toMatchObject({ n: 1, of: 2, passMark: 80 });
    expect(JSON.stringify(first.body.data.paper)).not.toMatch(/"a":|"why":/);
    const again = await api("post", "/me/attempts").send({ assignmentId });
    expect(again.body.data.attemptId).toBe(first.body.data.attemptId);
  });

  it("failing keeps answers hidden; the last fail needs support and reveals them", async () => {
    const p1 = (await api("post", "/me/attempts").send({ assignmentId })).body.data as Paper;
    const r1 = await api("post", `/me/attempts/${p1.attemptId}/submit`).send({ answers: answersFor(p1, false) });
    expect(r1.body.data).toMatchObject({ score: 0, passed: false, attemptsLeft: 1, status: "failed" });
    expect(r1.body.data.review.some((r: object) => "answer" in r)).toBe(false);

    const twice = await api("post", `/me/attempts/${p1.attemptId}/submit`).send({ answers: {} });
    expect(twice.status).toBe(409);

    const p2 = (await api("post", "/me/attempts").send({ assignmentId })).body.data as Paper;
    expect(p2.attemptId).not.toBe(p1.attemptId);
    const r2 = await api("post", `/me/attempts/${p2.attemptId}/submit`).send({ answers: answersFor(p2, false) });
    expect(r2.body.data).toMatchObject({ passed: false, attemptsLeft: 0, status: "needs-support" });
    expect(r2.body.data.review[0]).toHaveProperty("answer");

    const closed = await api("post", "/me/attempts").send({ assignmentId });
    expect(closed.status).toBe(400);
  });

  it("an admin gives another attempt, with a note", async () => {
    const noNote = await api("patch", `/assignments/${assignmentId}`).send({ grantAttempt: true });
    expect(noNote.status).toBe(400);
    const ok = await api("patch", `/assignments/${assignmentId}`).send({ grantAttempt: true, note: "Walked through the pre-use check together" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data).toMatchObject({ status: "failed", attemptsUsed: 1, supportNote: "Walked through the pre-use check together" });
  });

  it("a pass writes a scored, verified training record and closes the assignment", async () => {
    const p = (await api("post", "/me/attempts").send({ assignmentId })).body.data as Paper;
    const r = await api("post", `/me/attempts/${p.attemptId}/submit`).send({ answers: answersFor(p, true) });
    expect(r.body.data).toMatchObject({ score: 100, passed: true, status: "passed" });
    expect(r.body.data.recordId).toBeTruthy();

    const records = await api("get", `/records?personId=${meId}`);
    const record = records.body.data.find((x: { id: string }) => x.id === r.body.data.recordId);
    expect(record).toMatchObject({ result: "Pass", score: 100, passMark: 80, contentVersion: 1, verifiedBy: "iMS OS (scored assessment)", provider: "iMS OS e-learning" });

    const list = await api("get", "/assignments?status=passed");
    expect(list.body.data.items.map((a: { id: string }) => a.id)).toContain(assignmentId);
  });

  it("an open assignment closes when the pass is recorded another way", async () => {
    const rec = await api("post", "/records").send({ personId: otherId, cid });
    expect(rec.status, JSON.stringify(rec.body)).toBe(201);
    const list = await api("get", `/assignments?personId=${otherId}`);
    expect(list.body.data.items[0]).toMatchObject({ status: "passed", recordId: rec.body.data.id });
  });

  it("cancel and reschedule", async () => {
    const created = await api("post", "/assignments").send({ personIds: [otherId], cid, due: "2099-01-31" });
    expect(created.body.data).toMatchObject({ created: 1, kind: "course" });
    const id = created.body.data.assignments[0].id;
    const past = await api("patch", `/assignments/${id}`).send({ due: "2000-01-01" });
    expect(past.status).toBe(400);
    const moved = await api("patch", `/assignments/${id}`).send({ due: "2099-02-28" });
    expect(moved.body.data.due).toBe("2099-02-28");
    const cancelled = await api("patch", `/assignments/${id}`).send({ cancel: true });
    expect(cancelled.body.data.status).toBe("cancelled");
  });

  it("evidence assignments become courses once the course is published", async () => {
    const comp = await api("post", "/competencies").send({ name: "Site rules", months: 0, evidence: "Attendance record" });
    const id = comp.body.data.id;
    const made = await api("post", "/assignments").send({ personIds: [meId], cid: id });
    expect(made.body.data.kind).toBe("evidence");
    await api("put", `/competencies/${id}/content`).send({ modules: [{ type: "toolbox-talk", title: "Our rules", body: "Sign in at reception." }], assessment: null });
    await api("post", `/competencies/${id}/content/publish`).send({});
    const mine = await api("get", "/me/courses");
    const a = mine.body.data.assignments.find((x: { cid: string }) => x.cid === id);
    expect(a).toMatchObject({ kind: "course", attemptsLeft: null, content: { assessment: null } });

    // No assessment: the learner confirms they worked through it.
    const done = await api("post", `/me/assignments/${a.id}/complete`).send({});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data.status).toBe("passed");
  });

  it("the self-service link gives the same courses", async () => {
    const link = await api("post", `/people/${meId}/self-token`).send({});
    const res = await request(ctx.app).get(`/api/v1/training/public/self/${link.body.data.token}/courses`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.person.id).toBe(meId);
    const bad = await request(ctx.app).get("/api/v1/training/public/self/not-a-token/courses");
    expect(bad.status).toBe(403);
  });

  it("scores, insights and the 7.2 check read the attempts and records (Phase 3)", async () => {
    // Sam passed with 100% after two failed attempts; Jo's pass was recorded without a score.
    const scores = await api("get", "/scores");
    expect(scores.status, JSON.stringify(scores.body)).toBe(200);
    const sam = scores.body.data.people.find((p: { personId: string }) => p.personId === meId);
    expect(sam.cells[cid]).toMatchObject({ score: 100, passMark: 80, assignment: null });
    expect(sam.avgScore).toBe(100);
    expect(scores.body.data.courses.find((c: { cid: string }) => c.cid === cid)).toEqual({ cid, avgScore: 100, scored: 1 });

    const insights = await api("get", `/insights/${cid}`);
    expect(insights.status).toBe(200);
    expect(insights.body.data).toMatchObject({
      course: "Ladder safety",
      passMark: 80,
      insights: { version: 1, attempts: 3, firstAttempts: 1, firstTimePassRate: 0, avgScore: 33, passed: 1 },
    });
    expect(insights.body.data.insights.mostMissed).toHaveLength(3);
    expect(insights.body.data.insights.mostMissed[0]).toMatchObject({ missed: 2, seen: 3, missRate: 67 });

    const check = await api("get", "/checks/assessments");
    expect(check.body.data).toMatchObject({ need: 2, met: 1, value: 50, status: "fail" });
    expect(check.body.data.gaps).toEqual([
      expect.objectContaining({ personId: otherId, why: "no-score", course: "Ladder safety", passMark: 80 }),
    ]);

    const readiness = await api("get", "/readiness");
    const line = readiness.body.data.find((c: { id: string }) => c.id === "assessments");
    expect(line).toMatchObject({ ok: false, basis: expect.stringContaining("1 of 2 passed") });

    const missing = await api("get", "/insights/000000000000000000000000");
    expect(missing.status).toBe(404);
  });

  it("the brief lists people who need support", async () => {
    const { buildAdvice } = await import("../src/modules/live-compliance/lib/advice-rules");
    const { emptySnapshot } = await import("../src/modules/live-compliance/services/live-compliance.service");
    const base = emptySnapshot("2026-12-15", ["ISO 9001"]);
    const training = { tracked: true, peopleCount: 3, setUp: true, gaps: [], rolesWithoutRequirements: [], acknowledgements: [], needsSupport: 2 };
    const item = buildAdvice({ ...base, training }).find((a) => a.id === "training-support");
    expect(item?.title).toBe("2 people need support on a course");
    expect(item?.action).toMatchObject({ href: "/training?view=assignments&status=needs-support" });
    expect(buildAdvice({ ...base, training: { ...training, needsSupport: 0 } }).some((a) => a.id === "training-support")).toBe(false);
  });
});
