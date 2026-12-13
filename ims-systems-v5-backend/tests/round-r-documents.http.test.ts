/**
 * Release 4 Dec 2026, round 3 documents: R11 (new version rules), R8
 * ("Reviewed, no change"), R13 (overdue review, folder dates inherited).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { getDocumentRepositoryModel } from "../src/modules/document-management/repositories/document-repository.model";
import {
  documentReviewState,
  listReviewableDocuments,
} from "../src/modules/document-management/lib/review-state";
import { fileExtension } from "../src/modules/document-management/services/document-management.service";
import { DEV_STUB_IDENTITY, DEV_STUB_ORGANIZATION_ID } from "../src/security";

const fileMeta = { Name: "policy.pdf", Key: "uuid-policy.pdf", key: "uuid-policy.pdf", Bucket: "ims-test-private" };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("round 3 documents (R8, R11, R13)", () => {
  let ctx: TestContext;
  const api = () => request(ctx.app);

  beforeAll(async () => {
    ctx = await createTestApp({ FILES_ENABLED: "true", FILES_PROVIDER: "memory", AWS_PRIVATE_BUCKET: "ims-test-private" });
  }, 60_000);
  afterAll(() => ctx?.cleanup());
  beforeEach(async () => {
    await getDocumentTreeModel().deleteMany({});
    await getDocumentRepositoryModel().deleteMany({});
  });

  async function publish(storageInfo = fileMeta) {
    const repo = await api()
      .post("/api/v1/document-repositories")
      .send({ name: "Library", privacy: "Organisational", owners: [DEV_STUB_IDENTITY.subjectId] });
    const repoId = repo.body.data.id as string;
    const files = await api()
      .post(`/api/v1/document-repositories/${repoId}/file-nodes`)
      .send({ data: [{ storageInfo, purpose: "Document" }] });
    return { repoId, nodeId: files.body.data.created[0].id as string };
  }

  it("R11: a renamed file of the same type is a new version; another type is refused clearly", async () => {
    const { repoId, nodeId } = await publish();
    const wrongType = await api()
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/new-version`)
      .send({ data: { storageInfo: { ...fileMeta, Name: "policy.docx", Key: "v2.docx", key: "v2.docx" }, changeNote: "Second issue" } });
    expect(wrongType.status).toBe(400);
    expect(wrongType.body.error.message).toMatch(/Upload a \.pdf file.*not \.docx/);

    const renamed = await api()
      .post(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/new-version`)
      .send({
        data: {
          storageInfo: { ...fileMeta, Name: "Policy (2026 issue).pdf", Key: "v2.pdf", key: "v2.pdf", Size: 1234.6 },
          changeNote: "Second issue",
        },
      });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(201);
    expect(renamed.body.data.status).toBe("Published");
    expect(renamed.body.data.name).toBe("policy.pdf");
    expect(renamed.body.data.documentData.dvID).toBe(2);
    expect(fileExtension("A.B.DOCX")).toBe("docx");
  });

  it("R8: reviewed with no change moves the review date on and is logged", async () => {
    const { repoId, nodeId } = await publish();
    const tooSoon = await api()
      .post(`/api/v1/document-repositories/${repoId}/file-nodes/${nodeId}/review`)
      .send({ outcome: "no-change", nextReviewDate: day(0) });
    expect(tooSoon.status).toBe(400);

    const next = day(365);
    const reviewed = await api()
      .post(`/api/v1/document-repositories/${repoId}/file-nodes/${nodeId}/review`)
      .send({ outcome: "no-change", nextReviewDate: next, note: "Still accurate" });
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(String(reviewed.body.data.documentData.reviewDate).slice(0, 10)).toBe(next);
    expect(reviewed.body.data.documentData.lastReviewedBy).toBe(DEV_STUB_IDENTITY.subjectId);

    const trail = await api().get(`/api/v1/document-repositories/${repoId}/nodes/${nodeId}/audit-trail`);
    expect(trail.status).toBe(200);
    const events = trail.body.data.events as Array<{ type: string; summary: string }>;
    expect(events.some((e) => e.type === "reviewed" && /no change needed/.test(e.summary))).toBe(true);
  });

  it("R13: a document without its own date inherits its folder's, and the state is overdue", async () => {
    const { repoId, nodeId } = await publish();
    const folder = await getDocumentTreeModel().create({
      organizationId: DEV_STUB_ORGANIZATION_ID,
      repositoryId: repoId,
      type: "folder",
      name: "Policies",
      reference: "FOL-1",
      parentNodeId: null,
      folderData: { reviewDate: new Date(`${day(-10)}T00:00:00Z`) },
      createdBy: "t",
      createdOn: new Date(),
    } as never);
    await getDocumentTreeModel().updateOne({ _id: nodeId }, { $set: { parentNodeId: String(folder._id) } });
    const docs = await listReviewableDocuments(DEV_STUB_ORGANIZATION_ID);
    expect(docs).toHaveLength(1);
    expect(docs[0]!.source).toBe("folder");
    expect(documentReviewState(docs[0]!.effectiveReviewDate, day(0))).toBe("overdue");
    expect(documentReviewState(`${day(10)}T00:00:00Z`, day(0))).toBe("due-soon");
    expect(documentReviewState(`${day(90)}T00:00:00Z`, day(0))).toBe("ok");
  });
});
