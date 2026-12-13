import type { RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import { timelineQuerySchema, upcomingQuerySchema } from "../schemas";
import type { TimeMachineService } from "../services/time-machine.service";

export function createTimeMachineController(service: TimeMachineService): {
  listEvents: RequestHandler;
  listUpcoming: RequestHandler;
} {
  const listEvents: RequestHandler = async (req, res, next) => {
    try {
      const query = parseWithSchema(timelineQuerySchema, req.query);
      sendSuccess(
        res,
        await service.listEvents(req.identity, query),
        200,
        req.correlationId
      );
    } catch (error) {
      next(error);
    }
  };
  const listUpcoming: RequestHandler = async (req, res, next) => {
    try {
      const { days } = parseWithSchema(upcomingQuerySchema, req.query);
      sendSuccess(
        res,
        await service.listUpcoming(req.identity, days),
        200,
        req.correlationId
      );
    } catch (error) {
      next(error);
    }
  };
  return { listEvents, listUpcoming };
}
