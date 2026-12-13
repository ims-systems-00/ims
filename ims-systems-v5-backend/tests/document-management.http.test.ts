import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryObjectStorageAdapter } from "../src/modules/files";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import {
  getDocumentAccessTokenModel,
  getDocumentAuditEventModel,
  getDocumentAuditHeadModel,
  getDocumentRepositoryModel,
  getDocumentSignatureModel,
  getDocumentTreeModel,
} from "../src/modules/document-management";
import { buildCatalogueFromJson } from "../src/modules/compliance/lib/catalogue-builder";
import { createComplianceControlRepository } from "../src/modules/compliance/repositories/compliance-control.repository";
import { getComplianceControlModel } from "../src/modules/compliance/repositories/compliance-control.model";
import { getControlStatusModel } from "../src/modules/compliance/repositories/control-status.model";
import { getComplianceOverviewModel } from "../src/modules/compliance/repositories/compliance-overview.model";
import { getControlEvidenceModel } from "../src/modules/compliance/repositories/control-evidence.model";
import { DEV_STUB_IDENTITY, DEV_STUB_ORGANIZATION_ID } from "../src/security";
import { createOrganisationMembershipRepository } from "../src/modules/organisation/repositories/organisation-membership.repository";
import { getOrganisationMembershipModel } from "../src/modules/organisation/repositories/organisation-membership.model";

const complianceToolkit = "ISO 9001";
const complianceToolkitPath = encodeURIComponent(complianceToolkit);

async function seedDocumentComplianceCatalogue(): Promise<void> {
  const repository = createComplianceControlRepository();
  const rows = buildCatalogueFromJson(complianceToolkit, [
    { clause: "4", title: "Context of the organisation", type: "Clause" },
    {
      clause: "4.1",
      title: "Understanding the organisation",
      type: "Control",
    },
    {
      clause: "4.1.a",
      title: "External issues",
      type: "Sub-control",
    },
    {
      clause: "4.2",
      title: "Interested parties",
      type: "Control",
    },
  ]);
  await repository.upsertCatalogue(complianceToolkit, rows);
}

const fileMeta = {
  Name: "policy.pdf",
  Key: "uuid-policy.pdf",
  key: "uuid-policy.pdf",
  Bucket: "ims-test-private",
};

