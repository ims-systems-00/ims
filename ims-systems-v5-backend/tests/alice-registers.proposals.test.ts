/**
 * ALICE register drafts: checked like a real save (permission, units,
 * module schemas, names), returned for the user to confirm in the form,
 * and never written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { getRiskModel } from "../src/modules/risks/repositories/risk.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import { createRegisterProposals } from "../src/modules/ai/registers/proposals";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  UNIT_WAREHOUSE,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
  seedAliceRiskFixture,
} from "./helpers/alice-risk-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const readOnly = {
  allow: async ({ action }: { action: string }) => action === "read",
} as unknown as Authorizer;

function drafts(authorizer: Authorizer = allowAll, scoped = false) {
  const registers = createAliceRegisters({
    authorizer,
    ...(scoped ? { recordScope: WAREHOUSE_ONLY_SCOPE } : {}),
  });
  return createRegisterProposals({ authorizer, registers });
}

async function snapshot() {
  const [risks, incidents, tasks] = await Promise.all([
    getRiskModel().find({}, { updatedAt: 1, currentScore: 1, accepted: 1, escalated: 1 }).lean(),
    getIncidentModel().find({}, { updatedAt: 1, resolved: 1, escalated: 1, investigation: 1 }).lean(),
    getTaskModel().countDocuments({}),
  ]);
  return JSON.stringify({ risks, incidents, tasks });
}

describe("ALICE register drafts", () => {
  let server: MongoMemoryServer;
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_registers_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceRiskFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("drafts a new incident with names resolved and a RIDDOR warning", async () => {
    const r = await drafts().reportIncident(priya, RK_ORG, {
      title: "Operative fractured wrist at goods in",
      description: "Pallet truck handle kicked back; fractured wrist confirmed at A&E.",
      incidentType: "major injury",
      priority: "P1",
      occurredOn: new Date().toISOString().slice(0, 10),
      unitName: "warehouse",
      ownerName: "Tom Reid",
      area: "Goods in",
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.fields).toMatchObject({
      incidentType: "Major injury",
      priority: "P1",
      businessUnitId: UNIT_WAREHOUSE,
      ownerId: USER_TOM,
    });
    expect(r.draft.labels).toMatchObject({ ownerId: "Tom Reid", businessUnitId: "Warehouse" });
    expect(r.draft.warnings.join(" ")).toMatch(/RIDDOR/);
    expect(r.draft.warnings.join(" ")).toMatch(/P1 escalates/);
  });

  it("refuses to file into a unit the user cannot see", async () => {
    const r = await drafts(allowAll, true).raiseRisk(tom, RK_ORG, {
      title: "Press brake guard",
      description: "Guard interlock unreliable.",
      type: "People",
      unitName: "Production",
    });
    expect(r.status).toBe("forbidden");
  });

  it("refuses without create or update permission", async () => {
    const d = drafts(readOnly);
    expect((await d.raiseRisk(priya, RK_ORG, { title: "x risk", description: "desc", type: "People" })).status).toBe("forbidden");
    expect((await d.updateRisk(priya, RK_ORG, { reference: "RK-003", likelihood: 2 })).status).toBe("forbidden");
  });

  it("shows before → after for a risk change and flags a missing decision maker", async () => {
    const r = await drafts().updateRisk(priya, RK_ORG, {
      reference: "RK-016",
      likelihood: 2,
      acceptanceRationale: "Door canopy fitted; residual risk tolerable.",
      markAccepted: true,
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.record?.reference).toBe("RK-016");
    const score = r.draft.changes.find((c) => c.field === "score")!;
    expect(score).toMatchObject({ before: "4×2=8 (low)", after: "2×2=4 (low)" });
    expect(r.draft.fields).toMatchObject({ likelihood: 2, consequence: 2, accepted: true });
    expect(r.draft.warnings.join(" ")).toMatch(/decision maker/);
  });

  it("needs the text a lifecycle move requires", async () => {
    const d = drafts();
    expect((await d.updateRisk(priya, RK_ORG, { reference: "RK-003", markMitigated: true })).status).toBe("invalid");
    expect((await d.updateIncident(priya, RK_ORG, { reference: "INC-002", markResolved: true })).status).toBe("invalid");
    expect((await d.updateRisk(priya, RK_ORG, { reference: "RK-003" })).status).toBe("invalid");
  });

  it("drafts an investigation update and warns about closing without root cause", async () => {
    const r = await drafts().updateIncident(priya, RK_ORG, {
      reference: "INC-005",
      resolution: "Ramp resurfaced with anti-slip coating.",
      markResolved: true,
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.warnings.join(" ")).toMatch(/root cause/);
  });

  it("blocks changes to resolved incidents and repeat escalations", async () => {
    const d = drafts();
    expect((await d.updateIncident(priya, RK_ORG, { reference: "INC-001", rootCause: "x cause" })).status).toBe("blocked");
    expect((await d.escalate(priya, RK_ORG, { reference: "RK-001", reason: "Repeat near misses" })).status).toBe("blocked");
    const ok = await d.escalate(priya, RK_ORG, { reference: "RK-003", reason: "Racking damage spreading" });
    expect(ok.status).toBe("ok");
  });

  it("drafts corrective tasks linked to the incident", async () => {
    const r = await drafts().correctiveTasks(priya, RK_ORG, {
      reference: "INC-011",
      tasks: [
        { name: "Fit film dispenser at dock 2", assigneeName: "Sam Okafor", dueInDays: 7 },
        { name: "Toolbox talk on housekeeping" },
      ],
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.tasks).toHaveLength(2);
    expect(r.draft.tasks![0]).toMatchObject({ assigneeId: USER_SAM, assigneeName: "Sam Okafor" });
  });

  it("asks when a name is ambiguous", async () => {
    const r = await drafts().updateRisk(priya, RK_ORG, { reference: "RK-003", ownerName: "example" });
    expect(r.status).toBe("clarify");
  });

  it("the tool returns a draft proposal and the model is told nothing was saved", async () => {
    const registers = createAliceRegisters({ authorizer: allowAll });
    const result = await executeAliceTool(
      "propose_update_incident",
      JSON.stringify({ reference: "INC-007", investigationStatus: "in_progress", ownerName: "Tom Reid" }),
      { organizationId: RK_ORG, identity: priya, context: new NoOpAiContextAdapter(), registers }
    );
    expect(result.meta).toMatchObject({ action: "register_draft", requiresUiConfirmation: true });
    const content = JSON.parse(result.content);
    expect(content.status).toBe("draft_ready");
    expect(content.note).toMatch(/Nothing has been saved/);
  });

  it("nothing was written by any draft", async () => {
    expect(await snapshot()).toBe(before);
  });
});
