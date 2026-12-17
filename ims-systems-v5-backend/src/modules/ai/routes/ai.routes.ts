import { Router } from "express";
import type { Authorizer } from "../../../security";
import {
  FallbackAiActorDirectoryAdapter,
  NoOpAiActivityAdapter,
  NoOpAiContextAdapter,
  NoOpAiGptAdapter,
  type AiActivityPort,
  type AiActorDirectoryPort,
  type AiContextPort,
  type AiGptPort,
} from "../ports";
import { createAiResponseRepository } from "../repositories/ai-response.repository";
import { createAiChatThreadRepository } from "../repositories/ai-chat-thread.repository";
import { createAiService, type AiService } from "../services/ai.service";
import {
  createAiChatService,
  type AiChatService,
} from "../services/ai-chat.service";
import { createAiController } from "../controllers/ai.controller";
import { createAiChatController } from "../controllers/ai-chat.controller";
import { createAiKnowledgeController } from "../controllers/ai-knowledge.controller";
import { getAiChatTraceModel } from "../repositories/ai-chat-trace.model";

export type AiRouterDeps = {
  authorizer: Authorizer;
  gpt?: AiGptPort;
  /** Stronger model for floating Alice chat (defaults to gpt). */
  chatGpt?: AiGptPort;
  activities?: AiActivityPort;
  actors?: AiActorDirectoryPort;
  context?: AiContextPort;
  chatModelId?: string;
  /** Public frontend origin (CLIENT_URL) for Alice deep links. */
  clientAppOrigin?: string;
  /** ALICE document knowledge (content search over documents). */
  knowledge?: import("../knowledge").AliceKnowledge | null;
  /** Risk + incident query layer. */
  registers?: import("../registers/service").AliceRegisters | null;
  /** Daily spending limits. */
  budget?: import("../services/ai-budget.service").AiBudget | null;
};

/**
 * Compose AI service for route mounting and cross-module adapters.
 */
export function createAiModule(deps: AiRouterDeps): {
  service: AiService;
  chat: AiChatService;
  router: Router;
} {
  const gpt = deps.gpt ?? new NoOpAiGptAdapter();
  const chatGpt = deps.chatGpt ?? gpt;
  const service = createAiService({
    repository: createAiResponseRepository(),
    authorizer: deps.authorizer,
    gpt,
    activities: deps.activities ?? new NoOpAiActivityAdapter(),
    actors: deps.actors ?? new FallbackAiActorDirectoryAdapter(),
  });
  const chat = createAiChatService({
    threads: createAiChatThreadRepository(),
    authorizer: deps.authorizer,
    gpt: chatGpt,
    context: deps.context ?? new NoOpAiContextAdapter(),
    modelId: deps.chatModelId,
    clientAppOrigin: deps.clientAppOrigin,
    knowledge: deps.knowledge ?? null,
    registers: deps.registers ?? null,
    budget: deps.budget ?? null,
    traces: {
      async record(trace) {
        await getAiChatTraceModel().create(trace);
      },
    },
  });
  const controller = createAiController(service);
  const chatController = createAiChatController(chat);
  const router = Router();

  router.post("/gpt-stream", controller.streamGpt);
  router.post("/gpt-normal", controller.generateGpt);
  router.post("/responses", controller.create);
  router.get("/responses", controller.list);
  router.get("/responses/:id", controller.getById);
  router.put("/responses/:id", controller.update);
  router.delete("/responses/:id", controller.remove);

  router.post("/chat/stream", chatController.streamChat);
  router.get("/chat/threads", chatController.listThreads);
  router.post("/chat/threads", chatController.createThread);
  router.get("/chat/threads/:id", chatController.getThread);
  router.delete("/chat/threads/:id", chatController.deleteThread);

  if (deps.knowledge) {
    const knowledge = createAiKnowledgeController({
      knowledge: deps.knowledge,
      authorizer: deps.authorizer,
    });
    router.get("/knowledge/documents/:nodeId/status", knowledge.documentStatus);
    router.get("/knowledge/status", knowledge.organisationStatus);
    router.post("/knowledge/reindex", knowledge.reindex);
    router.put("/knowledge/enabled", knowledge.setEnabled);
  }

  return { service, chat, router };
}

/**
 * HTTP routes for AI / Alice.
 * Mounted at /api/v1/ai
 */
export function createAiRouter(deps: AiRouterDeps): Router {
  return createAiModule(deps).router;
}
