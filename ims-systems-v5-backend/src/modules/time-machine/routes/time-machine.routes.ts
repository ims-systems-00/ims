import { Router } from "express";
import type { Authorizer } from "../../../security";
import { createTimeMachineController } from "../controllers/time-machine.controller";
import type { TimelineSource } from "../ports";
import {
  createTimeMachineService,
  type TimeMachineService,
} from "../services/time-machine.service";

/** Mounted at /api/v1/time-machine */
export function createTimeMachineModule(deps: {
  authorizer: Authorizer;
  sources: TimelineSource[];
}): { service: TimeMachineService; router: Router } {
  const service = createTimeMachineService(deps);
  const router = Router();
  const controller = createTimeMachineController(service);
  router.get("/events", controller.listEvents);
  router.get("/upcoming", controller.listUpcoming);
  return { service, router };
}
