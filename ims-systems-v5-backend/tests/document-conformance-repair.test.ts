import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import {
  getDocumentSignatureModel,
  getDocumentTreeModel,
} from "../src/modules/document-management";
import {
  conformanceFrom,
  recomputeDocumentConformance,
} from "../src/modules/document-management/lib/recompute-conformance";

const ORG = "64b000000000000000000001";

async function seedDocument(name: string, conformance: number) {
  const doc = await getDocumentTreeModel().create({
    organizationId: ORG,
    repositoryId: "64b0000000000000000000aa",
    reference: `DOC-${name}`,
    name,
    type: "document",
    status: "Published",
    documentData: {
      storageInfo: { Name: name, Key: name, key: name, Bucket: "b" },
      conformance,
    },
    createdBy: "migration",
    createdOn: new Date(),
  });
  return String(doc._id);
}

async function seedSignature(documentNodeId: string, status: string, n: number) {
  await getDocumentSignatureModel().collection.insertOne({
    organizationId: ORG,
    repositoryId: "64b0000000000000000000aa",
    documentNodeId,
    inviteeType: "email",
    email: `signer${n}@example.com`,
    displayName: `Signer ${n}`,
    status,
    signatureLocations: [],
    createdBy: "migration",
  });
}

describe("conformance repair after V4 import", () => {
  let ctx: TestContext | undefined;
  beforeAll(async () => {
    ctx = await createTestApp();
  }, 60_000);
  afterAll(async () => {
    if (ctx) await ctx.cleanup();
  });
  beforeEach(async () => {
    await getDocumentTreeModel().deleteMany({});
    await getDocumentSignatureModel().deleteMany({});
  });

  it("signed ÷ invited, -1 when nobody is invited", () => {
    expect(conformanceFrom(0, 0)).toBe(-1);
    expect(conformanceFrom(3, 1)).toBe(33);
    expect(conformanceFrom(2, 2)).toBe(100);
  });

  it("resets a phantom 100% and corrects partial counts", async () => {
    const phantom = await seedDocument("phantom.pdf", 100);
    const half = await seedDocument("half.pdf", 100);
    const fine = await seedDocument("fine.pdf", -1);
    await seedSignature(half, "Signed", 1);
    await seedSignature(half, "Pending", 2);

    const dry = await recomputeDocumentConformance({ apply: false, organizationId: ORG });
    expect(dry.checked).toBe(3);
    expect(dry.fixes.map((f) => [f.name, f.actual]).sort()).toEqual([
      ["half.pdf", 50],
      ["phantom.pdf", -1],
    ]);
    const untouched = await getDocumentTreeModel().findById(phantom).lean();
    expect(untouched?.documentData?.conformance).toBe(100);

    await recomputeDocumentConformance({ apply: true, organizationId: ORG });
    const read = async (id: string) =>
      (await getDocumentTreeModel().findById(id).lean())?.documentData?.conformance;
    expect(await read(phantom)).toBe(-1);
    expect(await read(half)).toBe(50);
    expect(await read(fine)).toBe(-1);
  });
});
