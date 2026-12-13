import { Router } from "express";
import type { EventBus } from "../../../infrastructure/events/event-bus";
import type { NavSummaryId } from "../types";
import {
  createNavSummaryRuntime,
  type NavSummaryRuntime,
} from "../services/nav-summary-runtime";
import { createNavSummaryController } from "../controllers/nav-summary.controller";
import {
  createNavSummaryService,
  type NavSummaryService,
  type NavSummaryServiceDeps,
} from "../services/nav-summary.service";

/** Mounted at /api/v1/nav-summary */
export function createNavSummaryModule(
  deps: NavSummaryServiceDeps & {
    bus?: EventBus;
    publish?: (organizationId: string, modules: NavSummaryId[]) => void;
  }
): { service: NavSummaryService; runtime: NavSummaryRuntime; router: Router } {
  const service = createNavSummaryService(deps);
  const runtime = createNavSummaryRuntime({
    ...(deps.bus ? { bus: deps.bus } : {}),
    ...(deps.publish ? { publish: deps.publish } : {}),
    invalidate: (organizationId) => service.invalidate(organizationId),
  });
  runtime.attach();
  const router = Router();
  router.get("/", createNavSummaryController(service).get);
  return { service, runtime, router };
}
