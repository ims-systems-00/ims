import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { createTenderFilesAdapter } from "../src/modules/tender/adapters";
import { parseUpload, writeXlsx } from "../src/modules/tender/lib/office-io";
import {
  submissionCertificates,
  submissionPackage,
} from "../src/modules/tender/lib/tender-rules";
import { getTenderQuestionnaireModel } from "../src/modules/tender/repositories/tender-questionnaire.model";
import { createTenderQuestionnaireRepository } from "../src/modules/tender/repositories/tender-questionnaire.repository";
import { createTenderUploadRepository } from "../src/modules/tender/repositories/tender-upload.repository";
import type {
  TenderQuestionnaire,
  TenderRulesModel,
} from "../src/modules/tender/types";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

const OTHER = "000000000000000000000099";
const api = "/api/v1/tender";

describe("Tender foundations for Growth", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
    await getTenderQuestionnaireModel().init();
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    await getTenderQuestionnaireModel().deleteMany({});
  });

  async function newBid(meta: Record<string, unknown> = {}) {
    const res = await request(ctx.app)
      .post(`${api}/questionnaires`)
      .send({ meta: { buyer: "B", title: "T", kind: "tender", allowEmpty: true, ...meta } });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  it("stores and clears outcome and contract value without changing status", async () => {
    const id = await newBid();
    const url = `${api}/questionnaires/${id}`;
    const outcome = { result: "won", date: "2026-11-30", reason: "Price" };
    expect(
      (await request(ctx.app).put(url).send({ contractValue: 1_800_000, outcome })).status
    ).toBe(200);
    let q = (await request(ctx.app).get(url)).body.data;
    expect(q).toMatchObject({ contractValue: 1_800_000, outcome, status: "new" });
    await request(ctx.app).put(url).send({ title: "T2" });
    q = (await request(ctx.app).get(url)).body.data;
    expect(q.outcome).toEqual(outcome);
    await request(ctx.app).put(url).send({ outcome: null });
    q = (await request(ctx.app).get(url)).body.data;
    expect(q.outcome).toBeNull();
  });

  it("rejects bad outcomes", async () => {
    const url = `${api}/questionnaires/${await newBid()}`;
    for (const outcome of [
      { result: "maybe", date: "2026-11-30" },
      { result: "won", date: "2026-02-31" },
      { result: "won" },
    ]) {
      expect((await request(ctx.app).put(url).send({ outcome })).status).toBe(400);
    }
  });

  it("ignores a notice id sent by a client", async () => {
    const id = await newBid({ sourceNoticeId: "n1" });
    await request(ctx.app).put(`${api}/questionnaires/${id}`).send({ sourceNoticeId: "n1" });
    const q = await createTenderQuestionnaireRepository().findByEntityId(ORG, id);
    expect(q?.sourceNoticeId).toBeUndefined();
  });

  it("allows one bid per notice per organisation, and many without a notice", async () => {
    const repo = createTenderQuestionnaireRepository();
    const base = (await repo.findByEntityId(ORG, await newBid()))!;
    await newBid();
    await repo.upsert(ORG, { ...base, rev: undefined, id: "a", sourceNoticeId: "n1" });
    await repo.upsert(OTHER, { ...base, rev: undefined, id: "b", sourceNoticeId: "n1" });
    await expect(
      repo.upsert(ORG, { ...base, rev: undefined, id: "c", sourceNoticeId: "n1" })
    ).rejects.toThrow(/duplicate key/i);
  });

  it("round-trips insurance and accreditation fields", async () => {
    const body = { name: "EL", kind: "insurance", coverType: "Employers' liability", coverAmount: 10_000_000, currency: "GBP" };
    const made = await request(ctx.app).post(`${api}/library/certificates`).send(body);
    expect(made.status).toBe(201);
    const list = (await request(ctx.app).get(`${api}/library/certificates`)).body.data;
    expect(list.find((c: { id: string }) => c.id === made.body.data.id)).toMatchObject(body);
    expect(
      (await request(ctx.app).post(`${api}/library/certificates`).send({ ...body, coverAmount: -1 })).status
    ).toBe(400);
  });

  it("returns parsed questions where the import dialog reads them", async () => {
    const xlsx = writeXlsx([["Ref", "Question"], ["1", "Do you hold ISO 9001?"], ["2", "Describe your safety policy."]], "Q");
    const res = await request(ctx.app)
      .post(`${api}/parse`)
      .send({ name: "q.xlsx", data: Buffer.from(xlsx).toString("base64") });
    expect(res.status).toBe(200);
    expect(res.body.data.parsed.questions).toHaveLength(2);
  });

  it("refuses unreadable files with a clear message", async () => {
    const send = (name: string, text: string) =>
      request(ctx.app).post(`${api}/parse`).send({ name, data: Buffer.from(text).toString("base64") });
    for (const [name, text] of [
      ["a.pdf", "%PDF-1.7"], ["a.txt", "%PDF-1.7"], ["a.xls", "x"], ["a.doc", "x"], ["a.docx", "not a zip"],
    ] as const) {
      expect((await send(name, text)).status, name).toBe(400);
    }
    expect((await request(ctx.app).post(`${api}/parse`).send({ name: "a.txt" })).status).toBe(400);
  });

  it("does not send when a selected certificate cannot be read", async () => {
    const id = await newBid({ submissionEmail: "buyer@example.com" });
    const cert = await request(ctx.app)
      .post(`${api}/library/certificates`)
      .send({ name: "Broken", fileId: "not-metadata" });
    const res = await request(ctx.app)
      .post(`${api}/questionnaires/${id}/submit`)
      .send({ force: true, certificateIds: [cert.body.data.id] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/Broken/);
    const q = (await request(ctx.app).get(`${api}/questionnaires/${id}`)).body.data;
    expect(q.status).not.toBe("submitted");
  });

  it("limits unzipped size", () => {
    const data = deflateRawSync(Buffer.alloc(101 * 1024 * 1024));
    const name = Buffer.from("xl/workbook.xml");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + name.length + data.length, 16);
    const zip = Buffer.concat([local, name, data, central, name, end]);
    expect(zip.length).toBeLessThan(1024 * 1024);
    expect(() => parseUpload("x.xlsx", zip)).toThrow(/larger than|too large/i);
  });

  it("reads a text PDF and refuses one without text", async () => {
    const make = async (lines: string[]) => {
      const pdf = await PDFDocument.create();
      const page = pdf.addPage();
      lines.forEach((l, i) => page.drawText(l, { x: 20, y: 700 - i * 40, size: 12 }));
      return Buffer.from(await pdf.save()).toString("base64");
    };
    const send = async (data: string) =>
      request(ctx.app).post(`${api}/parse`).send({ name: "q.pdf", data });
    const ok = await send(await make(["1. Do you hold ISO 9001 certification?", "2. Describe your approach to site safety?"]));
    expect(ok.status).toBe(200);
    expect(ok.body.data.parsed.questions).toHaveLength(2);
    const scan = await send(await make([]));
    expect(scan.status).toBe(400);
    expect(JSON.stringify(scan.body)).toMatch(/scan/);
  });

  it("does not resolve another organisation's upload", async () => {
    const uploads = createTenderUploadRepository();
    await uploads.record(OTHER, { Name: "x.txt", Key: "k1", Bucket: `ims-v5-${OTHER}` });
    expect(await uploads.find(ORG, "k1")).toBeNull();
    const res = await request(ctx.app).post(`${api}/parse`).send({ name: "x.txt", storageKey: "k1" });
    expect(res.status).toBe(404);
  });
});

