import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose, { Schema } from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import {
  createReferenceSequence,
  getReferenceCounterModel,
  formatReference,
  highestReferenceNumber,
} from "../src/shared/sequence/next-reference";
import { createMemoryMongo } from "./helpers/memory-mongo";

// L16: sequential per-organisation references.
describe("reference sequence", () => {
  let server: MongoMemoryServer;
  const Thing = mongoose.model(
    "SeqThing",
    new Schema({ organizationId: String, reference: String }),
    "seq_things"
  );

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_reference_sequence");
    await mongoose.connect(server.getUri());
    await getCounters().syncIndexes();
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await server?.stop({ doCleanup: true, force: true }).catch(() => undefined);
  });
  const getCounters = () => getReferenceCounterModel();

  it("formats and parses numbers", () => {
    expect(formatReference("AUD", 42)).toBe("AUD-0042");
    expect(formatReference("AUD", 12345)).toBe("AUD-12345");
    expect(highestReferenceNumber("AUD", ["AUD-33", "AUD-MX8XSCWT-II0V", "aud-0101", "RK-900"])).toBe(101);
  });

  it("continues from the highest existing reference and is unique under concurrency", async () => {
    await Thing.create([
      { organizationId: "org-a", reference: "AUD-33" },
      { organizationId: "org-a", reference: "AUD-MX8XSCWT-II0V" },
      { organizationId: "org-b", reference: "AUD-0007" },
    ]);
    // A fresh sequence instance per "API process" shares the counter.
    const one = createReferenceSequence({ prefix: "AUD", model: () => Thing as never });
    const two = createReferenceSequence({ prefix: "AUD", model: () => Thing as never });
    const refs = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 ? one : two).next("org-a"))
    );
    expect(new Set(refs).size).toBe(10);
    expect([...refs].sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => formatReference("AUD", 34 + i))
    );
    expect(await one.next("org-b")).toBe("AUD-0008");
    expect(await one.next("org-c")).toBe("AUD-0001");
  });
  it("incidents raised from Inventory or ASL share the register's series (R4)", async () => {
    await Thing.create({ organizationId: "org-r4", reference: "INC-0007" });
    const register = createReferenceSequence({ prefix: "INC", model: () => Thing as never });
    const crossModule = createReferenceSequence({ prefix: "INC", model: () => Thing as never });
    expect(await register.next("org-r4")).toBe("INC-0008");
    expect(await crossModule.next("org-r4")).toBe("INC-0009");
    expect(await register.next("org-r4")).toBe("INC-0010");
  });
});
