import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { DEV_STUB_IDENTITY } from "../src/security";

const ROOT = ".local-files-content-test";
const BUCKET = "ims-test-content";

// 1000 distinct bytes so ranges are easy to check.
const FILE_BYTES = Buffer.from(
  Array.from({ length: 1000 }, (_, i) => i % 251)
);

describe("Document content streaming (same-origin bytes)", () => {
  let ctx: TestContext | undefined;
  let repoId = "";
  let nodeId = "";

  beforeAll(async () => {
    ctx = await createTestApp({
      FILES_ENABLED: "true",
      FILES_PROVIDER: "local",
      FILES_LOCAL_ROOT: ROOT,
      FILES_LOCAL_SIGNING_SECRET: "test-local-signing-secret",
      AWS_PRIVATE_BUCKET: BUCKET,
    });
    await mkdir(path.resolve(ROOT, BUCKET), { recursive: true });
    await writeFile(path.resolve(ROOT, BUCKET, "uuid-report.pdf"), FILE_BYTES);

    const repo = await request(ctx.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Streamed",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    repoId = repo.body.data.id;
    const files = await request(ctx.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({
        data: [
          {
            storageInfo: {
              Name: "Board report.pdf",
              Key: "uuid-report.pdf",
              key: "uuid-report.pdf",
              Bucket: BUCKET,
            },
            purpose: "Document",
          },
        ],
      });
    nodeId = files.body.data.created[0].id;
  }, 60_000);

  afterAll(async () => {
    if (ctx) await ctx.cleanup();
    await rm(path.resolve(ROOT), { recursive: true, force: true });
  });

  const contentUrl = () =>
    `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/content`;

  it("streams the whole file with safe, cacheable headers", async () => {
    const res = await request(ctx!.app)
      .get(contentUrl())
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(res.body as Buffer, FILE_BYTES)).toBe(0);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-length"]).toBe("1000");
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["etag"]).toMatch(/^"(sha256|key)-/);
    expect(res.headers["cache-control"]).toBe("private, no-cache");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("sandbox");
    expect(res.headers["content-disposition"]).toBe(
      `inline; filename="Board report.pdf"; filename*=UTF-8''Board%20report.pdf`
    );
  });

  it("serves byte ranges with 206 and rejects unsatisfiable ones", async () => {
    const partial = await request(ctx!.app)
      .get(contentUrl())
      .set("Range", "bytes=100-199")
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(206);
    expect(partial.headers["content-range"]).toBe("bytes 100-199/1000");
    expect(partial.headers["content-length"]).toBe("100");
    expect(Buffer.compare(partial.body as Buffer, FILE_BYTES.subarray(100, 200))).toBe(0);

    const suffix = await request(ctx!.app)
      .get(contentUrl())
      .set("Range", "bytes=-10")
      .expect(206);
    expect(suffix.headers["content-range"]).toBe("bytes 990-999/1000");

    const tooFar = await request(ctx!.app)
      .get(contentUrl())
      .set("Range", "bytes=5000-")
      .expect(416);
    expect(tooFar.headers["content-range"]).toBe("bytes */1000");
  });

  it("revalidates with ETag (304) and downloads as an attachment", async () => {
    const first = await request(ctx!.app).get(contentUrl()).expect(200);
    await request(ctx!.app)
      .get(contentUrl())
      .set("If-None-Match", first.headers["etag"])
      .expect(304);

    const download = await request(ctx!.app)
      .get(`${contentUrl()}?disposition=attachment`)
      .expect(200);
    expect(download.headers["content-disposition"]).toMatch(/^attachment;/);
  });

  it("returns 404 for unknown nodes and missing stored files", async () => {
    await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${"0".repeat(24)}/content`)
      .expect(404);

    const files = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({
        data: [
          {
            storageInfo: {
              Name: "Gone.pdf",
              Key: "uuid-gone.pdf",
              key: "uuid-gone.pdf",
              Bucket: BUCKET,
            },
            purpose: "Document",
          },
        ],
      });
    const goneId = files.body.data.created[0].id;
    await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${goneId}/content`)
      .expect(404);
  });
});
