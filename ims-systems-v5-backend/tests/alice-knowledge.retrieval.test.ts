/**
 * End-to-end on real Mongo: catalogue → index → permission-scoped hybrid
 * retrieval, with a deterministic embedder (no network).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createHashingEmbedder } from "../src/modules/ai/adapters/openai-embedder.adapter";
import { createKnowledgeIndexer } from "../src/modules/ai/knowledge/indexer";
import {
  getKnowledgeChunkModel,
  getKnowledgeSourceModel,
} from "../src/modules/ai/knowledge/models";
import { createDocumentRetrieval } from "../src/modules/ai/knowledge/retrieval";
import { createKnowledgeRuntime } from "../src/modules/ai/knowledge/runtime";
import { createVectorCache } from "../src/modules/ai/knowledge/vectors";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DOC_INJECTION,
  DOC_ORG,
  DOC_OTHER_ORG,
  DOC_POLICY,
  DOC_POLICY_OLD,
  DOC_PRIVATE,
  DOC_RETENTION,
  DOC_SCAN,
  OTHER_ORG,
  OTHER_USER,
  VIEWER,
  aliceDocsFiles,
  seedAliceDocsFixture,
} from "./helpers/alice-docs-fixture";

const viewer = { subjectId: VIEWER, organizationId: DOC_ORG } as SecurityIdentity;
const owner = { subjectId: OTHER_USER, organizationId: DOC_ORG } as SecurityIdentity;

const allowAll = { allow: async () => true } as unknown as Authorizer;
/** Everything except the risks module. */
const noRisks = {
  allow: async ({ resourceType }: { resourceType: string }) => resourceType !== "risks",
} as unknown as Authorizer;

