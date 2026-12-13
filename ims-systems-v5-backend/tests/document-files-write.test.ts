import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalObjectStorageAdapter } from "../src/modules/files/local-object-storage";
import { createDocumentFilesAdapter } from "../src/modules/document-management/adapters";

describe("Document files adapter writes stored files server-side", () => {
  let root = "";
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("saves a signed copy even when the upload URL host is unreachable", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "ims-files-write-"));
    // As in Docker: signed URLs name the browser-facing host, which the API
    // container cannot connect to.
    const storage = createLocalObjectStorageAdapter({
      rootDir: root,
      objectEndpointUrl: "http://127.0.0.1:9/api/v1/files/local/object",
      signingSecret: "test-secret",
    });
    const files = createDocumentFilesAdapter(storage);
    const body = Buffer.from("%PDF-1.7 signed copy");

    const meta = await files.writeStoredFile({
      fileName: "Policy-signed.pdf",
      bucket: "ims-v5-local-test",
      contentType: "application/pdf",
      body,
    });

    expect(meta.Name).toBe("Policy-signed.pdf");
    expect(meta.Key).toMatch(/\.pdf$/);
    expect(Buffer.compare(await files.readStoredFile(meta), body)).toBe(0);
  });
});
