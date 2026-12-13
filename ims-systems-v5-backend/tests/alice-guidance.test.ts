/**
 * Industry-tailored UK guidance: the same question gets sector-specific
 * regulators and duties, the general UK duties are always kept, and the
 * tool reads the organisation's industry itself.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { getGuidance, sectorPackIdForIndustry, sectorPromptLines } from "../src/modules/ai/guidance";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_OTHER_ORG,
  USER_OTHER_ORG,
  USER_PRIYA,
  seedAliceRiskFixture,
} from "./helpers/alice-risk-fixture";

const text = (v: unknown) => JSON.stringify(v);

describe("guidance packs", () => {
  it("maps industries to sector packs", () => {
    expect(sectorPackIdForIndustry("Machinery")).toBe("manufacturing");
    expect(sectorPackIdForIndustry("Computer Software")).toBe("it");
    expect(sectorPackIdForIndustry("Hospitality")).toBe("hospitality");
    expect(sectorPackIdForIndustry("Hospital & Health Care")).toBe("healthcare");
    expect(sectorPackIdForIndustry("Newspapers")).toBe("office");
    expect(sectorPackIdForIndustry("Research")).toBeNull();
  });

  it("tailors reporting duties by sector and keeps the UK baseline", () => {
    const factory = text(getGuidance({ industry: "Machinery", topic: "reporting" }));
    const software = text(getGuidance({ industry: "Computer Software", topic: "reporting" }));
    expect(factory).toMatch(/COMAH/);
    expect(factory).toMatch(/0800 80 70 60/);
    expect(software).toMatch(/NIS/);
    expect(software).not.toMatch(/COMAH/);
    for (const t of [factory, software]) {
      expect(t).toMatch(/over-7-day/);
      expect(t).toMatch(/72 hours/);
      expect(t).toMatch(/iMS guidance \(UK\)/);
    }
  });

  it("focus narrows to the relevant duty", () => {
    const g = getGuidance({ industry: "Machinery", topic: "reporting", focus: "fracture" }) as {
      reportingDuties: Array<{ duty: string }>;
    };
    expect(g.reportingDuties.some((d) => /specified injury/.test(d.duty))).toBe(true);
  });

  it("standard clause guides", () => {
    const g = text(getGuidance({ industry: "Machinery", topic: "standard", standard: "ISO 45001" }));
    expect(g).toMatch(/10\.2/);
    expect(g).toMatch(/hierarchy of controls/i);
    expect(text(getGuidance({ industry: null, topic: "standard", standard: "ISO 99999" }))).toMatch(/not_found/);
  });

  it("prompt lines carry sector, scoring and priorities", () => {
    const lines = sectorPromptLines("Machinery").join("\n");
    expect(lines).toMatch(/Manufacturing, engineering and chemicals/);
    expect(lines).toMatch(/16-25 high/);
    expect(lines).toMatch(/P1 serious injury or dangerous occurrence/);
  });
});

describe("get_guidance tool", () => {
  let server: MongoMemoryServer;
  const allowAll = { allow: async () => true } as unknown as Authorizer;
  const registers = createAliceRegisters({ authorizer: allowAll });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_guidance");
    await mongoose.connect(server.getUri());
    await seedAliceRiskFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  const run = (organizationId: string, subjectId: string) =>
    executeAliceTool("get_guidance", JSON.stringify({ topic: "overview" }), {
      organizationId,
      identity: { subjectId, organizationId } as SecurityIdentity,
      context: new NoOpAiContextAdapter(),
      registers,
    });

  it("reads the organisation's own industry", async () => {
    const factory = JSON.parse((await run(RK_ORG, USER_PRIYA)).content);
    const software = JSON.parse((await run(RK_OTHER_ORG, USER_OTHER_ORG)).content);
    expect(factory.sector).toMatch(/Manufacturing/);
    expect(software.sector).toMatch(/IT, software/);
    expect(text(software.regulators)).toMatch(/ICO/);
  });
});
