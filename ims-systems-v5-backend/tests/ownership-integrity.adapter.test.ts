import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createOwnershipIntegrityAdapter } from "../src/modules/users/adapters/ownership-integrity.adapter";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { getAiResponseModel } from "../src/modules/ai/repositories/ai-response.model";
import { getAuditModel } from "../src/modules/audits/repositories/audit.model";
import { getDocumentTreeModel } from "../src/modules/document-management/repositories/document-tree.model";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { getManagementReviewModel } from "../src/modules/management-reviews/repositories/management-review.model";
import { getOfiModel } from "../src/modules/ofi/repositories/ofi.model";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";
import { getRiskModel } from "../src/modules/risks/repositories/risk.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";

const col = (model: { collection: { collectionName: string } }) =>
  mongoose.connection.db!.collection(model.collection.collectionName);

const ORG = "000000000000000000000001";
const SRC = "100000000000000000000001";
const DST = "100000000000000000000002";

describe("ownership integrity adapter (real Mongo)", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_ownership_integrity");
    await mongoose.connect(server.getUri());
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("check is clean after transfer", async () => {
    const base = { organizationId: ORG, deletedAt: null };
    await col(getRiskModel()).insertOne({ ...base, ownerId: SRC });
    await col(getIncidentModel()).insertOne({ ...base, ownerId: SRC });
    await col(getOfiModel()).insertOne({ ...base, ownerId: SRC });
    await col(getAuditModel()).insertOne({ ...base, auditorId: SRC });
    await col(getTaskModel())
      .insertOne({ ...base, assignees: [{ userId: SRC }, { userId: DST }] });
    await col(getManagementReviewModel())
      .insertOne({ ...base, attendees: [SRC, DST] });
    await col(getDocumentTreeModel())
      .insertOne({ ...base, documentData: { owners: [SRC] } });
    await col(getAiResponseModel())
      .insertOne({ organizationId: ORG, createdBy: SRC });
    await col(getOrganisationModel()).insertOne({
      _id: new mongoose.Types.ObjectId(ORG),
      createdBy: SRC,
    });

    const adapter = createOwnershipIntegrityAdapter();
    const before = await adapter.check({ organizationId: ORG, userId: SRC });
    expect(before.modules).toHaveLength(9);
    expect(before.modules).toContain("Organisation");
    await adapter.transfer({
      organizationId: ORG,
      sourceUserId: SRC,
      destinationUserId: DST,
      initiatorUserId: DST,
    });
    const after = await adapter.check({ organizationId: ORG, userId: SRC });
    expect(after.modules).toEqual([]);
    expect(after.hasOwnedData).toBe(false);
    const org = await col(getOrganisationModel()).findOne({
      _id: new mongoose.Types.ObjectId(ORG),
    });
    expect(org?.createdBy).toBe(DST);
  }, 60_000);
});
