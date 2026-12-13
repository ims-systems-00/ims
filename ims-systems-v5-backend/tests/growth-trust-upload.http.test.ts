/**
 * Trust Centre upload, end to end, with the same storage as local Docker:
 * local files and one bucket shared by every organisation (AWS_PRIVATE_BUCKET).
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { TrustDocumentModel, UploadModel } from "../src/modules/growth/repositories/engine.models";

const ROOT = ".local-files-growth-test";
const api = "/api/v1/growth";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from("%PDF-1.4\n% public liability certificate\n%%EOF\n");
const pathOf = (url: string) => {
  const u = new URL(url, "http://x");
  return `${u.pathname}${u.search}`;
};

describe("Trust Centre upload with a shared local bucket", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp({
      FILES_ENABLED: "true",
      FILES_PROVIDER: "local",
      FILES_LOCAL_ROOT: ROOT,
      FILES_LOCAL_SIGNING_SECRET: "test-local-signing-secret",
      AWS_PRIVATE_BUCKET: "ims-v5-local-demo",
    });
    await Promise.all([TrustDocumentModel().init(), UploadModel().init()]);
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
    await rm(path.resolve(ROOT), { recursive: true, force: true });
  });

  it("uploads, saves and opens the document", async () => {
    const prep = await request(ctx.app)
      .post(`${api}/trust/upload-url`)
      .send({ fileName: "Aviva PL certificate.pdf", contentType: "application/pdf", fileSize: PDF.length });
    expect(prep.status).toBe(200);
    const { url, fileMeta, suggestion } = prep.body.data;
    expect(fileMeta.Bucket).toBe("ims-v5-local-demo");
    expect(suggestion.key).toBe("publicLiability");

    const put = await request(ctx.app).put(pathOf(url)).set("Content-Type", "application/pdf").send(PDF);
    expect(put.status).toBeLessThan(300);

    const saved = await request(ctx.app)
      .post(`${api}/trust/documents`)
      .send({ type: "publicLiability", issuer: "Aviva", amount: 10_000_000, validTo: inDays(300), fileMeta });
    expect(saved.status).toBe(201);
    expect(saved.body.data.document).toMatchObject({ status: "valid", fileName: "Aviva PL certificate.pdf" });

    const open = await request(ctx.app).get(`${api}/trust/documents/${saved.body.data.document.id}/file`);
    expect(open.status).toBe(200);
    const got = await request(ctx.app)
      .get(pathOf(open.body.data.url))
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on("data", (c: Buffer) => parts.push(c));
        res.on("end", () => cb(null, Buffer.concat(parts)));
      });
    expect(got.status).toBe(200);
    expect(Buffer.compare(got.body as Buffer, PDF)).toBe(0);
  });

  it("rejects files over 25 MB before anything is uploaded", async () => {
    const r = await request(ctx.app).post(`${api}/trust/upload-url`).send({ fileName: "big.pdf", fileSize: 26 * 1024 * 1024 });
    expect(r.status).toBe(400);
  });
});
