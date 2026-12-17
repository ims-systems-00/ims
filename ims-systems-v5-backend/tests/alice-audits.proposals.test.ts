/**
 * ALICE audit, finding and OFI drafts: checked like a real save (permission,
 * units, unit kinds, module schemas, lock rules, names), returned for the
 * user to confirm in the app's own form, and never written.
 * Facts come from helpers/alice-audit-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { getAuditModel } from "../src/modules/audits/repositories/audit.model";
import { getOfiModel } from "../src/modules/ofi/repositories/ofi.model";
import { createAuditProposals } from "../src/modules/ai/registers/audit-proposals";
import { createAliceAudits } from "../src/modules/ai/registers/audit-service";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  seedAliceAuditFixture,
  UNIT_QHSE,
  UNIT_WAREHOUSE,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const readOnly = {
  allow: async ({ action }: { action: string }) => action === "read",
} as unknown as Authorizer;

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

function drafts(authorizer: Authorizer = allowAll, scoped = false) {
  const audits = createAliceAudits({ authorizer, ...(scoped ? { recordScope: WAREHOUSE_ONLY_SCOPE } : {}) });
  return createAuditProposals({ authorizer, audits });
}

async function snapshot() {
  const [audits, ofis] = await Promise.all([
    getAuditModel().find({}, { updatedAt: 1, identifications: 1, risks: 1, ofis: 1, completed: 1 }).sort({ _id: 1 }).lean(),
    getOfiModel().find({}, { updatedAt: 1, implemented: 1, activity: 1, ownerId: 1, title: 1, cost: 1 }).sort({ _id: 1 }).lean(),
  ]);
  return JSON.stringify({ audits, ofis, n: [audits.length, ofis.length] });
}

describe("ALICE audit and OFI drafts", () => {
  let server: MongoMemoryServer;
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceAuditFixture();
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

  // ── Findings on an audit ──────────────────────────────────────────────────

  it("drafts a non-conformity on an open audit", async () => {
    const r = await drafts().addFinding(priya, RK_ORG, {
      auditReference: "aud-014",
      kind: "NC",
      nonConformity: "Damaged upright in aisle 4 not reported",
      rootCause: "No racking inspection between annual surveys",
      clause: "8.1",
      dueDate: inDays(30),
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft).toMatchObject({ kind: "add_finding", module: "audits", record: { reference: "AUD-014" } });
    expect(r.draft.record!.href).toMatch(/^\/audits\/internal\?audit=/);
    expect(r.draft.fields).toMatchObject({ findingKind: "nc", clause: "8.1", dueDate: inDays(30) });
    expect(r.draft.warnings.join(" ")).toMatch(/becomes an incident/);
  });

  it("warns when an NC has no due date or clause, and needs a root cause", async () => {
    const d = drafts();
    const r = await d.addFinding(priya, RK_ORG, {
      auditReference: "AUD-013",
      kind: "nc",
      nonConformity: "Purchasing procedure not followed",
      rootCause: "Buyers unaware of the procedure",
    });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.draft.warnings.join(" ")).toMatch(/No due date.*No clause/s);
    const noCause = await d.addFinding(priya, RK_ORG, { auditReference: "AUD-013", kind: "nc", nonConformity: "Something" });
    expect(noCause).toMatchObject({ status: "invalid" });
    expect((noCause as { message: string }).message).toMatch(/rootCause/);
  });

  it("refuses a duplicate finding (completion pairs findings by title)", async () => {
    const r = await drafts().addFinding(priya, RK_ORG, {
      auditReference: "AUD-013",
      kind: "nc",
      nonConformity: "  training records incomplete for NEW starters ",
      rootCause: "x",
    });
    expect(r.status).toBe("invalid");
  });

  it("drafts risk and OFI findings with a score", async () => {
    const d = drafts();
    const risk = await d.addFinding(priya, RK_ORG, {
      auditReference: "AUD-014",
      kind: "risk",
      title: "Racking collapse",
      description: "Damaged uprights could fail under load.",
      likelihood: 2,
      consequence: 5,
    });
    expect(risk.status).toBe("ok");
    if (risk.status === "ok") expect(risk.draft.changes.find((c) => c.field === "score")?.after).toMatch(/^2×5=10/);
    const ofi = await d.addFinding(priya, RK_ORG, {
      auditReference: "AUD-014",
      kind: "ofi",
      title: "Rack protection on end frames",
      opportunityForImprovement: "Fit column guards at aisle ends.",
    });
    expect(ofi.status).toBe("ok");
  });

  it("blocks findings on a completed audit and points to the right register", async () => {
    const r = await drafts().addFinding(priya, RK_ORG, {
      auditReference: "AUD-001",
      kind: "nc",
      nonConformity: "x finding",
      rootCause: "y",
    });
    expect(r.status).toBe("blocked");
    expect((r as { message: string }).message).toMatch(/propose_report_incident/);
  });

  it("does not reveal audits outside the user's units", async () => {
    const r = await drafts(allowAll, true).addFinding(tom, RK_ORG, {
      auditReference: "AUD-013",
      kind: "ofi",
      title: "x title",
      opportunityForImprovement: "y",
    });
    expect(r.status).toBe("not_found");
  });

  // ── Close / reopen ────────────────────────────────────────────────────────

  it("closing needs a closure note; then shows Open → Closed", async () => {
    const d = drafts();
    const bare = await d.setFindingStatus(priya, RK_ORG, { auditReference: "AUD-013", findingId: "nc-13-1", status: "closed" });
    expect(bare.status).toBe("invalid");
    const r = await d.setFindingStatus(priya, RK_ORG, {
      auditReference: "AUD-013",
      findingId: "nc-13-1",
      status: "closed",
      closureNote: "Purchasing added to the programme; audit booked for next month.",
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.fields).toMatchObject({ identificationId: "nc-13-1", status: "closed" });
    expect(r.draft.changes[0]).toMatchObject({ before: "Open", after: "Closed" });
  });

  it("reopening a finding on a completed audit warns the incident stays as it is", async () => {
    const r = await drafts().setFindingStatus(priya, RK_ORG, { auditReference: "AUD-002", findingId: "nc-2-1", status: "open" });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.draft.warnings.join(" ")).toMatch(/incident/);
  });

  it("refuses a no-op and an unknown finding", async () => {
    const d = drafts();
    expect((await d.setFindingStatus(priya, RK_ORG, { auditReference: "AUD-013", findingId: "nc-13-2", status: "open" })).status).toBe("invalid");
    expect((await d.setFindingStatus(priya, RK_ORG, { auditReference: "AUD-013", findingId: "nc-99", status: "open" })).status).toBe("not_found");
  });

  // ── Schedule ──────────────────────────────────────────────────────────────

  it("drafts a quarterly audit and says it creates four", async () => {
    const r = await drafts().scheduleAudit(priya, RK_ORG, {
      title: "Warehouse H&S audit",
      focusArea: "Traffic management",
      type: "internal",
      startDate: inDays(14),
      interval: "quarterly",
      unitName: "warehouse",
      complianceBodyName: "QHSE team",
      auditorName: "Tom Reid",
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.fields).toMatchObject({
      type: "Internal",
      interval: "Quarterly",
      businessUnitId: UNIT_WAREHOUSE,
      complianceBodyId: UNIT_QHSE,
      auditorId: USER_TOM,
    });
    expect(r.draft.warnings.join(" ")).toMatch(/creates 4 audits/);
  });

  it("checks unit kinds and the user's units", async () => {
    const base = { title: "Audit x", focusArea: "Scope x", type: "Internal", startDate: inDays(5) };
    const d = drafts();
    expect((await d.scheduleAudit(priya, RK_ORG, { ...base, unitName: "Warehouse", complianceBodyName: "Production" })).status).toBe("invalid");
    expect((await d.scheduleAudit(priya, RK_ORG, { ...base, unitName: "QHSE Team", complianceBodyName: "QHSE Team" })).status).toBe("invalid");
    const scoped = await drafts(allowAll, true).scheduleAudit(tom, RK_ORG, { ...base, unitName: "Production", complianceBodyName: "QHSE Team" });
    expect(scoped.status).toBe("forbidden");
    const past = await d.scheduleAudit(priya, RK_ORG, { ...base, startDate: inDays(-3), unitName: "Warehouse", complianceBodyName: "QHSE Team" });
    expect(past.status).toBe("ok");
    if (past.status === "ok") expect(past.draft.warnings.join(" ")).toMatch(/in the past.*No auditor/s);
  });

  // ── OFIs ──────────────────────────────────────────────────────────────────

  it("drafts a standalone OFI in one of the user's units", async () => {
    const r = await drafts().raiseOfi(priya, RK_ORG, {
      title: "Solar panels on the warehouse roof",
      opportunityForImprovement: "Fit 50 kW of panels to cut grid electricity.",
      unitName: "Warehouse",
      ownerName: "Sam",
      cost: 40000,
    });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.fields).toMatchObject({ businessUnitId: UNIT_WAREHOUSE, ownerId: USER_SAM, cost: 40000 });
    expect(r.draft.fields).not.toHaveProperty("source");
    const scoped = await drafts(allowAll, true).raiseOfi(tom, RK_ORG, {
      title: "x title",
      opportunityForImprovement: "y text",
      unitName: "Production",
    });
    expect(scoped.status).toBe("forbidden");
  });

  it("keeps an audit-sourced OFI's text locked but lets owner and notes change", async () => {
    const d = drafts();
    const locked = await d.updateOfi(priya, RK_ORG, { reference: "OFI-001", title: "New title" });
    expect(locked.status).toBe("blocked");
    const owner = await d.updateOfi(priya, RK_ORG, { reference: "OFI-001", ownerName: "Sam" });
    expect(owner.status).toBe("ok");
    if (owner.status === "ok") expect(owner.draft.changes[0]).toMatchObject({ field: "ownerId", before: "Tom Reid" });
  });

  it("a first progress note moves Pending to In Progress", async () => {
    const r = await drafts().updateOfi(priya, RK_ORG, { reference: "OFI-008", progressNote: "Tablet trial agreed with the shift lead." });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.fields).toEqual({ progressNote: "Tablet trial agreed with the shift lead." });
    expect(r.draft.changes.map((c) => c.after)).toContain("In Progress");
  });

  it("refuses changes to implemented OFIs and no-op changes", async () => {
    const d = drafts();
    expect((await d.updateOfi(priya, RK_ORG, { reference: "OFI-002", ownerName: "Sam" })).status).toBe("blocked");
    expect((await d.updateOfi(priya, RK_ORG, { reference: "OFI-008", ownerName: "Tom Reid" })).status).toBe("invalid");
    expect((await d.implementOfi(priya, RK_ORG, { reference: "OFI-013" })).status).toBe("blocked");
  });

  it("implementing without a progress note warns about evidence", async () => {
    const r = await drafts().implementOfi(priya, RK_ORG, { reference: "OFI-003" });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.draft.changes[0]).toMatchObject({ before: "Pending", after: "Implemented" });
    expect(r.draft.warnings.join(" ")).toMatch(/No progress note/);
    expect(r.draft.record!.href).toMatch(/^\/ofi\?ofi=/);
  });

  it("refuses without permission", async () => {
    const d = drafts(readOnly);
    expect((await d.raiseOfi(priya, RK_ORG, { title: "x title", opportunityForImprovement: "y text", unitName: "Warehouse" })).status).toBe("forbidden");
    expect((await d.updateOfi(priya, RK_ORG, { reference: "OFI-008", progressNote: "z" })).status).toBe("forbidden");
    expect(
      (await d.scheduleAudit(priya, RK_ORG, { title: "Audit x", focusArea: "Scope", type: "Internal", startDate: inDays(4), unitName: "Warehouse", complianceBodyName: "QHSE Team" })).status
    ).toBe("forbidden");
    expect((await d.setFindingStatus(priya, RK_ORG, { auditReference: "AUD-013", findingId: "nc-13-2", status: "closed", closureNote: "done" })).status).toBe("forbidden");
  });

  // ── Through the chat executor ─────────────────────────────────────────────

  it("the draft tools are offered and return a proposal the UI must confirm", async () => {
    const names = aliceChatTools(true, true).map((t) => t.function.name);
    for (const n of ["propose_add_finding", "propose_set_finding_status", "propose_schedule_audit", "propose_raise_ofi", "propose_update_ofi", "propose_implement_ofi"]) {
      expect(names).toContain(n);
    }
    const registers = createAliceRegisters({ authorizer: allowAll });
    const result = await executeAliceTool(
      "propose_implement_ofi",
      JSON.stringify({ reference: "OFI-005" }),
      { organizationId: RK_ORG, identity: priya, context: new NoOpAiContextAdapter(), registers }
    );
    expect(result.meta).toMatchObject({ action: "register_draft", requiresUiConfirmation: true, payload: { kind: "implement_ofi", module: "ofi" } });
    const content = JSON.parse(result.content);
    expect(content.status).toBe("draft_ready");
    expect(content.note).toMatch(/Nothing has been saved/);
  });

  it("nothing was written by any draft", async () => {
    expect(await snapshot()).toBe(before);
  });
});
