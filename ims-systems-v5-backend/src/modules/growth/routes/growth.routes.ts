import { Router } from "express";
import type { EventBus } from "../../../infrastructure/events/event-bus";
import type { Authorizer } from "../../../security";
import { createGrowthEvidenceAdapter } from "../adapters/evidence";
import { createNoticeSources } from "../adapters/sources";
import { createGrowthTrainingAdapter } from "../adapters/tender";
import { createGrowthController } from "../controllers/growth.controller";
import {
  NoOpGrowthAliceAdapter,
  type GrowthAlicePort,
  type GrowthTenderPort,
} from "../ports";
import { createNoticeRepository } from "../repositories/notice.repository";
import { createOpportunityRepository } from "../repositories/opportunity.repository";
import { createFeedImporter } from "../services/feed-importer";
import { createGrowthRuntime } from "../services/growth-runtime";
import { createGrowthService } from "../services/growth.service";
import { createBidReviewService } from "../services/bid-review.service";
import { createEngineContext, type GrowthEngineDeps } from "../services/engine-context";
import { createGrowthEngineService } from "../services/growth-engine.service";
import { engineRoutes, publicEngineRouter } from "./engine.routes";
import { createAccountingService } from "../services/accounting";
import { createGrowthAlerts, startGrowthAlertsSchedule, type GrowthAlerts } from "../services/growth-alerts";
import { createInbox } from "../services/inbox";
import { createSetupStatus } from "../services/setup";
import { createPassportService } from "../services/passport.service";

export type GrowthModuleDeps = {
  authorizer: Authorizer;
  tender: GrowthTenderPort;
  alice?: GrowthAlicePort;
  bus?: EventBus;
  feedEnabled: boolean;
  aiDailyCap: number;
  /** Growth Engine: Trust Centre, Won work, Bid review, Business value. */
  engine: Omit<GrowthEngineDeps, "authorizer">;
  logger?: {
    info(o: unknown, m?: string): void;
    error(o: unknown, m?: string): void;
  };
};

/** Mounted at /api/v1/growth */
export function createGrowthModule(deps: GrowthModuleDeps): {
  service: ReturnType<typeof createGrowthService>;
  runtime: ReturnType<typeof createGrowthRuntime>;
  router: Router;
  /** No sign-in: trust pages, proof and investor links. */
  publicRouter: Router;
  alerts: GrowthAlerts;
} {
  const notices = createNoticeRepository();
  const opportunities = createOpportunityRepository();
  const service = createGrowthService({
    authorizer: deps.authorizer,
    notices,
    opportunities,
    evidence: createGrowthEvidenceAdapter(),
    alice: deps.alice ?? new NoOpGrowthAliceAdapter(),
    tender: deps.tender,
    training: createGrowthTrainingAdapter(),
    feedEnabled: deps.feedEnabled,
    aiDailyCap: deps.aiDailyCap,
    logger: deps.logger,
  });
  const sources = createNoticeSources();
  const runtime = createGrowthRuntime({
    importer: createFeedImporter({ sources, notices, logger: deps.logger }),
    notices,
    opportunities,
    service,
    bus: deps.bus,
    feedEnabled: deps.feedEnabled,
    sourceCount: sources.length,
    logger: deps.logger,
  });

  const c = createGrowthController(service);
  const router = Router();
  router.get("/overview", c.overview);
  router.get("/settings", c.getSettings);
  router.put("/settings", c.updateSettings);
  router.get("/opportunities/:id", c.getOpportunity);
  router.post("/opportunities/:id/pass", c.pass);
  router.post("/opportunities/:id/restore", c.restore);
  router.post("/opportunities/:id/start-bid", c.startBid);

  const ctx = createEngineContext({ ...deps.engine, authorizer: deps.authorizer });
  const alerts = createGrowthAlerts(ctx);
  const engine = createGrowthEngineService(ctx, alerts);
  const inbox = createInbox(ctx, alerts);
  const accounting = createAccountingService(ctx);
  const passport = createPassportService(ctx, alerts);
  engineRoutes(router, engine, createBidReviewService(ctx, engine), {
    inbox,
    accounting,
    setup: createSetupStatus(ctx, inbox, accounting),
    passport,
  });

  // Feed scanning plus the Growth Engine's reminders and checks.
  let stopAlerts: (() => void) | null = null;
  const both = {
    ...runtime,
    start(): void {
      runtime.start();
      if (deps.engine.alerts && !stopAlerts) stopAlerts = startGrowthAlertsSchedule(alerts, deps.logger);
    },
    stop(): void {
      runtime.stop();
      stopAlerts?.();
      stopAlerts = null;
    },
  };
  return { service, runtime: both, router, publicRouter: publicEngineRouter(engine, inbox, passport), alerts };
}
