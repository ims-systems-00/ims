/**
 * ALICE × Training, access check and fixture facts.
 *
 * - The fixture header (helpers/alice-training-fixture.ts) is true under the
 *   training module's own rules (matrixRow, gaps, plan, readiness,
 *   isCompetent) and the hub's figures.
 * - ALICE's read-only loader returns the same model the app's rules see,
 *   never writes (no settings created, no organisation members added), and
 *   never crosses organisations.
 * - The paths that reach training data outside the new tools are safe: the
 *   knowledge attachment index reads session files once (library copies
 *   skipped), names the course, and stays in the organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { listAttachmentSources } from "../src/modules/ai/knowledge/catalog";
import { courseCoverage, loadTrainingReadOnly, personFigures, stateWord } from "../src/modules/ai/registers/training-service";
import {
  activePeople,
  gaps,
  isCompetent,
  isTrainingSetUp,
  matrixRow,
  needsVerification,
  personSummary,
  plan,
  readiness,
  todayUtc,
} from "../src/modules/training/lib/training-rules";
import { getTrainingPersonModel } from "../src/modules/training/repositories/training-person.model";
import { getTrainingSettingsModel } from "../src/modules/training/repositories/training-settings.model";
import type { TrainingModel } from "../src/modules/training/types";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { COURSE, PEOPLE, RK_ORG, RK_OTHER_ORG, seedAliceTrainingFixture, SESSIONS } from "./helpers/alice-training-fixture";

describe("ALICE training: fixture facts and access check", () => {
  let server: MongoMemoryServer;
  let M: TrainingModel;
  const at = todayUtc();
  const who = (id: string) => M.people.find((p) => p.id === id)!;
  const name = (id: string) => who(id).name;
  const gapList = (st: string) =>
    gaps(M, at)
      .filter((g) => g.st === st)
      .map((g) => `${g.person.name}: ${g.comp.name}`)
      .sort();

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_training_leak");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
    M = (await loadTrainingReadOnly(RK_ORG)).M;
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts (the app's rules)", () => {
    it("reads our organisation only, with the stored settings", async () => {
      const L = await loadTrainingReadOnly(RK_ORG);
      expect(L.ctx).toMatchObject({ leadDays: 60, inductionDays: 14, configured: true });
      expect(L.capped).toEqual([]);
      expect(M.people.every((p) => p.organizationId === RK_ORG)).toBe(true);
      expect(M.people).toHaveLength(14);
      expect(M.competencies).toHaveLength(12);
      expect(M.roles).toHaveLength(6);
      expect(isTrainingSetUp(M)).toBe(true);
      expect(activePeople(M)).toHaveLength(12);
    });

    it("has the header's expired, due soon, missing and induction-window cells", () => {
      expect(gapList("over")).toEqual(
        ["Grace Owusu: Fire safety & evacuation", "Kev Mills: Fire safety & evacuation", "Ryan Patel: Overhead crane operator", "Tom Reid: Policy · Health & safety (read & understood)"].sort()
      );
      expect(gapList("soon")).toEqual(["Aisha Khan: Fire safety & evacuation", "Aisha Khan: First aid at work"]);
      expect(gapList("none")).toEqual(
        [
          "Ella Novak: Company induction",
          "Kev Mills: Press brake operation",
          "Marcus Hale: Company induction",
          "Marcus Hale: Fire safety & evacuation",
          "Marcus Hale: Policy · Health & safety (read & understood)",
        ].sort()
      );
      expect(gapList("grace")).toHaveLength(9);
      expect(new Set(gaps(M, at).filter((g) => g.st === "grace").map((g) => g.person.name))).toEqual(new Set(["Ben Hughes", "Omar Farouk"]));
    });

    it("gives the hub's per-person figures and fully compliant list", () => {
      const compliant = activePeople(M)
        .filter((p) => personSummary(M, p, at).compliant)
        .map((p) => p.name)
        .sort();
      expect(compliant).toEqual(["Aisha Khan", "Lee Chen", "Sam Okafor", "Samira Haddad"]);
      expect(personFigures(M, who(PEOPLE.kev), at)).toMatchObject({ inDate: "3 of 5 in date", percentCompliant: 60, fullyCompliant: false });
      expect(personFigures(M, who(PEOPLE.tom), at)).toMatchObject({ inDate: "3 of 4 in date", percentCompliant: 75 });
      expect(personFigures(M, who(PEOPLE.marcus), at)).toMatchObject({ inDate: "0 of 3 in date", percentCompliant: 0 });
      expect(personFigures(M, who(PEOPLE.ella), at)).toMatchObject({ inDate: "2 of 3 in date", percentCompliant: 67 });
      expect(personFigures(M, who(PEOPLE.lee), at)).toMatchObject({ inDate: "4 of 4 in date", fullyCompliant: true });
    });

    it("leaves the archived course out, and makes Lee's face-fit N/A", () => {
      const lee = matrixRow(M, who(PEOPLE.lee), at);
      expect(lee.map((c) => c.req.comp.id)).not.toContain(COURSE.coshhArchived);
      const faceFit = lee.find((c) => c.req.comp.id === COURSE.faceFit)!;
      expect(stateWord(faceFit.st)).toBe("not_applicable");
      expect(faceFit.req.exempt?.reason).toBe("Office-based since March; no RPE use.");
    });

    it("ignores Ryan's Fail and Grace's unverified self-upload", () => {
      const ryan = matrixRow(M, who(PEOPLE.ryan), at).find((c) => c.req.comp.id === COURSE.crane)!;
      expect(ryan.st).toBe("over");
      expect(ryan.rec?.result).toBe("Pass");
      const grace = matrixRow(M, who(PEOPLE.grace), at).find((c) => c.req.comp.id === COURSE.fire)!;
      expect(grace.st).toBe("over");
      expect(grace.rec?.toVerify).toBe(false);
    });

    it("gives the hub's per-course figure (\"x of y hold it\")", () => {
      const hold = (id: string) => courseCoverage(M, M.competencies.find((c) => c.id === id)!, at).text;
      expect(hold(COURSE.induction)).toBe("8 of 12 hold it");
      expect(hold(COURSE.fire)).toBe("7 of 12 hold it");
      expect(hold(COURSE.hsPolicy)).toBe("8 of 12 hold it");
      expect(hold(COURSE.firstAid)).toBe("3 of 5 hold it");
      expect(hold(COURSE.manualHandling)).toBe("3 of 4 hold it");
      expect(hold(COURSE.pressBrake)).toBe("1 of 3 hold it");
      expect(hold(COURSE.forklift)).toBe("1 of 2 hold it");
      expect(hold(COURSE.crane)).toBe("0 of 1 hold it");
      expect(hold(COURSE.faceFit)).toBe("0 of 0 hold it");
    });

    it("gives the equipment competence the inventory module would see", () => {
      const holders = (cat: string) =>
        activePeople(M)
          .filter((p) => isCompetent(M, p.id, cat, at).ok)
          .map((p) => p.name)
          .sort();
      expect(holders("Lifting equipment")).toEqual(["Marcus Hale", "Sam Okafor", "Tom Reid"]);
      expect(holders("Production machinery")).toEqual(["Aisha Khan"]);
      expect(holders("Vehicles")).toEqual(["Tom Reid"]);
      expect(holders("Measuring & test equipment")).toEqual([]);
      expect(holders("PPE & RPE")).toEqual([]);
    });

    it("has the header's plan: fire needed by 6, only Kev booked; first aid booked", () => {
      const groups = plan(M, 3, at);
      expect(groups).toHaveLength(8);
      const fire = groups.find((g) => g.comp.id === COURSE.fire)!;
      expect(fire.people.map((p) => p.name).sort()).toEqual(["Aisha Khan", "Ben Hughes", "Grace Owusu", "Kev Mills", "Marcus Hale", "Omar Farouk"]);
      expect(fire.unbooked.map((p) => p.name).sort()).toEqual(["Aisha Khan", "Ben Hughes", "Grace Owusu", "Marcus Hale", "Omar Farouk"]);
      const firstAid = groups.find((g) => g.comp.id === COURSE.firstAid)!;
      expect(firstAid.unbooked).toEqual([]);
    });

    it("has four results awaiting verification, one of them a self-upload", () => {
      const waiting = M.records.filter((r) => needsVerification(r));
      expect(waiting).toHaveLength(4);
      expect(waiting.filter((r) => r.toVerify).map((r) => name(r.personId))).toEqual(["Grace Owusu"]);
      expect(waiting.map((r) => name(r.personId)).sort()).toEqual(["Grace Owusu", "Grace Owusu", "Lee Chen", "Tom Reid"]);
    });

    it("gives readiness 2/10: roles and trail pass", () => {
      const rows = readiness(M, at);
      expect(rows.filter((r) => r.ok).map((r) => r.id)).toEqual(["roles", "trail"]);
      expect(rows).toHaveLength(10);
    });
  });

  describe("read-only and organisation boundary", () => {
    it("never creates settings or adds organisation members for an organisation with nothing saved", async () => {
      const empty = "7a00000000000000000000ff";
      const before = await getTrainingPersonModel().countDocuments({});
      const L = await loadTrainingReadOnly(empty);
      expect(L.ctx.configured).toBe(false);
      expect(L.ctx.leadDays).toBe(60);
      expect(L.M.people).toEqual([]);
      expect(await getTrainingSettingsModel().countDocuments({ organizationId: empty })).toBe(0);
      expect(await getTrainingPersonModel().countDocuments({})).toBe(before);
    });

    it("keeps Brightline's Kev Mills and course out of ours, and ours out of theirs", async () => {
      expect(M.people.filter((p) => p.name === "Kev Mills")).toHaveLength(1);
      expect(M.sessions.map((s) => s.id)).not.toContain(SESSIONS.brightline);
      const theirs = (await loadTrainingReadOnly(RK_OTHER_ORG)).M;
      expect(theirs.people.map((p) => p.name).sort()).toEqual(["Kev Mills", "Nina Ford"]);
      expect(theirs.people.every((p) => p.organizationId === RK_OTHER_ORG)).toBe(true);
      expect((await loadTrainingReadOnly(RK_OTHER_ORG)).ctx.leadDays).toBe(30);
    });
  });

  describe("access check: the attachment index", () => {
    it("indexes session files once: the library copy is skipped, the course is named", async () => {
      const sources = await listAttachmentSources(RK_ORG, ["training"]);
      expect(sources.map((s) => s.fileName)).toEqual(["fire-briefing.pdf"]);
      expect(sources[0]).toMatchObject({ sourceModule: "training", sourceRecordId: SESSIONS.firePlanned });
      expect(sources[0]!.title).toBe("fire-briefing.pdf");
      expect(sources[0]!.parentLabel).toMatch(/^Training session Fire safety & evacuation · session \d{4}-\d{2}-\d{2}$/);
      expect(sources[0]!.href).toBe(`/training?view=sessions&session=${SESSIONS.firePlanned}`);
    });

    it("keeps each organisation's session files to itself", async () => {
      const theirs = await listAttachmentSources(RK_OTHER_ORG, ["training"]);
      expect(theirs.map((s) => s.fileName)).toEqual(["brightline-fire.pdf"]);
    });
  });
});