describe("Tender file reads", () => {
  const adapter = (readObject: () => Promise<Buffer>) =>
    createTenderFilesAdapter({
      createUploadUrl: async () => "",
      createViewUrl: async () => "https://files.example/x",
      deleteObject: async () => undefined,
      readObject,
    });

  it("refuses another organisation's bucket", async () => {
    const read = vi.fn(async () => Buffer.from("x"));
    await expect(
      adapter(read).downloadBytes!(ORG, { Name: "x", Key: "k", Bucket: `ims-v5-${OTHER}` })
    ).rejects.toThrow(/does not belong/);
    expect(read).not.toHaveBeenCalled();
  });

  it("falls back to a signed URL when direct reads are unavailable (S3)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("file"));
    try {
      const bytes = await adapter(async () => {
        throw new Error("local only");
      }).downloadBytes!(ORG, { Name: "x", Key: "k", Bucket: `ims-v5-${ORG}` });
      expect(bytes.toString()).toBe("file");
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("Submission attachments", () => {
  const M = {
    org: "Us",
    library: {
      certificates: [
        { id: "c1", name: "ISO 9001", fileId: "f1" },
        { id: "c2", name: "Private", fileId: "f2" },
        { id: "c3", name: "No file" },
      ],
    },
  } as unknown as TenderRulesModel;
  const Q = (kind: string) =>
    ({
      kind, title: "T", reference: "", owner: "", submissionEmail: "a@b.co", requirements: [],
      questions: [{ sources: [{ kind: "certificate", id: "c1" }, { kind: "certificate", id: "c3" }] }],
    }) as unknown as TenderQuestionnaire;
  const ids = (kind: string, pick?: string[]) =>
    submissionCertificates(M, Q(kind), pick).map((c) => c.id);

  it("sends only cited certificates for a questionnaire", () => {
    expect(ids("questionnaire")).toEqual(["c1"]);
    const pk = submissionPackage(M, Q("questionnaire"));
    expect(pk.attachments).toEqual(["questionnaire.xlsx", "ISO 9001"]);
    expect(pk.body).not.toMatch(/Private|pricing/i);
  });
  it("keeps the tender default and honours an explicit choice", () => {
    expect(ids("tender")).toEqual(["c1", "c2"]);
    expect(ids("tender", [])).toEqual([]);
    expect(ids("questionnaire", ["c2"])).toEqual(["c2"]);
    expect(() => ids("tender", ["c3"])).toThrow(/no stored file/);
  });
});
