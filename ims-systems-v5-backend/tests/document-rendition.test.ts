import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { DEV_STUB_IDENTITY } from "../src/security";
import type { Authorizer } from "../src/security";
import { createDocumentManagementService } from "../src/modules/document-management/services/document-management.service";
import { createInMemoryDocumentAuditStore } from "../src/modules/document-management/repositories/document-audit.repository";
import {
  ConversionError,
  conversionKey,
  convertToPdf,
  pdfCopyName,
  renditionKindFor,
} from "../src/modules/document-management/lib/onlyoffice-convert";
import { verifyOnlyOfficeToken } from "../src/modules/document-management/lib/onlyoffice";
import { toClientPayload } from "../src/modules/document-management/lib/client-payload";
import type { DocumentRepositoryStore } from "../src/modules/document-management/repositories/document-repository.repository";
import type { DocumentTreeStore } from "../src/modules/document-management/repositories/document-tree.repository";
import type { DocumentSignatureStore } from "../src/modules/document-management/repositories/document-signature.repository";
import type { DocumentFilesPort } from "../src/modules/document-management/ports";
import type {
  DocumentFileMeta,
  DocumentRendition,
  DocumentSignature,
  DocumentTreeNode,
} from "../src/modules/document-management/types";

const ORG = DEV_STUB_IDENTITY.organizationId!;
const USER = DEV_STUB_IDENTITY.subjectId;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function pdfWithPages(count: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < count; i += 1) pdf.addPage([595, 842]);
  return Buffer.from(await pdf.save());
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("OnlyOffice PDF conversion", () => {
  it("classifies files and names copies", () => {
    expect(renditionKindFor("Policy.PDF")).toBe("pdf");
    expect(renditionKindFor("Policy.docx")).toBe("convert");
    expect(renditionKindFor("Deck.pptx")).toBe("convert");
    expect(renditionKindFor("Sheet.xlsx")).toBe("convert");
    expect(renditionKindFor("photo.png")).toBe("none");
    expect(pdfCopyName("Policy v2.docx")).toBe("Policy v2.pdf");
    expect(conversionKey("a/b:c ✓".repeat(40))).toMatch(/^[0-9a-zA-Z.=_-]{1,128}$/);
  });

  it("polls until the conversion ends, signs the request and downloads the PDF", async () => {
    const pdf = await pdfWithPages(2);
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/ConvertService.ashx")) {
        bodies.push(JSON.parse(String(init?.body)));
        return bodies.length < 3
          ? jsonResponse({ endConvert: false, percent: 40 })
          : jsonResponse({ endConvert: true, fileUrl: "http://oo/cache/out.pdf" });
      }
      return new Response(new Uint8Array(pdf));
    });

    const out = await convertToPdf(
      {
        serverUrl: "http://oo/",
        jwtSecret: "secret",
        sourceUrl: "http://files/policy.docx",
        fileName: "Policy.docx",
        key: "node-1-abc-1",
      },
      { fetch: fetchMock as typeof fetch, sleep: async () => undefined }
    );

    expect(Buffer.compare(out, pdf)).toBe(0);
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toMatchObject({
      async: true,
      filetype: "docx",
      outputtype: "pdf",
      key: "node-1-abc-1",
      url: "http://files/policy.docx",
    });
    const claims = await verifyOnlyOfficeToken("secret", String(bodies[0].token));
    expect(claims.url).toBe("http://files/policy.docx");
  });

  it("maps Document Server errors and says whether a retry can help", async () => {
    const reply = (error: number) =>
      convertToPdf(
        {
          serverUrl: "http://oo",
          jwtSecret: "s",
          sourceUrl: "u",
          fileName: "a.docx",
          key: "k",
        },
        { fetch: (async () => jsonResponse({ error })) as typeof fetch }
      );
    await expect(reply(-5)).rejects.toMatchObject({
      message: "The file is password protected",
      retryable: false,
    });
    await expect(reply(-4)).rejects.toMatchObject({ retryable: true });
    await expect(
      convertToPdf(
        { serverUrl: "http://oo", jwtSecret: "s", sourceUrl: "u", fileName: "a.png", key: "k" },
        { fetch: vi.fn() as unknown as typeof fetch }
      )
    ).rejects.toBeInstanceOf(ConversionError);
  });
});

