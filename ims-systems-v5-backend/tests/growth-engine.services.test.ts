/**
 * Growth Engine background and connected features, with fake ports:
 * reminders and tasks, emailed tender packs, Xero/QuickBooks import,
 * Word/PDF export and the setup checklist.
 */
import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import {
  AccountingModel,
  AlertModel,
  InboxModel,
  TrustDocumentModel,
  TrustRequestModel,
  TrustSettingsModel,
  UploadModel,
  ValueModel,
} from "../src/modules/growth/repositories/engine.models";
import { createEngineContext, type GrowthEngineDeps, type GrowthMember } from "../src/modules/growth/services/engine-context";
import { createGrowthAlerts } from "../src/modules/growth/services/growth-alerts";
import { createGrowthEngineService } from "../src/modules/growth/services/growth-engine.service";
import { createInbox, parseAddress } from "../src/modules/growth/services/inbox";
import { createAccountingService, financialYears, readQboPnl, readXeroPnl } from "../src/modules/growth/services/accounting";
import { createSetupStatus } from "../src/modules/growth/services/setup";
import { renderBidDocx, renderBidPdf, type ExportInput } from "../src/modules/growth/services/bid-export";
import type { SecurityIdentity } from "../src/security";

const ORG = "org-growth-svc";
const DAY = 86_400_000;
const NOW = new Date("2026-06-15T09:00:00Z");
const inDays = (n: number) => new Date(+NOW + n * DAY).toISOString().slice(0, 10);
const me = { subjectId: "u-admin", organizationId: ORG, email: "admin@acme.example" } as SecurityIdentity;
const members: GrowthMember[] = [
  { userId: "u-admin", name: "Ada", email: "admin@acme.example", role: "Super Admin" },
  { userId: "u-hos", name: "Hal", email: "hos@acme.example", role: "Head of Service" },
  { userId: "u-basic", name: "Bo", email: "bo@acme.example", role: "Basic User" },
];

function setup(over: Partial<GrowthEngineDeps> = {}) {
  const sent = { notes: [] as Array<{ title: string; userIds: string[]; link: string }>, emails: [] as Array<{ to: string[]; subject: string; text: string }> };
  const tasks = new Map<string, { title: string; status: string; assignees: string[]; dueDate: Date }>();
  const bids: Array<Record<string, unknown>> = [];
  const imported: Array<Record<string, unknown>> = [];
  const deps: GrowthEngineDeps = {
    authorizer: { allow: async () => true } as never,
    tender: {
      list: async () => bids as never,
      get: async () => {
        throw new Error("unused");
      },
      setAnswer: async () => undefined,
      approve: async () => undefined,
      library: async () => ({ certificates: [], policies: [], answers: [] }) as never,
      organisations: async () => [ORG],
      importPack: async (identity, input) => {
        imported.push({ by: identity.subjectId, ...input });
        return { id: "bid-mail-1", questions: input.base64 ? 4 : 0 };
      },
    },
    orgName: async () => "Acme Lifting & Co",
    proofSecret: "test-secret-that-is-long-enough-1234567890",
    alerts: {
      members: async () => members,
      notify: async (i) => void sent.notes.push(i),
      email: async (i) => (sent.emails.push(i), true),
      createTask: async (t) => {
        const id = `t${tasks.size + 1}`;
        tasks.set(id, { title: t.title, status: "Pending", assignees: t.assignees, dueDate: t.dueDate });
        return { id };
      },
      completeTask: async (_o, id) => void (tasks.get(id)!.status = "Complete"),
    },
    setup: { appUrl: "https://app.example", inboundDomain: "bids.example.com", xero: null, quickbooks: null },
    now: () => NOW,
    ...over,
  };
  const ctx = createEngineContext(deps);
  const alerts = createGrowthAlerts(ctx);
  return { deps, ctx, alerts, sent, tasks, bids, imported };
}

