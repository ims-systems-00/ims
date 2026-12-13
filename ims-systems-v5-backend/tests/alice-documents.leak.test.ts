/**
 * ALICE must never surface documents the user cannot see in the UI:
 * other organisations, private repositories, or (by default) old versions.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAiContextAdapter } from "../src/modules/ai/adapters/context.adapter";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DOC_DRAFT,
  DOC_ORG,
  DOC_OTHER_ORG,
  DOC_POLICY,
  DOC_POLICY_OLD,
  DOC_PRIVATE,
  OTHER_USER,
  VIEWER,
  seedAliceDocsFixture,
} from "./helpers/alice-docs-fixture";

const allowAll = { allow: async () => true } as unknown as Authorizer;
const denyAll = { allow: async () => false } as unknown as Authorizer;
const noSearch = {
  search: async () => ({ items: [] }),
} as never;

const viewer = {
  subjectId: VIEWER,
  organizationId: DOC_ORG,
} as SecurityIdentity;
const owner = {
  subjectId: OTHER_USER,
  organizationId: DOC_ORG,
} as SecurityIdentity;

describe("ALICE document reads respect permissions", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_docs_leak");
    await mongoose.connect(server.getUri());
    await seedAliceDocsFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  const adapter = () =>
    createAiContextAdapter({ authorizer: allowAll, search: noSearch });

  it("search returns only current, visible, same-org documents", async () => {
    const cards = await adapter().searchDocuments!({
      organizationId: DOC_ORG,
      identity: viewer,
      query: "Security",
      limit: 8,
    });
    const ids = cards.map((c) => c.id);
    expect(ids).toContain(DOC_POLICY);
    expect(ids).not.toContain(DOC_PRIVATE);
    expect(ids).not.toContain(DOC_OTHER_ORG);
    expect(ids).not.toContain(DOC_POLICY_OLD);
    expect(ids).not.toContain(DOC_DRAFT);
  });

  it("the owner of a private repository still finds their document", async () => {
    const cards = await adapter().searchDocuments!({
      organizationId: DOC_ORG,
      identity: owner,
      query: "Salary",
      limit: 8,
    });
    expect(cards.map((c) => c.id)).toEqual([DOC_PRIVATE]);
  });

  it("get by id refuses a private document and another org's document", async () => {
    const a = adapter();
    const priv = await a.getRecordCard({
      organizationId: DOC_ORG,
      identity: viewer,
      module: "documents",
      id: DOC_PRIVATE,
    });
    const other = await a.getRecordCard({
      organizationId: DOC_ORG,
      identity: viewer,
      module: "documents",
      id: DOC_OTHER_ORG,
    });
    expect(priv).toBeNull();
    expect(other).toBeNull();
  });

  it("list hides private documents", async () => {
    const cards = await adapter().listOpenByModule({
      organizationId: DOC_ORG,
      identity: viewer,
      module: "documents",
      limit: 8,
    });
    expect(cards.map((c) => c.id)).not.toContain(DOC_PRIVATE);
  });

  it("no module permission means no documents", async () => {
    const cards = await createAiContextAdapter({
      authorizer: denyAll,
      search: noSearch,
    }).searchDocuments!({
      organizationId: DOC_ORG,
      identity: viewer,
      query: "Security",
    });
    expect(cards).toEqual([]);
  });
});
