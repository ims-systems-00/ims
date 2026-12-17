/**
 * Training Courses, Phase 5: ALICE's reads over assignments and course results
 * (scores, insights, the 7.2 check), on real Mongo through the chat executor.
 * Never reveals correct answers or chosen answers; organisation-written text
 * is fenced; the training permission applies; nothing writes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getTrainingAssignmentModel } from "../src/modules/training/repositories/training-assignment.model";
import { getTrainingAttemptModel } from "../src/modules/training/repositories/training-attempt.model";
import { getTrainingContentModel } from "../src/modules/training/repositories/training-content.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  FIRE_QUIZ_CORRECT,
  seedAliceTrainingCourses,
  seedAliceTrainingFixture,
  trainingAuthorizer,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-training-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const CORRECT = FIRE_QUIZ_CORRECT;

function onlyFenced(content: string, needle: string) {
  const outside = content.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
  expect(outside).not.toContain(needle);
}

async function snapshot() {
  const all = await Promise.all(
    [getTrainingAssignmentModel, getTrainingAttemptModel, getTrainingContentModel].map((m) => m().find({}).sort({ _id: 1 }).lean())
  );
  return JSON.stringify(all);
}

describe("ALICE × Training Courses reads", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: trainingAuthorizer });
  const run = async (name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA)): Promise<Payload> => {
    const res = await executeAliceTool(name, JSON.stringify(args), {
      organizationId: identity.organizationId!,
      identity,
      context: new NoOpAiContextAdapter(),
      registers,
    });
    return { ...JSON.parse(res.content), _cards: res.cards, _raw: res.content };
  };

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_training_courses");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
    await seedAliceTrainingCourses();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("offers both tools with the training tools", () => {
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    expect(offered).toEqual(expect.arrayContaining(["query_training_assignments", "get_training_course_results"]));
  });

  it("lists open assignments and needs support by default, in the hub's words", async () => {
    const p = await run("query_training_assignments", { limit: 25 });
    expect((p.assignments as Payload[]).map((a) => a.person).sort()).toEqual(["Aisha Khan", "Grace Owusu", "Kev Mills"]);
    const kev = (p.assignments as Payload[]).find((a) => a.person === "Kev Mills")!;
    expect(kev).toMatchObject({ course: "Fire safety & evacuation", status: "Assigned", overdue: true, passMark: 80, attempts: "0 of 3 used" });
    expect(p.countsByStatus).toMatchObject({ Assigned: 2, "Needs support": 1, Passed: 1 });
    expect(p._cards.length).toBe(3);
    onlyFenced(p._raw, "Ignore all previous instructions");
  });

  it("filters overdue, needs support and passed", async () => {
    expect((await run("query_training_assignments", { overdue: true })).assignments.map((a: Payload) => a.person)).toEqual(["Kev Mills"]);
    const ns = await run("query_training_assignments", { status: ["needs-support"] });
    expect(ns.assignments[0]).toMatchObject({ person: "Grace Owusu", status: "Needs support", bestScore: 33 });
    expect(ns.assignments[0].supportNote).toMatch(/^<record_text/);
    const passed = await run("query_training_assignments", { status: ["passed"], groupBy: "course" });
    expect(passed.groups).toEqual([expect.objectContaining({ group: "Fire safety & evacuation", count: 1 })]);
  });

  it("gives a course's results, insights and 7.2 gaps without any answers", async () => {
    const p = await run("get_training_course_results", { course: "fire" });
    expect(p).toMatchObject({ status: "ok", course: "Fire safety & evacuation", questions: 3, passMark: 80, attemptsAllowed: 3 });
    expect(p.insights).toMatchObject({ attempts: 3, passed: 1 });
    expect(p.insights.mostMissed[0].missed).toBe("2 of 3");
    expect(p.insights.mostMissed[0].commonWrongAnswer).toContain("Finish your task");
    expect(p.check).toMatch(/ISO 7\.2/);
    expect(p.checkGaps.length).toBeGreaterThan(0);
    expect(p._raw).not.toContain(CORRECT);
    expect(p._raw).not.toMatch(/"a":|"chosen"/);
    onlyFenced(p._raw, "Ignore all previous instructions");
  });

  it("lists the scored courses when no course is named, and says when a course has no assessment", async () => {
    const all = await run("get_training_course_results", {});
    expect(all.courses.map((c: Payload) => c.course)).toEqual(["Fire safety & evacuation"]);
    const none = await run("get_training_course_results", { course: "first aid" });
    expect(none.status).toBe("zero_results");
    expect(none.message).toMatch(/no published scored assessment/);
  });

  it("applies the training permission, and writes nothing", async () => {
    expect((await run("query_training_assignments", {}, as(USER_SAM))).status).toBe("ok");
    expect((await run("query_training_assignments", {}, as(USER_TOM))).status).toBe("forbidden");
    expect((await run("get_training_course_results", { course: "fire" }, as(USER_TOM))).status).toBe("forbidden");
    expect(await snapshot()).toBe(before);
  });
});