function buildService(options: {
  original: Buffer;
  convert: (input: { sourceUrl: string; fileName: string; key: string }) => Promise<Buffer>;
}) {
  const nodes = new Map<string, DocumentTreeNode>();
  const stored = new Map<string, Buffer>();
  stored.set("uuid-policy.docx", options.original);
  let seq = 0;

  const trees = {
    async findById(_org: string, id: string) {
      return nodes.get(id) ?? null;
    },
    async findActiveByName() {
      return null;
    },
    async createDocument(_org: string, input: Record<string, unknown>) {
      seq += 1;
      const node = {
        id: `node-${seq}`,
        organizationId: ORG,
        repositoryId: input.repositoryId,
        reference: `DOC-${seq}`,
        name: input.name,
        type: "document",
        status: input.status,
        parentNodeId: null,
        documentData: { ...(input.documentData as object), rendition: null },
        folderData: null,
        createdBy: USER,
        createdOn: new Date(),
        updatedBy: null,
        updatedOn: null,
        deletedAt: null,
        deletedBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as DocumentTreeNode;
      nodes.set(node.id, node);
      return node;
    },
    async setRendition(_org: string, id: string, rendition: DocumentRendition) {
      const node = nodes.get(id);
      if (!node?.documentData) return null;
      if (node.documentData.storageInfo.Key !== rendition.sourceFileKey) return null;
      node.documentData = { ...node.documentData, rendition };
      return node;
    },
    async updateOne(_org: string, id: string, set: Record<string, unknown>) {
      const node = nodes.get(id);
      if (!node?.documentData) return null;
      if (set["documentData.checksum"]) {
        node.documentData.checksum = set["documentData.checksum"] as string;
      }
      return node;
    },
    async updateDocumentData(_org: string, id: string, patch: { conformance?: number }) {
      const node = nodes.get(id);
      if (node?.documentData && patch.conformance !== undefined) {
        node.documentData.conformance = patch.conformance;
      }
      return node ?? null;
    },
  };

  const repo = {
    id: "repo-1",
    organizationId: ORG,
    owners: [USER],
    deletedAt: null,
  };
  const repositories = {
    async findById(_org: string, id: string) {
      return id === repo.id ? repo : null;
    },
  };

  const signatureRows = new Map<string, DocumentSignature>();
  const signatures = {
    async create(input: Omit<DocumentSignature, "id" | "createdAt" | "updatedAt">) {
      const record = {
        ...input,
        id: `sig-${signatureRows.size + 1}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as DocumentSignature;
      signatureRows.set(record.id, record);
      return record;
    },
    async findById(_org: string, id: string) {
      return signatureRows.get(id) ?? null;
    },
    async listByNode(_org: string, nodeId: string) {
      return [...signatureRows.values()].filter((r) => r.documentNodeId === nodeId);
    },
    async update(_org: string, id: string, patch: Partial<DocumentSignature>) {
      const row = signatureRows.get(id);
      if (!row) return null;
      Object.assign(row, patch);
      return row;
    },
  };

  const deleted: string[] = [];
  const files: DocumentFilesPort = {
    async deleteStoredFile(meta) {
      deleted.push(meta.Key);
      stored.delete(meta.Key);
    },
    async createViewUrl(meta) {
      return `http://127.0.0.1:3001/files/${meta.Key}`;
    },
    async readStoredFile(meta) {
      const bytes = stored.get(meta.Key);
      if (!bytes) throw new Error(`missing ${meta.Key}`);
      return bytes;
    },
    async openStoredFile() {
      throw new Error("not used");
    },
    async writeStoredFile(input) {
      const key = `stored-${stored.size + 1}-${input.fileName}`;
      stored.set(key, input.body);
      return { Name: input.fileName, Key: key, key, Bucket: input.bucket };
    },
  };

  const jobs: Array<{ organizationId: string; nodeId: string; sourceFileKey: string }> = [];
  const audit = createInMemoryDocumentAuditStore();
  const authorizer: Authorizer = { allow: vi.fn().mockResolvedValue(true) };
  const service = createDocumentManagementService({
    repositories: repositories as unknown as DocumentRepositoryStore,
    trees: trees as unknown as DocumentTreeStore,
    signatures: signatures as unknown as DocumentSignatureStore,
    authorizer,
    files,
    activities: { async record() {} },
    notifications: { async notify() {} },
    audit,
    users: {
      async findIdentitySummariesByIds(ids: string[]) {
        return ids.map((id) => ({ id, name: "Dana Stub", email: "dana@example.com" }));
      },
    },
    onlyOffice: {
      enabled: true,
      publicUrl: "/onlyoffice",
      jwtSecret: "s",
      callbackBaseUrl: "http://backend:3001/api/v1",
    },
    convertToPdf: options.convert,
    renditionScheduler: {
      async schedule(job) {
        jobs.push(job);
      },
    },
  });
  return { service, nodes, stored, jobs, deleted, audit };
}

const docx: DocumentFileMeta = {
  Name: "Policy.docx",
  Key: "uuid-policy.docx",
  key: "uuid-policy.docx",
  Bucket: "org-bucket",
};

describe("PDF copies of Office documents (service)", () => {
  it("queues a copy on upload, stores it, then signs the copy", async () => {
    const original = Buffer.from("PK fake docx bytes");
    const copy = await pdfWithPages(3);
    const convert = vi.fn(async () => copy);
    const { service, nodes, stored, jobs, audit } = buildService({ original, convert });

    const { created } = await service.createFileNodes(DEV_STUB_IDENTITY, "repo-1", {
      data: [{ storageInfo: docx, purpose: "Document" }],
    });
    const node = created[0]!;
    expect(jobs).toEqual([
      { organizationId: ORG, nodeId: node.id, sourceFileKey: "uuid-policy.docx" },
    ]);
    expect(nodes.get(node.id)?.documentData?.rendition?.status).toBe("pending");

    // Not ready yet: no signing, no PDF.
    await expect(
      service.inviteSignatures(DEV_STUB_IDENTITY, "repo-1", node.id, {
        internalUsers: [{ userId: USER, displayName: "Dana", email: "dana@example.com" }],
        signatureLocations: [{ page: 1, x: 0.1, y: 0.8 }],
      })
    ).rejects.toThrow(/still being prepared/);
    await expect(
      service.getNodeRendition(DEV_STUB_IDENTITY, "repo-1", node.id)
    ).rejects.toThrow(/not ready/);

    await service.processRendition(jobs[0]!, { finalAttempt: false });
    expect(convert).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: "Policy.docx",
        // Loopback storage URLs are rewritten so Document Server can reach them.
        sourceUrl: "http://backend:3001/files/uuid-policy.docx",
      })
    );
    const rendition = nodes.get(node.id)!.documentData!.rendition!;
    expect(rendition).toMatchObject({
      status: "ready",
      pageCount: 3,
      checksum: sha(copy),
      sourceFileKey: "uuid-policy.docx",
    });
    expect(rendition.storageInfo?.Name).toBe("Policy.pdf");

    // The state endpoint reports it; the payload never shows storage keys.
    expect(
      await service.ensureNodeRendition(DEV_STUB_IDENTITY, "repo-1", node.id)
    ).toEqual({ status: "ready", pageCount: 3, error: null });
    const client = toClientPayload(nodes.get(node.id)) as unknown as {
      documentData: { rendition: Record<string, unknown> };
    };
    expect(client.documentData.rendition.sourceFileKey).toBeUndefined();
    expect(client.documentData.rendition.storageInfo).toEqual({
      Name: "Policy.pdf",
      Extension: "pdf",
    });

    const pdfFile = await service.getNodeRendition(DEV_STUB_IDENTITY, "repo-1", node.id);
    expect(pdfFile.fileName).toBe("Policy.pdf");
    expect(pdfFile.etag).toBe(`"sha256-${sha(copy)}"`);

    const [invite] = await service.inviteSignatures(DEV_STUB_IDENTITY, "repo-1", node.id, {
      internalUsers: [{ userId: USER, displayName: "Dana", email: "dana@example.com" }],
      signatureLocations: [{ page: 3, x: 0.1, y: 0.8 }],
    });
    const signed = await service.signDocument(
      DEV_STUB_IDENTITY,
      "repo-1",
      node.id,
      invite!.id,
      { name: "Dana Stub" }
    );
    expect(signed.signedFromPdfCopy).toBe(true);
    expect(signed.documentHash).toBe(sha(copy));
    expect(signed.sourceFileHash).toBe(sha(original));
    expect(signed.signedCopy?.Name).toBe("Policy-signed.pdf");
    const stamped = stored.get(signed.signedCopy!.Key)!;
    expect((await PDFDocument.load(stamped)).getPageCount()).toBe(3);

    const trail = await audit.listChain(ORG, nodes.get(node.id)!.documentData!.threadId);
    const summaries = trail.map((e) => e.summary);
    expect(summaries).toContain(
      "iMS OS made a PDF copy of version 1 of Policy.docx (3 pages) for viewing and signing."
    );
    expect(summaries.some((s) => s.includes("(as its PDF copy)"))).toBe(true);
  });

  it("retries transient failures, then records the failure and allows a manual retry", async () => {
    const convert = vi
      .fn()
      .mockRejectedValueOnce(new ConversionError("Document Server is unreachable", true))
      .mockRejectedValueOnce(new ConversionError("Document Server is unreachable", true))
      .mockResolvedValueOnce(await pdfWithPages(1));
    const { service, nodes, jobs } = buildService({
      original: Buffer.from("docx"),
      convert,
    });
    const { created } = await service.createFileNodes(DEV_STUB_IDENTITY, "repo-1", {
      data: [{ storageInfo: docx, purpose: "Document" }],
    });
    const nodeId = created[0]!.id;

    await expect(
      service.processRendition(jobs[0]!, { finalAttempt: false })
    ).rejects.toThrow(/unreachable/);
    expect(nodes.get(nodeId)!.documentData!.rendition).toMatchObject({
      status: "pending",
      attempts: 1,
    });

    await service.processRendition(jobs[0]!, { finalAttempt: true });
    expect(nodes.get(nodeId)!.documentData!.rendition).toMatchObject({
      status: "failed",
      attempts: 2,
      error: "Document Server is unreachable",
    });
    // A failed copy is not re-queued by itself…
    expect(
      await service.ensureNodeRendition(DEV_STUB_IDENTITY, "repo-1", nodeId)
    ).toMatchObject({ status: "failed", error: "Document Server is unreachable" });
    expect(jobs).toHaveLength(1);

    // …only on request; the new attempt uses a fresh conversion key.
    await service.ensureNodeRendition(DEV_STUB_IDENTITY, "repo-1", nodeId, { retry: true });
    expect(jobs).toHaveLength(2);
    await service.processRendition(jobs[1]!, { finalAttempt: false });
    expect(nodes.get(nodeId)!.documentData!.rendition!.status).toBe("ready");
    const keys = convert.mock.calls.map((call) => (call[0] as { key: string }).key);
    expect(new Set(keys).size).toBe(3);
  });

  it("gives up at once when retrying cannot help, and ignores outdated jobs", async () => {
    const convert = vi
      .fn()
      .mockRejectedValue(new ConversionError("The file is password protected", false));
    const { service, nodes, jobs } = buildService({ original: Buffer.from("x"), convert });
    const { created } = await service.createFileNodes(DEV_STUB_IDENTITY, "repo-1", {
      data: [{ storageInfo: docx, purpose: "Document" }],
    });
    const nodeId = created[0]!.id;

    await service.processRendition(jobs[0]!, { finalAttempt: false });
    expect(nodes.get(nodeId)!.documentData!.rendition!.status).toBe("failed");

    // A job for a file the node no longer holds does nothing.
    convert.mockClear();
    await service.processRendition(
      { ...jobs[0]!, sourceFileKey: "uuid-old.docx" },
      { finalAttempt: true }
    );
    expect(convert).not.toHaveBeenCalled();
  });

  it("needs no copy for PDFs and refuses unsupported files for signature", async () => {
    const { service, jobs } = buildService({
      original: Buffer.from("x"),
      convert: vi.fn(),
    });
    const { created } = await service.createFileNodes(DEV_STUB_IDENTITY, "repo-1", {
      data: [
        { storageInfo: { ...docx, Name: "Scan.pdf", Key: "s.pdf", key: "s.pdf" }, purpose: "Document" },
        { storageInfo: { ...docx, Name: "Photo.png", Key: "p.png", key: "p.png" }, purpose: "Document" },
      ],
    });
    expect(jobs).toHaveLength(0);
    expect(
      await service.ensureNodeRendition(DEV_STUB_IDENTITY, "repo-1", created[0]!.id)
    ).toEqual({ status: "not-needed", pageCount: null, error: null });
    await expect(
      service.inviteSignatures(DEV_STUB_IDENTITY, "repo-1", created[1]!.id, {
        internalUsers: [{ userId: USER, displayName: "Dana", email: "dana@example.com" }],
        signatureLocations: [{ page: 1, x: 0.1, y: 0.8 }],
      })
    ).rejects.toThrow(/Only PDF and Office documents/);
  });
});