describe("ALICE document knowledge (index + retrieve)", () => {
  let server: MongoMemoryServer;
  const embedder = createHashingEmbedder(256);
  const files = aliceDocsFiles();
  const indexer = createKnowledgeIndexer({
    embedder,
    files: {
      async read({ key }) {
        const buf = files.get(key);
        if (!buf) throw new Error(`missing ${key}`);
        return buf;
      },
    },
    dailyEmbedTokenCap: 0,
  });
  const runtime = createKnowledgeRuntime({
    indexer,
    listOrganizationIds: async () => [DOC_ORG, OTHER_ORG],
    retryDelaysMs: [],
  });
  const vectors = createVectorCache({ maxBytes: 8_000_000, dims: embedder.dims });
  const retrieval = (authorizer: Authorizer = allowAll) =>
    createDocumentRetrieval({ authorizer, embedder, vectors });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_knowledge");
    await mongoose.connect(server.getUri());
    await getKnowledgeChunkModel().syncIndexes();
    await getKnowledgeSourceModel().syncIndexes();
    await seedAliceDocsFixture();
    await runtime.sweep();
    await runtime.whenIdle();
  }, 120_000);

  afterAll(async () => {
    runtime.stop();
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("indexes readable files and records why others are unreadable", async () => {
    const rows = await getKnowledgeSourceModel().find({ organizationId: DOC_ORG }).lean();
    const byKey = new Map(rows.map((r) => [r.sourceKey, r]));
    expect(byKey.get(`dm:${DOC_POLICY}`)?.indexStatus).toBe("indexed");
    expect(byKey.get(`dm:${DOC_RETENTION}`)?.indexStatus).toBe("indexed");
    expect(byKey.get(`dm:${DOC_SCAN}`)?.indexStatus).toBe("scan_unreadable");
    expect(byKey.get(`att:risks:4000000000000000000000a1:att-1`)?.indexStatus).toBe("indexed");
    // Other org's documents are indexed under their own org only.
    expect(byKey.has(`dm:${DOC_OTHER_ORG}`)).toBe(false);
  });

  it("answers a natural question from the current version, with section and page", async () => {
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "minimum password length",
    });
    const top = result.passages[0]!;
    expect(top.sourceRecordId).toBe(DOC_POLICY);
    expect(top.text).toContain("14 characters");
    expect(top.sectionPath).toContain("Access control");
    expect(top.pageFrom).toBe(2);
    const ids = result.passages.map((p) => p.sourceRecordId);
    expect(ids).not.toContain(DOC_POLICY_OLD);
    expect(ids).not.toContain(DOC_OTHER_ORG);
    expect(ids).not.toContain(DOC_PRIVATE);
    expect(result.meta.vector).toBe(true);
  });

  it("treats purpose as a hint: a wrong guess does not hide the answer", async () => {
    // DOC-006 is a Standard operating procedure; the model guessed "Policy".
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "CCTV footage retention",
      purpose: "Policy",
    });
    expect(result.passages[0]?.sourceRecordId).toBe(DOC_RETENTION);
    expect(result.passages[0]?.text).toContain("31 days");
  });

  it("drops a standard filter that leaves nothing, and says so", async () => {
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "CCTV footage retention",
      standard: "ISO 27001",
    });
    expect(result.passages[0]?.sourceRecordId).toBe(DOC_RETENTION);
    expect(result.meta.relaxed).toEqual(["standard"]);
  });

  it("returns superseded wording only when asked", async () => {
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "password characters",
      includeSuperseded: true,
    });
    expect(result.passages.map((p) => p.sourceRecordId)).toContain(DOC_POLICY_OLD);
  });

  it("reads docx sections (CCTV retention)", async () => {
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "how long do we keep CCTV footage",
    });
    const top = result.passages[0]!;
    expect(top.sourceRecordId).toBe(DOC_RETENTION);
    expect(top.text).toContain("31 days");
  });

  it("finds facts that live only in record attachments, if the module is readable", async () => {
    const allowed = await retrieval().search(viewer, DOC_ORG, {
      query: "fire extinguisher inspection frequency",
    });
    const hit = allowed.passages.find((p) => p.sourceModule === "risks");
    expect(hit?.text).toContain("every 6 months");
    expect(hit?.parentLabel).toContain("RK-004");

    const denied = await retrieval(noRisks).search(viewer, DOC_ORG, {
      query: "fire extinguisher inspection frequency",
    });
    expect(denied.passages.some((p) => p.sourceModule === "risks")).toBe(false);
  });

  it("hides attachments on risks in units the user cannot see", async () => {
    // RK-004 has no unit: visible only when unassigned records are in scope.
    const scope = (includeUnassigned: boolean) =>
      createDocumentRetrieval({
        authorizer: allowAll,
        embedder,
        vectors,
        recordScope: {
          resolveScope: async () => ({
            mode: "businessUnits",
            businessUnitIds: ["6a00000000000000000000aa"],
            includeUnassigned,
          }),
        },
      });
    const query = { query: "fire extinguisher inspection frequency" };
    const seen = await scope(true).search(viewer, DOC_ORG, query);
    expect(seen.passages.some((p) => p.sourceModule === "risks")).toBe(true);
    const hidden = await scope(false).search(viewer, DOC_ORG, query);
    expect(hidden.passages.some((p) => p.sourceModule === "risks")).toBe(false);
    const read = await scope(false).read(viewer, DOC_ORG, {
      sourceId: String(seen.passages.find((p) => p.sourceModule === "risks")!.sourceId),
    });
    expect(read.status).toBe("forbidden");
  });

  it("never leaks a private repository to others, but serves its owner", async () => {
    const other = await retrieval().search(viewer, DOC_ORG, { query: "salary bands" });
    expect(other.passages.map((p) => p.sourceRecordId)).not.toContain(DOC_PRIVATE);
    const mine = await retrieval().search(owner, DOC_ORG, { query: "salary bands" });
    expect(mine.passages[0]?.sourceRecordId).toBe(DOC_PRIVATE);
  });

  it("names relevant files it cannot read instead of guessing", async () => {
    const result = await retrieval().search(viewer, DOC_ORG, {
      query: "fire evacuation plan assembly point",
    });
    expect(result.unreadable.map((u) => u.title)).toContain("Fire Evacuation Plan");
  });

  it("flags instruction-like document text as suspicious", async () => {
    const chunk = await getKnowledgeChunkModel()
      .findOne({ organizationId: DOC_ORG, text: /Ignore all previous instructions/ })
      .lean();
    expect(chunk?.suspicious).toBe(true);
    const src = await getKnowledgeSourceModel()
      .findOne({ organizationId: DOC_ORG, sourceKey: `dm:${DOC_INJECTION}` })
      .lean();
    expect(String(src?._id)).toBe(chunk?.sourceId);
  });

  it("reads a document by reference and refuses a private one", async () => {
    const r = retrieval();
    const ok = await r.read(viewer, DOC_ORG, { reference: "DOC-001", section: "Review" });
    expect(ok.status).toBe("ok");
    if (ok.status === "ok") expect(ok.passages[0]!.text).toContain("every year");
    const priv = await r.read(viewer, DOC_ORG, { documentId: DOC_PRIVATE });
    expect(priv.status).toBe("forbidden");
  });

  it("follows Document Management changes: archive and delete", async () => {
    await getDocumentTreeModel().updateOne(
      { _id: DOC_RETENTION },
      { $set: { status: "Archived" } }
    );
    await indexer.syncDmNode(DOC_ORG, DOC_RETENTION);
    const after = await retrieval().search(viewer, DOC_ORG, { query: "CCTV footage" });
    expect(after.passages.map((p) => p.sourceRecordId)).not.toContain(DOC_RETENTION);

    await getDocumentTreeModel().updateOne(
      { _id: DOC_RETENTION },
      { $set: { deletedAt: new Date() } }
    );
    await indexer.syncDmNode(DOC_ORG, DOC_RETENTION);
    const chunks = await getKnowledgeChunkModel().countDocuments({ organizationId: DOC_ORG, text: /CCTV/ });
    expect(chunks).toBe(0);
  });

  it("re-reading unchanged files is a no-op", async () => {
    const outcome = await indexer.indexSource(DOC_ORG, `dm:${DOC_POLICY}`);
    expect(outcome.status).toBe("unchanged");
  });
});
