import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import {
  BidReviewModel,
  ContractModel,
  TrustDocumentModel,
  TrustRequestModel,
  TrustSettingsModel,
  TrustViewModel,
  UploadModel,
  ValueModel,
  ValueShareModel,
} from "../src/modules/growth/repositories/engine.models";
import { getTenderQuestionnaireModel } from "../src/modules/tender/repositories/tender-questionnaire.model";
import { getTenderCertificateModel } from "../src/modules/tender/repositories/tender-certificate.model";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

const api = "/api/v1/growth";
const pub = "/api/v1/public/growth";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const file = (name = "doc.pdf") => ({ Name: name, Key: `${name}-key`, Bucket: `ims-v5-${ORG}` });

describe("Growth Engine", () => {
  let ctx: TestContext;
  const models = [TrustDocumentModel, TrustSettingsModel, TrustViewModel, TrustRequestModel, ContractModel, ValueModel, ValueShareModel, BidReviewModel, UploadModel];
  let n = 0;
  /** As if the file went through upload-url first. */
  const uploaded = async (bucket = `ims-v5-${ORG}`, org = ORG) => {
    const meta = { Name: "doc.pdf", Key: `k-${++n}.pdf`, Bucket: bucket };
    await UploadModel().create({ organizationId: org, bucket, key: meta.Key, name: meta.Name });
    return meta;
  };
  const addDoc = async (body: Record<string, unknown>) =>
    request(ctx.app).post(`${api}/trust/documents`).send({ fileMeta: await uploaded(), ...body });

  beforeAll(async () => {
    ctx = await createTestApp();
    await Promise.all([...models.map((m) => m().init()), getTenderQuestionnaireModel().init()]);
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    for (const m of models) await (m() as unknown as { deleteMany(q: object): Promise<unknown> }).deleteMany({});
    await getTenderQuestionnaireModel().deleteMany({});
    await getTenderCertificateModel().deleteMany({});
  });

  describe("Trust Centre", () => {
    it("checks details per type", async () => {
      expect((await addDoc({ type: "nope" })).status).toBe(400);
      const ins = await addDoc({ type: "publicLiability", validTo: inDays(200) });
      expect(ins.status).toBe(400);
      expect(ins.body.error.message).toMatch(/level of cover/);
      expect((await addDoc({ type: "iso9001", validTo: inDays(200) })).status).toBe(400);
      expect((await addDoc({ type: "healthSafetyPolicy", fileMeta: null })).status).toBe(400);
    });

    it("accepts the organisation's own uploads, in a shared bucket too, and nobody else's", async () => {
      const post = (fileMeta: object) =>
        request(ctx.app).post(`${api}/trust/documents`).send({ type: "healthSafetyPolicy", reviewedAt: inDays(-5), fileMeta });
      // One bucket for every organisation (AWS_PRIVATE_BUCKET), as in local Docker.
      expect((await post(await uploaded("ims-v5-local-demo"))).status).toBe(201);
      expect((await post(await uploaded("ims-v5-local-demo", "another-org"))).status).toBe(400);
      expect((await post(file("never-uploaded.pdf"))).body.error.message).toMatch(/wasn’t uploaded here/);
    });

    it("raises readiness and keeps the replaced document in history", async () => {
      const first = await addDoc({ type: "publicLiability", amount: 5e6, issuer: "Aviva", validTo: inDays(20) });
      expect(first.status).toBe(201);
      const second = await addDoc({ type: "publicLiability", amount: 10e6, issuer: "Aviva", validTo: inDays(300) });
      expect(second.body.data.readiness.after).toBeGreaterThanOrEqual(second.body.data.readiness.before);
      const t = (await request(ctx.app).get(`${api}/trust`)).body.data;
      expect(t.documents).toHaveLength(1);
      expect(t.documents[0]).toMatchObject({ amount: 10e6, status: "valid" });
      expect(await TrustDocumentModel().countDocuments({ organizationId: ORG })).toBe(2);
      expect(t.readiness.missing.map((m: { key: string }) => m.key)).toContain("employersLiability");
    });

    it("shows only shared, current documents on the public page, and logs views", async () => {
      await addDoc({ type: "iso9001", issuer: "BSI", validTo: inDays(400) });
      await addDoc({ type: "accounts", reviewedAt: inDays(-10) });
      await addDoc({ type: "cyberEssentials", issuer: "IASME", validTo: inDays(-5) });
      expect((await request(ctx.app).get(`${pub}/trust/acme`)).status).toBe(404);
      const s = await request(ctx.app).put(`${api}/trust/settings`).send({ enabled: true, slug: "acme" });
      expect(s.status).toBe(200);
      const page = await request(ctx.app).get(`${pub}/trust/acme?ref=buyer-1`);
      expect(page.status).toBe(200);
      expect(page.body.data.items.map((i: { type: string }) => i.type)).toEqual(["iso9001"]);
      expect(JSON.stringify(page.body.data)).not.toMatch(/Key|Bucket/);
      const act = (await request(ctx.app).get(`${api}/trust/activity`)).body.data;
      expect(act.viewers[0]).toMatchObject({ ref: "buyer-1", views: 1 });
    });

    it("previews the page for the owner without counting a view", async () => {
      await addDoc({ type: "iso9001", issuer: "BSI", validTo: inDays(400) });
      expect((await request(ctx.app).get(`${api}/trust/preview`)).status).toBe(404);
      await request(ctx.app).put(`${api}/trust/settings`).send({ enabled: true, slug: "acme" });
      const pv = await request(ctx.app).get(`${api}/trust/preview`);
      expect(pv.status).toBe(200);
      expect(pv.body.data.items.map((i: { type: string }) => i.type)).toEqual(["iso9001"]);
      expect((await request(ctx.app).get(`${api}/trust/activity`)).body.data.viewers).toEqual([]);
      // Rating: shown only when switched on and the organisation has a score (none in tests).
      expect(pv.body.data.rating).toBeNull();
    });

    it("takes buyer requests that the owner answers", async () => {
      await request(ctx.app).put(`${api}/trust/settings`).send({ enabled: true, slug: "acme" });
      const r = await request(ctx.app).post(`${pub}/trust/acme/requests`).send({ name: "Sam", email: "sam@buyer.example", types: ["publicLiability", "bogus"] });
      expect(r.status).toBe(201);
      const act = (await request(ctx.app).get(`${api}/trust/activity`)).body.data;
      expect(act.requests[0]).toMatchObject({ types: ["publicLiability"], status: "open" });
      const d = await request(ctx.app).post(`${api}/trust/requests/${act.requests[0].id}`).send({ decision: "sent" });
      expect(d.body.data.status).toBe("sent");
      expect((await request(ctx.app).post(`${api}/trust/requests/${act.requests[0].id}`).send({ decision: "sent" })).status).toBe(404);
    });
  });

  describe("Won work", () => {
    it("adds contracts, works out annual value and credits the evidence", async () => {
      const bad = await request(ctx.app).post(`${api}/contracts`).send({ buyer: "", title: "x", start: "2026-01-01", end: "2025-01-01" });
      expect(bad.status).toBe(400);
      const c = await request(ctx.app)
        .post(`${api}/contracts`)
        .send({ buyer: "Greenway Housing", title: "Planned maintenance", start: "2026-01-01", end: "2028-12-31", totalValue: "1,560,000", requires: ["iso9001", "publicLiability", "nonsense"] });
      expect(c.status).toBe(201);
      expect(c.body.data).toMatchObject({ annualValue: 520000, requires: ["iso9001", "publicLiability"], source: "manual" });
      const won = (await request(ctx.app).get(`${api}/won`)).body.data;
      expect(won.summary.wonIt[0]).toMatchObject({ key: "iso9001", totalValue: 1560000 });
      expect(won.contracts).toHaveLength(1);
      const s = await request(ctx.app).post(`${api}/contracts/suggest`).send({ text: "Must hold ISO 45001, CHAS and £10m public liability" });
      expect(s.body.data.map((x: { key: string }) => x.key).sort()).toEqual(["iso45001", "publicLiability", "ssip"]);
    });

    it("turns a won bid into a contract once", async () => {
      const q = await request(ctx.app).post("/api/v1/tender/questionnaires").send({ meta: { buyer: "Severn Trent", title: "Lifting", kind: "tender", allowEmpty: true } });
      const id = q.body.data.id;
      expect((await request(ctx.app).post(`${api}/contracts/from-tender/${id}`).send({})).status).toBe(400);
      await request(ctx.app).put(`/api/v1/tender/questionnaires/${id}`).send({ contractValue: 420000, outcome: { result: "won", date: "2026-11-30" } });
      expect((await request(ctx.app).get(`${api}/won`)).body.data.unregistered).toHaveLength(1);
      const c = await request(ctx.app).post(`${api}/contracts/from-tender/${id}`).send({ start: "2027-04-01", end: "2030-03-31" });
      expect(c.status).toBe(201);
      expect(c.body.data).toMatchObject({ source: "tender", totalValue: 420000, tenderId: id });
      expect((await request(ctx.app).post(`${api}/contracts/from-tender/${id}`).send({})).status).toBe(409);
    });
  });

  describe("Business value", () => {
    const figures = {
      years: [
        { year: "2024/25", revenue: 5_800_000, ebitda: 820_000 },
        { year: "2025/26", revenue: 6_400_000, ebitda: 960_000 },
      ],
      customers: [
        { name: "A", revenue: 1_400_000, recurring: true },
        { name: "Others", revenue: 5_000_000, aggregate: true, count: 30 },
      ],
      multiple: { low: 4.5, high: 6.5, source: "Adviser" },
      applies: [],
    };

    it("needs the adviser's range before showing an indicative value", async () => {
      const v = (await request(ctx.app).get(`${api}/value`)).body.data;
      expect(v.assessment.range.ready).toBe(false);
      expect((await request(ctx.app).put(`${api}/value/financials`).send({ ...figures, multiple: { low: 6, high: 4 } })).status).toBe(400);
      const put = await request(ctx.app).put(`${api}/value/financials`).send(figures);
      expect(put.status).toBe(200);
      const a = put.body.data.assessment;
      expect(a.range).toMatchObject({ ready: true, low: 4_320_000, high: 6_240_000 });
      expect(a.quality.growthPct).toBe(10.3);
      expect(Array.isArray(put.body.data.levers)).toBe(true);
      expect(JSON.stringify(a)).not.toMatch(/worth|valuation of/i);
      // Every lever says where to fix it.
      for (const l of put.body.data.levers) expect(l.fix?.kind).toMatch(/^(upload|figures|link)$/);
      expect(put.body.data).toMatchObject({ source: "manual", yearEndMonth: 3 });
    });

    it("keeps accounting hidden until the server is set up", async () => {
      const acc = (await request(ctx.app).get(`${api}/accounting`)).body.data;
      expect(acc).toMatchObject({ xero: { available: false, connected: false }, quickbooks: { available: false } });
      expect((await request(ctx.app).post(`${api}/accounting/xero/start`)).status).toBe(404);
      expect((await request(ctx.app).post(`${api}/accounting/sage/start`)).status).toBe(400);
    });

    it("shares a link that hides figures unless ticked, and can be withdrawn", async () => {
      await request(ctx.app).put(`${api}/value/financials`).send(figures);
      const s = await request(ctx.app).post(`${api}/value/shares`).send({ recipient: "Midlands Capital", financials: false, range: false, days: 30 });
      expect(s.status).toBe(201);
      const token = s.body.data.path.split("/").pop();
      const v = await request(ctx.app).get(`${pub}/value/${token}`);
      expect(v.status).toBe(200);
      expect(v.body.data).toMatchObject({ revenue: null, range: null, recipient: "Midlands Capital" });
      expect(JSON.stringify(v.body.data)).not.toContain("Others");
      const list = (await request(ctx.app).get(`${api}/value/shares`)).body.data;
      expect(list[0]).toMatchObject({ views: 1, active: true });
      expect(list[0].tokenHash).toBeUndefined();
      await request(ctx.app).delete(`${api}/value/shares/${list[0].id}`);
      expect((await request(ctx.app).get(`${pub}/value/${token}`)).status).toBe(404);
      expect((await request(ctx.app).get(`${pub}/value/not-a-token`)).status).toBe(404);
    });
  });

  describe("Bid review", () => {
    async function bid() {
      const q = await request(ctx.app)
        .post("/api/v1/tender/questionnaires")
        .send({
          meta: { buyer: "Severn Trent", title: "Lifting 2027", kind: "tender", due: inDays(10), allowEmpty: true },
          parsed: {
            questions: [
              { id: "q1", ref: "1.1", section: "Selection", text: "Confirm you hold ISO 9001.", type: "yesno" },
              { id: "q2", ref: "2.1", section: "Quality", text: "Describe your approach.", wordLimit: 20 },
              { id: "q3", ref: "2.2", section: "Quality", text: "Mobilisation plan." },
            ],
          },
        });
      expect(q.status).toBe(201);
      return q.body.data as { id: string; questions: Array<{ id: string }> };
    }
    const answer = (id: string, qid: string, text: string) =>
      request(ctx.app).put(`/api/v1/tender/questionnaires/${id}/questions/${qid}`).send({ answer: text });
    const act = (id: string, body: object) => request(ctx.app).post(`${api}/bids/${id}/review`).send(body);

    it("shows the bid as one document and blocks sign-off until every answer is approved", async () => {
      const b = await bid();
      await answer(b.id, b.questions[0]!.id, "Yes, we hold ISO 9001.");
      await answer(b.id, b.questions[1]!.id, "We start on [confirm date].");
      const r = (await request(ctx.app).get(`${api}/bids/${b.id}/review`)).body.data;
      expect(r.model.items.map((i: { status: string }) => i.status)).toEqual(["edited", "needs-you", "needs-you"]);
      // Typed by a person: not labelled as drafted by ALICE.
      expect(r.model.items[0].engine).toBeNull();
      expect(r.model.canSignOff).toBe(false);
      expect((await act(b.id, { action: "signoff" })).status).toBe(422);
      expect((await act(b.id, { action: "approve", ref: "2.1" })).status).toBe(422);

      const all = await act(b.id, { action: "approveAll" });
      expect(all.body.data.approved).toEqual(["1.1"]);
      await act(b.id, { action: "edit", ref: "2.1", text: "We start on 1 March." });
      await act(b.id, { action: "edit", ref: "2.2", text: "Mobilise in four weeks with a named manager." });
      await act(b.id, { action: "approveAll" });
      const signed = await act(b.id, { action: "signoff" });
      expect(signed.status).toBe(200);
      expect(signed.body.data.model.signoff).toMatchObject({ valid: true });
      expect((await request(ctx.app).post(`${api}/bids/${b.id}/export`)).body.data.markdown).toContain("Signed off by");
      const bin = (r: request.Response, cb: (e: Error | null, d: Buffer) => void) => {
        const parts: Buffer[] = [];
        r.on("data", (c: Buffer) => parts.push(c));
        r.on("end", () => cb(null, Buffer.concat(parts)));
      };
      const docx = await request(ctx.app).get(`${api}/bids/${b.id}/export/docx`).buffer(true).parse(bin as never);
      expect(docx.status).toBe(200);
      expect(docx.headers["content-type"]).toContain("wordprocessingml");
      expect(docx.headers["content-disposition"]).toMatch(/attachment; filename=".*\.docx"/);
      expect((docx.body as Buffer).subarray(0, 2).toString()).toBe("PK");
      const pdf = await request(ctx.app).get(`${api}/bids/${b.id}/export/pdf`).buffer(true).parse(bin as never);
      expect(pdf.status).toBe(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
      expect((await request(ctx.app).get(`${api}/bids/${b.id}/export/rtf`)).status).toBe(400);

      // Any edit withdraws the sign-off.
      await act(b.id, { action: "edit", ref: "2.2", text: "Mobilise in three weeks." });
      const after = (await request(ctx.app).get(`${api}/bids/${b.id}/review`)).body.data;
      expect(after.model.signoff.valid).toBe(false);
      expect((await request(ctx.app).post(`${api}/bids/${b.id}/export`)).status).toBe(422);
      expect((await request(ctx.app).get(`${api}/bids/${b.id}/export/pdf`)).status).toBe(422);
    });

    it("flags answers over the word limit and undoes an approval", async () => {
      const b = await bid();
      await answer(b.id, b.questions[1]!.id, Array.from({ length: 25 }, () => "word").join(" "));
      let r = (await request(ctx.app).get(`${api}/bids/${b.id}/review`)).body.data;
      expect(r.model.items[1]).toMatchObject({ status: "needs-you", why: "5 words over the limit" });
      await answer(b.id, b.questions[0]!.id, "Yes.");
      await act(b.id, { action: "approve", ref: "1.1" });
      await act(b.id, { action: "unapprove", ref: "1.1" });
      r = (await request(ctx.app).get(`${api}/bids/${b.id}/review`)).body.data;
      expect(r.model.items[0].status).not.toBe("approved");
      await act(b.id, { action: "approve", ref: "1.1" });
      r = (await request(ctx.app).get(`${api}/bids/${b.id}/review`)).body.data;
      expect(r.model.items[0].status).toBe("approved");
      const copy = (await request(ctx.app).get(`${api}/bids/${b.id}/portal-copy`)).body.data;
      expect(copy[0]).toMatchObject({ ref: "1.1", text: "Yes.", words: 1 });
      const list = (await request(ctx.app).get(`${api}/bids`)).body.data;
      expect(list[0]).toMatchObject({ id: b.id, progress: { approved: 1, total: 3 } });
    });
  });

  it("reports what is switched on, and hides inbound email when it is off", async () => {
    const s = await request(ctx.app).get(`${api}/setup`);
    expect(s.status).toBe(200);
    expect(s.body.data.features).toMatchObject({ files: expect.any(Boolean), inbound: false, xero: false, quickbooks: false, alerts: true });
    expect(s.body.data.items.map((i: { key: string }) => i.key)).toEqual(["files", "proofLinks", "email", "feed", "inbound", "xero", "quickbooks"]);
    expect((await request(ctx.app).get(`${api}/inbox`)).body.data).toMatchObject({ enabled: false, address: null });
    expect((await request(ctx.app).post(`${pub}/inbound/whatever`)).status).toBe(403);
  });

  it("summarises the sidebar", async () => {
    await addDoc({ type: "publicLiability", amount: 10e6, issuer: "Aviva", validTo: inDays(30) });
    const n = (await request(ctx.app).get(`${api}/nav`)).body.data;
    expect(n.trust.attention).toBe(1);
    expect(n.trust.score).toBeGreaterThan(0);
  });
});
