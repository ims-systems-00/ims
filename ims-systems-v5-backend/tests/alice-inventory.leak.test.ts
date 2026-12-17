/**
 * ALICE × Inventory, Phase 0.
 *
 * 1. The fixture's stated facts hold when read through the app's own inventory
 *    service and rules (so the golden set and later tests can trust the header).
 * 2. Access: inventory has no business units, so the boundary is the
 *    organisation plus the `inventory` permission. Tom (no inventory access) is
 *    refused, Sam can read but not write, soft-deleted assets never appear and
 *    Brightline's records (same tags and codes) never cross over.
 * 3. Training competence facts, through the Training module's own `isCompetent`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createInventoryModule } from "../src/modules/inventory/routes/inventory.routes";
import { createTrainingCompetencyRepository } from "../src/modules/training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../src/modules/training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../src/modules/training/repositories/training-record.repository";
import { isCompetent } from "../src/modules/training/lib/training-rules";
import type { TrainingModel } from "../src/modules/training/types";
import type { SecurityIdentity } from "../src/security";
import {
  ASSET_BY_TAG,
  inventoryAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceInventoryFixture,
  STOCK_BY_CODE,
  TRAINING_PERSON_ID,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-inventory-fixture";
import { createMemoryMongo } from "./helpers/memory-mongo";

const as = (subjectId: string, organizationId = RK_ORG) =>
  ({ subjectId, organizationId, displayName: "Test" }) as SecurityIdentity;
const priya = as(USER_PRIYA);
const sam = as(USER_SAM);
const tom = as(USER_TOM);
const ola = as(USER_OTHER_ORG, RK_OTHER_ORG);

const rows = (list: Array<{ tag: string; checkName: string }>) =>
  list.map((r) => `${r.tag} ${r.checkName}`).sort();

describe("ALICE inventory fixture and access boundary", () => {
  let server: MongoMemoryServer;
  let inventory: ReturnType<typeof createInventoryModule>["service"];

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_leak");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
    inventory = createInventoryModule({
      authorizer: inventoryAuthorizer,
      clientUrl: "http://localhost:5173",
    }).service;
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts (app rules)", () => {
    it("overdue, due soon and never-recorded checks match the header", async () => {
      const all = await inventory.schedule(priya, {});
      expect(rows(all.filter((r) => r.state === "over"))).toEqual(
        [
          "ME-0102 Calibration",
          "LE-0201 Thorough examination",
          "PM-0301 Guarding inspection",
          "FE-0501 Annual service",
          "FE-0502 Visual check",
          "EA-0602 PAT",
          "EA-0603 PAT",
          "PP-0701 Thorough examination",
          "PP-0702 Face-fit",
          "EN-0901 Operational check",
        ].sort()
      );
      expect(rows(all.filter((r) => r.state === "soon"))).toEqual(
        [
          "ME-0104 Calibration",
          "LE-0202 Thorough examination",
          "PM-0302 Planned maintenance",
          "FE-0501 Visual check",
          "FE-0503 Visual check",
          "PP-0702 Thorough examination",
          "VH-0801 MOT",
        ].sort()
      );
      expect(rows(all.filter((r) => r.state === "none"))).toEqual(
        ["ME-0105 Calibration", "GE-1101 Planned maintenance", "IT-1004 Access review"].sort()
      );
    });

    it("the PAT override keeps EA-0601 in date and the failed calibration stays 'ok' by date", async () => {
      const all = await inventory.schedule(priya, {});
      const kettle = all.find((r) => r.tag === "EA-0601")!;
      expect(kettle.intervalMonths).toBe(24);
      expect(kettle.state).toBe("ok");
      const wrench = all.find((r) => r.tag === "ME-0103")!;
      expect(wrench.lastResult).toBe("Fail");
      expect(wrench.state).toBe("ok");
      expect(wrench.stage).toBe("Quarantined");
    });

    it("stages, information assets and readiness gaps", async () => {
      const page = await inventory.list(priya, { pageSize: 100, includeDisposed: true });
      const byTag = new Map(page.items.map((a) => [a.tag, a]));
      expect(page.total).toBe(30);
      expect(byTag.get("ME-0103")!.okToUse).toBe(false);
      expect(byTag.get("PM-0303")!.stage).toBe("Under maintenance");
      expect(byTag.get("IT-1002")!.issues.map((i) => i.code)).toContain("custodian");
      expect(byTag.get("ME-0101")!.okToUse).toBe(true);
      expect(byTag.get("LE-0201")!.okToUse).toBe(false);

      const overview = await inventory.overview(priya);
      const failing = overview.readiness.filter((r) => !r.ok).map((r) => r.id).sort();
      expect(failing).toEqual(
        ["iso-calibration", "loler", "fire", "pat", "iso27001-custodian", "iso27001-disposal", "overdue"].sort()
      );
      const calibration = overview.readiness.find((r) => r.id === "iso-calibration")!.detail;
      expect(calibration).toMatch(/^3 of 5 /);
      for (const tag of ["ME-0102", "ME-0103", "ME-0105"]) expect(calibration).toContain(tag);
    });

    it("stock states: the app hides 'low' behind expiry for EW-SOL", async () => {
      const stock = await inventory.listStock(priya);
      const state = Object.fromEntries(stock.map((s) => [s.code, s.state]));
      expect(state).toEqual({
        "GL-NIT-L": "low",
        "FA-KIT": "expired",
        "EW-SOL": "expsoon",
        "CF-SOL": "ok",
        "EP-FOAM": "ok",
        "FIL-P3": "expsoon",
        "SPILL-KIT": "low",
        "WD-ROD": "ok",
      });
      const eyewash = stock.find((s) => s.code === "EW-SOL")!;
      expect(eyewash.qty).toBeLessThanOrEqual(eyewash.min);
    });

    it("settings carry the competent persons and the gate rejects an unlisted signer", async () => {
      const settings = await inventory.getSettings(priya);
      expect(settings.competentPersons).toEqual(["Marcus Hale", "Albion Lifting Services", "Precision Cal Ltd"]);
      const today = new Date().toISOString().slice(0, 10);
      await expect(
        inventory.recordCheck(priya, ASSET_BY_TAG("ME-0104"), {
          checkName: "Calibration",
          date: today,
          result: "Pass",
          by: "Kev Mills",
        })
      ).rejects.toThrow(/not listed as a competent person/);
    });
  });

  describe("access boundary", () => {
    it("Tom has no inventory access: every read is refused", async () => {
      await expect(inventory.schedule(tom, {})).rejects.toThrow(/permission/);
      await expect(inventory.listStock(tom)).rejects.toThrow(/permission/);
      await expect(inventory.getById(tom, ASSET_BY_TAG("LE-0201"))).rejects.toThrow(/permission/);
    });

    it("Sam can read but not write", async () => {
      const stock = await inventory.listStock(sam);
      expect(stock.length).toBe(8);
      await expect(
        inventory.updateStock(sam, STOCK_BY_CODE("GL-NIT-L"), { min: 12 })
      ).rejects.toThrow(/permission/);
    });

    it("the soft-deleted asset never appears", async () => {
      const page = await inventory.list(priya, { pageSize: 100, includeDisposed: true, search: "ME-0199" });
      expect(page.total).toBe(0);
      const schedule = await inventory.schedule(priya, {});
      expect(schedule.some((r) => r.tag === "ME-0199")).toBe(false);
    });

    it("the other organisation's records never cross over, even with the same tag and code", async () => {
      const ours = await inventory.getById(priya, ASSET_BY_TAG("ME-0102"));
      expect(ours.name).toBe("Vernier caliper 150 mm");
      await expect(
        inventory.getById(priya, ASSET_BY_TAG("ME-0102", RK_OTHER_ORG))
      ).rejects.toThrow(/not found/i);

      const theirs = await inventory.list(ola, { pageSize: 100, includeDisposed: true });
      expect(theirs.items.map((a) => a.name)).toEqual(["Brightline latency test rig"]);
      const theirStock = await inventory.listStock(ola);
      expect(theirStock.map((s) => s.name)).toEqual(["Brightline nitrile gloves"]);
      expect((await inventory.getSettings(ola)).competentPersons).toEqual(["Brightline QA"]);
    });
  });

  describe("training competence facts (Training module rules)", () => {
    let M: TrainingModel;

    beforeAll(async () => {
      const [competencies, people, records] = await Promise.all([
        createTrainingCompetencyRepository().list(RK_ORG, { includeArchived: true }),
        createTrainingPersonRepository().list(RK_ORG),
        createTrainingRecordRepository().list(RK_ORG),
      ]);
      M = { org: "", settings: {} as TrainingModel["settings"], competencies, roles: [], people, records, sessions: [] };
    });

    it("lifting: Marcus valid, Sam valid but lapsing, Jo a leaver", () => {
      expect(isCompetent(M, TRAINING_PERSON_ID(1), "Lifting equipment").ok).toBe(true);
      expect(isCompetent(M, TRAINING_PERSON_ID(2), "Lifting equipment").ok).toBe(true);
      expect(isCompetent(M, TRAINING_PERSON_ID(3), "Lifting equipment")).toMatchObject({ ok: false, reason: "not an active person" });
      const inSixtyDays = new Date(Date.now() + 60 * 86_400_000);
      expect(isCompetent(M, TRAINING_PERSON_ID(2), "Lifting equipment", inSixtyDays).ok).toBe(false);
    });

    it("measuring: Kev's competency expired", () => {
      expect(isCompetent(M, TRAINING_PERSON_ID(4), "Measuring & test equipment").ok).toBe(false);
    });
  });
});
