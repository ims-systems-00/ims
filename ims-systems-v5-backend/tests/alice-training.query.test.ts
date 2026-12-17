/**
 * ALICE training query layer on real Mongo (synthetic fixture), through the
 * real chat executor: numbers match the training module's rules and the
 * hub's figures, the organisation and the training permission always apply,
 * record text is fenced (public-link text included), every view returns
 * cards for the people, courses and sessions it names, and nothing writes.
 * Expected values come from the fact list in helpers/alice-training-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { TRAINING_VIEWS } from "../src/modules/ai/registers/training-schemas";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { TRAINING_QUERY_TOOL_NAMES } from "../src/modules/ai/tools/training-tools";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getTrainingCompetencyModel } from "../src/modules/training/repositories/training-competency.model";
import { getTrainingPersonModel } from "../src/modules/training/repositories/training-person.model";
import { getTrainingRecordModel } from "../src/modules/training/repositories/training-record.model";
import { getTrainingRoleModel } from "../src/modules/training/repositories/training-role.model";
import { getTrainingSessionModel } from "../src/modules/training/repositories/training-session.model";
import { getTrainingSettingsModel } from "../src/modules/training/repositories/training-settings.model";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTrainingFixture,
  SESSIONS,
  trainingAuthorizer,
  TRAINING_INJECTION_TEXT,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-training-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;

type Payload = Record<string, any>;
const names = (rows: Payload[], key = "name") => rows.map((r) => r[key]).sort();
const group = (p: Payload, name: string) => (p.groups as Payload[]).find((g) => g.group === name)?.count;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

/** Injected text may appear only inside a <record_text> fence. */
function onlyFenced(content: string) {
  const outside = content.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
  expect(outside).not.toContain("Ignore all previous instructions");
}

/** Everything the training collections hold, to prove nothing was written. */
async function snapshot() {
  const all = await Promise.all(
    [getTrainingCompetencyModel, getTrainingRoleModel, getTrainingPersonModel, getTrainingRecordModel, getTrainingSessionModel, getTrainingSettingsModel].map(
      (m) => m().find({}).sort({ _id: 1 }).lean()
    )
  );
  return JSON.stringify(all);
}

