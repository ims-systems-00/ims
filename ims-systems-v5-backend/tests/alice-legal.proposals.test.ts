/**
 * ALICE × Legal register, Phase 2: drafts. Nothing here writes.
 *
 * Each draft is checked the way the real save would be (compliance read plus
 * create or update, the module's own body schemas) and says what the save
 * will do (Missing → Linked, the page's "N duties · M without evidence", the
 * 6.1.3 / 9.1.2 wording, the next review date). Decisions pinned here: ALICE
 * drafts only these four; she never removes, never marks reviewed, never adds
 * the common duties, and never invents legislation, references or evidence
 * (she asks). Expected values come from helpers/alice-legal-fixture.ts.
 * Since Phase 3 the draft tools are offered to the model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { ALICE_LEGAL_DRAFT_TOOLS, LEGAL_PROPOSAL_TOOLS } from "../src/modules/ai/tools/legal-tools";
import { REGISTER_TOOL_NAMES } from "../src/modules/ai/tools/register-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getLegalDutyModel, getLegalRegisterSettingsModel } from "../src/modules/legal-register/repositories/legal-register.models";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DUTY,
  legalAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceLegalFixture,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-legal-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;

async function snapshot() {
  const all = await Promise.all([getLegalDutyModel, getLegalRegisterSettingsModel].map((m) => m().find({}).sort({ _id: 1 }).lean()));
  return JSON.stringify(all);
}

describe("ALICE legal register drafts", () => {
  let server: MongoMemoryServer;
  let before = "";
  const registers = createAliceRegisters({ authorizer: legalAuthorizer });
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
    return { ...content, status: meta?.status ?? content.status, draft: meta?.payload, _raw: res.content, _meta: meta };
  }
  const warnings = (p: Payload) => (p.draft.warnings as string[]).join("\n");

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_legal_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceLegalFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("the 4 draft tools are offered with the register tools only, and nothing removes, reviews or seeds", () => {
    expect(ALICE_LEGAL_DRAFT_TOOLS.map((t) => t.function.name).sort()).toEqual([...LEGAL_PROPOSAL_TOOLS.keys()].sort());
    for (const n of LEGAL_PROPOSAL_TOOLS.keys()) expect(REGISTER_TOOL_NAMES.has(n)).toBe(true);
    const offered = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of LEGAL_PROPOSAL_TOOLS.keys()) expect(offered).toContain(n);
    const without = aliceChatTools(true, false).map((t) => t.function.name);
    for (const n of LEGAL_PROPOSAL_TOOLS.keys()) expect(without).not.toContain(n);
    expect([...REGISTER_TOOL_NAMES].filter((n) => /legal/.test(n) && /remove|delete|review(ed)?$|common/.test(n))).toEqual([]);
  });

  describe("propose_add_legal_duty", () => {
    it("drafts a duty with the user's words and says what the page and the strip will show", async () => {
      const p = await draft("propose_add_legal_duty", {
        name: "Work at height on roofs",
        legislation: "Work at Height Regulations 2005",
        reference: "reg 6",
        appliesTo: "Roof access for maintenance",
      });
      expect(p.status).toBe("ok");
      expect(p._meta).toMatchObject({ action: "register_draft", requiresUiConfirmation: true });
      expect(p.draft).toMatchObject({
        kind: "create_legal_duty",
        module: "legal_register",
        fields: { name: "Work at height on roofs", legislation: "Work at Height Regulations 2005", reference: "reg 6", appliesTo: "Roof access for maintenance" },
      });
      expect(p.draft.changes).toHaveLength(4);
      expect(warnings(p)).toContain('"10 duties · 5 without evidence" (now "9 duties · 4 without evidence")');
      expect(warnings(p)).toContain('9.1.2 on the compliance strip: In progress ("4 legal duties with no evidence linked") → In progress ("5 legal duties with no evidence linked")');
      expect(warnings(p)).toMatch(/did not check whether this law applies/);
      expect(p.note).toMatch(/Nothing has been saved/);
    });

    it("asks for the legislation and the reference instead of choosing them", async () => {
      const noLaw = await draft("propose_add_legal_duty", { name: "Ladder inspections" });
      expect(noLaw.status).toBe("invalid");
      expect(noLaw.message).toMatch(/the legislation, in the user's words/);
      expect(noLaw.message).toMatch(/Do not make these up/);
      const noRef = await draft("propose_add_legal_duty", { name: "Ladder inspections", legislation: "Work at Height Regulations 2005" });
      expect(noRef.message).toMatch(/regulation, article or section, or confirm there is none/);
      const none = await draft("propose_add_legal_duty", { name: "Ladder inspections", legislation: "Work at Height Regulations 2005", noReference: true });
      expect(none.status).toBe("ok");
      expect(warnings(none)).toMatch(/No regulation or article reference/);
    });

    it("blocks a duty already in the register and flags one under the same law and reference", async () => {
      const dup = await draft("propose_add_legal_duty", { name: "fire RISK assessment", legislation: "RRFSO", reference: "art 9" });
      expect(dup.status).toBe("blocked");
      expect(dup.message).toMatch(/propose_update_legal_duty/);
      const sameLaw = await draft("propose_add_legal_duty", {
        name: "COSHH substance inventory",
        legislation: "Control of Substances Hazardous to Health Regulations 2002 (COSHH)",
        reference: "reg 6",
      });
      expect(sameLaw.status).toBe("ok");
      expect(warnings(sameLaw)).toMatch(/already has "Hazardous substances assessment" under the same legislation and reference/);
    });
  });

  describe("propose_update_legal_duty", () => {
    it("drafts a reference change on one duty, before → after", async () => {
      const p = await draft("propose_update_legal_duty", { duty: "LOLER", reference: "reg 9(1)" });
      expect(p.status).toBe("ok");
      expect(p.draft).toMatchObject({ kind: "update_legal_duty", fields: { reference: "reg 9(1)" } });
      expect(p.draft.record).toMatchObject({ id: DUTY.loler, reference: "", href: `/compliance/legal-register?duty=${DUTY.loler}` });
      expect(p.draft.changes).toEqual([{ field: "reference", label: "Regulation / article", before: "reg 9", after: "reg 9(1)" }]);
      expect(warnings(p)).toMatch(/still has no evidence linked/);
      expect(warnings(p)).toMatch(/keeps no history of edits/);
    });

    it("clears a field, refuses a no-op, a taken name and a law with several duties", async () => {
      const clear = await draft("propose_update_legal_duty", { id: DUTY.loler, clearAppliesTo: true });
      expect(clear.draft.fields).toEqual({ appliesTo: null });
      expect(clear.draft.changes[0]).toMatchObject({ before: "Overhead cranes and forklifts", after: "(cleared)" });
      expect((await draft("propose_update_legal_duty", { duty: "Fire risk assessment", reference: "art 9" })).status).toBe("invalid");
      const taken = await draft("propose_update_legal_duty", { duty: "Noise risk assessment", name: "Fire risk assessment" });
      expect(taken.status).toBe("blocked");
      const coshh = await draft("propose_update_legal_duty", { duty: "COSHH", appliesTo: "Whole site" });
      expect(coshh.status).toBe("clarify");
      expect(coshh.message).toMatch(/Hazardous substances assessment \(reg 6\); Health surveillance for skin exposure \(reg 11\)/);
    });

    it("never drafts a removal, a review or the common duties", async () => {
      for (const args of [{ duty: "Noise risk assessment", remove: true }, { duty: "Noise risk assessment", delete: true }, { reviewed: true }, { addCommon: true }]) {
        const p = await draft("propose_update_legal_duty", args);
        expect(p.status).toBe("invalid");
        expect(p.message).toMatch(/ALICE does not do this/);
      }
      const ev = await draft("propose_link_legal_evidence", { duty: "Waste", removeEvidence: "Waste transfer notes 2026" });
      expect(ev.message).toMatch(/ALICE does not do this/);
    });
  });

  describe("propose_link_legal_evidence", () => {
    it("turns a duty from Missing to Linked and moves 9.1.2", async () => {
      const p = await draft("propose_link_legal_evidence", {
        duty: "lifting equipment",
        label: "Crane thorough examination report, Nov",
        url: "https://intranet.northfield.example/hse/crane-te",
      });
      expect(p.status).toBe("ok");
      expect(p.draft).toMatchObject({
        kind: "legal_evidence",
        record: { id: DUTY.loler },
        fields: { label: "Crane thorough examination report, Nov", url: "https://intranet.northfield.example/hse/crane-te" },
      });
      expect(p.draft.changes[0]).toMatchObject({ before: "Missing", after: "Crane thorough examination report, Nov" });
      expect(warnings(p)).toContain('changes from Missing to Linked: the page will show "9 duties · 3 without evidence" (now 4)');
      expect(warnings(p)).toContain('("4 legal duties with no evidence linked") → In progress ("3 legal duties with no evidence linked")');
      expect(warnings(p)).toMatch(/ALICE has not seen it/);
      expect(warnings(p)).toMatch(/has not opened the link/);
    });

    it("asks for a description, refuses a bad link and a duplicate, and says when evidence is already there", async () => {
      const noLabel = await draft("propose_link_legal_evidence", { duty: "PUWER" });
      expect(noLabel.status).toBe("invalid");
      expect(noLabel.message).toMatch(/needs a description/);
      expect((await draft("propose_link_legal_evidence", { duty: "PUWER", label: "Guard checks", url: "intranet/guards" })).status).toBe("invalid");
      expect((await draft("propose_link_legal_evidence", { duty: "waste", label: "waste transfer notes 2026" })).status).toBe("blocked");
      const more = await draft("propose_link_legal_evidence", { duty: "Fire risk assessment", label: "Fire drill log 2026" });
      expect(more.status).toBe("ok");
      expect(warnings(more)).toMatch(/already has 1 evidence item\(s\); this adds another/);
      expect((await draft("propose_link_legal_evidence", { duty: "Asbestos management", label: "Survey" })).status).toBe("not_found");
    });

    it("resolves one COSHH duty by its own name words", async () => {
      const p = await draft("propose_link_legal_evidence", { duty: "Health surveillance", label: "OH skin checks 2026" });
      expect(p.draft.record.id).toBe(DUTY.healthSurveillance);
    });
  });

  describe("propose_legal_review_interval", () => {
    it("drafts the interval with the next review date and 6.1.3 before → after", async () => {
      const p = await draft("propose_legal_review_interval", { months: 6 });
      expect(p.status).toBe("ok");
      expect(p.draft).toMatchObject({ kind: "legal_review_interval", fields: { reviewIntervalMonths: 6 } });
      expect(p.draft.changes[0]).toEqual({ field: "reviewIntervalMonths", label: "Review every", before: "12 months", after: "6 months" });
      expect(p.draft.changes[1].before).toMatch(/^overdue since /);
      expect(p.draft.changes[1].after).toMatch(/^overdue since /);
      expect(warnings(p)).toMatch(/whole organisation's legal register/);
      expect(warnings(p)).toMatch(/6\.1\.3 on the compliance strip: Lapsed/);
    });

    it("refuses a no-op and an out-of-range value; flags a value the page's list lacks", async () => {
      expect((await draft("propose_legal_review_interval", { months: 12 })).status).toBe("invalid");
      expect((await draft("propose_legal_review_interval", { months: 40 })).message).toMatch(/between 1 and 36/);
      expect((await draft("propose_legal_review_interval", {})).message).toMatch(/in months/);
      const odd = await draft("propose_legal_review_interval", { months: 18 });
      expect(odd.status).toBe("ok");
      expect(warnings(odd)).toMatch(/list offers 3, 6, 12, 24 months; 18 months/);
    });

    it("says a never-reviewed register has no due date yet (Brightline)", async () => {
      const p = await draft("propose_legal_review_interval", { months: 6 }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(p.status).toBe("ok");
      expect(p.draft.changes).toHaveLength(1);
      expect(warnings(p)).toMatch(/never been reviewed, so there is no due date yet/);
    });
  });

  describe("permission and organisation", () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ["propose_add_legal_duty", { name: "Ladder inspections", legislation: "Work at Height Regulations 2005", reference: "reg 12" }],
      ["propose_update_legal_duty", { duty: "LOLER", reference: "reg 9(1)" }],
      ["propose_link_legal_evidence", { duty: "LOLER", label: "Report" }],
      ["propose_legal_review_interval", { months: 6 }],
    ];

    it("refuses Tom (no compliance access) with no data", async () => {
      for (const [name, args] of calls) {
        const p = await draft(name, args, as(USER_TOM));
        expect(p.status, name).toBe("forbidden");
        expect(p.message).toMatch(/do not have access to the legal register/);
        expect(p._raw).not.toMatch(/Lifting|LOLER duty|duties ·/);
      }
    });

    it("refuses Sam (read only) and drafts for Dana", async () => {
      for (const [name, args] of calls) {
        const sam = await draft(name, args, as(USER_SAM));
        expect(sam.status, name).toBe("forbidden");
        expect(sam.message).toMatch(/can view the legal register but not change it/);
        expect((await draft(name, args, as(USER_DANA))).status, name).toBe("ok");
      }
    });

    it("keeps organisations apart", async () => {
      const ola = as(USER_OTHER_ORG, RK_OTHER_ORG);
      expect((await draft("propose_link_legal_evidence", { duty: "LOLER", label: "Report" }, ola)).status).toBe("not_found");
      expect((await draft("propose_update_legal_duty", { id: DUTY.loler, reference: "x" }, ola)).status).toBe("not_found");
      // Brightline's own COSHH duty is one duty there, so it resolves without a question.
      const theirs = await draft("propose_link_legal_evidence", { duty: "COSHH", label: "Updated COSHH file" }, ola);
      expect(theirs.draft.record.id).toBe(DUTY.brightlineCoshh);
      // A Northfield duty name is free to add in Brightline.
      expect((await draft("propose_add_legal_duty", { name: "Fire risk assessment", legislation: "RRFSO 2005", reference: "art 9" }, ola)).status).toBe("ok");
    });
  });

  it("wrote nothing", async () => {
    expect(await snapshot()).toBe(before);
  });
});
