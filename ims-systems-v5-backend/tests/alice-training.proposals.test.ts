/**
 * ALICE × Training, Phase 2: drafts. Nothing here writes.
 *
 * Each draft is checked the way the real save would be (training read +
 * create, the module's own body schemas and rules) and says what the save
 * will do (state before → after, the hub's figures, gap counts, who is
 * affected). Decisions pinned here: ALICE never verifies, never acknowledges
 * a policy for someone, never sends an invitation, never archives, and never
 * invents dates, references, results or exemption reasons (she asks).
 * Expected values come from helpers/alice-training-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { evidenceOf } from "../src/modules/ai/registers/training-proposals";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { REGISTER_TOOL_NAMES } from "../src/modules/ai/tools/register-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { TRAINING_PROPOSAL_TOOLS } from "../src/modules/ai/tools/training-tools";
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
  COURSE,
  PEOPLE,
  RK_ORG,
  RK_OTHER_ORG,
  ROLE,
  seedAliceTrainingFixture,
  SESSIONS,
  trainingAuthorizer,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-training-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

async function snapshot() {
  const all = await Promise.all(
    [getTrainingCompetencyModel, getTrainingRoleModel, getTrainingPersonModel, getTrainingRecordModel, getTrainingSessionModel, getTrainingSettingsModel].map(
      (m) => m().find({}).sort({ _id: 1 }).lean()
    )
  );
  return JSON.stringify(all);
}

describe("ALICE training drafts", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: trainingAuthorizer });
  const ctx = (identity: SecurityIdentity) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers,
  });
  async function draft(name: string, args: Record<string, unknown>, identity = as(USER_PRIYA)): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity));
    const content = JSON.parse(res.content);
    const meta = res.meta as Payload | undefined;
    return { ...content, status: meta?.status ?? content.status, draft: meta?.payload, _raw: res.content };
  }
  const changes = (p: Payload) =>
    Object.fromEntries((p.draft.changes as Payload[]).map((c) => [c.label, c.before ? `${c.before} → ${c.after}` : c.after]));
  const warns = (p: Payload) => (p.draft.warnings as string[]).join(" | ");

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_training_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("wiring", () => {
    it("offers the 12 draft tools with the register tools only", () => {
      expect(TRAINING_PROPOSAL_TOOLS.size).toBe(12);
      const offered = aliceChatTools(true, true).map((t) => t.function.name);
      const without = aliceChatTools(true, false).map((t) => t.function.name);
      for (const n of TRAINING_PROPOSAL_TOOLS.keys()) {
        expect(REGISTER_TOOL_NAMES.has(n)).toBe(true);
        expect(offered).toContain(n);
        expect(without).not.toContain(n);
      }
    });

    it("maps evidence words onto the hub's fixed list", () => {
      expect(evidenceOf("certificate")).toBe("Certificate");
      expect(evidenceOf("signed attendance register")).toBe("Attendance record");
      expect(evidenceOf("CPCS card")).toBe("Licence / card");
      expect(evidenceOf("practical assessment")).toBe("Assessment");
      expect(evidenceOf("read and understood")).toBe("Acknowledgement");
      expect(evidenceOf("observed on the job")).toBe("Observation");
      expect(evidenceOf("bananas")).toBeNull();
    });
  });

  describe("permissions and boundary", () => {
    it("refuses Tom (no training) and read-only Sam on every draft, with no data", async () => {
      const ARGS: Record<string, Record<string, unknown>> = {
        propose_training_record: { person: "Kev Mills", course: "fire", date: iso(-1), result: "Pass" },
        propose_add_training_person: { name: "Zara Mensah", site: "Northfield" },
        propose_update_training_person: { person: "Kev Mills", site: "Site B" },
        propose_external_attendee: { name: "Pat Doyle", email: "pat@example.org" },
        propose_training_leaver: { person: "Kev Mills", date: iso(0) },
        propose_training_exemption: { person: "Kev Mills", course: "fire", why: "x" },
        propose_book_training_session: { course: "fire", date: iso(30) },
        propose_change_training_session: { session: "fire", action: "edit", location: "Room 2" },
        propose_training_course: { course: "fire", renewalMonths: 24 },
        propose_training_role: { role: "welder", addMandatory: ["fire"] },
        propose_training_settings: { leadDays: 30 },
        propose_training_invite: { session: "fire", people: ["Grace Owusu"] },
      };
      for (const name of TRAINING_PROPOSAL_TOOLS.keys()) {
        expect(ARGS[name], name).toBeDefined();
        const ok = await draft(name, ARGS[name]!);
        expect(ok.status, `${name} as Priya: ${ok.message ?? ""}`).toBe("ok");
        for (const who of [USER_TOM, USER_SAM]) {
          const p = await draft(name, ARGS[name]!, as(who));
          expect(p.status, `${name} ${who}`).toBe("forbidden");
          expect(p.draft).toBeUndefined();
          expect(p._raw).not.toMatch(/Kev Mills|Fire safety/);
        }
      }
      const sam = await draft("propose_training_leaver", { person: "Kev Mills", date: iso(0) }, as(USER_SAM));
      expect(sam.message).toMatch(/view training but not change it/);
    });

    it("Dana (full access) can draft", async () => {
      const p = await draft("propose_training_leaver", { person: "Kev Mills", date: iso(0) }, as(USER_DANA));
      expect(p.status).toBe("ok");
    });

    it("keeps organisations apart: Brightline's Kev is Brightline's", async () => {
      const ours = await draft("propose_training_leaver", { person: "Kev Mills", date: iso(0) });
      const theirs = await draft("propose_training_leaver", { person: "Kev Mills", date: iso(0) }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(ours.draft.record.id).toBe(PEOPLE.kev);
      expect(theirs.draft.record.id).not.toBe(PEOPLE.kev);
      expect(warns(theirs)).not.toMatch(/Press brake/);
      expect((await draft("propose_training_leaver", { person: "Lee Chen", date: iso(0) }, as(USER_OTHER_ORG, RK_OTHER_ORG))).status).toBe("not_found");
    });

    it("asks which person when a name is ambiguous", async () => {
      const p = await draft("propose_training_leaver", { person: "Sam", date: iso(0) });
      expect(p.status).toBe("clarify");
      expect(p.message).toMatch(/Sam Okafor.*Samira Haddad/);
    });
  });

  describe("propose_training_record", () => {
    it("asks for the date and result instead of inventing them", async () => {
      const p = await draft("propose_training_record", { person: "Kev", course: "fire" });
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/date it was completed.*result.*Do not make these up/);
    });

    it("drafts Kev's fire refresher: Expired → In date, the verifier is someone else, nothing verified", async () => {
      const p = await draft("propose_training_record", { person: "Kev Mills", course: "fire", date: iso(-1), result: "Pass", provider: "Firesafe UK" });
      expect(p.status).toBe("ok");
      expect(p.draft.kind).toBe("training_record");
      expect(p.draft.module).toBe("training");
      expect(p.draft.fields).toEqual({ personId: PEOPLE.kev, cid: COURSE.fire, date: iso(-1), result: "Pass", provider: "Firesafe UK" });
      expect(changes(p)["Fire safety & evacuation for Kev Mills"]).toMatch(/^Expired 20\d\d-\d\d-\d\d → In date until 20/);
      expect(warns(p)).toMatch(/Someone else must verify it.*not you, and not Kev Mills.*ALICE never verifies/);
      expect(warns(p)).toMatch(/notifies the training admins \(they have no account\)/);
      expect(p.draft.fields.verifierId).toBeUndefined();
    });

    it("warns that a certificate course needs a reference or the file", async () => {
      const p = await draft("propose_training_record", { person: "Aisha Khan", course: "first aid", date: iso(-2), result: "Pass" });
      expect(p.status).toBe("ok");
      expect(warns(p)).toMatch(/First aid at work needs a certificate reference or the certificate file.*attach the certificate/);
      const withRef = await draft("propose_training_record", { person: "Aisha Khan", course: "first aid", date: iso(-2), result: "Pass", ref: "FA-2041" });
      expect(warns(withRef)).not.toMatch(/needs a certificate reference/);
      expect(changes(withRef)["Certificate ref"]).toBe("FA-2041");
    });

    it("refuses a future date, says a Fail does not count, and never acknowledges a policy", async () => {
      expect((await draft("propose_training_record", { person: "Kev Mills", course: "fire", date: iso(5), result: "Pass" })).message).toMatch(/in the future/);
      const fail = await draft("propose_training_record", { person: "Ryan Patel", course: "crane", date: iso(-1), result: "Fail" });
      expect(warns(fail)).toMatch(/A Fail is kept on record but does not count: Overhead crane operator stays Expired/);
      const policy = await draft("propose_training_record", { person: "Tom Reid", course: "H&S policy", date: iso(-1), result: "Pass" });
      expect(policy.status).toBe("blocked");
      expect(policy.message).toMatch(/never acknowledges a policy/);
    });

    it("refuses an archived course", async () => {
      const p = await draft("propose_training_record", { person: "Lee Chen", course: "COSHH awareness", date: iso(-1), result: "Pass" });
      expect(p.status).toBe("blocked");
      expect(p.message).toMatch(/archived/);
    });
  });

  describe("people", () => {
    it("adds a new starter with their courses in the induction window", async () => {
      const p = await draft("propose_add_training_person", { name: "Zara Mensah", site: "Northfield", roles: ["welder"], start: iso(-2), manager: "Priya Shah" });
      expect(p.status).toBe("ok");
      expect(p.draft.kind).toBe("add_training_person");
      expect(p.draft.fields).toMatchObject({ name: "Zara Mensah", site: "Northfield", roles: [ROLE.welder], status: "Active", start: iso(-2) });
      expect(warns(p)).toMatch(/Zara Mensah will need 5 mandatory courses: .*Induction window/);
      expect(warns(p)).not.toMatch(/COSHH/);
      expect(warns(p)).toMatch(/Gaps across the organisation: 20 → 25 \(Induction window 9 → 14\)/);
    });

    it("asks for the site, blocks duplicates and organisation members, and makes future starters Pre-start", async () => {
      expect((await draft("propose_add_training_person", { name: "Zara Mensah" })).message).toMatch(/their site \(sites set up: Northfield, Site B\)/);
      expect((await draft("propose_add_training_person", { name: "Kev Mills", site: "Northfield" })).status).toBe("blocked");
      const member = await draft("propose_add_training_person", { name: "Dana Lewis", site: "Northfield" });
      expect(member.status).toBe("blocked");
      expect(member.message).toMatch(/has an account.*adds members to the matrix by itself/);
      const pre = await draft("propose_add_training_person", { name: "Zara Mensah", site: "Site B", start: iso(20) });
      expect(pre.draft.fields.status).toBe("Pre-start");
    });

    it("adds a role to Ella and shows her new requirements and figure", async () => {
      const p = await draft("propose_update_training_person", { person: "Ella", addRoles: ["machine operator"] });
      expect(p.status).toBe("ok");
      expect(p.draft.fields.roles).toEqual([ROLE.operator]);
      expect(changes(p).Roles).toBe("Machine operator");
      expect(warns(p)).toMatch(/Manual handling not required → Missing/);
      expect(warns(p)).toMatch(/Press brake operation not required → Missing/);
      expect(warns(p)).toMatch(/Their figure: 2 of 3 in date \(67% compliant\) → 2 of 5 in date \(40% compliant\)/);
    });

    it("refuses leavers, All staff, a role they do not have, and name changes for account holders", async () => {
      expect((await draft("propose_update_training_person", { person: "Kev Mills", status: "Leaver" })).message).toMatch(/propose_training_leaver/);
      expect((await draft("propose_update_training_person", { person: "Kev Mills", addRoles: ["all staff"] })).message).toMatch(/All staff applies to everyone/);
      expect((await draft("propose_update_training_person", { person: "Kev Mills", removeRoles: ["welder"] })).message).toMatch(/does not have the role Welder/);
      expect((await draft("propose_update_training_person", { person: "Sam Okafor", name: "Samuel Okafor" })).status).toBe("blocked");
      expect((await draft("propose_update_training_person", { person: "Kev Mills", site: "Northfield" })).message).toMatch(/Nothing would change/);
      expect((await draft("propose_update_training_person", { person: "Ella Novak", removeCourses: ["fire"] })).message).toMatch(/comes from a role/);
    });

    it("adds an external attendee only with an email, and not twice", async () => {
      expect((await draft("propose_external_attendee", { name: "Pat Doyle" })).message).toMatch(/email address/);
      const p = await draft("propose_external_attendee", { name: "Pat Doyle", email: "pat@doyle-scaffold.example", company: "Doyle Scaffolding" });
      expect(p.draft.kind).toBe("external_attendee");
      expect(warns(p)).toMatch(/All staff courses apply to them too: Company induction, Fire safety & evacuation, Policy · Health & safety/);
      const clash = await draft("propose_external_attendee", { name: "Lee", email: "lee.chen@example.com" });
      expect(clash.status).toBe("blocked");
      expect(clash.message).toMatch(/belongs to Lee Chen/);
    });

    it("marks a leaver with the user's date, lists their bookings, and dates Hannah", async () => {
      expect((await draft("propose_training_leaver", { person: "Kev Mills" })).message).toMatch(/last day.*Do not make these up/);
      const kev = await draft("propose_training_leaver", { person: "Kev Mills", date: iso(0) });
      expect(kev.draft.kind).toBe("training_leaver");
      expect(kev.draft.fields).toEqual({ date: iso(0) });
      expect(warns(kev)).toMatch(/their 2 gaps: .*Fire safety & evacuation Expired/);
      expect(warns(kev)).toMatch(/still booked on Fire safety & evacuation on /);
      const hannah = await draft("propose_training_leaver", { person: "Hannah Wright", date: iso(-30) });
      expect(hannah.status).toBe("ok");
      expect(warns(hannah)).toMatch(/only adds the end date/);
      expect((await draft("propose_training_leaver", { person: "Jo Turner", date: iso(0) })).status).toBe("blocked");
    });
  });

  describe("propose_training_exemption", () => {
    it("asks for the reason and never writes one", async () => {
      const p = await draft("propose_training_exemption", { person: "Marcus Hale", course: "fire" });
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/why Fire safety & evacuation does not apply to Marcus Hale.*ALICE does not write the reason/);
    });

    it("drafts an exemption with its effect", async () => {
      const p = await draft("propose_training_exemption", { person: "Marcus Hale", course: "fire", why: "External examiner; never works on site unescorted." });
      expect(p.draft.kind).toBe("training_exemption");
      expect(p.draft.fields).toEqual({ action: "exempt", cid: COURSE.fire, reason: "External examiner; never works on site unescorted." });
      expect(changes(p)["Fire safety & evacuation for Marcus Hale"]).toBe("Missing → Not applicable");
      expect(warns(p)).toMatch(/removes a requirement/);
      expect(warns(p)).toMatch(/Their figure: 0 of 3 in date → 0 of 2 in date/);
    });

    it("undoes Lee's face-fit exemption, and refuses what is not there", async () => {
      const p = await draft("propose_training_exemption", { person: "Lee Chen", course: "face fit", action: "apply_again" });
      expect(p.draft.fields).toEqual({ action: "apply_again", cid: COURSE.faceFit });
      expect(changes(p)["RPE face-fit test for Lee Chen"]).toMatch(/^Not applicable \(Office-based.*\) → Missing/);
      expect((await draft("propose_training_exemption", { person: "Lee Chen", course: "face fit", why: "x" })).status).toBe("blocked");
      expect((await draft("propose_training_exemption", { person: "Kev Mills", course: "fire", action: "apply_again" })).status).toBe("blocked");
      expect((await draft("propose_training_exemption", { person: "Samira Haddad", course: "crane", why: "x" })).message).toMatch(/not required/);
      expect((await draft("propose_training_exemption", { person: "Hannah Wright", course: "fire", why: "x" })).message).toMatch(/leavers are not on the matrix/);
    });
  });

  describe("sessions", () => {
    it("books fire training for the plan's unbooked people by default, with no invitations", async () => {
      const p = await draft("propose_book_training_session", { course: "fire", date: iso(30), location: "Training room 1" });
      expect(p.status).toBe("ok");
      expect(p.draft.kind).toBe("book_training_session");
      expect(p.draft.fields.cid).toBe(COURSE.fire);
      expect([...p.draft.fields.attendees].sort()).toEqual([PEOPLE.marcus, PEOPLE.grace, PEOPLE.aisha, PEOPLE.ben, PEOPLE.omar].sort());
      expect(warns(p)).toMatch(/Booking sends no invitations/);
      expect(warns(p)).toMatch(/Everyone who needs Fire safety & evacuation in the next 3 months would be booked/);
    });

    it("asks for the date, blocks leavers, and flags people who do not need it or are booked already", async () => {
      expect((await draft("propose_book_training_session", { course: "fire" })).message).toMatch(/session date/);
      expect((await draft("propose_book_training_session", { course: "fire", date: iso(30), attendees: ["Hannah Wright"] })).status).toBe("blocked");
      const p = await draft("propose_book_training_session", { course: "fire", date: iso(30), attendees: ["Sam Okafor", "Kev Mills"] });
      expect(warns(p)).toMatch(/Not due for Fire safety & evacuation in the next 3 months: Sam Okafor \(In date/);
      expect(warns(p)).toMatch(/Already booked on another Fire safety & evacuation session: Kev Mills/);
      expect(warns(p)).toMatch(/No email, so no invitation possible: Sam Okafor, Kev Mills/);
    });

    it("edits a session: takes Hannah off, warns the invited were told the old date", async () => {
      const p = await draft("propose_change_training_session", { session: SESSIONS.firePlanned, action: "edit", newDate: iso(25), removeAttendees: ["Hannah Wright"] });
      expect(p.status).toBe("ok");
      expect(p.draft.kind).toBe("update_training_session");
      expect(p.draft.fields.attendees).toEqual([PEOPLE.kev, PEOPLE.grace]);
      expect(p.draft.fields.date).toBe(iso(25));
      expect(warns(p)).toMatch(/Kev Mills, Grace Owusu were already invited with the old details.*re-invite/);
    });

    it("cancels with the user's reason and says nobody is emailed", async () => {
      expect((await draft("propose_change_training_session", { session: "first aid", action: "cancel" })).message).toMatch(/reason for cancelling/);
      const p = await draft("propose_change_training_session", { session: "first aid", action: "cancel", cancelReason: "Trainer unavailable" });
      expect(p.draft.kind).toBe("cancel_training_session");
      expect(p.draft.fields).toEqual({ reason: "Trainer unavailable" });
      expect(warns(p)).toMatch(/Nobody is emailed.*Aisha Khan was sent an invitation/);
      expect(warns(p)).toMatch(/unbooked in the plan again: Aisha Khan/);
    });

    it("will not complete a session that has not happened, is cancelled or is done", async () => {
      expect((await draft("propose_change_training_session", { session: "first aid", action: "complete", everyoneElsePassed: true })).message).toMatch(/has not happened yet/);
      expect((await draft("propose_change_training_session", { session: SESSIONS.pressBrakeCancelled, action: "complete" })).status).toBe("blocked");
      expect((await draft("propose_change_training_session", { session: SESSIONS.fireCompleted, action: "complete" })).message).toMatch(/already completed/);
      expect((await draft("propose_change_training_session", { session: SESSIONS.fireCompleted, action: "edit", newDate: iso(1) })).message).toMatch(/cannot be re-dated/);
      expect((await draft("propose_change_training_session", { session: SESSIONS.fireCompleted, action: "edit", location: "Room 2" })).status).toBe("blocked");
    });

    it("completing asks each attendee's result unless the user says everyone passed", async () => {
      // The planned fire session is 20 days ahead: move the clock 22 days on so it has happened.
      const later = createAliceRegisters({ authorizer: trainingAuthorizer, now: () => new Date(Date.now() + 22 * 86_400_000) });
      const run = async (args: Record<string, unknown>) => {
        const res = await executeAliceTool("propose_change_training_session", JSON.stringify(args), { ...ctx(as(USER_PRIYA)), registers: later });
        return { ...JSON.parse(res.content), draft: (res.meta as Payload)?.payload, status: (res.meta as Payload)?.status };
      };
      const ask = await run({ session: SESSIONS.firePlanned, action: "complete", outcomes: [{ person: "Kev Mills", result: "Pass" }] });
      expect(ask.status).toBe("invalid");
      expect(ask.message).toMatch(/result for Grace Owusu, Hannah Wright/);
      const p = await run({
        session: SESSIONS.firePlanned,
        action: "complete",
        outcomes: [
          { person: "Kev Mills", result: "Pass" },
          { person: "Grace Owusu", result: "Absent" },
          { person: "Hannah Wright", result: "Absent" },
        ],
      });
      expect(p.status).toBe("ok");
      expect(p.draft.kind).toBe("complete_training_session");
      expect(p.draft.fields.outcomes).toEqual({ [PEOPLE.kev]: { result: "Pass" }, [PEOPLE.grace]: { result: "Absent" }, [PEOPLE.hannah]: { result: "Absent" } });
      const kev = (p.draft.changes as Payload[]).find((c) => c.label === "Kev Mills");
      expect(kev.after).toMatch(/^Pass \(Expired .* → In date/);
      expect(p.draft.warnings.join(" ")).toMatch(/creates 1 training record .*awaiting verification/);
      const all = await run({ session: SESSIONS.firePlanned, action: "complete", outcomes: [{ person: "Grace", result: "Fail" }], everyoneElsePassed: true });
      expect(all.draft.warnings.join(" ")).toMatch(/recorded as Pass \(you said everyone else passed\): Kev Mills, Hannah Wright/);
      expect(all.draft.warnings.join(" ")).toMatch(/Hannah Wright is a leaver but still on the session/);
      const outsider = await run({ session: SESSIONS.firePlanned, action: "complete", outcomes: [{ person: "Sam Okafor", result: "Pass" }] });
      expect(outsider.message).toMatch(/not on the Fire safety & evacuation session/);
    });

    it("prepares invitations but never sends them; leaves out leavers and people with no email", async () => {
      const none = await draft("propose_training_invite", { session: SESSIONS.firePlanned });
      expect(none.status).toBe("blocked");
      expect(none.message).toMatch(/Hannah Wright \(leaver\)/);
      expect((await draft("propose_training_invite", { session: SESSIONS.firePlanned, people: ["Kev Mills"] })).message).toMatch(/Kev Mills \(no email\)/);
      const again = await draft("propose_training_invite", { session: SESSIONS.firePlanned, people: ["Grace Owusu", "Kev Mills"] });
      expect(again.draft.kind).toBe("training_invite");
      expect(again.draft.fields).toEqual({ personIds: [PEOPLE.grace] });
      expect(warns(again)).toMatch(/ALICE does not send it.*you press Send/);
      expect(warns(again)).toMatch(/Already invited, so they get a second email: Grace Owusu/);
      expect(warns(again)).toMatch(/Left out, no email: Kev Mills/);
      expect((await draft("propose_training_invite", { session: SESSIONS.firePlanned, people: ["Sam Okafor"] })).message).toMatch(/Add them first/);
      expect((await draft("propose_training_invite", { session: SESSIONS.fireCompleted })).status).toBe("blocked");
    });
  });

  describe("courses, roles and settings", () => {
    it("asks for renewal and evidence when adding a course, and blocks duplicates", async () => {
      expect((await draft("propose_training_course", { name: "Abrasive wheels" })).message).toMatch(/renewed, in months.*what evidence/);
      const p = await draft("propose_training_course", { name: "Abrasive wheels", renewalMonths: 36, evidence: "certificate", basis: "PUWER reg 9", covers: ["Production machinery"] });
      expect(p.draft.kind).toBe("create_training_course");
      expect(p.draft.fields).toEqual({ name: "Abrasive wheels", months: 36, evidence: "Certificate", basis: "PUWER reg 9", covers: ["Production machinery"] });
      expect(warns(p)).toMatch(/not required of anyone until it is added to a role/);
      expect((await draft("propose_training_course", { name: "Fire safety & evacuation", renewalMonths: 12, evidence: "attendance" })).status).toBe("blocked");
      expect((await draft("propose_training_course", { name: "COSHH awareness (2019)", renewalMonths: 12, evidence: "attendance" })).message).toMatch(/archived/);
    });

    it("changing renewal shows who changes state and the gap counts", async () => {
      const p = await draft("propose_training_course", { course: "fire", renewalMonths: 24 });
      expect(p.draft.kind).toBe("update_training_course");
      expect(changes(p)["Renewal (months)"]).toBe("12 → 24");
      expect(warns(p)).toMatch(/Kev Mills: Fire safety & evacuation Expired → In date/);
      expect(warns(p)).toMatch(/Gaps across the organisation: /);
    });

    it("changing covers says who gains or loses equipment competence, and refuses archiving", async () => {
      const p = await draft("propose_training_course", { course: "press brake", removeCovers: ["Production machinery"] });
      expect(warns(p)).toMatch(/Production machinery: no course would cover it, so Training could no longer confirm anyone's competence \(today: Aisha Khan\)/);
      const add = await draft("propose_training_course", { course: "manual handling", addCovers: ["Production machinery"] });
      expect(warns(add)).toMatch(/Production machinery: .*would count as competent/);
      expect(warns(add)).not.toMatch(/Ben Hughes/);
      const typo = await draft("propose_training_course", { course: "press brake", addCovers: ["Prodution machinery"] });
      expect(warns(typo)).toMatch(/No equipment in the register has the category "Prodution machinery"/);
      expect((await draft("propose_training_course", { course: "fire", archived: true })).message).toMatch(/done in the hub/);
    });

    it("adds first aid to Welder as mandatory and says who it affects", async () => {
      const p = await draft("propose_training_role", { role: "welder", addMandatory: ["first aid"] });
      expect(p.draft.kind).toBe("update_training_role");
      expect(p.draft.fields.mandatory).toContain(COURSE.firstAid);
      expect(warns(p)).toMatch(/everyone with the Welder role: Lee Chen/);
      expect(warns(p)).toMatch(/Lee Chen: First aid at work not required → Missing/);
      const all = await draft("propose_training_role", { role: "all staff", addMandatory: ["manual handling"] });
      expect(warns(all)).toMatch(/All staff applies to everyone \(12 active people, externals included\)/);
      expect((await draft("propose_training_role", { role: "welder", remove: ["first aid"] })).message).toMatch(/not on the Welder role/);
      expect((await draft("propose_training_role", { role: "astronaut", addMandatory: ["fire"] })).status).toBe("not_found");
    });

    it("moving a course from mandatory to desirable on a role", async () => {
      const p = await draft("propose_training_role", { role: "machine operator", addDesirable: ["press brake"] });
      expect(changes(p).Mandatory).toBe("Manual handling, Press brake operation → Manual handling");
      expect(changes(p).Desirable).toMatch(/First aid at work → First aid at work, Press brake operation/);
    });

    it("settings: organisation-wide, with before → after gap counts", async () => {
      const p = await draft("propose_training_settings", { leadDays: 90 });
      expect(p.draft.kind).toBe("training_settings");
      expect(p.draft.fields).toEqual({ leadDays: 90 });
      expect(changes(p)["Due soon window (days before expiry)"]).toBe("60 → 90");
      expect(warns(p)).toMatch(/organisation-wide/);
      expect(warns(p)).toMatch(/Gaps across the organisation stay at 20/);
      const induction = await draft("propose_training_settings", { inductionDays: 3 });
      expect(warns(induction)).toMatch(/Gaps across the organisation stay at 20 \(Never recorded 5 → 10, Induction window 9 → 4\)/);
      expect(warns(induction)).toMatch(/Ben Hughes: Company induction Induction window → Missing/);
      expect((await draft("propose_training_settings", { leadDays: 60 })).message).toMatch(/Nothing would change/);
      const off = await draft("propose_training_settings", { requireVerification: false });
      expect(warns(off)).toMatch(/count at once, without anyone checking/);
    });
  });

  it("wrote nothing", async () => {
    expect(await snapshot()).toBe(before);
  });
});
