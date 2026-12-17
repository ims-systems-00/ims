/**
 * ALICE × Suppliers, Phase 2: drafts. Nothing here writes.
 *
 * Each draft is checked the way the real save would be (the suppliers create
 * permission, delete for Remove, the ASL's own schemas and rules) and says
 * what the save will do (required documents, status by the rules, who is
 * affected). Decisions pinned here: no evaluation scores, no sending, no
 * approval by hand, no invented expiry dates. Expected values come from
 * helpers/alice-supplier-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { categoryOf, docTypeOf } from "../src/modules/ai/registers/supplier-proposals";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { REGISTER_TOOL_NAMES } from "../src/modules/ai/tools/register-tools";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { startOfToday, toIsoDate } from "../src/modules/supplier/lib/asl-rules";
import { getAslSettingsModel } from "../src/modules/supplier/repositories/asl-settings.model";
import { getAslSupplierModel } from "../src/modules/supplier/repositories/asl-supplier.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  ASL_ID,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceSupplierFixture,
  supplierAuthorizer,
  SUPPLIER_REF,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-supplier-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
type Payload = Record<string, any>;
const DAY = 86_400_000;
const inDays = (n: number) => toIsoDate(new Date(startOfToday().getTime() + n * DAY));

const DRAFT_TOOLS = [
  "propose_create_supplier",
  "propose_update_supplier",
  "propose_supplier_document",
  "propose_supplier_status",
  "propose_asl_settings",
  "propose_supplier_evaluation",
  "propose_supplier_chase",
];

describe("ALICE supplier drafts", () => {
  let server: MongoMemoryServer;
  const registers = createAliceRegisters({ authorizer: supplierAuthorizer });
  const ctx = (identity: SecurityIdentity, r = registers) => ({
    organizationId: identity.organizationId!,
    identity,
    context: new NoOpAiContextAdapter(),
    registers: r,
  });
  /** The tool result: status + message, or the draft (meta.payload) for ok. */
  async function draft(name: string, args: Record<string, unknown>, identity = as(USER_PRIYA), r = registers): Promise<Payload> {
    const res = await executeAliceTool(name, JSON.stringify(args), ctx(identity, r));
    const content = JSON.parse(res.content);
    const meta = res.meta as Payload | undefined;
    return { ...content, status: meta?.status ?? content.status, draft: meta?.payload, _raw: res.content, _meta: meta };
  }
  const changes = (p: Payload) =>
    Object.fromEntries((p.draft.changes as Payload[]).map((c) => [c.field, c.before ? `${c.before} → ${c.after}` : c.after]));
  const warns = (p: Payload) => (p.draft.warnings as string[]).join(" | ");

  const snapshot = async () =>
    JSON.stringify(
      await Promise.all([
        getAslSupplierModel().find({}).sort({ _id: 1 }).lean(),
        getAslSettingsModel().find({}).sort({ _id: 1 }).lean(),
        getIncidentModel().countDocuments({}),
        getTaskModel().countDocuments({}),
      ])
    );
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_suppliers_proposals");
    await mongoose.connect(server.getUri());
    await seedAliceSupplierFixture();
    before = await snapshot();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("wiring", () => {
    it("offers the draft tools with the register tools only", () => {
      const offered = aliceChatTools(true, true).map((t) => t.function.name);
      const without = aliceChatTools(true, false).map((t) => t.function.name);
      for (const n of DRAFT_TOOLS) {
        expect(REGISTER_TOOL_NAMES.has(n)).toBe(true);
        expect(offered).toContain(n);
        expect(without).not.toContain(n);
      }
    });

    it("maps the user's words to the hub's fixed categories and document types", () => {
      expect(categoryOf("scaffolding contractor")).toBe("Contractor on site");
      expect(categoryOf("calibration lab")).toBe("Calibration / test");
      expect(categoryOf("payroll software")).toBe("IT / data processor");
      expect(categoryOf("bananas")).toBeNull();
      expect(docTypeOf("public liability insurance")).toBe("Insurance (PL/EL)");
      expect(docTypeOf("CHAS")).toBe("SSIP (CHAS/SafeContractor)");
      expect(docTypeOf("DPA")).toBe("Data processing agreement");
      expect(docTypeOf("ISO 9001 certificate")).toBe("ISO certificate");
      expect(docTypeOf("CSCS card")).toBe("Competence / trade card");
      expect(docTypeOf("passport")).toBeNull();
    });
  });

  describe("permissions", () => {
    it("refuses Tom (no supplier access) and read-only Sam on every draft", async () => {
      for (const who of [USER_TOM, USER_SAM]) {
        const p = await draft("propose_supplier_status", { supplier: "Brightwater", action: "suspend" }, as(who));
        expect(p.status).toBe("forbidden");
        expect(p.draft).toBeUndefined();
      }
      const sam = await draft("propose_create_supplier", { name: "X Ltd", category: "packaging" }, as(USER_SAM));
      expect(sam.message).toMatch(/view the supplier list but not change it/);
    });

    it("needs the delete permission to remove, as the hub's button does", async () => {
      const noDelete = { allow: async ({ action }: { action: string }) => action !== "delete" } as unknown as Authorizer;
      const r = createAliceRegisters({ authorizer: noDelete });
      expect((await draft("propose_supplier_status", { supplier: "Brightwater", action: "remove" }, as(USER_PRIYA), r)).status).toBe("forbidden");
      expect((await draft("propose_supplier_status", { supplier: "Brightwater", action: "suspend" }, as(USER_PRIYA), r)).status).toBe("ok");
    });

    it("never finds another organisation's supplier", async () => {
      const p = await draft("propose_supplier_status", { supplier: "Brightline Cloud Hosting", action: "suspend" });
      expect(p.status).toBe("not_found");
      const ola = await draft("propose_update_supplier", { supplier: "SUP-010", contact: "Someone" }, as(USER_OTHER_ORG, RK_OTHER_ORG));
      expect(ola.draft.record.id).not.toBe(ASL_ID(10));
    });
  });

  describe("propose_create_supplier", () => {
    it("drafts a Prospective supplier with its required documents, asking for nothing it can default", async () => {
      const p = await draft("propose_create_supplier", {
        name: "Hillside Electrical",
        category: "electrical contractor on site",
        email: "jobs@hillside.example",
      });
      expect(p.status).toBe("ok");
      expect(p.draft).toMatchObject({ kind: "create_supplier", module: "suppliers", fields: { name: "Hillside Electrical", cat: "Contractor on site", crit: "Standard" } });
      expect(warns(p)).toMatch(/added as Prospective/);
      expect(warns(p)).toMatch(/RAMS/);
      expect(warns(p)).toMatch(/Criticality not given, so Standard is used/);
      expect(warns(p)).toMatch(/8\.4\.3/);
      expect(p._raw).toContain("draft_ready");
    });

    it("asks for the category, offers the list for unclear words, and blocks a duplicate", async () => {
      expect((await draft("propose_create_supplier", { name: "Hillside Electrical" })).message).toMatch(/Ask the user for: what they supply/);
      expect((await draft("propose_create_supplier", { name: "Hillside", category: "bananas" })).status).toBe("clarify");
      const dup = await draft("propose_create_supplier", { name: "northgate scaffolding", category: "contractor" });
      expect(dup.status).toBe("blocked");
      expect(dup.message).toContain(SUPPLIER_REF.northgate);
      const removed = await draft("propose_create_supplier", { name: "Old Mill Timber", category: "raw materials" });
      expect(warns(removed)).toMatch(/removed supplier with this name exists.*reinstate/i);
    });
  });

  describe("propose_update_supplier", () => {
    it("shows what a criticality change does to required documents and status", async () => {
      const p = await draft("propose_update_supplier", { supplier: "Kestrel", criticality: "Critical" });
      expect(changes(p)).toEqual({ crit: "High → Critical" });
      expect(warns(p)).toMatch(/Now also required: ISO certificate or SSIP/);
      expect(warns(p)).toMatch(/Saving moves Kestrel Fasteners from Approved to Conditional/);
      expect(warns(p)).toMatch(/Critical is 6 months/);
      expect(p.draft.record.href).toMatch(/\/suppliers\?supplier=/);
    });

    it("records requirements (8.4.3), merges standards, and refuses no-ops", async () => {
      const reqs = await draft("propose_update_supplier", { supplier: SUPPLIER_REF.sentinel, requirements: "Site induction; permit to work." });
      expect(changes(reqs)).toEqual({ reqs: "Site induction; permit to work." });
      expect(warns(reqs)).toMatch(/Requirements recorded\/communicated/);
      const stds = await draft("propose_update_supplier", { supplier: "Castle Steel", addStandards: ["ISO 14001"] });
      expect(changes(stds)).toEqual({ stds: "ISO 9001 → ISO 9001, ISO 14001" });
      expect((await draft("propose_update_supplier", { supplier: "Castle Steel", criticality: "Critical" })).status).toBe("invalid");
    });

    it("never changes status or approval here", async () => {
      const p = await draft("propose_update_supplier", { supplier: "Fastline", status: "Approved" });
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/never approves a supplier by hand/);
      expect((await draft("propose_update_supplier", { supplier: "Fastline", approvedBy: "Priya Shah" })).status).toBe("invalid");
    });

    it("asks which supplier when the name is ambiguous", async () => {
      const p = await draft("propose_update_supplier", { supplier: "Cal", contact: "x" });
      expect(p.status).toBe("clarify");
    });
  });

  describe("propose_supplier_document", () => {
    it("asks for the expiry date rather than inventing one", async () => {
      const p = await draft("propose_supplier_document", { supplier: "Fastline", type: "insurance" });
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/Ask the user for: the expiry date on the Insurance \(PL\/EL\)/);
    });

    it("replaces a document, says the file must be attached, and shows the status the rules give", async () => {
      const p = await draft("propose_supplier_document", { supplier: "Fastline", type: "goods in transit insurance", expires: inDays(300), ref: "GIT-FL-10" });
      expect(p.draft).toMatchObject({ kind: "supplier_document", fields: { type: "Insurance (PL/EL)", exp: inDays(300), ref: "GIT-FL-10", replacesDocId: "doc-13-1" } });
      expect(changes(p).exp).toBe(`(no expiry date) → ${inDays(300)}`);
      expect(warns(p)).toMatch(/Attach the document in the form/);
      expect(warns(p)).toMatch(/from Conditional to Approved/);
      expect(p.draft.record.href).toMatch(/tab=documents/);
    });

    it("says what still keeps a supplier Conditional", async () => {
      const p = await draft("propose_supplier_document", { supplier: "PayrollPro", type: "DPA", expires: inDays(365) });
      expect(warns(p)).toMatch(/stays Conditional: Cyber Essentials expired/);
    });

    it("warns about past dates, no expiry and documents that aren't required; links UKAS to the lab rule", async () => {
      expect(warns(await draft("propose_supplier_document", { supplier: "Castle Steel", type: "insurance", expires: inDays(-3) }))).toMatch(/in the past/);
      expect(warns(await draft("propose_supplier_document", { supplier: "Castle Steel", type: "T&Cs", noExpiry: true }))).toMatch(/treats the document as not on file/);
      expect(warns(await draft("propose_supplier_document", { supplier: "Castle Steel", type: "RAMS", expires: inDays(200) }))).toMatch(/not one of the documents/);
      expect(warns(await draft("propose_supplier_document", { supplier: "Metrology North", type: "UKAS", expires: inDays(200) }))).toMatch(/counts as an approved calibration lab/);
    });

    it("offers the type list for unknown words and blocks Removed suppliers", async () => {
      expect((await draft("propose_supplier_document", { supplier: "Castle Steel", type: "passport", expires: inDays(10) })).status).toBe("clarify");
      expect((await draft("propose_supplier_document", { supplier: "Old Mill", type: "insurance", expires: inDays(100) })).status).toBe("blocked");
    });
  });

  describe("propose_supplier_status", () => {
    it("suspends with the app's consequences", async () => {
      const p = await draft("propose_supplier_status", { supplier: "Brightwater", action: "suspend", reason: "INC-301" });
      expect(p.draft).toMatchObject({ kind: "supplier_status", fields: { action: "suspend", status: "Suspended" }, reason: "INC-301" });
      expect(changes(p)).toEqual({ status: "Conditional → Suspended" });
      expect(warns(p)).toMatch(/good evaluation does not lift it/);
      expect((await draft("propose_supplier_status", { supplier: "Harbour", action: "suspend" })).status).toBe("invalid");
    });

    it("removes, naming incidents still open", async () => {
      const p = await draft("propose_supplier_status", { supplier: "Brightwater", action: "remove" });
      expect(warns(p)).toMatch(/still open \(INC-301, INC-303\)|still open \(INC-303, INC-301\)/);
      expect((await draft("propose_supplier_status", { supplier: "Old Mill", action: "remove" })).status).toBe("invalid");
    });

    it("reinstates to Conditional (rules decide) or Prospective when never approved", async () => {
      const harbour = await draft("propose_supplier_status", { supplier: "Harbour", action: "reinstate" });
      expect(harbour.draft.fields).toEqual({ action: "reinstate", status: "Conditional" });
      expect(warns(harbour)).toMatch(/stays Conditional until an evaluation scores 3 or more/);
      const oldMill = await draft("propose_supplier_status", { supplier: "Old Mill", action: "reinstate" });
      expect(oldMill.draft.fields.status).toBe("Prospective");
      expect(warns(oldMill)).toMatch(/daily chase starts emailing/);
      expect((await draft("propose_supplier_status", { supplier: "Castle Steel", action: "reinstate" })).status).toBe("invalid");
    });
  });

  describe("propose_asl_settings", () => {
    it("shows how many suppliers a change affects", async () => {
      const lead = await draft("propose_asl_settings", { leadDays: 100 });
      expect(changes(lead)).toEqual({ lead: "30 → 100" });
      expect(warns(lead)).toMatch(/every supplier in the organisation/);
      expect(warns(lead)).toMatch(/expiring go from 1 to 4/);
      const interval = await draft("propose_asl_settings", { intervalMonths: { High: 6 } });
      expect(changes(interval)).toEqual({ "interval.High": "12 → 6" });
      expect(warns(interval)).toMatch(/1 supplier\(s\) get a new next-evaluation date, 1 of them overdue at once/);
      expect(warns(interval)).toMatch(/7 supplier\(s\) have a date on the record/);
    });

    it("checks criteria weights like the app, keeps existing keys, and refuses no-ops", async () => {
      const bad = await draft("propose_asl_settings", { criteria: [{ name: "Quality", weight: 50 }, { name: "Delivery", weight: 40 }] });
      expect(bad.status).toBe("invalid");
      expect(bad.message).toMatch(/total 90%/);
      const two = await draft("propose_asl_settings", {
        criteria: [{ name: "Quality of supply (conformance, NCRs)", weight: 60 }, { name: "Delivery", weight: 40 }],
      });
      expect(two.draft.fields.criteria).toEqual([{ k: "quality", n: "Quality of supply (conformance, NCRs)", w: 60 }, { k: "delivery", n: "Delivery", w: 40 }]);
      expect(warns(two)).toMatch(/Fewer than 3 criteria/);
      expect((await draft("propose_asl_settings", { leadDays: 30 })).status).toBe("invalid");
    });
  });

  describe("propose_supplier_evaluation", () => {
    it("opens the form with the evidence, never scores", async () => {
      const p = await draft("propose_supplier_evaluation", { supplier: "Brightwater" });
      const note = p.draft.fields.note as string;
      expect(Object.keys(p.draft.fields)).toEqual(["note"]);
      expect(note).toMatch(/Last evaluation .*: 2\.6 out of 5/);
      expect(note).toContain("INC-301");
      expect(note).toMatch(/Insurance \(PL\/EL\) expired/);
      expect(warns(p)).toMatch(/Score every criterion yourself/);
      expect(warns(p)).toMatch(/below 2 suspends/);
      expect(p.draft.labels.quality).toBe("Quality of supply (conformance, NCRs) (35%)");
    });

    it("refuses scores outright", async () => {
      const p = await draft("propose_supplier_evaluation", { supplier: "Brightwater", scores: { quality: 2 } });
      expect(p.status).toBe("invalid");
      expect(p.message).toMatch(/does not suggest evaluation scores/);
    });

    it("explains Prospective and Suspended outcomes and incidents the user can't see", async () => {
      expect(warns(await draft("propose_supplier_evaluation", { supplier: "Apex" }))).toMatch(/approves it/);
      expect(warns(await draft("propose_supplier_evaluation", { supplier: "Harbour" }))).toMatch(/does not lift the suspension/);
      const dana = await draft("propose_supplier_evaluation", { supplier: "Brightwater" }, as(USER_DANA));
      expect(warns(dana)).toMatch(/cannot see incidents/);
      expect(dana.draft.fields.note).not.toContain("INC-301");
      expect(dana.draft.fields.note).not.toContain("INC-303");
      expect((await draft("propose_supplier_evaluation", { supplier: "Old Mill" })).status).toBe("blocked");
    });
  });

  describe("propose_supplier_chase", () => {
    it("selects everyone with expired documents and leaves out suppliers with no email", async () => {
      const p = await draft("propose_supplier_chase", { filter: "expired" });
      expect(p.draft.kind).toBe("supplier_chase");
      expect([...p.draft.fields.ids].sort()).toEqual([ASL_ID(11), ASL_ID(14)].sort());
      expect(warns(p)).toMatch(/No email on record.*Metrology North/);
      expect(warns(p)).toMatch(/ALICE does not send it/);
    });

    it("narrows by document type and shows what each email lists", async () => {
      const p = await draft("propose_supplier_chase", { filter: "expired", docType: "insurance" });
      expect(p.draft.fields.ids).toEqual([ASL_ID(11)]);
      expect(p.draft.changes[0].label).toBe("Brightwater Plating Ltd (Notification)");
      expect(p.draft.changes[0].after).toMatch(/Insurance \(PL\/EL\).*expired/);
    });

    it("takes named suppliers, says when nothing is outstanding, and blocks when no one can be emailed", async () => {
      const named = await draft("propose_supplier_chase", { suppliers: ["Northgate", "Castle Steel"] });
      expect(named.draft.fields.ids).toEqual([ASL_ID(12), ASL_ID(10)]);
      expect(warns(named)).toMatch(/Castle Steel Stockholders has nothing outstanding/);
      expect((await draft("propose_supplier_chase", { suppliers: ["Precision Cal"] })).status).toBe("blocked");
      expect((await draft("propose_supplier_chase", { filter: "expired", docType: "RAMS" })).status).toBe("zero_results");
    });
  });

  it("wrote nothing", async () => {
    expect(await snapshot()).toBe(before);
  });
});
