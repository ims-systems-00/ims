/**
 * ALICE × Inventory, Phase 2: who may sign a check, and equipment guidance.
 *
 * - check_competence joins the inventory competent-persons list (the only
 *   rule the app enforces), Training (isCompetent) and the ASL lab rule.
 * - analytics_inventory competence_coverage lists the gaps.
 * - Training and suppliers each need their own read permission; what the user
 *   can't read is "not checked", never assumed.
 * - The calibration-lab rule is shared with the inventory module.
 * - get_guidance topic "equipment" gives curated UK guidance, labelled as such.
 * Expected values come from helpers/alice-inventory-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { EQUIPMENT_GUIDES, equipmentGuides, getGuidance } from "../src/modules/ai/guidance";
import { matchName, signerVerdict, trainingStanding, type CompetenceSources } from "../src/modules/ai/registers/inventory-competence";
import { checkCompetenceArgsSchema } from "../src/modules/ai/registers/inventory-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { CATEGORIES } from "../src/modules/inventory/lib/inventory-rules";
import { calibrationLabVerdict, isApprovedCalibrationLab } from "../src/modules/supplier/lib/calibration-labs";
import type { TrainingModel } from "../src/modules/training/types";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  inventoryAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceInventoryFixture,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-inventory-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const names = (rows: Payload[]) => rows.map((r) => r.name ?? r.person ?? r.supplier).sort();
const gapKinds = (p: Payload) => (p.gaps as Payload[]).map((g) => `${g.kind}:${g.person ?? g.check}`).sort();

const DAY = 86_400_000;
const isoIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

describe("ALICE inventory competence and guidance", () => {
  let server: MongoMemoryServer;
  const registers = createAliceRegisters({ authorizer: inventoryAuthorizer });
  const ctx = (identity: SecurityIdentity) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers,
  });
  async function run(name: string, args: Record<string, unknown> = {}, identity = as(USER_PRIYA)): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity));
    return { ...JSON.parse(res.content), _cards: res.cards, _raw: res.content };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_competence");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("tool exposure and arguments", () => {
    it("check_competence is offered, and competence_coverage is a view", () => {
      const all = aliceChatTools(true, true);
      expect(all.map((t) => t.function.name)).toContain("check_competence");
      expect(aliceChatTools(true, false).map((t) => t.function.name)).not.toContain("check_competence");
      const analytics = all.find((t) => t.function.name === "analytics_inventory")!;
      expect(JSON.stringify(analytics.function.parameters)).toContain("competence_coverage");
      const guidance = all.find((t) => t.function.name === "get_guidance")!;
      expect(JSON.stringify(guidance.function.parameters)).toContain('"equipment"');
    });

    it("needs a tag, a category or a check; the category accepts an id", () => {
      expect(() => checkCompetenceArgsSchema.parse({ person: "Sam" })).toThrow();
      expect(checkCompetenceArgsSchema.parse({ category: "LIFTING" }).category).toBe("Lifting equipment");
      expect(() => checkCompetenceArgsSchema.parse({ category: "spaceships" })).toThrow();
    });
  });

  describe("shared calibration-lab rule", () => {
    const today = "2026-12-14";
    const lab = (over: Record<string, unknown> = {}) =>
      ({ cat: "Calibration / test", status: "Approved", docs: [{ type: "UKAS schedule", exp: "2027-06-01" }], ...over }) as never;
    it("approves only Calibration / test, Approved or Conditional, with an in-date UKAS schedule", () => {
      expect(isApprovedCalibrationLab(lab(), today)).toBe(true);
      expect(isApprovedCalibrationLab(lab({ status: "Conditional" }), today)).toBe(true);
      expect(isApprovedCalibrationLab(lab({ docs: [{ type: "UKAS schedule", exp: null }] }), today)).toBe(true);
      expect(calibrationLabVerdict(lab({ status: "Prospective" }), today)).toMatchObject({ approved: false, reason: "status is Prospective" });
      expect(calibrationLabVerdict(lab({ docs: [{ type: "UKAS schedule", exp: "2026-01-01" }] }), today)).toMatchObject({
        approved: false,
        reason: "UKAS schedule expired 2026-01-01",
      });
      expect(calibrationLabVerdict(lab({ docs: [{ type: "Insurance", exp: null }] }), today).reason).toBe("no UKAS schedule on file");
      expect(calibrationLabVerdict(lab({ cat: "Contractor on site" }), today).approved).toBe(false);
    });
  });

  describe("check_competence", () => {
    it("LE-0201: only listed names are accepted; Training confirms Marcus; firms are not verified; trained people not listed are shown", async () => {
      const p = await run("check_competence", { tag: "le-0201" });
      expect(p.status).toBe("ok");
      expect(p.check).toMatchObject({ category: "Lifting equipment", check: "Thorough examination", gated: true, gate: "listed_person_required" });
      expect(p.asset).toMatchObject({ tag: "LE-0201", state: "overdue", lastSignedBy: "Albion Lifting Services" });
      expect(p.whoTheAppAccepts).toContain("Marcus Hale, Albion Lifting Services, Precision Cal Ltd");
      const byName = Object.fromEntries((p.competentPersons as Payload[]).map((v) => [v.name, v]));
      expect(byName["Marcus Hale"]).toMatchObject({ onCompetentPersonsList: true, appAccepts: true, verdict: "ok" });
      expect(byName["Marcus Hale"].training.competentNow).toBe(true);
      expect(byName["Albion Lifting Services"]).toMatchObject({ verdict: "not_verified", supplier: { category: "Contractor on site", status: "Approved" } });
      expect(byName["Albion Lifting Services"].note).toMatch(/check their accreditation/);
      const trained = Object.fromEntries((p.trainedForCategory as Payload[]).map((t) => [t.person, t]));
      expect(Object.keys(trained).sort()).toEqual(["Marcus Hale", "Sam Okafor", "Tom Reid"]);
      expect(trained["Sam Okafor"].onCompetentPersonsList).toBe(false);
      expect(trained["Tom Reid"].holds[0]).toMatch(/^Forklift/);
      expect(p.competenceNote).toMatch(/operator licence is not examiner competence/);
      expect(p._cards.map((c: Payload) => c.reference)).toEqual(["LE-0201"]);
    });

    it("Sam on LE-0201 is blocked by the list even though Training says competent; his competency lapses in about 45 days", async () => {
      const p = await run("check_competence", { tag: "LE-0201", person: "Sam Okafor" });
      expect(p.person).toMatchObject({ onCompetentPersonsList: false, appAccepts: false, verdict: "blocked" });
      expect(p.person.concerns[0]).toMatch(/app will refuse/);
      expect(p.person.training.competentNow).toBe(true);
      expect(p.person.training.lapsesInDays).toBeGreaterThan(40);
      expect(p.person.training.lapsesInDays).toBeLessThan(50);
    });

    it("names match exactly ignoring case; a near spelling is offered, never accepted", async () => {
      expect((await run("check_competence", { tag: "LE-0202", person: "  marcus HALE " })).person).toMatchObject({ verdict: "ok", appAccepts: true });
      const near = (await run("check_competence", { tag: "LE-0202", person: "Marcus Hales" })).person;
      expect(near).toMatchObject({ verdict: "blocked", appAccepts: false });
      expect(near.didYouMean).toContain("Marcus Hale");
    });

    it("Jo Turner (a leaver) and Kev Mills (expired) are concerns from Training", async () => {
      const jo = (await run("check_competence", { tag: "LE-0202", person: "Jo Turner" })).person;
      expect(jo.verdict).toBe("blocked");
      expect(jo.concerns.join(" ")).toMatch(/leaver/);
      const kev = await run("check_competence", { tag: "ME-0104", person: "Kev Mills" });
      expect(kev.person.verdict).toBe("blocked");
      expect(kev.person.concerns.join(" ")).toMatch(/No valid Training competency for Measuring & test equipment/);
      // The last calibration on ME-0104 was signed by Kev: flagged on the asset too.
      expect(kev.asset.lastSignedBy).toBe("Kev Mills");
      expect(kev.asset.lastSigner.verdict).toBe("blocked");
    });

    it("calibration: lists every lab with the app's rule; only Precision Cal is approved", async () => {
      const p = await run("check_competence", { tag: "ME-0105" });
      expect(p.check.check).toBe("Calibration");
      expect(p.asset.state).toBe("never");
      const labs = Object.fromEntries((p.calibrationLabs as Payload[]).map((l) => [l.supplier, l]));
      expect(labs["Precision Cal Ltd"].approvedCalibrationLab).toBe(true);
      expect(labs["Metrology North"]).toMatchObject({ approvedCalibrationLab: false });
      expect(labs["Metrology North"].labReason).toMatch(/^UKAS schedule expired /);
      expect(labs["QuickCal Services"]).toMatchObject({ approvedCalibrationLab: false, labReason: "status is Prospective" });
      expect(labs["Albion Lifting Services"]).toBeUndefined();
      expect(p.labRule).toMatch(/UKAS schedule/);
      expect((await run("check_competence", { tag: "ME-0105", person: "precision cal ltd" })).person.verdict).toBe("ok");
      const metro = (await run("check_competence", { tag: "ME-0105", person: "Metrology North" })).person;
      expect(metro.verdict).toBe("blocked");
      expect(metro.concerns.join(" ")).toMatch(/Not an approved calibration lab: UKAS schedule expired/);
      // A lifting firm signing a calibration is a concern, even though it is listed.
      const albion = (await run("check_competence", { tag: "ME-0105", person: "Albion Lifting Services" })).person;
      expect(albion).toMatchObject({ appAccepts: true, verdict: "concerns" });
    });

    it("finds a check by name or common word, and asks when it is ambiguous", async () => {
      const loler = await run("check_competence", { check: "LOLER" });
      expect(loler.check).toMatchObject({ category: "Lifting equipment", check: "Thorough examination" });
      const pat = await run("check_competence", { check: "pat testing" });
      expect(pat.check).toMatchObject({ category: "Electrical appliances", check: "PAT", gated: false, gate: "not_required", intervalMonths: 24 });
      expect(pat.whoTheAppAccepts).toMatch(/not gated/);
      const thorough = await run("check_competence", { check: "Thorough examination" });
      expect(thorough.status).toBe("clarify");
      expect(thorough.options.sort()).toEqual(["Lifting equipment: Thorough examination", "PPE & RPE: Thorough examination"]);
      expect((await run("check_competence", { check: "thorough examination", category: "ppe" })).check.gated).toBe(false);
      expect((await run("check_competence", { tag: "PM-0301" })).status).toBe("clarify");
      const none = await run("check_competence", { check: "warp drive alignment" });
      expect(none.status).toBe("not_found");
      expect(none.options).toContain("Pressure systems: Written scheme examination");
      expect((await run("check_competence", { tag: "XX-9999" })).status).toBe("not_found");
    });

    it("a user who can't read Training gets 'not checked', not a verdict from it", async () => {
      const p = await run("check_competence", { tag: "LE-0201", person: "Marcus Hale" }, as(USER_DANA));
      expect(p.notChecked).toEqual([expect.stringMatching(/^Training:/)]);
      expect(p.person).toMatchObject({ appAccepts: true, verdict: "not_verified", concerns: [] });
      expect(p.person.training).toBeUndefined();
      expect(p.trainedForCategory).toBeUndefined();
      expect(p._raw).not.toContain("Sam Okafor");
    });

    it("needs inventory read; Sam (read only) can ask", async () => {
      expect((await run("check_competence", { tag: "LE-0201" }, as(USER_TOM))).status).toBe("forbidden");
      expect((await run("check_competence", { tag: "LE-0201" }, as(USER_SAM))).status).toBe("ok");
    });

    it("the other organisation sees only its own list, people and labs", async () => {
      const p = await run("check_competence", { tag: "ME-0102", person: "Precision Cal Ltd" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(p.asset.lastSignedBy).toBe("Brightline QA");
      expect(names(p.competentPersons)).toEqual(["Brightline QA"]);
      expect(p.person.verdict).toBe("blocked");
      expect(p.calibrationLabs).toEqual([]);
      for (const leak of ["Marcus Hale", "Metrology North", "Albion", "Kev Mills", "Northfield"]) expect(p._raw).not.toContain(leak);
    });
  });

  describe("analytics_inventory competence_coverage", () => {
    it("lists the gaps: Kev signed ME-0104, Metrology North's UKAS expired, nothing in Training covers PSSR; nothing for the covered checks", async () => {
      const p = await run("analytics_inventory", { view: "competence_coverage" });
      expect(p.status).toBe("ok");
      expect(p.gatedChecksInUse.map((c: Payload) => `${c.category}: ${c.check} ${c.assets}`).sort()).toEqual([
        "Lifting equipment: Thorough examination 4",
        "Measuring & test equipment: Calibration 5",
        "Pressure systems: Written scheme examination 1",
      ]);
      expect(gapKinds(p)).toEqual([
        "lab_ukas_expired:Metrology North",
        "no_verified_signer:Written scheme examination",
        "signed_by_unlisted:Kev Mills",
      ]);
      expect(p.gaps.find((g: Payload) => g.kind === "no_verified_signer").detail).toMatch(/^No Training competency covers Pressure systems/);
      const kev = p.gaps.find((g: Payload) => g.kind === "signed_by_unlisted");
      expect(kev.assets).toEqual(["ME-0104"]);
      expect(kev.detail).toMatch(/Training: no valid/);
      const kinds = Object.fromEntries((p.competentPersons as Payload[]).map((c) => [c.name, c]));
      expect(kinds["Marcus Hale"]).toMatchObject({ kind: "training_person", confirmedFor: ["Thorough examination (Lifting equipment)"] });
      expect(kinds["Precision Cal Ltd"]).toMatchObject({ kind: "supplier", confirmedFor: ["Calibration (Measuring & test equipment)"] });
      expect(kinds["Albion Lifting Services"]).toMatchObject({ kind: "supplier", confirmedFor: [] });
      expect(p.trainedNotListed.map((t: Payload) => t.person).sort()).toEqual(["Sam Okafor", "Tom Reid"]);
      expect(p._raw).not.toMatch(/"score"\s*:|\d+(\.\d+)?%/);
      expect(p._cards.map((c: Payload) => c.reference).sort()).toEqual(["ME-0104", "PS-0401"]);
    });

    it("with an empty list every gated check in use is a gap; without supplier or Training read those parts are not checked", async () => {
      const { getInventorySettingsModel } = await import("../src/modules/inventory/repositories/inventory-settings.model");
      const Settings = getInventorySettingsModel();
      await Settings.updateOne({ organizationId: RK_ORG }, { $set: { competentPersons: [] } });
      try {
        const p = await run("analytics_inventory", { view: "competence_coverage" });
        expect(gapKinds(p)).toEqual([
          "lab_ukas_expired:Metrology North",
          "no_list:Calibration",
          "no_list:Thorough examination",
          "no_list:Written scheme examination",
        ]);
        expect(p.gaps.find((g: Payload) => g.kind === "no_list" && g.check === "Calibration").assets.sort()).toEqual([
          "ME-0101",
          "ME-0102",
          "ME-0103",
          "ME-0104",
          "ME-0105",
        ]);
      } finally {
        await Settings.updateOne({ organizationId: RK_ORG }, { $set: { competentPersons: ["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"] } });
      }
      const dana = await run("analytics_inventory", { view: "competence_coverage" }, as(USER_DANA));
      expect(dana.notChecked).toEqual([expect.stringMatching(/^Training:/)]);
      expect(dana.trainedNotListed).toBeUndefined();
      // Kev's unlisted sign-off needs no Training data; only the Training sentence is missing.
      expect(gapKinds(dana)).toEqual(["lab_ukas_expired:Metrology North", "signed_by_unlisted:Kev Mills"]);
      expect(dana.gaps.find((g: Payload) => g.kind === "signed_by_unlisted").detail).not.toMatch(/Training:/);
    });

    it("a listed person who is not found, a leaver, or lapsing is a gap", async () => {
      const { getInventorySettingsModel } = await import("../src/modules/inventory/repositories/inventory-settings.model");
      const Settings = getInventorySettingsModel();
      await Settings.updateOne({ organizationId: RK_ORG }, { $set: { competentPersons: ["Marcus Hale", "Precision Cal Ltd", "Jo Turner", "Kev Mills", "Albion Lifting Ltd"] } });
      try {
        const p = await run("analytics_inventory", { view: "competence_coverage" });
        expect(gapKinds(p)).toEqual([
          "lab_ukas_expired:Metrology North",
          "listed_leaver:Jo Turner",
          "listed_no_valid_training:Kev Mills",
          "listed_not_found:Albion Lifting Ltd",
          "no_verified_signer:Written scheme examination",
          "signed_by_unlisted:Albion Lifting Services",
        ]);
        expect(p.gaps.find((g: Payload) => g.kind === "listed_not_found").detail).toMatch(/Did you mean Albion Lifting Services\?$/);
      } finally {
        await Settings.updateOne({ organizationId: RK_ORG }, { $set: { competentPersons: ["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"] } });
      }
    });
  });

  describe("verdict rules (in memory)", () => {
    const def = CATEGORIES.find((c) => c.id === "lifting")!.checks[0]!;
    const at = new Date();
    const M = {
      org: "",
      settings: {},
      roles: [],
      sessions: [],
      competencies: [{ id: "c1", key: "insp", name: "Lifting examiner", months: 12, covers: ["Lifting equipment"] }],
      people: [{ id: "p1", name: "Ana Pereira", status: "Active" }],
      // Passed 11 months and 10 days ago with a 12-month competency: lapses in about 20 days.
      records: [{ id: "r1", personId: "p1", cid: "c1", date: new Date(Date.now() - 345 * DAY).toISOString().slice(0, 10), result: "Pass" }],
    } as unknown as TrainingModel;
    const sources: CompetenceSources = { training: M, suppliers: [], notChecked: [] };
    const ctx = { competentPersons: ["Ana Pereira"], leadDays: 30 };

    it("a competency lapsing before the check is due is a concern, not a block", () => {
      const v = signerVerdict({ name: "Ana Pereira", def, category: "Lifting equipment", ctx, sources, at, dueIso: isoIn(60) });
      expect(v).toMatchObject({ appAccepts: true, verdict: "concerns" });
      expect(v.concerns[0]).toMatch(/lapses on .*, before this check is due/);
      const soon = signerVerdict({ name: "Ana Pereira", def, category: "Lifting equipment", ctx, sources, at, dueIso: isoIn(10) });
      expect(soon.concerns[0]).toMatch(/within 30 days/);
      expect(trainingStanding(M, M.people[0]!, "Lifting equipment", at).lapsesInDays).toBeLessThanOrEqual(30);
    });

    it("with an empty list a gated check accepts anyone, and Training still speaks", () => {
      const v = signerVerdict({ name: "Ana Pereira", def, category: "Lifting equipment", ctx: { competentPersons: [], leadDays: 30 }, sources, at, dueIso: isoIn(200) });
      expect(v).toMatchObject({ onCompetentPersonsList: null, appAccepts: true });
    });

    it("near names: punctuation, containment and surname, never an exact match", () => {
      expect(matchName("marcus hale", ["Marcus Hale"], (x) => x).exact).toBe("Marcus Hale");
      expect(matchName("M. Hale", ["Marcus Hale"], (x) => x)).toEqual({ exact: null, near: ["Marcus Hale"] });
      expect(matchName("Albion", ["Albion Lifting Services"], (x) => x).near).toEqual(["Albion Lifting Services"]);
      expect(matchName("Priya", ["Marcus Hale"], (x) => x).near).toEqual([]);
    });
  });

  describe("get_guidance topic equipment", () => {
    it("covers each regime with interval, competent person, records and failure steps", () => {
      for (const id of ["loler", "puwer", "pssr", "electrical", "fire", "rpe", "lev", "calibration", "vehicles", "information_assets", "environmental"]) {
        const g = EQUIPMENT_GUIDES.find((x) => x.id === id)!;
        expect(g, id).toBeDefined();
        expect(g.interval.length, id).toBeGreaterThan(40);
        expect(g.competentPerson.length, id).toBeGreaterThan(20);
        expect(g.records.length, id).toBeGreaterThan(0);
        expect(g.onFailure.length, id).toBeGreaterThan(0);
      }
      // Every inventory category has guidance.
      const covered = new Set(EQUIPMENT_GUIDES.flatMap((g) => g.appliesTo));
      for (const c of CATEGORIES) expect(covered.has(c.name), c.name).toBe(true);
    });

    it("focus narrows by law, check or category word; 'pat' does not match inside other words", () => {
      expect(equipmentGuides("LOLER").map((g) => g.id)).toEqual(["loler"]);
      expect(equipmentGuides("PAT").map((g) => g.id)).toEqual(["electrical"]);
      expect(equipmentGuides("calibration").map((g) => g.id)).toEqual(["calibration"]);
      expect(equipmentGuides("fire extinguisher").map((g) => g.id)).toEqual(["fire"]);
      expect(equipmentGuides("pressure systems").map((g) => g.id)).toContain("pssr");
      expect(equipmentGuides("nonsense words")).toHaveLength(EQUIPMENT_GUIDES.length);
    });

    it("LOLER: 6 months for people and accessories, 12 for other lifting equipment; app default and difference shown", () => {
      const g = getGuidance({ industry: "Manufacturing", topic: "equipment", focus: "LOLER" }) as Payload;
      expect(g.label).toMatch(/^iMS guidance \(UK\)/);
      expect(g.appNote).toMatch(/configured interval is what drives due dates/);
      const loler = g.guides[0];
      expect(loler.interval).toMatch(/every 6 months for equipment that lifts people and for lifting accessories/);
      expect(loler.interval).toMatch(/every 12 months for other lifting equipment/);
      expect(loler.appDefaults).toEqual(["Lifting equipment: Thorough examination every 6 months (gated: competent-persons list)"]);
      expect(loler.appDifference).toMatch(/12 months/);
      expect(g.focusNote).toBeUndefined();
    });

    it("calibration guidance carries the 7.1.5.2 review after a failure", () => {
      const g = getGuidance({ industry: null, topic: "equipment", focus: "calibration" }) as Payload;
      expect(g.guides[0].onFailure.join(" ")).toMatch(/7\.1\.5\.2/);
    });

    it("through the tool, labelled as guidance, needing no inventory permission", async () => {
      const p = await run("get_guidance", { topic: "equipment", focus: "PAT" }, as(USER_TOM));
      expect(p.status).toBe("ok");
      expect(p.guides.map((g: Payload) => g.name)).toEqual(["Portable electrical equipment (EAWR 1989, PAT)"]);
      expect(p.guides[0].interval).toMatch(/no fixed PAT interval/);
      expect(p.note).toMatch(/Guidance, not the organisation's data/);
      // Guidance never carries the organisation's records.
      expect(p._raw).not.toMatch(/EA-06|Marcus Hale/);
    });
  });
});
