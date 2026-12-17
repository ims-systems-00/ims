/**
 * ALICE × Audits & OFI orchestration: clear asks run the right audit tool
 * first, audit words route to the audit modules, cited audits and OFIs are
 * remembered for follow-ups, and the organisation block carries an audit
 * snapshot (scoped). Facts come from helpers/alice-audit-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { resolveRegisterForcedTool, standardNamed } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { AUDIT_RULES, recentRegisterRecordsBlock } from "../src/modules/ai/services/ai-chat.service";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  seedAliceAuditFixture,
  USER_PRIYA,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;

const forced = (q: string) => {
  const f = resolveRegisterForcedTool(q);
  return f ? { name: f.name, ...(f.args as Record<string, unknown>) } : null;
};

describe("forced audit tools for clear asks", () => {
  it.each([
    ["Are we ready for our ISO 9001 certification audit?", { name: "analytics_audits", view: "certification_readiness", standard: "ISO 9001" }],
    ["What would the auditor find at our iso45001 surveillance visit?", { name: "analytics_audits", view: "certification_readiness", standard: "ISO 45001" }],
    ["How prepared are we for stage 2?", { name: "analytics_audits", view: "certification_readiness" }],
    ["What keeps coming up in our audits?", { name: "analytics_audits", view: "finding_trends" }],
    ["Any recurring findings?", { name: "analytics_audits", view: "finding_trends" }],
    ["How quickly do we close NCs?", { name: "analytics_audits", view: "corrective_action_performance" }],
    ["Which units have never been audited?", { name: "analytics_audits", view: "programme_coverage" }],
    ["What's the auditor workload looking like?", { name: "analytics_audits", view: "auditor_load" }],
    ["Which OFIs are stuck?", { name: "analytics_audits", view: "ofi_pipeline" }],
    ["Which non-conformities are overdue?", { name: "query_findings", kind: "nc", status: ["overdue"] }],
    ["Show me open NCs", { name: "query_findings", kind: "nc", status: ["open", "overdue"] }],
    ["Which audits are overdue?", { name: "query_audits", status: ["Overdue"] }],
    ["What audits are coming up?", { name: "query_audits", status: ["Upcoming"] }],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("leaves named records, plain risk asks and document asks to the model or the register views", () => {
    expect(forced("What are the open NCs on AUD-013?")).toBeNull();
    expect(forced("Show the risk matrix")).toMatchObject({ name: "analytics_registers", view: "risk_matrix" });
    expect(forced("Are we ready for the audit?")).toMatchObject({ name: "analytics_registers", view: "audit_readiness" });
    expect(forced("Which incidents keep happening?")).toMatchObject({ view: "repeat_incidents" });
    expect(forced("What does our audit procedure say about overdue findings?")).toBeNull();
    expect(forced("What gaps do we have in ISO 27001 controls?")).toBeNull();
  });

  it("names standards the way the tools expect", () => {
    expect(standardNamed("iso9001 audit")).toBe("ISO 9001");
    expect(standardNamed("ISO/IEC 27001:2022")).toBe("ISO 27001");
    expect(standardNamed("our 14001 cert")).toBe("ISO 14001");
    expect(standardNamed("the audit")).toBeNull();
  });
});

describe("audit words route to the audit modules", () => {
  it.each([
    ["Which NCs are still open?", "audits"],
    ["How are our corrective actions going?", "audits"],
    ["When is the surveillance visit?", "audits"],
    ["Is UKAS involved in our certification?", "audits"],
    ["Any new opportunities for improvement?", "ofi"],
    ["Show the improvement pipeline", "ofi"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });
});

describe("follow-ups and prompt rules", () => {
  it("remembers audits and OFIs cited earlier", () => {
    const block = recentRegisterRecordsBlock([
      { role: "assistant", citations: [{ module: "audits", id: "a", reference: "AUD-013", title: "Audit programme audit", href: "/audits/internal?audit=a" }] },
      { role: "assistant", citations: [{ module: "ofi", id: "o", reference: "OFI-010", title: "Supplier scorecards", href: "/ofi?ofi=o" }] },
      { role: "assistant", citations: [{ module: "documents", id: "d", reference: "DOC-1", title: "Manual", href: "/documents" }] },
    ]);
    expect(block).toContain("OFI-010 Supplier scorecards");
    expect(block).toContain("AUD-013 Audit programme audit");
    expect(block).toContain("get_audit / get_ofi");
    expect(block).not.toContain("DOC-1");
    expect(block.indexOf("OFI-010")).toBeLessThan(block.indexOf("AUD-013"));
  });

  it("states the no-score rule and the draft tools", () => {
    expect(AUDIT_RULES).toMatch(/NEVER give a readiness score/);
    for (const t of ["propose_add_finding", "propose_set_finding_status", "propose_schedule_audit", "propose_raise_ofi", "propose_update_ofi", "propose_implement_ofi"]) {
      expect(AUDIT_RULES).toContain(t);
    }
  });
});

describe("with the fixture", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceAuditFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the audit snapshot", async () => {
    const block = await buildOrgContextBlock({
      organizationId: RK_ORG,
      identity: priya,
      knowledge: null,
      registers: createAliceRegisters({ authorizer: allowAll }),
    });
    expect(block).toMatch(/Audits and improvements \(visible to this user\): 2 overdue audits, \d+ due in the next 90 days; 8 open NCs \(4 overdue\); 10 open OFIs \(2 with no progress in 90 days\)/);
  });

  it("the snapshot is limited to the user's units", async () => {
    const block = await buildOrgContextBlock({
      organizationId: RK_ORG,
      identity: tom,
      knowledge: null,
      registers: createAliceRegisters({ authorizer: allowAll, recordScope: WAREHOUSE_ONLY_SCOPE }),
    });
    const m = /(\d+) open NCs/.exec(block);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeLessThan(8);
  });

  it("the old OFI proposal tool is hidden and asks for the unit through the new draft", async () => {
    const names = aliceChatTools(true, true).map((t) => t.function.name);
    expect(names).not.toContain("propose_create_ofi");
    expect(names).toContain("propose_raise_ofi");
    const r = await executeAliceTool("propose_create_ofi", JSON.stringify({ title: "Solar panels on the roof" }), {
      organizationId: RK_ORG,
      identity: priya,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: allowAll }),
    });
    const content = JSON.parse(r.content);
    expect(content).toMatchObject({ tool: "propose_raise_ofi", status: "clarify" });
    expect(content.message).toMatch(/which functional unit/i);
  });
});