describe("Growth Engine services", () => {
  let app: TestContext;
  const models = [AlertModel, InboxModel, AccountingModel, TrustDocumentModel, TrustRequestModel, TrustSettingsModel, ValueModel, UploadModel];
  beforeAll(async () => {
    app = await createTestApp();
    await Promise.all(models.map((m) => m().init()));
  }, 60_000);
  afterAll(async () => {
    await app?.cleanup();
  });
  beforeEach(async () => {
    for (const m of models) await (m() as unknown as { deleteMany(q: object): Promise<unknown> }).deleteMany({});
  });

  const doc = (o: Record<string, unknown>) =>
    TrustDocumentModel().create({ organizationId: ORG, uploadedAt: NOW.toISOString(), uploadedBy: "Ada", archived: false, ...o });

  describe("sidebar counts", () => {
    it("splits bids by how soon they are due, and trust gaps by how late", async () => {
      const s = setup();
      const bid = (id: string, kind: string, due: string | null, status = "draft") =>
        ({ id, kind, buyer: "B", title: id, due, status, outcome: null, questions: [] });
      s.bids.push(
        bid("late", "tender", inDays(-1)),
        bid("today", "tender", inDays(0)),
        bid("soon", "tender", inDays(5)),
        bid("later", "tender", inDays(30)),
        bid("sent", "tender", inDays(1), "submitted"),
        bid("q-soon", "questionnaire", inDays(3)),
        bid("q-undated", "questionnaire", null)
      );
      const nav = await createGrowthEngineService(s.ctx, s.alerts).navSummary(me);
      expect(nav.tenders).toMatchObject({ open: 4, dueNow: 2, dueSoon: 1 });
      expect(nav.questionnaires).toEqual({ waiting: 2, dueNow: 0, dueSoon: 1 });
      // Nothing uploaded: core documents are missing, none late or expiring.
      expect(nav.trust).toMatchObject({ late: 0, soon: 0 });
      expect(nav.trust.missingCore).toBeGreaterThan(0);
      expect(nav.won).toMatchObject({ count: 0, renewingSoon: 0 });
    });
  });

  describe("reminders and tasks", () => {
    it("reminds once per stage, makes one task, and closes it when the renewal is uploaded", async () => {
      const s = setup();
      const old = await doc({ id: "d1", type: "publicLiability", issuer: "Aviva", amount: 5e6, validTo: inDays(25) });
      await doc({ id: "d2", type: "iso9001", issuer: "BSI", validTo: inDays(300) });

      expect(await s.alerts.checkDocuments(NOW)).toBe(1);
      expect(await s.alerts.checkDocuments(NOW)).toBe(0); // claimed: no repeat
      expect(s.sent.notes).toHaveLength(1);
      expect(s.sent.notes[0]).toMatchObject({ userIds: ["u-admin", "u-hos"], link: "/growth/trust?upload=publicLiability" });
      expect(s.sent.notes[0]!.title).toMatch(/expires in 25 days/);
      expect(s.sent.emails[0]!.to).toEqual(["admin@acme.example", "hos@acme.example"]);
      expect(s.sent.emails[0]!.text).toContain("https://app.example/growth/trust?upload=publicLiability");
      expect([...s.tasks.values()]).toEqual([expect.objectContaining({ title: "Renew Public liability insurance", status: "Pending" })]);

      // The 60-day stage is skipped (already past it); 7 days later the next stage fires, no second task.
      const later = new Date(+NOW + 20 * DAY);
      expect(await s.alerts.checkDocuments(later)).toBe(1);
      expect(s.tasks.size).toBe(1);

      // Uploading the renewal through the service closes the task.
      const engine = createGrowthEngineService(s.ctx, s.alerts);
      await UploadModel().create({ organizationId: ORG, bucket: "b", key: "k", name: "pl.pdf" });
      await engine.createDocument(me, {
        type: "publicLiability",
        issuer: "Aviva",
        amount: 10e6,
        validTo: inDays(390),
        fileMeta: { Name: "pl.pdf", Key: "k", Bucket: "b" },
      } as never);
      expect([...s.tasks.values()][0]!.status).toBe("Complete");
      expect(old.id).toBe("d1");
    });

    it("tells people about expired documents and does nothing without alerts set up", async () => {
      await doc({ id: "d3", type: "cyberEssentials", issuer: "IASME", validTo: inDays(-2) });
      const off = setup({ alerts: undefined });
      expect(await off.alerts.checkDocuments(NOW)).toBe(1); // claimed, nothing to send through
      const s = setup();
      await AlertModel().deleteMany({});
      await s.alerts.checkDocuments(NOW);
      expect(s.sent.notes[0]!.title).toMatch(/has expired/);
    });

    it("makes a task for a bid due within 3 days and closes it once every answer is approved", async () => {
      const s = setup();
      const bid = {
        id: "b1",
        kind: "tender",
        buyer: "Severn Trent",
        title: "Lifting 2027",
        due: inDays(2),
        status: "draft",
        outcome: null,
        questions: [{ status: "approved" }, { status: "drafted" }],
      };
      s.bids.push(bid, { ...bid, id: "b2", due: inDays(20) });
      expect(await s.alerts.checkBids(NOW)).toBe(1);
      expect(await s.alerts.checkBids(NOW)).toBe(0);
      const [t] = [...s.tasks.values()];
      expect(t).toMatchObject({ title: "Finish the Severn Trent bid", status: "Pending" });
      expect(s.sent.notes.at(-1)).toMatchObject({ link: "/growth/review/b1" });
      bid.questions[1]!.status = "approved";
      await s.alerts.checkBids(NOW);
      expect(t!.status).toBe("Complete");
    });

    it("acts as nobody when the organisation has no admin", async () => {
      const s = setup({ alerts: { ...setup().deps.alerts!, members: async () => [members[2]!] } });
      s.bids.push({ id: "b9", kind: "tender", buyer: "X", due: inDays(1), status: "draft", questions: [] });
      expect(await s.ctx.actAs(ORG)).toBeNull();
      expect(await s.alerts.checkBids(NOW)).toBe(0);
      // Still told: everyone, when there are no leads.
      expect((await s.ctx.managers(ORG)).map((m) => m.userId)).toEqual(["u-basic"]);
    });

    it("turns a buyer's request into a task that closes when the owner answers", async () => {
      const s = setup();
      const engine = createGrowthEngineService(s.ctx, s.alerts);
      await TrustSettingsModel().create({ organizationId: ORG, slug: "acme", enabled: true });
      await engine.requestCopies("acme", { name: "Sam", email: "sam@buyer.example", company: "Buyer Ltd", types: ["publicLiability"], message: "" });
      const req = (await TrustRequestModel().findOne({ organizationId: ORG }).lean()) as { id: string; taskId: string | null };
      expect(req.taskId).toBe("t1");
      expect(s.sent.notes[0]).toMatchObject({ title: "Buyer Ltd asked for copies of your documents", link: "/growth/trust?tab=public" });
      await engine.decideRequest(me, req.id, "sent");
      expect(s.tasks.get("t1")!.status).toBe("Complete");
    });
  });

  describe("tender packs by email", () => {
    const form = (to: string, file?: { name: string; body: string }) => {
      const f = new FormData();
      f.set("from", "Jo Buyer <jo@severntrent.co.uk>");
      f.set("to", to);
      f.set("envelope", JSON.stringify({ to: [to], from: "jo@severntrent.co.uk" }));
      f.set("subject", "Fwd: ITT Lifting Services 2027");
      f.set("text", "Please see the attached.");
      if (file) {
        f.set("attachment-info", JSON.stringify({ attachment1: { filename: file.name } }));
        f.set("attachment1", new File([file.body], file.name));
      }
      return f;
    };

    it("gives each organisation an address and turns a forwarded pack into a bid", async () => {
      const s = setup();
      const inbox = createInbox(s.ctx, s.alerts);
      const a = await inbox.address(me);
      expect(a.address).toMatch(/^acme-lifting-and-co-[0-9a-f]{6}@bids\.example\.com$/);
      expect((await inbox.address(me)).address).toBe(a.address);

      const token = inbox.webhookPath()!.split("/").pop()!;
      expect(() => inbox.authorize("wrong")).toThrow();
      const r = await inbox.receive(token, form(`Bids <${a.address}>`, { name: "questions.csv", body: "Q1,Describe your approach" }));
      expect(r).toEqual({ accepted: 1 });
      expect(s.imported[0]).toMatchObject({
        by: "u-admin",
        fileName: "questions.csv",
        meta: { buyer: "Jo Buyer", title: "ITT Lifting Services 2027", buyerContact: "jo@severntrent.co.uk", source: "email" },
      });
      expect(Buffer.from(String(s.imported[0]!.base64), "base64").toString()).toContain("Describe your approach");
      expect(s.sent.notes[0]).toMatchObject({ title: "Tender pack received: Jo Buyer", link: "/growth/tenders?id=bid-mail-1" });
      expect((await inbox.address(me)).received).toBe(1);
    });

    it("uses the message text when there is no readable attachment, and ignores other addresses", async () => {
      const s = setup();
      const inbox = createInbox(s.ctx, s.alerts);
      const { address } = await inbox.address(me);
      const token = inbox.webhookPath()!.split("/").pop()!;
      expect(await inbox.receive(token, form("someone@elsewhere.com"))).toEqual({ accepted: 0 });
      await inbox.receive(token, form(address!, { name: "logo.png", body: "x" }));
      expect(s.imported[0]).toMatchObject({ fileName: null, base64: null, text: "Please see the attached." });
    });

    it("is off without a domain", async () => {
      const s = setup({ setup: { appUrl: "https://app.example", inboundDomain: "", xero: null, quickbooks: null } });
      const inbox = createInbox(s.ctx, s.alerts);
      expect(await inbox.address(me)).toEqual({ enabled: false, address: null });
      expect(inbox.webhookPath()).toBeNull();
    });

    it("reads display names", () => {
      expect(parseAddress('"Jo Buyer" <Jo@X.com>')).toEqual({ name: "Jo Buyer", email: "jo@x.com" });
      expect(parseAddress("jo@x.com")).toEqual({ name: "", email: "jo@x.com" });
    });
  });

  describe("accounting", () => {
    const xeroReport = (revenue: number) => ({
      Reports: [
        {
          Rows: [
            { RowType: "Header" },
            { RowType: "Section", Title: "Income", Rows: [{ RowType: "Row", Cells: [{ Value: "Sales" }, { Value: String(revenue) }] }, { RowType: "SummaryRow", Cells: [{ Value: "Total Income" }, { Value: String(revenue) }] }] },
            {
              RowType: "Section",
              Title: "Less Operating Expenses",
              Rows: [
                { RowType: "Row", Cells: [{ Value: "Wages" }, { Value: "400000" }] },
                { RowType: "Row", Cells: [{ Value: "Depreciation" }, { Value: "50000" }] },
                { RowType: "Row", Cells: [{ Value: "Interest Expense" }, { Value: "10000" }] },
              ],
            },
            { RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: [{ Value: "Net Profit" }, { Value: String(revenue - 460000) }] }] },
          ],
        },
      ],
    });

    it("reads revenue and EBITDA from Xero and QuickBooks reports", () => {
      expect(readXeroPnl(xeroReport(1_000_000))).toEqual({ revenue: 1_000_000, ebitda: 600_000 });
      const qbo = {
        Rows: {
          Row: [
            { group: "Income", Summary: { ColData: [{ value: "Total Income" }, { value: "800000.00" }] } },
            { group: "Expenses", Rows: { Row: [{ type: "Data", ColData: [{ value: "Depreciation" }, { value: "20000" }] }] }, Summary: { ColData: [{}, { value: "500000" }] } },
            { group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "300000" }] } },
          ],
        },
      };
      expect(readQboPnl(qbo)).toEqual({ revenue: 800_000, ebitda: 320_000 });
    });

    it("lists complete financial years", () => {
      expect(financialYears(3, 2, NOW)).toEqual([
        { year: "2024/25", from: "2024-04-01", to: "2025-03-31" },
        { year: "2025/26", from: "2025-04-01", to: "2026-03-31" },
      ]);
      expect(financialYears(12, 1, NOW)).toEqual([{ year: "2025", from: "2025-01-01", to: "2025-12-31" }]);
    });

    it("connects Xero, imports figures for the owner to check, and keeps tokens encrypted", async () => {
      const calls: string[] = [];
      const fetch = vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        calls.push(u);
        const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
        if (u.includes("/connect/token")) return json({ access_token: "acc-1", refresh_token: "ref-1", expires_in: 1800 });
        if (u.endsWith("/connections")) return json([{ tenantId: "ten-1", tenantName: "Acme Ltd", tenantType: "ORGANISATION" }]);
        if (u.includes("ProfitAndLoss")) return json(xeroReport(u.includes("2024-04-01") ? 5_000_000 : 6_000_000));
        return new Response("nope", { status: 404 });
      });
      const s = setup({
        fetch: fetch as never,
        setup: { appUrl: "https://app.example", inboundDomain: "", xero: { clientId: "cid", clientSecret: "sec", scopes: "accounting.reports.read" }, quickbooks: null },
      });
      const acc = createAccountingService(s.ctx);
      expect((await acc.status(me)).xero).toMatchObject({ available: true, connected: false });
      expect((await acc.status(me)).quickbooks.available).toBe(false);

      const { url } = await acc.start(me, "xero");
      const q = new URL(url).searchParams;
      expect(q.get("redirect_uri")).toBe("https://app.example/growth/value/connect/xero");
      expect(q.get("scope")).toContain("offline_access accounting.reports.read");
      const state = q.get("state")!;

      await expect(acc.callback(me, "xero", { code: "c", state: state.replace(/.$/, "x") })).rejects.toThrow(/not valid/);
      await expect(acc.callback({ ...me, organizationId: "other" } as SecurityIdentity, "xero", { code: "c", state })).rejects.toThrow(/another organisation/);
      const st = await acc.callback(me, "xero", { code: "c", state });
      expect(st.xero).toMatchObject({ connected: true, name: "Acme Ltd" });
      const row = (await AccountingModel().findOne({ organizationId: ORG }).lean()) as { tokens: string };
      expect(row.tokens).not.toContain("acc-1");

      const out = await acc.importFigures(me, "xero", { yearEndMonth: 3, years: 2 });
      expect(out.years).toEqual([
        { year: "2024/25", revenue: 5_000_000, ebitda: 4_600_000 },
        { year: "2025/26", revenue: 6_000_000, ebitda: 5_600_000 },
      ]);
      expect(calls.filter((c) => c.includes("ProfitAndLoss"))).toHaveLength(2);

      // Saving the imported figures unchanged marks them as from Xero (verified).
      const engine = createGrowthEngineService(s.ctx, s.alerts);
      const saved = await engine.updateFinancials(me, {
        years: out.years,
        customers: [{ name: "A", revenue: 6_000_000, recurring: true }],
        multiple: { low: 4, high: 6, source: "Adviser" },
        applies: [],
        yearEndMonth: 3,
      } as never);
      expect(saved).toMatchObject({ source: "xero" });
      const edited = await engine.updateFinancials(me, {
        years: [out.years[0], { ...out.years[1], revenue: 7_000_000 }],
        customers: [{ name: "A", revenue: 6_000_000, recurring: true }],
        multiple: { low: 4, high: 6, source: "Adviser" },
        applies: [],
      } as never);
      expect(edited).toMatchObject({ source: "manual" });

      await acc.disconnect(me, "xero");
      expect((await acc.status(me)).xero.connected).toBe(false);
    });

    it("is hidden without the app keys or the server secret", async () => {
      const s = setup({ proofSecret: "", setup: { appUrl: "https://app.example", inboundDomain: "", xero: { clientId: "a", clientSecret: "b", scopes: "" }, quickbooks: null } });
      const acc = createAccountingService(s.ctx);
      expect((await acc.status(me)).xero.available).toBe(false);
      await expect(acc.start(me, "xero")).rejects.toThrow(/not set up/);
    });
  });

  describe("setup checklist", () => {
    it("shows what is on, with the webhook for admins", async () => {
      const s = setup();
      const inbox = createInbox(s.ctx, s.alerts);
      const status = await createSetupStatus(s.ctx, inbox, createAccountingService(s.ctx))(me);
      expect(status.features).toMatchObject({ files: false, proofLinks: true, email: true, alerts: true, inbound: true, xero: false });
      const inbound = status.items.find((i) => i.key === "inbound")!;
      expect(inbound.webhookUrl).toMatch(/^https:\/\/app\.example\/api\/v1\/public\/growth\/inbound\/[\w-]{32}$/);
      expect(status.items.find((i) => i.key === "xero")!.detail).toContain("https://app.example/growth/value/connect/xero");
    });
  });

  describe("Word and PDF", () => {
    const input: ExportInput = {
      supplier: "Acme <Lifting> & Co",
      model: {
        title: "Lifting 2027",
        buyer: "Severn Trent",
        deadline: "2026-07-01",
        contentHash: "abc123",
        signoff: { valid: true, by: "Ada", at: "2026-06-14T10:00:00Z" },
        sections: [
          {
            title: "Quality",
            items: [
              { ref: "2.1", question: "Describe your approach → “quality”", status: "approved", text: "We plan ≥ 4 weeks ahead [1].\n\nSecond paragraph." },
              { ref: "2.2", question: "Pricing", status: "n/a", why: "In the pricing schedule" },
            ],
          },
        ],
      } as never,
      appendix: [{ key: 1, label: "ISO 9001", status: "valid", verified: "Verified", proof: "https://x/p", answers: ["2.1"] }],
    };

    it("writes a valid .docx package", () => {
      const buf = renderBidDocx(input);
      const names: string[] = [];
      let xml = "";
      // Walk the central directory.
      const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      let p = buf.readUInt32LE(eocd + 16);
      for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
        const nameLen = buf.readUInt16LE(p + 28);
        const name = buf.subarray(p + 46, p + 46 + nameLen).toString();
        names.push(name);
        const local = buf.readUInt32LE(p + 42);
        const size = buf.readUInt32LE(p + 20);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.readUInt16LE(p + 10) === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
        if (name === "word/document.xml") xml = data.toString();
        p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
      }
      expect(names).toEqual(["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/styles.xml", "word/document.xml"]);
      expect(xml).toContain("Acme &lt;Lifting&gt; &amp; Co");
      expect(xml).toContain("We plan ≥ 4 weeks ahead [1].");
      expect(xml).toContain("In the pricing schedule");
      expect(xml).toContain("Signed off by Ada on 2026-06-14");
    });

    it("writes a PDF that survives characters outside the standard fonts", async () => {
      const buf = await renderBidPdf(input);
      expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(buf.length).toBeGreaterThan(1000);
    });
  });
});
