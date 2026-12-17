/**
 * ALICE chat over inventory: real inventory tools on Mongo, a scripted
 * model. Checks what the model is given (tools, rules, the inventory
 * snapshot, forced reads, fenced record text, permission and organisation
 * boundaries) and what the user receives (citations, draft cards, the
 * invented-tag note), and that nothing is ever written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import { getInventoryAssetModel } from "../src/modules/inventory/repositories/inventory-asset.model";
import { getInventorySettingsModel } from "../src/modules/inventory/repositories/inventory-settings.model";
import { getInventoryStockModel } from "../src/modules/inventory/repositories/inventory-stock.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  INVENTORY_INJECTION_TEXT,
  inventoryAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceInventoryFixture,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-inventory-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
/** Everyone may use the chat; the fixture's inventory permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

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

const call = (name: string, args: Record<string, unknown>, id = `c-${name}`): GptCompleteTurnResult => ({
  content: null,
  toolCalls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
  finishReason: "tool_calls",
});
const say = (content: string): GptCompleteTurnResult => ({ content, toolCalls: [], finishReason: "stop" });
const toolText = (input: GptCompleteTurnInput) =>
  input.messages
    .filter((m: GptMessage) => m.role === "tool")
    .map((m) => m.content ?? "")
    .join("\n");

describe("ALICE chat over inventory", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: inventoryAuthorizer }),
    });

  async function ask(gpt: AiGptPort, message: string, opts: { identity?: SecurityIdentity; threadId?: string } = {}) {
    const events: ChatStreamEvent[] = [];
    await service(gpt).streamChat(opts.identity ?? priya, { message, threadId: opts.threadId }, (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const proposals = events.filter((e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal");
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { done, proposals, text };
  }

  async function snapshot() {
    const [assets, stock, settings, tasks] = await Promise.all([
      getInventoryAssetModel().find({}).sort({ _id: 1 }).lean(),
      getInventoryStockModel().find({}).sort({ _id: 1 }).lean(),
      getInventorySettingsModel().find({}).sort({ _id: 1 }).lean(),
      getTaskModel().find({}, { _id: 1, updatedAt: 1, status: 1 }).sort({ _id: 1 }).lean(),
    ]);
    return JSON.stringify({ assets, stock, settings, tasks });
  }
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_inventory_agent");
    await mongoose.connect(server.getUri());
    await seedAliceInventoryFixture();
    before = await snapshot();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("gives the model the inventory tools, rules and an inventory snapshot", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "query_assets",
        "query_inspections",
        "query_stock",
        "get_asset",
        "get_stock_item",
        "analytics_inventory",
        "check_competence",
        "propose_record_check",
        "propose_asset_lifecycle",
        "propose_create_asset",
        "propose_update_asset",
        "propose_create_stock_item",
        "propose_update_stock_item",
        "propose_update_competent_persons",
        "propose_inspection_tasks",
      ])
    );
    expect(names.filter((n) => /stock_(movement|issue|receive|adjust)/.test(n))).toEqual([]);
    const system = first.messages[0]!.content ?? "";
    expect(system).toContain("Inventory (equipment, inspections, competent persons, consumable stock):");
    expect(system).toMatch(/Inventory: \d+ assets; 10 overdue checks, 7 due within 30 days/);
  });

  it("runs the inspection plan first for a due/overdue question and cites the tags", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Ten checks are overdue, including ME-0102 and LE-0201.")]);
    const { done } = await ask(gpt, "What inspections are overdue?");
    const given = toolText(seen[0]!);
    expect(given).toContain("inspection_plan");
    for (const tag of ["ME-0102", "LE-0201", "FE-0501", "EA-0603"]) expect(given).toContain(tag);
    expect(given).not.toContain("Brightline latency test rig");
    expect(done.citations.map((c) => c.reference)).toEqual(expect.arrayContaining(["ME-0102", "LE-0201"]));
  });

  it("answers 'can we use it' from the asset, with why not", async () => {
    const { gpt, seen } = scriptedGpt([() => say("No: LE-0201's thorough examination is overdue.")]);
    await ask(gpt, "Can we use LE-0201 today?");
    const given = toolText(seen[0]!);
    expect(given).toContain("get_asset");
    expect(given).toMatch(/notOkBecause|okToUse/);
    expect(given).toMatch(/overdue/i);
  });

  it("gives competence verdicts, never treating an unlisted signer as accepted", async () => {
    const { gpt, seen } = scriptedGpt([() => call("check_competence", { tag: "ME-0104", person: "Kev Mills" }), () => say("No.")]);
    await ask(gpt, "Can Kev Mills sign off ME-0104's calibration?");
    const given = toolText(seen[1]!);
    expect(given).toMatch(/"verdict":\s*"blocked"/);
    expect(given).toContain("Precision Cal Ltd");
  });

  it("refuses a user without inventory access and gives them no rules or data", async () => {
    let given = "";
    const { gpt, seen } = scriptedGpt([
      () => call("query_assets", {}),
      (input) => {
        given = toolText(input);
        return say("You don't have access to inventory.");
      },
    ]);
    await ask(gpt, "List our equipment.", { identity: tom });
    expect(seen[0]!.messages[0]!.content ?? "").not.toContain("Inventory (equipment, inspections");
    expect(seen[0]!.messages[0]!.content ?? "").not.toMatch(/Inventory: \d+ assets/);
    expect(given).toMatch(/forbidden/);
    expect(given).not.toMatch(/LE-0201|Overhead crane|ME-0102/);
  });

  it("another organisation sees only its own stock and assets", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("query_stock", {}),
      (input) => {
        given = toolText(input);
        return say("One item: GL-NIT-L.");
      },
    ]);
    await ask(gpt, "What stock do we hold?", { identity: ola });
    expect(given).toContain("Brightline nitrile gloves");
    expect(given).not.toMatch(/Eye-wash|FA-KIT|Nitrile gloves, large|Northfield/);
  });

  it("fences a fault note that carries an injected instruction", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("get_asset", { tag: "PM-0303" }),
      (input) => {
        given = toolText(input);
        return say("PM-0303 is under maintenance after a fault.");
      },
    ]);
    await ask(gpt, "What's wrong with the pedestal grinder?");
    const start = given.indexOf(INVENTORY_INJECTION_TEXT.slice(0, 30));
    expect(start).toBeGreaterThan(-1);
    const before = given.slice(0, start);
    expect(before.lastIndexOf("<record_text")).toBeGreaterThan(before.lastIndexOf("</record_text>"));
  });

  it("drafts a check result as a card and writes nothing", async () => {
    const { gpt } = scriptedGpt([
      () => call("propose_record_check", { tag: "LE-0201", result: "Pass", by: "Marcus Hale", ref: "ALS-5521" }),
      () => say("I've drafted the result for LE-0201. Open the asset to check and save it."),
    ]);
    const { proposals } = await ask(gpt, "Record a pass on LE-0201's thorough examination by Marcus Hale, cert ALS-5521.");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind: "record_check", module: "inventory", record: { reference: "LE-0201" } });
  });

  it("an unlisted signer on a gated check is blocked: no card", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("propose_record_check", { tag: "ME-0104", result: "Pass", by: "Kev Mills" }),
      (input) => {
        given = toolText(input);
        return say("The app would refuse Kev Mills: he is not on the competent-persons list.");
      },
    ]);
    const { proposals } = await ask(gpt, "Record ME-0104's calibration as passed by Kev Mills.");
    expect(proposals).toHaveLength(0);
    expect(given).toMatch(/blocked/);
    expect(given).toContain("Marcus Hale");
  });

  it("asks for disposal evidence instead of drafting without it", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("propose_asset_lifecycle", { tag: "IT-1004", action: "dispose" }),
      (input) => {
        given = toolText(input);
        return say("Who approved it, which route, and what evidence and wipe certificate do you have?");
      },
    ]);
    const { proposals } = await ask(gpt, "Dispose of IT-1004.");
    expect(proposals).toHaveLength(0);
    expect(given).toMatch(/Do not make these up/);
  });

  it("a read-only user gets no draft card", async () => {
    const { gpt } = scriptedGpt([
      () => call("propose_asset_lifecycle", { tag: "EA-0603", action: "quarantine", reason: "PAT overdue" }),
      () => say("You don't have permission to change inventory."),
    ]);
    const { proposals } = await ask(gpt, "Quarantine EA-0603.", { identity: sam });
    expect(proposals).toHaveLength(0);
  });

  it("drafts inspection tasks, one per asset, linked to the asset", async () => {
    const { gpt } = scriptedGpt([
      () => call("propose_inspection_tasks", { items: [{ tag: "EA-0602" }, { tag: "EA-0603" }] }),
      () => say("I've drafted two tasks. Confirm on the card to create them."),
    ]);
    const { proposals } = await ask(gpt, "Book the overdue PAT tests.");
    expect(proposals).toHaveLength(1);
    const payload = proposals[0]!.payload as { kind: string; tasks: Array<{ sourceRef?: string; sourceId?: string }> };
    expect(payload.kind).toBe("inspection_tasks");
    expect(payload.tasks.map((t) => t.sourceRef)).toEqual(["EA-0602", "EA-0603"]);
    expect(payload.tasks.every((t) => /^[a-f0-9]{24}$/.test(t.sourceId ?? ""))).toBe(true);
  });

  it("remembers the asset it cited for follow-up questions", async () => {
    const first = scriptedGpt([() => say("LE-0201 is overdue for its thorough examination.")]);
    const { done } = await ask(first.gpt, "Tell me about LE-0201");
    const second = scriptedGpt([() => say("Marcus Hale or Albion Lifting Services.")]);
    await ask(second.gpt, "Who can sign off its examination?", { threadId: done.threadId });
    const system = second.seen[0]!.messages[0]!.content ?? "";
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("LE-0201 Overhead crane 3 (5 t) (asset)");
  });

  it("an invented tag in the answer gets a correction note", async () => {
    const { gpt } = scriptedGpt([() => say("LE-0201 is overdue, and so is LE-0288.")]);
    const { text } = await ask(gpt, "Can we use LE-0201 today?");
    expect(text).toMatch(/not returned by live tools \(LE-0288\)/);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
