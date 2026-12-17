/**
 * ALICE drafts for management reviews and KPIs & objectives, on real Mongo
 * (synthetic fixture), through the real chat executor.
 *
 * - Offered to the model since Phase 3 (the card kinds exist); none completes,
 *   deletes or touches files.
 * - Each draft is checked as the real save would be: the module permission
 *   (reviews: `create` for every change, as the service checks; tasks
 *   `create` for an action; objectives `create` / `update` and creator only),
 *   the module's zod schemas and service rules (completed reviews locked,
 *   current ≤ target), the user's scope.
 * - ALICE asks for what is missing and never drafts completing or deleting a
 *   review, files, removing attendees, deleting objectives or decisions.
 * - Nothing is written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { REGISTER_TOOL_NAMES } from "../src/modules/ai/tools/register-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { REVIEW_PROPOSAL_TOOLS } from "../src/modules/ai/tools/review-tools";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getKpiObjectiveModel } from "../src/modules/kpi-objectives/repositories/kpi-objective.model";
import { getManagementReviewModel } from "../src/modules/management-reviews/repositories/management-review.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  OBJECTIVE,
  REVIEW,
  reviewsAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceReviewsFixture,
  UNIT_PRODUCTION,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-reviews-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const DAY = 86_400_000;
const isoIn = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
/** A Saturday at least `min` days ahead (UTC). */
function saturdayAhead(min: number): string {
  const d = new Date(Date.now() + min * DAY);
  while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** A weekday (Tuesday) at least `min` days ahead. */
function tuesdayAhead(min: number): string {
  const d = new Date(Date.now() + min * DAY);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function snapshot() {
  const all = await Promise.all([getManagementReviewModel, getTaskModel, getKpiObjectiveModel].map((m) => (m() as any).find({}).sort({ _id: 1 }).lean()));
  return JSON.stringify(all);
}

describe("ALICE management review and objective drafts", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: reviewsAuthorizer });
  const scoped = createAliceRegisters({ authorizer: reviewsAuthorizer, recordScope: WAREHOUSE_ONLY_SCOPE });

  async function run(name: string, args: Record<string, unknown>, identity = as(USER_PRIYA), regs = registers): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), {
      organizationId: identity.organizationId!,
      identity,
      context: new NoOpAiContextAdapter(),
      registers: regs,
    });
    return { ...JSON.parse(res.content), _meta: res.meta, _ok: res.ok, _raw: res.content };
  }
  const draftOf = (p: Payload) => p._meta.payload as Payload;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_reviews_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceReviewsFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("the 7 draft tools are offered to the model (Phase 3); none completes, deletes or touches files", () => {
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of REVIEW_PROPOSAL_TOOLS.keys()) {
      expect(REGISTER_TOOL_NAMES.has(n)).toBe(true);
      expect(offered).toContain(n);
    }
    expect([...REVIEW_PROPOSAL_TOOLS.keys()].join(" ")).not.toMatch(/complete|delete|remove|minutes|agenda|attachment|decision/);
  });

  describe("schedule a review", () => {
    it("asks for the title, date and interval rather than inventing them", async () => {
      const p = await run("propose_schedule_management_review", {});
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/title/);
      expect(p.message).toMatch(/date/);
      expect(p.message).toMatch(/repeats/);
    });

    it("a quarterly series: 4 dates listed, attendees resolved and notified once, opened in the form", async () => {
      const date = tuesdayAhead(40);
      const p = await run("propose_schedule_management_review", {
        title: "Quarterly management review",
        date,
        time: "09:30",
        interval: "Quarterly",
        attendeeNames: ["Dana Lewis", "Sam Okafor"],
      });
      expect(p.status).toBe("draft_ready");
      expect(p._meta).toMatchObject({ action: "register_draft", requiresUiConfirmation: true });
      const d = draftOf(p);
      expect(d).toMatchObject({ kind: "create_management_review", module: "management_reviews" });
      expect(d.fields).toMatchObject({ title: "Quarterly management review", interval: "Quarterly", privacy: "Organisational", time: "09:30", attendees: [USER_DANA, USER_SAM] });
      expect(d.warnings[0]).toMatch(/schedules 4 separate reviews in one go/);
      expect(d.warnings.join(" ")).toMatch(/one notification for the whole series/);
      expect(d.changes.find((c: Payload) => c.field === "interval").after).toBe("Quarterly (4 reviews)");
      expect(p.note).toMatch(/Nothing has been saved/);
    });

    it("a weekend date says the app moves it to Monday; a past date says it will show as Overdue", async () => {
      const sat = await run("propose_schedule_management_review", { title: "Annual review", date: saturdayAhead(30), interval: "Yearly" });
      expect(draftOf(sat).warnings.join(" ")).toMatch(/is a weekend: the app moves it to/);
      const past = await run("propose_schedule_management_review", { title: "Catch-up review", date: isoIn(-3), interval: "Yearly" });
      expect(draftOf(past).warnings.join(" ")).toMatch(/in the past: the review will show as Overdue/);
    });

    it("warns when a review is already scheduled that day (MR-NF-0003)", async () => {
      const day = (await getManagementReviewModel().findById(REVIEW.next).lean())!.date.toISOString().slice(0, 10);
      const p = await run("propose_schedule_management_review", { title: "Extra review", date: day, interval: "Yearly" });
      expect(draftOf(p).warnings.join(" ")).toMatch(/Already scheduled on the same day: MR-NF-0003/);
    });

    it("a Business unit review needs a unit in the user's scope", async () => {
      const ask = await run("propose_schedule_management_review", { title: "Unit review", date: isoIn(30), interval: "Yearly", privacy: "Business unit" });
      expect(ask.message).toMatch(/which business unit/);
      const ok = await run("propose_schedule_management_review", { title: "Unit review", date: isoIn(30), interval: "Yearly", unitName: "Production" });
      expect(draftOf(ok).fields).toMatchObject({ privacy: "Business unit", businessUnitId: UNIT_PRODUCTION });
      const out = await run("propose_schedule_management_review", { title: "Unit review", date: isoIn(30), interval: "Yearly", unitName: "Production" }, as(USER_DANA), scoped);
      expect(out.status).toBe("forbidden");
    });

    it("Sam (read only) and Tom (no access) get no draft", async () => {
      const args = { title: "Review", date: isoIn(30), interval: "Yearly" };
      expect((await run("propose_schedule_management_review", args, as(USER_SAM))).status).toBe("forbidden");
      const tom = await run("propose_schedule_management_review", args, as(USER_TOM));
      expect(tom.status).toBe("forbidden");
      expect(tom._ok).toBe(false);
    });
  });

  describe("edit an open review", () => {
    it("moves the next review and adds an attendee; before → after; calendar note", async () => {
      const date = tuesdayAhead(25);
      const p = await run("propose_update_management_review", { which: "next", date, addAttendeeNames: ["Sam Okafor"] });
      const d = draftOf(p);
      expect(d).toMatchObject({ kind: "update_management_review", record: { id: REVIEW.next, reference: "MR-NF-0003" } });
      expect(d.fields.attendees).toEqual([USER_PRIYA, USER_DANA, USER_SAM]);
      expect(d.changes.find((c: Payload) => c.field === "attendees").after).toBe("adds Sam Okafor");
      expect(d.warnings.join(" ")).toMatch(/calendar entry/);
    });

    it("a completed review is locked; a no-op and a series-shared title get the right answer", async () => {
      const locked = await run("propose_update_management_review", { review: "MR-NF-0002", title: "Renamed" });
      expect(locked.status).toBe("blocked");
      expect(locked.message).toMatch(/locked/);
      const noop = await run("propose_update_management_review", { review: "MR-NF-0003", addAttendeeNames: ["Dana Lewis"] });
      expect(noop.status).toBe("invalid");
      const c = await run("propose_update_management_review", { review: "Management review (half-yearly)", time: "11:00" });
      expect(c.status).toBe("clarify");
    });

    it("never reaches a review outside the user's scope or organisation", async () => {
      expect((await run("propose_update_management_review", { review: "MR-NF-0004", time: "11:00" }, as(USER_DANA), scoped)).status).toBe("not_found");
      expect((await run("propose_update_management_review", { review: "MR-NF-0003", time: "11:00" }, as(USER_OTHER_ORG, RK_OTHER_ORG))).status).toBe("not_found");
    });
  });

  describe("mark inputs ready", () => {
    it("ticks only the inputs named, notes in the user's words; 4 → 6 of 9; keeps an existing note", async () => {
      const p = await run("propose_review_inputs_ready", {
        inputs: [
          { input: "performance", note: "Incident trend and KPI summary attached to the agenda" },
          { input: "resources" },
          { input: "audit results" },
        ],
      });
      const d = draftOf(p);
      expect(d).toMatchObject({ kind: "management_review_inputs", record: { reference: "MR-NF-0003" } });
      expect(d.fields.inputs).toEqual([
        { key: "performance", ready: true, note: "Incident trend and KPI summary attached to the agenda" },
        { key: "resources", ready: true, note: null },
      ]);
      expect(d.warnings[0]).toBe('MR-NF-0003 will show "6 of 9 ready" (now "4 of 9 ready").');
      expect(d.warnings.join(" ")).toMatch(/has not checked the material/);
    });

    it("asks when no input is named; refuses an unknown input; a completed review is locked", async () => {
      expect((await run("propose_review_inputs_ready", { which: "next" })).message).toMatch(/only the inputs the user names/);
      expect((await run("propose_review_inputs_ready", { inputs: [{ input: "weather" }] })).status).toBe("not_found");
      expect((await run("propose_review_inputs_ready", { which: "last", inputs: [{ input: "resources", ready: false }] })).status).toBe("blocked");
    });
  });

  describe("follow-up action", () => {
    it("a task linked to the last held review, with the user's name, due date and assignee", async () => {
      const due = isoIn(21);
      const p = await run("propose_review_action", { which: "last", name: "Agree the 2027 audit programme", dueDate: due, assigneeName: "Dana Lewis" });
      const d = draftOf(p);
      expect(d).toMatchObject({ kind: "review_action_task", record: { id: REVIEW.lastHeld, reference: "MR-NF-0002" } });
      expect(d.fields.source).toEqual({ moduleType: "managementreviews", moduleId: REVIEW.lastHeld });
      expect(d.fields.assigneeIds).toEqual([USER_DANA]);
      expect(d.tasks).toEqual([{ name: "Agree the 2027 audit programme", assigneeId: USER_DANA, assigneeName: "Dana Lewis", dueDate: due, sourceId: REVIEW.lastHeld, sourceRef: "MR-NF-0002" }]);
      expect(p.tasks[0]).toMatchObject({ review: "MR-NF-0002" });
    });

    it("asks for the due date; Sam (no tasks) gets no draft", async () => {
      expect((await run("propose_review_action", { which: "last", name: "Something" })).message).toMatch(/when it is due/);
      expect((await run("propose_review_action", { which: "last", name: "Something", dueDate: isoIn(5) }, as(USER_SAM))).status).toBe("forbidden");
    });
  });

  describe("objectives", () => {
    it("adds an objective in the user's words; blocks a duplicate; a unit is asked for", async () => {
      const p = await run("propose_add_objective", { statement: "Cut energy use per part by 5% by December 2027" });
      expect(draftOf(p)).toMatchObject({ kind: "create_kpi_objective", module: "kpi_objectives", fields: { value: "Cut energy use per part by 5% by December 2027", privacy: "Organisational" } });
      expect(draftOf(p).warnings[0]).toMatch(/no due date, owner or status/);
      expect((await run("propose_add_objective", { statement: "Halve forklift near misses" })).status).toBe("blocked");
      expect((await run("propose_add_objective", { statement: "Unit goal", privacy: "Business unit" })).message).toMatch(/which business unit/);
      expect((await run("propose_add_objective", { statement: "X" }, as(USER_SAM))).status).toBe("forbidden");
    });

    it("edits the wording of the user's own objective; someone else's is refused (creator only)", async () => {
      const own = await run("propose_update_objective", { objective: "KPI-NF-002", statement: "Zero RIDDOR-reportable injuries in 2027" });
      expect(draftOf(own)).toMatchObject({ kind: "update_kpi_objective", record: { id: OBJECTIVE.riddor } });
      const theirs = await run("propose_update_objective", { objective: "KPI-NF-003", statement: "Changed" });
      expect(theirs.status).toBe("blocked");
      expect(theirs.message).toMatch(/Only the person who added KPI-NF-003 \(Dana Lewis\)/);
    });

    it("measures: the user's figures, current ≤ target, before → after; no target yet means it is asked for", async () => {
      const p = await run("propose_objective_measures", { objective: "KPI-NF-001", current: 60 });
      const d = draftOf(p);
      expect(d.kind).toBe("kpi_objective_measures");
      expect(d.fields).toEqual({ currentValue: 60 });
      expect(d.changes[0]).toMatchObject({ before: "40 of 100 units", after: "60 of 100 units" });
      expect(d.warnings.join(" ")).not.toMatch(/does not show target and current/);
      expect(d.warnings.join(" ")).toMatch(/does not make the objective on or off track/);
      expect((await run("propose_objective_measures", { objective: "KPI-NF-001", current: 120 })).status).toBe("invalid");
      expect((await run("propose_objective_measures", { objective: "KPI-NF-002", current: 0 })).message).toMatch(/the target/);
    });
  });

  it("refuses arguments for things ALICE never drafts", async () => {
    for (const [tool, args] of [
      ["propose_update_management_review", { review: "MR-NF-0003", complete: true }],
      ["propose_update_management_review", { review: "MR-NF-0003", delete: true }],
      ["propose_update_management_review", { review: "MR-NF-0003", minutes: ["x.pdf"] }],
      ["propose_update_management_review", { review: "MR-NF-0003", removeAttendeeNames: ["Dana Lewis"] }],
      ["propose_update_objective", { objective: "KPI-NF-002", deleteObjective: true }],
      ["propose_review_inputs_ready", { decisions: "Approve budget", inputs: [{ input: "resources" }] }],
    ] as Array<[string, Record<string, unknown>]>) {
      const p = await run(tool, args);
      expect(p.status, `${tool} ${JSON.stringify(args)}`).toBe("invalid");
      expect(p.message).toMatch(/ALICE does not do this/);
    }
  });

  it("nothing was written: reviews, tasks and objectives are unchanged", async () => {
    expect(await snapshot()).toBe(before);
  });
});