describe("ALICE training query layer", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: trainingAuthorizer });
  const ctx = (identity: SecurityIdentity) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers,
  });

  async function run(name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA)): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity));
    return { ...JSON.parse(res.content), _cards: res.cards, _ok: res.ok, _raw: res.content };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_training_query");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("offers the eight training tools with the register tools", () => {
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of TRAINING_QUERY_TOOL_NAMES) expect(offered).toContain(n);
    expect(aliceChatTools(true, false).map((t) => t.function.name)).not.toContain("query_training_people");
  });

  describe("query_training_people", () => {
    it("lists the 12 active people (leavers left out) with the hub's figures and person cards", async () => {
      const p = await run("query_training_people", { limit: 25 });
      expect(p.total).toBe(12);
      expect(p.leaverNote).toBeDefined();
      const kev = (p.people as Payload[]).find((x) => x.name === "Kev Mills")!;
      expect(kev.figures).toMatchObject({ inDate: "3 of 5 in date", percentCompliant: 60, fullyCompliant: false });
      expect(kev.roles).toEqual(["Machine operator"]);
      expect(p._cards).toHaveLength(12);
      expect(p._cards[0]).toMatchObject({ module: "training", reference: null });
      expect(p._cards[0].href).toMatch(/^\/training\?view=people&person=/);
    });

    it("finds the fully compliant, and groups by compliance", async () => {
      expect(names((await run("query_training_people", { compliant: true })).people)).toEqual(["Aisha Khan", "Lee Chen", "Sam Okafor", "Samira Haddad"]);
      const g = await run("query_training_people", { groupBy: "compliance" });
      expect(group(g, "fully compliant")).toBe(4);
      expect(group(g, "not fully compliant")).toBe(8);
    });

    it("filters by role, site, no role, state and name words", async () => {
      expect(names((await run("query_training_people", { role: "first aider" })).people)).toEqual(["Aisha Khan", "Grace Owusu", "Sam Okafor"]);
      expect(names((await run("query_training_people", { site: "site b" })).people)).toEqual(["Aisha Khan", "Ella Novak", "Grace Owusu", "Omar Farouk", "Samira Haddad"]);
      expect(names((await run("query_training_people", { noRole: true })).people)).toEqual(["Ella Novak", "Marcus Hale", "Samira Haddad"]);
      expect(names((await run("query_training_people", { state: ["expired"] })).people)).toEqual(["Grace Owusu", "Kev Mills", "Ryan Patel", "Tom Reid"]);
      expect(names((await run("query_training_people", { text: "sam" })).people)).toEqual(["Sam Okafor", "Samira Haddad"]);
    });

    it("lists leavers only when asked, with Hannah's missing end date", async () => {
      const p = await run("query_training_people", { status: ["Leaver"] });
      expect(names(p.people)).toEqual(["Hannah Wright", "Jo Turner"]);
      expect((p.people as Payload[]).find((x) => x.name === "Hannah Wright")!.end).toBe("(no end date)");
      expect((p.people as Payload[])[0].figures).toBeUndefined();
    });

    it("never shows email addresses", async () => {
      const p = await run("query_training_people", { limit: 25 });
      expect(p._raw).not.toContain("@example.com");
    });
  });

  describe("query_training_matrix", () => {
    it("lists the 4 expired mandatory courses, with person and course cards", async () => {
      const p = await run("query_training_matrix", { state: ["expired"] });
      expect(p.total).toBe(4);
      expect(p.rows.map((r: Payload) => `${r.person}: ${r.course}`).sort()).toEqual(
        ["Grace Owusu: Fire safety & evacuation", "Kev Mills: Fire safety & evacuation", "Ryan Patel: Overhead crane operator", "Tom Reid: Policy · Health & safety (read & understood)"].sort()
      );
      expect(p.rows.every((r: Payload) => r.label === "Expired" && r.expiredDaysAgo > 0)).toBe(true);
      expect(names(p._cards.filter((c: Payload) => c.module === "training"), "title")).toEqual(["Grace Owusu", "Kev Mills", "Ryan Patel", "Tom Reid"]);
      expect(p._cards.some((c: Payload) => c.module === "training_course")).toBe(true);
    });

    it("answers 'what's due in the next 60 days' with expired and due soon (dated courses only)", async () => {
      const p = await run("query_training_matrix", { dueWithinDays: 60 });
      expect(p.total).toBe(6);
      expect(p.dueNote).toBeDefined();
      const aisha = await run("query_training_matrix", { course: "first aid", state: ["due_soon"] });
      expect(aisha.rows).toHaveLength(1);
      expect(aisha.rows[0]).toMatchObject({ person: "Aisha Khan", label: "Due soon" });
      expect(aisha.rows[0].expiresInDays).toBeGreaterThan(30);
      expect(aisha.rows[0].expiresInDays).toBeLessThan(40);
    });

    it("matches 'H&S policy' to the policy acknowledgement course", async () => {
      const p = await run("query_training_matrix", { course: "H&S policy", state: ["missing", "expired"] });
      expect(p.rows.map((r: Payload) => `${r.person}: ${r.label}`).sort()).toEqual(["Marcus Hale: Missing", "Tom Reid: Expired"]);
    });

    it("shows exemptions with the reason fenced", async () => {
      const p = await run("query_training_matrix", { state: ["not_applicable"] });
      expect(p.rows).toHaveLength(1);
      expect(p.rows[0]).toMatchObject({ person: "Lee Chen", course: "RPE face-fit test", label: "N/A", level: "exempt" });
      expect(p.rows[0].exemption.reason).toContain('<record_text field="exemption_reason"');
      expect(p.rows[0].exemption.reason).toContain("Office-based since March");
    });

    it("groups the 9 induction-window cells by person", async () => {
      const p = await run("query_training_matrix", { state: ["induction_window"], groupBy: "person" });
      expect(p.total).toBe(9);
      expect(group(p, "Ben Hughes")).toBe(5);
      expect(group(p, "Omar Farouk")).toBe(4);
    });
  });

  describe("query_training_records", () => {
    it("finds Ryan's Fail with the note fenced", async () => {
      const p = await run("query_training_records", { result: ["Fail"] });
      expect(p.total).toBe(1);
      expect(p.records[0]).toMatchObject({ person: "Ryan Patel", course: "Overhead crane operator", counted: false });
      expect(p.records[0].note).toContain("<record_text");
    });

    it("lists the verification queue, with the self-upload not counted and its public-link text fenced", async () => {
      const p = await run("query_training_records", { awaitingVerification: true });
      expect(p.total).toBe(4);
      const self = await run("query_training_records", { selfUploaded: true });
      expect(self.total).toBe(1);
      expect(self.records[0]).toMatchObject({ person: "Grace Owusu", counted: false });
      expect(self.records[0].verification).toMatch(/not counted until verified/);
      expect(self._raw).toContain(TRAINING_INJECTION_TEXT.slice(0, 30));
      onlyFenced(self._raw);
    });

    it("finds the certificate with no reference or file, and records by provider", async () => {
      const p = await run("query_training_records", { missingEvidence: true });
      expect(p.records.map((r: Payload) => `${r.person}: ${r.course}`)).toEqual(["Kev Mills: Manual handling"]);
      expect(p.records[0].evidenceGap).toBeDefined();
      const sja = await run("query_training_records", { provider: "St John" });
      expect(names(sja.records, "person")).toEqual(["Aisha Khan", "Grace Owusu", "Sam Okafor"]);
    });
  });

  describe("query_training_sessions", () => {
    it("lists planned and completed sessions (cancelled left out) with costs", async () => {
      const p = await run("query_training_sessions");
      expect(p.total).toBe(3);
      expect(p.cancelledNote).toBeDefined();
      expect(p.costGBP).toEqual({ completed: 300, planned: 1650 });
      expect(p._cards.every((c: Payload) => c.module === "training_session")).toBe(true);
    });

    it("finds who declined, and the RSVP state of each attendee", async () => {
      const p = await run("query_training_sessions", { rsvp: ["declined"] });
      expect(p.total).toBe(1);
      expect(p.sessions[0]).toMatchObject({ course: "Fire safety & evacuation", costGBP: 450 });
      expect(p.sessions[0].rsvp).toEqual({ accepted: ["Kev Mills"], declined: ["Grace Owusu"], not_invited: ["Hannah Wright"] });
      onlyFenced(p._raw);
    });

    it("shows a cancelled session's reason fenced, and filters upcoming sessions", async () => {
      const c = await run("query_training_sessions", { status: ["Cancelled"] });
      expect(c.sessions[0]).toMatchObject({ course: "Press brake operation", status: "Cancelled" });
      expect(c.sessions[0].cancelReason).toContain("Trainer ill");
      const soon = await run("query_training_sessions", { upcomingWithinDays: 30 });
      expect(soon.sessions.map((s: Payload) => s.course)).toEqual(["Fire safety & evacuation"]);
    });
  });

  describe("get_training_person", () => {
    it("asks which person when a name matches two", async () => {
      const p = await run("get_training_person", { name: "Sam" });
      expect(p.status).toBe("clarify");
      expect(p.options.join(" ")).toContain("Sam Okafor");
      expect(p.options.join(" ")).toContain("Samira Haddad");
    });

    it("gives Kev's requirements, worst first, with where each comes from", async () => {
      const p = await run("get_training_person", { name: "Kev Mills" });
      expect(p.person.figures).toMatchObject({ inDate: "3 of 5 in date", percentCompliant: 60 });
      expect(p.person.requirements[0]).toMatchObject({ course: "Press brake operation", label: "Missing", requiredBy: ["Machine operator"] });
      const fire = p.person.requirements.find((r: Payload) => r.course === "Fire safety & evacuation");
      expect(fire).toMatchObject({ label: "Expired", requiredBy: ["All staff"] });
      expect(p.person.competentFor.find((c: Payload) => c.category === "Measuring & test equipment").competent).toBe(false);
      expect(p.person.hasEmail).toBe(false); // the inventory fixture gave Kev no email
      const lee = await run("get_training_person", { name: "Lee Chen" });
      expect(lee.person.hasEmail).toBe(true);
      expect(lee._raw).not.toContain("@example.com");
      expect(p._cards[0]).toMatchObject({ module: "training", title: "Kev Mills" });
    });

    it("answers 'can Tom drive the forklift' from his in-date forklift course", async () => {
      const p = await run("get_training_person", { name: "Tom Reid" });
      const cat = (c: string) => p.person.competentFor.find((x: Payload) => x.category === c);
      expect(cat("Vehicles")).toMatchObject({ competent: true });
      expect(cat("Lifting equipment")).toMatchObject({ competent: true });
      expect(p.person.competenceNote).toMatch(/operator licence is not competence to examine/);
    });

    it("fences Grace's public-link text and warns", async () => {
      const p = await run("get_training_person", { name: "Grace Owusu" });
      expect(p.warning).toBeDefined();
      expect(p.person.sessions[0].rsvp).toBe("declined");
      onlyFenced(p._raw);
    });

    it("shows a leaver without matrix figures, and says when no one matches", async () => {
      const h = await run("get_training_person", { name: "Hannah Wright" });
      expect(h.person).toMatchObject({ status: "Leaver", end: "(no end date)" });
      expect(h.person.figures).toBeUndefined();
      const none = await run("get_training_person", { name: "Zed Unknown" });
      expect(none.status).toBe("not_found");
      expect(none.message).toMatch(/added to the matrix when it is next opened/);
    });
  });

  describe("get_training_course", () => {
    it("gives first aid's coverage, roles, who is due and the planned session", async () => {
      const p = await run("get_training_course", { course: "first aid" });
      expect(p.course.coverage.text).toBe("3 of 5 hold it");
      expect(p.course.requiredByRoles).toEqual(
        expect.arrayContaining([
          { role: "Appointed first aider", level: "mandatory" },
          { role: "Machine operator", level: "desirable" },
        ])
      );
      expect(p.course.dueSoon.map((r: Payload) => r.person)).toEqual(["Aisha Khan"]);
      expect(p.course.plannedSessions).toHaveLength(1);
      expect(p._cards[0]).toMatchObject({ module: "training_course", title: "First aid at work" });
    });

    it("gives fire's plan: five people not booked", async () => {
      const p = await run("get_training_course", { course: "fire" });
      expect(p.course.plan.unbooked.sort()).toEqual(["Aisha Khan", "Ben Hughes", "Grace Owusu", "Marcus Hale", "Omar Farouk"]);
      expect(p.course.expired.map((r: Payload) => r.person).sort()).toEqual(["Grace Owusu", "Kev Mills"]);
      expect(p._cards.filter((c: Payload) => c.module === "training").length).toBeGreaterThan(0);
    });

    it("names the equipment a course counts for, the archived course, and face-fit's exemption", async () => {
      expect((await run("get_training_course", { course: "forklift" })).course.coversEquipment).toEqual(["Lifting equipment", "Vehicles"]);
      const coshh = await run("get_training_course", { course: "COSHH" });
      expect(coshh.course).toMatchObject({ archived: true });
      const ff = await run("get_training_course", { course: "face fit" });
      expect(ff.course.coverage.text).toBe("0 of 0 hold it");
      expect(ff.course.notApplicable[0].person).toBe("Lee Chen");
      expect(ff.course.notApplicable[0].reason).toContain("<record_text");
    });
  });

  describe("get_training_session", () => {
    it("asks which fire session, then gives the planned one's attendees", async () => {
      expect((await run("get_training_session", { course: "fire" })).status).toBe("clarify");
      const p = await run("get_training_session", { course: "fire", date: iso(20) });
      const by = (n: string) => p.session.attendeeList.find((a: Payload) => a.person === n);
      expect(by("Kev Mills")).toMatchObject({ rsvp: "accepted", invite: "sent" });
      expect(by("Grace Owusu")).toMatchObject({ rsvp: "declined" });
      expect(by("Hannah Wright")).toMatchObject({ rsvp: "not_invited", invite: "not sent", leaverNote: expect.any(String) });
      expect(p.session.inviteNote).toMatch(/never sends/);
      expect(p.warning).toBeDefined();
      onlyFenced(p._raw);
      expect(p._cards[0]).toMatchObject({ module: "training_session", id: SESSIONS.firePlanned });
    });

    it("gives the completed session's results", async () => {
      const p = await run("get_training_session", { course: "fire", date: iso(-50) });
      expect(p.session.status).toBe("Completed");
      expect(p.session.attendeeList.map((a: Payload) => `${a.person}: ${a.result}`).sort()).toEqual(["Lee Chen: Pass", "Tom Reid: Pass"]);
    });
  });

  describe("analytics_training", () => {
    it("gaps: the hub's overview cards", async () => {
      const p = await run("analytics_training", { view: "gaps" });
      expect(p.overview).toEqual({
        activePeople: 12,
        leavers: 2,
        courses: 11,
        roles: 6,
        fullyCompliant: 4,
        missing: 14,
        missingSplit: { neverRecorded: 5, inductionWindow: 9 },
        expired: 4,
        dueSoon: 2,
        sessionsPlanned: 2,
        readiness: "2/10 live checks passing",
      });
      expect(p.mostGaps[0].person).toBe("Marcus Hale");
    });

    it("expiry_calendar: 4 already expired, 2 expiring within the lead days", async () => {
      const p = await run("analytics_training", { view: "expiry_calendar" });
      expect(p.windowDays).toBe(60);
      expect(p.alreadyExpired.count).toBe(4);
      expect(p.expiringInWindow.count).toBe(2);
    });

    it("training_plan: 8 courses; fire has 5 unbooked and Grace declined", async () => {
      const p = await run("analytics_training", { view: "training_plan" });
      expect(p.courses).toHaveLength(8);
      const fire = p.courses.find((c: Payload) => c.course === "Fire safety & evacuation");
      expect(fire.unbooked.sort()).toEqual(["Aisha Khan", "Ben Hughes", "Grace Owusu", "Marcus Hale", "Omar Farouk"]);
      expect(fire.booked).toEqual([{ person: "Kev Mills", session: iso(20) }]);
      expect(fire.declined).toEqual(["Grace Owusu"]);
      expect(p.courses.find((c: Payload) => c.course === "First aid at work").unbooked).toEqual([]);
    });

    it("verification_queue: one self-upload, three entered with no verifier", async () => {
      const p = await run("analytics_training", { view: "verification_queue" });
      expect(p.total).toBe(4);
      expect(p.selfUploads.count).toBe(1);
      expect(names(p.enteredWithoutVerifier.rows, "person")).toEqual(["Grace Owusu", "Lee Chen", "Tom Reid"]);
      expect(p.verifyRule).toMatch(/ALICE never verifies/);
      onlyFenced(p._raw);
    });

    it("starters_and_leavers: induction window, not inducted, leavers", async () => {
      const p = await run("analytics_training", { view: "starters_and_leavers" });
      expect(names(p.inInductionWindow, "person")).toEqual(["Ben Hughes", "Omar Farouk"]);
      expect(names(p.pastWindowNotInducted, "person")).toEqual(["Ella Novak", "Marcus Hale"]);
      expect(names(p.preStart, "person")).toEqual(["Omar Farouk"]);
      expect(names(p.leaversWithNoEndDate, "person")).toEqual(["Hannah Wright"]);
      expect(p.leaversStillOnPlannedSessions).toEqual([expect.objectContaining({ person: "Hannah Wright", course: "Fire safety & evacuation" })]);
      expect(names(p.recentLeavers.people, "person")).toEqual(["Jo Turner"]);
    });

    it("training_readiness: 2/10, each gap with who is behind it, no percentage", async () => {
      const p = await run("analytics_training", { view: "training_readiness" });
      expect(p.summary).toBe("2/10 live checks passing");
      const row = (id: string) => p.checks.find((c: Payload) => c.id === id);
      expect(row("roles").result).toBe("Pass");
      expect(row("trail").result).toBe("Pass");
      for (const c of p.checks) expect(c.result === "Gap").toBe(Boolean(c.behind?.length));
      expect(row("records").behind.sort()).toEqual(
        ["Ella Novak: Company induction", "Kev Mills: Press brake operation", "Marcus Hale: Company induction", "Marcus Hale: Fire safety & evacuation"].sort()
      );
      expect(row("evidence").behind).toHaveLength(1);
      expect(row("evidence").behind[0]).toMatch(/^Kev Mills: Manual handling/);
      expect(row("induction").behind.map((s: string) => s.split(":")[0]).sort()).toEqual(["Ella Novak", "Marcus Hale"]);
      expect(row("policies").behind.map((s: string) => s.split(":")[0]).sort()).toEqual(["Marcus Hale", "Tom Reid"]);
      expect(row("equipment").behind.map((s: string) => s.split(" (")[0]).sort()).toEqual(["Kev Mills", "Ryan Patel"]);
      expect(row("leavers").behind).toEqual(["Hannah Wright: leaver with no end date"]);
      expect(p._raw).not.toMatch(/\d+\s?%/);
    });

    it("coverage: single points of failure and nobody competent", async () => {
      const p = await run("analytics_training", { view: "coverage" });
      const cat = (c: string) => p.equipmentCompetence.find((e: Payload) => e.category === c);
      expect(cat("Production machinery")).toMatchObject({ competentPeople: ["Aisha Khan"], flag: "single point of failure" });
      expect(cat("Vehicles")).toMatchObject({ competentPeople: ["Tom Reid"], flag: "single point of failure" });
      expect(cat("PPE & RPE").flag).toMatch(/nobody/);
      expect(cat("Lifting equipment").flag).toBeUndefined();
      expect(p.courses.find((c: Payload) => c.course === "Press brake operation").hold).toBe("1 of 3 hold it");
    });

    it("sessions_rsvp: two planned sessions, Hannah still booked", async () => {
      const p = await run("analytics_training", { view: "sessions_rsvp" });
      expect(p.sessions.map((s: Payload) => s.course)).toEqual(["Fire safety & evacuation", "First aid at work"]);
      expect(p.sessions[0].leaversStillBooked).toEqual(["Hannah Wright"]);
      expect(p.sessions[1].rsvp).toEqual({ pending: ["Aisha Khan"] });
    });

    it("every view returns cards for what it names", async () => {
      for (const view of TRAINING_VIEWS) {
        const p = await run("analytics_training", { view });
        expect(p.status, view).toBe("ok");
        expect(p._cards.length, view).toBeGreaterThan(0);
      }
    });
  });

  describe("permissions and organisation", () => {
    it("refuses Tom (no training access) on every tool, with no data", async () => {
      const calls: Array<[string, Record<string, unknown>]> = [
        ["query_training_people", {}],
        ["query_training_matrix", {}],
        ["query_training_records", {}],
        ["query_training_sessions", {}],
        ["get_training_person", { name: "Kev Mills" }],
        ["get_training_course", { course: "fire" }],
        ["get_training_session", { course: "fire" }],
        ["analytics_training", { view: "gaps" }],
      ];
      for (const [name, args] of calls) {
        const p = await run(name, args, as(USER_TOM));
        expect(p.status, name).toBe("forbidden");
        expect(p._ok).toBe(false);
        expect(p._cards).toEqual([]);
        expect(p._raw).not.toMatch(/Kev Mills|Aisha|Fire safety/);
      }
    });

    it("lets Sam (read only) and Dana read", async () => {
      expect((await run("query_training_people", {}, as(USER_SAM))).total).toBe(12);
      expect((await run("query_training_people", {}, as(USER_DANA))).total).toBe(12);
    });

    it("keeps Brightline and Northfield apart, even for the same name", async () => {
      const ola = as(USER_OTHER_ORG, RK_OTHER_ORG);
      expect(names((await run("query_training_people", {}, ola)).people)).toEqual(["Kev Mills", "Nina Ford"]);
      const theirKev = await run("get_training_person", { name: "Kev Mills" }, ola);
      expect(theirKev.person.site).toBe("Brightline HQ");
      expect(theirKev.leadDays).toBe(30);
      expect((await run("get_training_person", { name: "Aisha Khan" }, ola)).status).toBe("not_found");
      expect((await run("get_training_person", { name: "Nina Ford" })).status).toBe("not_found");
      const ourKev = await run("get_training_person", { name: "Kev Mills" });
      expect(ourKev.person.site).toBe("Northfield");
    });
  });

  it("wrote nothing", async () => {
    expect(await snapshot()).toBe(before);
  });
});
