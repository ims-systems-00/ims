/**
 * ALICE × Inventory orchestration: clear equipment, inspection, competence
 * and stock asks run the right inventory tool first; a tag-shaped word is
 * read as an asset only when it is one; inventory words route to the
 * inventory module; the rules and the organisation snapshot are given only
 * to users who can read inventory; invented asset tags are caught.
 * Facts come from helpers/alice-inventory-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyAliceCitations } from "../src/modules/ai/lib/citation-verifier";
import { assetTagIn, emptyRetryTool, resolveRegisterForcedTool } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService, INVENTORY_RULES, recentRegisterRecordsBlock } from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent } from "../src/modules/ai/types/chat";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import { inventoryAuthorizer, RK_ORG, seedAliceInventoryFixture, USER_PRIYA, USER_TOM } from "./helpers/alice-inventory-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;

const forced = (q: string) => {
  const f = resolveRegisterForcedTool(q);
  return f ? { name: f.name, ...(f.args as Record<string, unknown>) } : null;
};

describe("forced inventory tools for clear asks", () => {
  it.each([
    ["What's overdue for calibration?", { name: "analytics_inventory", view: "inspection_plan" }],
    ["Which LOLER thorough examinations are due this month?", { name: "analytics_inventory", view: "inspection_plan" }],
    ["Any PAT testing coming up?", { name: "analytics_inventory", view: "inspection_plan" }],
    ["Are we behind on equipment inspections?", { name: "analytics_inventory", view: "inspection_plan" }],
    ["Who can sign off LOLER examinations?", { name: "analytics_inventory", view: "competence_coverage" }],
    ["Is our competent persons list right?", { name: "analytics_inventory", view: "competence_coverage" }],
    ["Are we running out of gloves?", { name: "analytics_inventory", view: "stock_health" }],
    ["Which consumables need reordering?", { name: "analytics_inventory", view: "stock_health" }],
    ["What equipment is quarantined?", { name: "query_assets", stage: ["Quarantined"] }],
    ["Can we use the forklift today?", { name: "query_assets", text: "forklift" }],
    ["Is the pallet truck safe to use?", { name: "query_assets", text: "pallet truck" }],
    ["Tell me about LE-0201", { name: "get_asset", tag: "LE-0201" }],
    ["is le-0201 ok to use?", { name: "get_asset", tag: "LE-0201" }],
    ["Who can do the thorough examination on LE-0201?", { name: "check_competence", tag: "LE-0201" }],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("other modules' references are never asset tags", () => {
    expect(assetTagIn("What happened with RK-014 and INC-008?")).toBeNull();
    expect(assetTagIn("Show AUD-004, OFI-010, DOC-012 and TSK-902")).toBeNull();
    expect(assetTagIn("ISO-9001 and BS-5839 duties")).toBeNull();
    expect(assetTagIn("Compare RK-014 with ME-0103")).toBe("ME-0103");
    expect(forced("Summarise RK-014")).toBeNull();
    expect(forced("What are the open NCs on AUD-013?")).toBeNull();
  });

  it("leaves risk, audit, document and people asks alone", () => {
    expect(forced("Which incidents keep happening?")).toMatchObject({ view: "repeat_incidents" });
    expect(forced("Which audits are overdue?")).toMatchObject({ name: "query_audits" });
    expect(forced("What does our calibration procedure say?")).toBeNull();
    expect(forced("Can Pat review the risk?")).toBeNull();
    // Tasks have their own forced view (Tasks Phase 4), never an inventory one.
    expect(forced("Which tasks are overdue?")).toMatchObject({ name: "analytics_tasks", view: "overdue" });
    expect(forced("Who are our biggest stockholders?")).toBeNull();
  });

  it("an empty inventory answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("What's overdue for calibration?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "risks calibration" }))).toBeNull();
  });
});

describe("inventory words route to the inventory module", () => {
  it.each([
    ["When is the forklift's LOLER due?", "inventory"],
    ["Is the calibration up to date?", "inventory"],
    ["How much stock of eye-wash do we have?", "inventory"],
    ["Who is a competent person for pressure systems?", "inventory"],
    ["Any incidents with the forklift?", "incidents"],
    ["Which documents expired?", "documents"],
    ["Which audits are overdue?", "audits"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });

  it("the inventory page is a module hint", () => {
    expect(routeChatIntent({ message: "what needs doing here?", pageHint: "inventory" }).primaryModule).toBe("inventory");
  });
});

describe("rules, follow-ups and citations", () => {
  it("states the verdict words, the separate stock flags and the draft rules", () => {
    for (const w of ["blocked = the app will refuse", "not_verified", "NOT the same as not competent", "didYouMean", "operator licence"]) {
      expect(INVENTORY_RULES).toContain(w);
    }
    expect(INVENTORY_RULES).toMatch(/low and expiring at once/);
    expect(INVENTORY_RULES).toMatch(/Never give a readiness score/);
    expect(INVENTORY_RULES).toMatch(/quantities are never drafted/i);
    for (const t of [
      "propose_record_check",
      "propose_asset_lifecycle",
      "propose_create_asset",
      "propose_update_asset",
      "propose_create_stock_item",
      "propose_update_stock_item",
      "propose_update_competent_persons",
      "propose_inspection_tasks",
    ]) {
      expect(INVENTORY_RULES).toContain(t);
    }
  });

  it("remembers assets and stock items cited earlier", () => {
    const block = recentRegisterRecordsBlock([
      { role: "assistant", citations: [{ module: "inventory", id: "a", reference: "LE-0201", title: "Overhead crane 3", href: "/inventory?asset=a" }] },
      { role: "assistant", citations: [{ module: "inventory", id: "s", reference: "EW-SOL", title: "Eye-wash", href: "/inventory?view=stock&stock=s" }] },
    ]);
    expect(block).toContain("EW-SOL Eye-wash (stock item)");
    expect(block).toContain("LE-0201 Overhead crane 3 (asset)");
    expect(block).toContain("get_asset");
  });

  const card = (reference: string): AiContextCard =>
    ({ module: "inventory", id: `id-${reference}`, reference, title: reference, href: "/inventory" }) as AiContextCard;

  it("an invented tag with a known prefix is flagged; tools' and the user's own tags are not", () => {
    const answer = "LE-0201 is overdue. LE-0299 is fine. RK-014 is open. See also XY-1234.";
    const r = verifyAliceCitations(answer, [card("LE-0201"), card("RK-014")], { tagPrefixes: ["LE", "ME"] });
    expect(r.invented).toEqual(["LE-0299"]);
    const typed = verifyAliceCitations(answer, [card("LE-0201"), card("RK-014")], {
      tagPrefixes: ["LE", "ME"],
      alsoAllowed: "what about le-0299?",
    });
    expect(typed.ok).toBe(true);
    // Without prefixes (no inventory), tags are not checked at all.
    expect(verifyAliceCitations("LE-0299 is fine.", []).ok).toBe(true);
  });
});

type Step = (input: GptCompleteTurnInput) => GptCompleteTurnResult;
function scriptedGpt(steps: Step[]) {
  const seen: GptCompleteTurnInput[] = [];
  let i = 0;
  const gpt: AiGptPort = {
    async streamText() {},
    async generateText() {
      return "{}";
    },
    async completeTurn(input) {
      seen.push(input);
      const step = steps[Math.min(i, steps.length - 1)]!;
      i += 1;
      return step(input);
    },
  };
  return { gpt, seen };
}
const say = (content: string): GptCompleteTurnResult => ({ content, toolCalls: [], finishReason: "stop" });
const systemOf = (input: GptCompleteTurnInput) => input.messages.find((m: GptMessage) => m.role === "system")?.content ?? "";
const forcedCalls = (input: GptCompleteTurnInput) =>
  input.messages.flatMap((m: GptMessage) => (m.role === "assistant" && m.tool_calls ? m.tool_calls.map((c) => c.function) : []));

describe("with the fixture", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();
  const registers = () => createAliceRegisters({ authorizer: inventoryAuthorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok") {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer: inventoryAuthorizer,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: registers(),
    }).streamChat(identity, { message }, (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { first: seen[0]!, done, text };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the inventory snapshot, computed like the app", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(block).toMatch(
      /Inventory: \d+ assets; 10 overdue checks, 7 due within 30 days, 3 never recorded, 1 quarantined; 8 stock items: 3 low, 1 expired, 2 expiring within 30 days/
    );
  });

  it("no snapshot for a user without inventory access", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers() });
    expect(block).not.toMatch(/Inventory:/);
  });

  it("the inventory rules are given to readers only", async () => {
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Inventory (equipment, inspections");
    expect(systemOf((await ask(tom, "hello")).first)).not.toContain("Inventory (equipment, inspections");
  });

  it("a real tag is read first with get_asset", async () => {
    const { first } = await ask(priya, "Can we use LE-0201 today?");
    expect(forcedCalls(first)).toEqual([expect.objectContaining({ name: "get_asset", arguments: JSON.stringify({ tag: "LE-0201" }) })]);
    const tool = first.messages.find((m: GptMessage) => m.role === "tool")?.content ?? "";
    expect(tool).toContain("LE-0201");
  });

  it("a tag-shaped word that is not an asset is left to the model", async () => {
    const { first } = await ask(priya, "What about QQ-9999?");
    expect(forcedCalls(first).map((c) => c.name)).not.toContain("get_asset");
  });

  it("no tag lookup for a user who cannot read inventory", async () => {
    const { first } = await ask(tom, "Can we use LE-0201 today?");
    expect(forcedCalls(first).map((c) => c.name)).not.toContain("get_asset");
  });

  it("an invented tag in the answer gets a correction note", async () => {
    const { text } = await ask(priya, "Can we use LE-0201 today?", "LE-0201 is overdue; LE-0277 is fine.");
    expect(text).toMatch(/not returned by live tools \(LE-0277\)/);
    expect(text).not.toMatch(/\(LE-0201/);
  });
});