describe("Document Management HTTP", () => {
  let ctx: TestContext | undefined;

  beforeAll(async () => {
    ctx = await createTestApp({
      FILES_ENABLED: "true",
      FILES_PROVIDER: "memory",
      AWS_PRIVATE_BUCKET: "ims-test-private",
    });
  }, 60_000);

  afterAll(async () => {
    if (ctx) await ctx.cleanup();
  });

  beforeEach(async () => {
    await getDocumentTreeModel().deleteMany({});
    await getDocumentRepositoryModel().deleteMany({});
    await getDocumentSignatureModel().deleteMany({});
    await getDocumentAccessTokenModel().deleteMany({});
    // Raw driver: the audit model itself refuses deletes (append-only).
    await getDocumentAuditEventModel().collection.deleteMany({});
    await getDocumentAuditHeadModel().collection.deleteMany({});
    await getControlEvidenceModel().deleteMany({});
    await getControlStatusModel().deleteMany({});
    await getComplianceOverviewModel().deleteMany({});
    await getComplianceControlModel().deleteMany({});
    await seedDocumentComplianceCatalogue();
  });

  async function createRepoWithDocument() {
    const repo = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Library",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    const repoId = repo.body.data.id as string;
    const files = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({ data: [{ storageInfo: fileMeta, purpose: "Document" }] });
    const nodeId = files.body.data.created[0].id as string;
    return { repoId, nodeId };
  }

  it("creates a repository and lists it", async () => {
    const created = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Policies",
        description: "Controlled policies",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
        reviewInterval: "Yearly",
      });

    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    expect(created.body.data).toMatchObject({
      name: "Policies",
      privacy: "Organisational",
      organizationId: DEV_STUB_ORGANIZATION_ID,
    });
    expect(created.body.data.reference).toMatch(/^REP-/);

    const listed = await request(ctx!.app).get(
      "/api/v1/document-repositories?page=1&pageSize=20"
    );
    expect(listed.status).toBe(200);
    expect(listed.body.data.total).toBe(1);
    expect(listed.body.data.items[0].id).toBe(created.body.data.id);
  });

  it("creates folders and published file nodes", async () => {
    const repo = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Library",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    const repoId = repo.body.data.id as string;

    const folder = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/folder-nodes`)
      .send({ name: "SOPs" });
    expect(folder.status).toBe(201);
    expect(folder.body.data.type).toBe("folder");
    expect(folder.body.data.reference).toMatch(/^DOC-/);

    const files = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({
        parentNode: folder.body.data.id,
        data: [
          {
            storageInfo: fileMeta,
            purpose: "Document",
            applicableModules: ["risks"],
          },
        ],
      });
    expect(files.status).toBe(201);
    expect(files.body.data.created).toHaveLength(1);
    expect(files.body.data.created[0].status).toBe("Published");
    expect(files.body.data.created[0].documentData.purpose).toBe("Document");
    expect(files.body.data.skipped).toEqual([]);

    const overview = await request(ctx!.app).get(
      "/api/v1/document-management/overview"
    );
    expect(overview.status).toBe(200);
    expect(overview.body.data.total).toBe(1);
    expect(overview.body.data.byPurpose.Document).toBe(1);
    expect(overview.body.data.bySourceModule).toEqual({
      training: 0,
      inventory: 0,
      supplier: 0,
      tender: 0,
    });

    const picker = await request(ctx!.app).get(
      "/api/v1/document-trees?applicableModule=risks"
    );
    expect(picker.status).toBe(200);
    expect(picker.body.data.total).toBe(1);
    expect(picker.body.data.items[0].name).toBe("policy.pdf");
  });

  it("runs authorisation pending → published and archives previous version", async () => {
    const repo = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Auth Lib",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    const repoId = repo.body.data.id as string;

    const first = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({
        data: [{ storageInfo: fileMeta, purpose: "Document" }],
      });
    const publishedId = first.body.data.created[0].id as string;

    const version = await request(ctx!.app)
      .post(
        `/api/v1/document-repositories/${repoId}/nodes/${publishedId}/new-version`
      )
      .send({
        data: {
          storageInfo: {
            ...fileMeta,
            Key: "uuid-policy-v2.pdf",
            key: "uuid-policy-v2.pdf",
          },
          authorisation: [DEV_STUB_IDENTITY.subjectId],
          changeNote: "Updated scope section",
        },
      });
    expect(version.status).toBe(201);
    expect(version.body.data.status).toBe("Pending");
    const pendingId = version.body.data.id as string;
    const authId = version.body.data.documentData.authorisation[0].id as string;
    expect(authId).toBeTruthy();

    const decided = await request(ctx!.app)
      .put(
        `/api/v1/document-repositories/${repoId}/nodes/${pendingId}/authorisation/${authId}`
      )
      .send({ status: "Approved", message: "Looks good" });
    expect(decided.status).toBe(200);
    expect(decided.body.data.status).toBe("Published");

    const old = await request(ctx!.app).get(
      `/api/v1/document-repositories/${repoId}/nodes/${publishedId}`
    );
    expect(old.status).toBe(200);
    expect(old.body.data.status).toBe("Archived");
  });

  it("soft-deletes a repository into the recycle bin", async () => {
    const repo = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Temp",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    const repoId = repo.body.data.id as string;

    const soft = await request(ctx!.app).delete(
      `/api/v1/document-repositories/${repoId}/soft`
    );
    expect(soft.status).toBe(200);
    expect(soft.body.data.deletedAt).toBeTruthy();

    const active = await request(ctx!.app).get(
      "/api/v1/document-repositories?deleted=false"
    );
    expect(active.body.data.total).toBe(0);

    const bin = await request(ctx!.app).get(
      "/api/v1/document-repositories?deleted=true"
    );
    expect(bin.body.data.total).toBe(1);

    const restored = await request(ctx!.app).put(
      `/api/v1/document-repositories/${repoId}/restore`
    );
    expect(restored.status).toBe(200);
    expect(restored.body.data.deletedAt).toBeNull();
  });

  it("lists the version family for a document node", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();

    const version = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/new-version`)
      .send({
        data: {
          storageInfo: {
            ...fileMeta,
            Key: "uuid-policy-v2.pdf",
            key: "uuid-policy-v2.pdf",
          },
          changeNote: "Second issue",
        },
      });
    expect(version.status).toBe(201);

    const versions = await request(ctx!.app).get(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/versions`
    );
    expect(versions.status).toBe(200);
    expect(versions.body.data).toHaveLength(2);
    expect(
      versions.body.data.map(
        (row: { documentData?: { dvID?: number } }) => row.documentData?.dvID
      )
    ).toEqual([1, 2]);
  });

  it("never sends storage bucket/key to the browser; serves signed URLs instead", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();
    const leaks = (body: unknown) =>
      /ims-test-private|uuid-policy\.pdf|"Bucket"|"Key"|"key"/.test(
        JSON.stringify(body)
      );

    const node = await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}`)
      .expect(200);
    expect(node.body.data.documentData.storageInfo).toEqual({
      Name: "policy.pdf",
      Extension: "pdf",
    });
    expect(leaks(node.body)).toBe(false);

    const list = await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes`)
      .expect(200);
    expect(list.body.data.items.length).toBeGreaterThan(0);
    expect(leaks(list.body)).toBe(false);

    const invite = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures`)
      .send({
        externalEmails: ["signer@example.com"],
        signatureLocations: [{ page: 1, x: 0.1, y: 0.8 }],
      })
      .expect(201);
    expect(leaks(invite.body)).toBe(false);
    expect(invite.body.data[0].documentFileKey).toBeUndefined();

    const url = await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/file-url`)
      .expect(200);
    expect(url.headers["cache-control"]).toBe("no-store");
    expect(url.body.data).toMatchObject({
      fileName: "policy.pdf",
      expiresInSeconds: 300,
    });
    expect(typeof url.body.data.url).toBe("string");

    await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/file-url?disposition=evil`)
      .expect(400);
    await request(ctx!.app)
      .get(`/api/v1/document-repositories/${repoId}/nodes/${"0".repeat(24)}/file-url`)
      .expect(404);
    await request(ctx!.app)
      .get(
        `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures/${invite.body.data[0].id}/signed-copy-url`
      )
      .expect(404);
  });

  it("keeps an append-only, hash-chained audit trail that detects tampering", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();
    await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/share`)
      .send({ emails: ["partner@example.com"] })
      .expect(200);

    const trailUrl = `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/audit-trail`;
    const res = await request(ctx!.app).get(trailUrl).expect(200);
    const trail = res.body.data;
    expect(trail.integrity).toEqual({ status: "intact", checked: 3 });
    expect(trail.events.map((e: { type: string }) => e.type)).toEqual([
      "shared",
      "published",
      "uploaded",
    ]);
    for (const event of trail.events) {
      expect(event.actor.kind).toBe("user");
      expect(event.actor.name).toBeTruthy();
      expect(event.summary).toMatch(/\.$/);
    }

    // The model refuses edits and deletes outright.
    const Events = getDocumentAuditEventModel();
    await expect(
      Events.updateOne({ seq: 1 }, { $set: { summary: "edited" } })
    ).rejects.toThrow(/append-only/);
    await expect(Events.deleteOne({ seq: 1 })).rejects.toThrow(/append-only/);

    // A raw edit behind the app's back breaks the chain.
    await Events.collection.updateOne(
      { seq: 2 },
      { $set: { summary: "Someone else published it." } }
    );
    const edited = await request(ctx!.app).get(trailUrl).expect(200);
    expect(edited.body.data.integrity).toMatchObject({
      status: "broken",
      brokenAtSeq: 2,
      reason: "Event #2 was altered after it was recorded",
    });

    // So does removing the newest event.
    await Events.collection.updateOne(
      { seq: 2 },
      { $set: { summary: trail.events[1].summary } }
    );
    await Events.collection.deleteOne({ seq: 3 });
    const truncated = await request(ctx!.app).get(trailUrl).expect(200);
    expect(truncated.body.data.integrity).toMatchObject({
      status: "broken",
      reason: "The latest 1 event(s) are missing",
    });
  });

  it("shares by email with validation and resolves share tokens", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();

    const invalid = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/share`)
      .send({ emails: ["not-an-email"] });
    expect(invalid.status).toBe(400);

    const shared = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/share`)
      .send({ emails: ["Partner@Example.com"], message: "Please review" });
    expect(shared.status).toBe(200);
    expect(shared.body.data.sharedWith).toEqual(["partner@example.com"]);

    const unknown = await request(ctx!.app).get(
      `/api/v1/document-shares/${"a".repeat(64)}`
    );
    expect(unknown.status).toBe(404);

    // Seed a share token directly (only its hash is stored).
    const rawToken = "b".repeat(64);
    await getDocumentAccessTokenModel().create({
      organizationId: DEV_STUB_ORGANIZATION_ID,
      documentNodeId: nodeId,
      purpose: "share",
      tokenHash: createHash("sha256").update(rawToken).digest("hex"),
      recipientEmail: "partner@example.com",
      createdBy: DEV_STUB_IDENTITY.subjectId,
      expiresAt: new Date(Date.now() + 60_000),
      invalidatedAt: null,
      lastUsedAt: null,
    });

    const resolved = await request(ctx!.app).get(
      `/api/v1/document-shares/${rawToken}`
    );
    expect(resolved.status).toBe(302);
    expect(resolved.headers.location).toContain("memory://");
  });

  it("runs the signature invite → list → resend → remove flow", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();

    const invited = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures`)
      .send({
        internalUsers: [
          {
            userId: DEV_STUB_IDENTITY.subjectId,
            displayName: "Dev Stub",
            email: "dev@example.com",
          },
        ],
        externalEmails: ["external@example.com"],
        message: "Please sign",
        signatureLocations: [{ page: 1, x: 0.1, y: 0.8 }],
      });
    expect(invited.status).toBe(201);
    expect(invited.body.data).toHaveLength(2);

    const listed = await request(ctx!.app).get(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures`
    );
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(2);
    expect(
      listed.body.data.every(
        (row: { status: string }) => row.status === "Pending"
      )
    ).toBe(true);

    // Conformance is tracked (0 of 2 signed) rather than hidden (-1).
    const node = await request(ctx!.app).get(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}`
    );
    expect(node.body.data.documentData.conformance).toBe(0);

    const external = listed.body.data.find(
      (row: { inviteeType: string }) => row.inviteeType === "email"
    );
    const resent = await request(ctx!.app).post(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures/${external.id}/resend`
    );
    expect(resent.status).toBe(200);

    const removed = await request(ctx!.app).delete(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures/${external.id}`
    );
    expect(removed.status).toBe(200);

    const afterRemove = await request(ctx!.app).get(
      `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/signatures`
    );
    expect(afterRemove.body.data).toHaveLength(1);

    const requests = await request(ctx!.app).get(
      "/api/v1/document-signatures/requests?mine=true"
    );
    expect(requests.status).toBe(200);
    expect(requests.body.data).toHaveLength(1);

    const publicUnknown = await request(ctx!.app).get(
      `/api/v1/document-signatures/public/${"c".repeat(64)}`
    );
    expect(publicUnknown.status).toBe(404);
  });

  it("forbids cross-org copy sources for non-Super-Admins", async () => {
    const sources = await request(ctx!.app).get(
      "/api/v1/document-repositories/cross-org-copy-sources"
    );
    expect(sources.status).toBe(403);

    const { repoId } = await createRepoWithDocument();
    const copy = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/copy-folder-structure`)
      .send({
        sourceRepoId: repoId,
        sourceOrgId: "64a000000000000000000001",
      });
    expect(copy.status).toBe(403);
  });

  it("skips duplicate file names at the same location", async () => {
    const repo = await request(ctx!.app)
      .post("/api/v1/document-repositories")
      .send({
        name: "Dupes",
        privacy: "Organisational",
        owners: [DEV_STUB_IDENTITY.subjectId],
      });
    const repoId = repo.body.data.id as string;

    await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({ data: [{ storageInfo: fileMeta }] });

    const second = await request(ctx!.app)
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({ data: [{ storageInfo: fileMeta }] });

    expect(second.status).toBe(201);
    expect(second.body.data.created).toHaveLength(0);
    expect(second.body.data.skipped).toEqual(["policy.pdf"]);
  });

  it("resolves a document tree node by id for cross-module deep links", async () => {
    const { nodeId } = await createRepoWithDocument();
    const resolved = await request(ctx!.app).get(
      `/api/v1/document-trees/${nodeId}`
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({
      id: nodeId,
      type: "document",
      name: "policy.pdf",
    });
    expect(resolved.body.data.repositoryId).toBeTruthy();
  });

  it("applies compliance section: select+implement children and attach evidence", async () => {
    const { repoId, nodeId } = await createRepoWithDocument();

    const applied = await request(ctx!.app)
      .post(
        `/api/v1/document-repositories/${repoId}/file-nodes/${nodeId}/compliance-apply`
      )
      .send({ toolkitId: complianceToolkit, clauseIds: ["4"] });
    expect(applied.status).toBe(200);
    expect(applied.body.data.documentData.complianceLinks).toEqual([
      {
        toolkitId: complianceToolkit,
        clauseIds: expect.arrayContaining(["4", "4.1", "4.1.a", "4.2"]),
      },
    ]);

    const controls = await request(ctx!.app).get(
      `/api/v1/compliance/toolkits/${complianceToolkitPath}/controls?pageSize=50`
    );
    expect(controls.status).toBe(200);
    const leaves = (controls.body.data.items as Array<{
      clause: string;
      isLocked: boolean;
      selected: string;
      state: string;
      id: string;
    }>).filter((row) => !row.isLocked);
    expect(leaves.length).toBeGreaterThan(0);
    for (const leaf of leaves) {
      expect(leaf.selected).toBe("Selected");
      expect(leaf.state).toBe("Implemented");
    }

    const leafId = leaves.find((row) => row.clause === "4.1.a")?.id;
    expect(leafId).toBeTruthy();
    const evidence = await request(ctx!.app).get(
      `/api/v1/compliance/controls/${leafId}/control-evidence`
    );
    expect(evidence.status).toBe(200);
    expect(evidence.body.data.total).toBeGreaterThanOrEqual(1);
    expect(
      evidence.body.data.items.some(
        (row: { evidenceType: string; relatedDocumentId: string | null }) =>
          row.evidenceType === "document-management" &&
          row.relatedDocumentId === nodeId
      )
    ).toBe(true);

    const overview = await request(ctx!.app).get(
      `/api/v1/compliance/toolkits/${complianceToolkitPath}/overview`
    );
    expect(overview.status).toBe(200);
    expect(overview.body.data.controlsSelected).toBeGreaterThan(0);
    expect(overview.body.data.controlsImplemented).toBeGreaterThan(0);

    const cleared = await request(ctx!.app).delete(
      `/api/v1/document-repositories/${repoId}/file-nodes/${nodeId}/compliance-links`
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.documentData.complianceLinks).toEqual([]);
  });
  describe("evidence types", () => {
    beforeEach(async () => {
      await getOrganisationMembershipModel().deleteMany({});
    });

    async function makeAdmin() {
      await createOrganisationMembershipRepository().create({
        organizationId: DEV_STUB_ORGANIZATION_ID,
        userId: DEV_STUB_IDENTITY.subjectId,
        role: "Super Admin",
        createdOn: new Date(),
      });
    }

    async function upload(repoId: string, names: string[], extra = {}) {
      const res = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
        .send({
          data: names.map((Name) => ({
            storageInfo: { ...fileMeta, Name, Key: `k-${Name}`, key: `k-${Name}` },
            ...extra,
          })),
        });
      expect(res.status).toBe(201);
      return res.body.data.created as Array<{ id: string; documentData: { evidenceType: string | null } }>;
    }

    it("asks on upload and on publish, and counts coverage", async () => {
      const repo = await request(ctx!.app)
        .post("/api/v1/document-repositories")
        .send({ name: "Policies", privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
      const repoId = repo.body.data.id as string;

      const [typed] = await upload(repoId, ["H&S Policy.pdf"], { evidenceType: "policy.hs" });
      expect(typed!.documentData.evidenceType).toBe("policy.hs");

      const [pending] = await upload(repoId, ["FRA.pdf"], {
        authorisation: [DEV_STUB_IDENTITY.subjectId],
      });
      const node = await request(ctx!.app).get(
        `/api/v1/document-repositories/${repoId}/nodes/${pending!.id}`
      );
      const authId = node.body.data.documentData.authorisation[0].id as string;
      const decided = await request(ctx!.app)
        .put(`/api/v1/document-repositories/${repoId}/nodes/${pending!.id}/authorisation/${authId}`)
        .send({ status: "Approved", evidenceType: "fire.risk.assessment" });
      expect(decided.status).toBe(200);
      expect(decided.body.data).toMatchObject({
        status: "Published",
        documentData: { evidenceType: "fire.risk.assessment" },
      });

      await upload(repoId, ["Meeting minutes.docx"]);

      const coverage = await request(ctx!.app).get("/api/v1/document-management/evidence/coverage");
      expect(coverage.status).toBe(200);
      expect(coverage.body.data).toMatchObject({
        total: 3,
        evidence: 2,
        unclassified: 1,
        suggested: 0,
        byType: { "policy.hs": 1, "fire.risk.assessment": 1 },
        canConfirm: false,
      });
    });

    it("classifies on publish: a name match counts, a folder match waits for review (L29)", async () => {
      const repo = await request(ctx!.app)
        .post("/api/v1/document-repositories")
        .send({ name: "Fire Risk Assessment", privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
      const repoId = repo.body.data.id as string;
      const [named, foldered, plain] = await upload(repoId, [
        "Employers Liability Certificate.pdf",
        "Kitchen 2026.pdf",
        "Visitor log.xlsx",
      ]);
      const read = async (id: string) =>
        (await request(ctx!.app).get(`/api/v1/document-repositories/${repoId}/nodes/${id}`)).body.data
          .documentData;
      expect(await read(named!.id)).toMatchObject({ evidenceType: expect.any(String), evidenceSetBy: "system" });
      const folderDoc = await read(foldered!.id);
      expect(folderDoc.evidenceType ?? null).toBeNull();
      expect(folderDoc.evidenceSuggestion).toMatchObject({ source: "rules" });
      expect((await read(plain!.id)).evidenceType ?? null).toBeNull();
    });

    it("only admins run ALICE or confirm", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      expect(repoId).toBeTruthy();
      const suggest = await request(ctx!.app).post("/api/v1/document-management/evidence/suggest").send({});
      expect(suggest.status).toBe(403);
      const confirm = await request(ctx!.app)
        .post("/api/v1/document-management/evidence/confirm")
        .send({ items: [{ nodeId, evidenceType: "policy.hs" }] });
      expect(confirm.status).toBe(403);
    });

    it("suggests for existing documents (rules without ALICE), admin confirms", async () => {
      await makeAdmin();
      const repo = await request(ctx!.app)
        .post("/api/v1/document-repositories")
        .send({ name: "Insurance", privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
      const repoId = repo.body.data.id as string;
      const created = await upload(repoId, [
        "Employers Liability Certificate.pdf",
        "Fire Risk Assessment 2026.pdf",
        "Visitor log.xlsx",
      ]);
      // Documents published before L29 were never classified: reset them.
      await getDocumentTreeModel().updateMany(
        { _id: { $in: created.map((c) => c.id) } },
        {
          $set: {
            "documentData.evidenceType": null,
            "documentData.evidenceSetBy": null,
            "documentData.evidenceSetAt": null,
            "documentData.evidenceSuggestion": null,
          },
        }
      );

      const suggest = await request(ctx!.app)
        .post("/api/v1/document-management/evidence/suggest")
        .send({ limit: 50 });
      expect(suggest.status).toBe(200);
      expect(suggest.body.data).toMatchObject({ scanned: 3, suggested: 3, remaining: 0, source: "rules" });

      const listed = await request(ctx!.app).get("/api/v1/document-management/evidence/suggestions");
      expect(listed.status).toBe(200);
      const byName = Object.fromEntries(
        (listed.body.data.items as Array<{ name: string; repositoryName: string; suggestion: { type: string } }>).map(
          (row) => [row.name, row]
        )
      );
      expect(byName["Employers Liability Certificate.pdf"]).toMatchObject({
        repositoryName: "Insurance",
        suggestion: { type: "fin.insurance.el" },
      });
      expect(byName["Visitor log.xlsx"]!.suggestion.type).toBe("none");

      // Nothing counts until confirmed.
      let coverage = await request(ctx!.app).get("/api/v1/document-management/evidence/coverage");
      expect(coverage.body.data).toMatchObject({
        evidence: 0,
        suggested: 3,
        suggestedEvidence: 2,
        canConfirm: true,
      });

      const onlyNone = await request(ctx!.app).get(
        "/api/v1/document-management/evidence/suggestions?kind=none"
      );
      expect(onlyNone.body.data.total).toBe(1);
      expect(onlyNone.body.data.items[0].name).toBe("Visitor log.xlsx");

      const confirm = await request(ctx!.app)
        .post("/api/v1/document-management/evidence/confirm")
        .send({
          items: [
            { nodeId: created[0]!.id, evidenceType: "fin.insurance.el" },
            { nodeId: created[1]!.id, evidenceType: "fire.risk.assessment" },
            { nodeId: created[2]!.id, evidenceType: "none" },
          ],
        });
      expect(confirm.status).toBe(200);
      expect(confirm.body.data).toEqual({ confirmed: 3, evidence: 2 });

      coverage = await request(ctx!.app).get("/api/v1/document-management/evidence/coverage");
      expect(coverage.body.data).toMatchObject({
        total: 3,
        evidence: 2,
        notEvidence: 1,
        suggested: 0,
        unclassified: 0,
      });

      // A second run has nothing left to look at.
      const again = await request(ctx!.app).post("/api/v1/document-management/evidence/suggest").send({});
      expect(again.body.data).toMatchObject({ scanned: 0, remaining: 0 });
    });
  });
  describe("approval of controlled documents", () => {
    async function makeRepo(name = "Controlled") {
      const repo = await request(ctx!.app)
        .post("/api/v1/document-repositories")
        .send({ name, privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
      return repo.body.data.id as string;
    }
    const me = DEV_STUB_IDENTITY.subjectId;

    it.each(["Policy", "Standard operating procedure", "Process", "Legal"])(
      "a %s cannot be published without an approver",
      async (purpose) => {
        const repoId = await makeRepo();
        const res = await request(ctx!.app)
          .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
          .send({ data: [{ storageInfo: fileMeta, purpose }] });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(/need an approver/);
      }
    );

    it("a policy with an approver waits, then publishes once approved", async () => {
      const repoId = await makeRepo();
      const res = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
        .send({ data: [{ storageInfo: fileMeta, purpose: "Policy", authorisation: [me] }] });
      expect(res.status).toBe(201);
      const node = res.body.data.created[0];
      expect(node.status).toBe("Pending");

      const approved = await request(ctx!.app)
        .put(`/api/v1/document-repositories/${repoId}/nodes/${node.id}/authorisation/${node.documentData.authorisation[0].id}`)
        .send({ status: "Approved" });
      expect(approved.body.data.status).toBe("Published");

      // A new version of a policy also needs an approver.
      const version = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/nodes/${node.id}/new-version`)
        .send({ data: { storageInfo: { ...fileMeta, Key: "v2.pdf", key: "v2.pdf" } } });
      expect(version.status).toBe(400);

      const report = await request(ctx!.app).get("/api/v1/document-management/unapproved");
      expect(report.body.data.total).toBe(0);
    });

    it("blocks turning an unapproved live document into a policy", async () => {
      const repoId = await makeRepo();
      const res = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
        .send({ data: [{ storageInfo: fileMeta, purpose: "Document" }] });
      const nodeId = res.body.data.created[0].id as string;
      const changed = await request(ctx!.app)
        .put(`/api/v1/document-repositories/${repoId}/file-nodes/${nodeId}`)
        .send({ purpose: "Policy" });
      expect(changed.status).toBe(400);
    });

    it("reports existing unapproved policies and approves them in place", async () => {
      const repoId = await makeRepo("Legacy");
      // As imported from V4: published policy with no authorisation.
      const legacy = await getDocumentTreeModel().create({
        organizationId: DEV_STUB_ORGANIZATION_ID,
        repositoryId: repoId,
        reference: "DOC-10044",
        name: "Quality Policy.pdf",
        type: "document",
        status: "Published",
        documentData: { storageInfo: fileMeta, purpose: "Policy", authorisation: [], dvID: 1 },
        createdBy: "migration",
        createdOn: new Date(),
      });
      const legacyId = String(legacy._id);
      // Imported without its file: nobody can open or approve it, so hidden.
      await getDocumentTreeModel().create({
        organizationId: DEV_STUB_ORGANIZATION_ID,
        repositoryId: repoId,
        reference: "DOC-10045",
        name: "Lost Policy.pdf",
        type: "document",
        status: "Published",
        documentData: {
          storageInfo: { ...fileMeta, Key: "missing.pdf", key: "missing.pdf" },
          purpose: "Policy",
          authorisation: [],
          dvID: 1,
        },
        createdBy: "migration",
        createdOn: new Date(),
      });
      // Live in V4's data, but its repository was deleted there: orphaned.
      const goneRepo = await getDocumentRepositoryModel().create({
        organizationId: DEV_STUB_ORGANIZATION_ID,
        reference: "REP-271",
        name: "Testing",
        privacy: "Organisational",
        owners: [me],
        createdBy: "migration",
        createdOn: new Date(),
        deletedAt: new Date("2024-10-10"),
      });
      await getDocumentTreeModel().create({
        organizationId: DEV_STUB_ORGANIZATION_ID,
        repositoryId: String(goneRepo._id),
        reference: "DOC-10046",
        name: "Orphan Process.pdf",
        type: "document",
        status: "Published",
        documentData: { storageInfo: fileMeta, purpose: "Process", authorisation: [], dvID: 1 },
        createdBy: "migration",
        createdOn: new Date(),
      });
      // Only the legacy policy's file is in storage.
      const realOpen = MemoryObjectStorageAdapter.prototype.openObject;
      const openSpy = vi
        .spyOn(MemoryObjectStorageAdapter.prototype, "openObject")
        .mockImplementation(async function (this: MemoryObjectStorageAdapter, input) {
          if (input.key === fileMeta.Key) {
            return {
              body: Readable.from([Buffer.from("x")]),
              contentLength: 1,
              totalSize: 1,
              range: { start: 0, end: 0 },
            };
          }
          return realOpen.call(this, input);
        });
      onTestFinished(() => openSpy.mockRestore());

      let report = await request(ctx!.app).get("/api/v1/document-management/unapproved");
      expect(report.status).toBe(200);
      expect(report.body.data).toMatchObject({
        total: 1,
        items: [{ reference: "DOC-10044", purpose: "Policy", approval: "none", repositoryName: "Legacy" }],
      });
      expect(report.body.data.items).toHaveLength(1);

      const asked = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/nodes/${legacyId}/authorisation`)
        .send({ user: me });
      expect(asked.status).toBe(200);
      expect(asked.body.data.status).toBe("Published");
      report = await request(ctx!.app).get("/api/v1/document-management/unapproved");
      expect(report.body.data.items[0].approval).toBe("pending");
      expect(report.body.data.items[0].pendingApproverIds).toEqual([me]);

      const authId = asked.body.data.documentData.authorisation[0].id as string;
      const decided = await request(ctx!.app)
        .put(`/api/v1/document-repositories/${repoId}/nodes/${legacyId}/authorisation/${authId}`)
        .send({ status: "Approved" });
      expect(decided.status).toBe(200);
      expect(decided.body.data.status).toBe("Published");

      report = await request(ctx!.app).get("/api/v1/document-management/unapproved");
      expect(report.body.data.total).toBe(0);
    });
  });
  describe("certificates", () => {
    it("lists certificates from every module with type, place and expiry", async () => {
      const repo = await request(ctx!.app)
        .post("/api/v1/document-repositories")
        .send({ name: "Tender library", privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
      const repoId = repo.body.data.id as string;
      const Tree = getDocumentTreeModel();
      const base = {
        organizationId: DEV_STUB_ORGANIZATION_ID,
        repositoryId: repoId,
        type: "document",
        status: "Published",
        parentNodeId: null,
        createdBy: DEV_STUB_IDENTITY.subjectId,
        createdOn: new Date(),
      };
      const doc = (reference: string, name: string, extra: Record<string, unknown>) =>
        Tree.create({
          ...base,
          reference,
          name,
          documentData: { storageInfo: fileMeta, purpose: "Document", authorisation: [], dvID: 1, ...extra },
        });
      await doc("DOC-1", "ISO 9001 Quality", {
        sourceModule: "tender",
        sourceKey: "tender:certificate:c1",
        evidenceType: "cert.iso9001",
        reviewDate: new Date("2027-03-01"),
      });
      await doc("DOC-2", "Ana — First aid — cert.pdf", {
        sourceModule: "training",
        sourceKey: "training:record:r1",
        sourceLabel: "Ana",
      });
      await doc("DOC-3", "EQ-1 — LOLER — certificate", {
        sourceModule: "inventory",
        sourceKey: "inventory:check:a1:LOLER:2026-01-01",
      });
      // Not certificates: a tender policy and a training session handout.
      await doc("DOC-4", "H&S policy", { sourceModule: "tender", sourceKey: "tender:policy:p1" });
      await doc("DOC-5", "Slides", { sourceModule: "training", sourceKey: "training:session:s1:a1" });
      // A certificate whose file never made it to storage is hidden.
      await doc("DOC-6", "Lost cert", {
        storageInfo: { ...fileMeta, Key: "missing.pdf", key: "missing.pdf" },
        sourceModule: "tender",
        sourceKey: "tender:certificate:c2",
      });

      const realOpen = MemoryObjectStorageAdapter.prototype.openObject;
      const openSpy = vi
        .spyOn(MemoryObjectStorageAdapter.prototype, "openObject")
        .mockImplementation(async function (this: MemoryObjectStorageAdapter, input) {
          if (input.key === fileMeta.Key) {
            return { body: Readable.from([Buffer.from("x")]), contentLength: 1, totalSize: 1, range: { start: 0, end: 0 } };
          }
          return realOpen.call(this, input);
        });
      onTestFinished(() => openSpy.mockRestore());

      const res = await request(ctx!.app).get("/api/v1/document-management/certificates");
      expect(res.status).toBe(200);
      expect(res.body.data.counts).toEqual({ company: 1, training: 1, equipment: 1 });
      const byRef = Object.fromEntries(
        (res.body.data.items as Array<{ reference: string }>).map((row) => [row.reference, row])
      );
      expect(Object.keys(byRef).sort()).toEqual(["DOC-1", "DOC-2", "DOC-3"]);
      expect(byRef["DOC-1"]).toMatchObject({
        category: "company",
        evidenceType: "cert.iso9001",
        sourceModule: "tender",
        repositoryName: "Tender library",
      });
      expect(new Date((byRef["DOC-1"] as { expires: string }).expires).toISOString()).toBe(
        "2027-03-01T00:00:00.000Z"
      );
      expect(byRef["DOC-2"]).toMatchObject({ category: "training", sourceLabel: "Ana", expires: null });
      expect(byRef["DOC-3"]).toMatchObject({ category: "equipment", sourceModule: "inventory" });
    });
  });
  describe("version history", () => {
    it("lists every version of an imported family that has no threadId", async () => {
      const { repoId } = await createRepoWithDocument();
      const Tree = getDocumentTreeModel();
      const base = {
        organizationId: DEV_STUB_ORGANIZATION_ID,
        repositoryId: repoId,
        name: "Fire Procedure.docx",
        type: "document",
        parentNodeId: null,
        createdBy: "migration",
        createdOn: new Date("2025-01-01"),
      };
      const approval = [{ userId: "approver-1", status: "Approved", handledOn: new Date(), message: "" }];
      await Tree.create({
        ...base,
        reference: "DOC-1",
        status: "Archived",
        documentData: { storageInfo: fileMeta, dvID: 1, threadId: "", authorisation: approval },
      });
      const current = await Tree.create({
        ...base,
        reference: "DOC-2",
        status: "Published",
        documentData: {
          storageInfo: { ...fileMeta, Key: "v2", key: "v2" },
          dvID: 2,
          threadId: "",
          changeNote: "Added evacuation map",
          authorisation: approval,
        },
      });

      const res = await request(ctx!.app).get(
        `/api/v1/document-repositories/${repoId}/nodes/${String(current._id)}/versions`
      );
      expect(res.status).toBe(200);
      expect(res.body.data.map((v: { reference: string }) => v.reference)).toEqual(["DOC-1", "DOC-2"]);
      expect(res.body.data[1].documentData).toMatchObject({
        changeNote: "Added evacuation map",
        authorisation: [{ userId: "approver-1", status: "Approved" }],
      });
    });

    it("refuses a new version with no change note", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      const res = await request(ctx!.app)
        .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/new-version`)
        .send({ data: { storageInfo: { ...fileMeta, Key: "v2", key: "v2" } } });
      expect(res.status).toBe(400);
    });
  });

  describe("recycle bin for documents", () => {
    it("lists a binned document with who binned it and restores it", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      const binned = await request(ctx!.app).delete(
        `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/soft`
      );
      expect(binned.status).toBe(200);

      const bin = await request(ctx!.app).get("/api/v1/document-management/bin");
      expect(bin.status).toBe(200);
      expect(bin.body.data.retentionDays).toBe(30);
      expect(bin.body.data.items).toHaveLength(1);
      const row = bin.body.data.items[0];
      expect(row).toMatchObject({
        id: nodeId,
        repositoryId: repoId,
        repositoryName: "Library",
        type: "document",
        versions: 1,
        deletedBy: DEV_STUB_IDENTITY.subjectId,
      });
      expect(row.deletedByName).toBeTruthy();
      const days =
        (new Date(row.restorableUntil).getTime() - new Date(row.deletedAt).getTime()) /
        86_400_000;
      expect(days).toBe(30);

      const restored = await request(ctx!.app).put(
        `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/restore`
      );
      expect(restored.status).toBe(200);
      expect(restored.body.data.deletedAt).toBeNull();
      const after = await request(ctx!.app).get("/api/v1/document-management/bin");
      expect(after.body.data.items).toHaveLength(0);
    });

    it("refuses to restore after 30 days and hides it from the bin", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      await request(ctx!.app).delete(
        `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/soft`
      );
      await getDocumentTreeModel().updateOne(
        { _id: nodeId },
        { $set: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } }
      );
      const bin = await request(ctx!.app).get("/api/v1/document-management/bin");
      expect(bin.body.data.items).toHaveLength(0);
      const restored = await request(ctx!.app).put(
        `/api/v1/document-repositories/${repoId}/nodes/${nodeId}/restore`
      );
      expect(restored.status).toBe(409);
    });

    it("restoring a binned repository brings its documents back", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      await request(ctx!.app).delete(`/api/v1/document-repositories/${repoId}/soft`);
      // Shown as the repository, not as loose documents.
      const bin = await request(ctx!.app).get("/api/v1/document-management/bin");
      expect(bin.body.data.items).toHaveLength(0);

      const restored = await request(ctx!.app).put(
        `/api/v1/document-repositories/${repoId}/restore`
      );
      expect(restored.status).toBe(200);
      expect(restored.body.data.deletedBy).toBeNull();
      const node = await getDocumentTreeModel().findById(nodeId).lean();
      expect(node?.deletedAt).toBeNull();
    });

    it("restores documents of a repository binned before the flag existed", async () => {
      const { repoId, nodeId } = await createRepoWithDocument();
      const binnedAt = new Date(Date.now() - 86_400_000);
      await getDocumentRepositoryModel().updateOne(
        { _id: repoId },
        { $set: { deletedAt: binnedAt } }
      );
      // Old bin: no deletedWithRepository field, stamped a moment after the repo.
      await getDocumentTreeModel().collection.updateOne(
        { _id: new mongoose.Types.ObjectId(nodeId) },
        { $set: { deletedAt: new Date(binnedAt.getTime() + 5) }, $unset: { deletedWithRepository: "" } }
      );
      const restored = await request(ctx!.app).put(
        `/api/v1/document-repositories/${repoId}/restore`
      );
      expect(restored.status).toBe(200);
      const node = await getDocumentTreeModel().findById(nodeId).lean();
      expect(node?.deletedAt).toBeNull();
    });
  });
});
