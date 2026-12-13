import { Router } from "express";
import { z } from "zod";
import { parseWithSchema, sendSuccess } from "../../../shared";
import type { ActivityLogService } from "../services/activity-log.service";

const dateParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/)
  .transform((v) => new Date(v))
  .optional();

const filterSchema = z.object({
  module: z.string().trim().max(40).optional(),
  actor: z.string().trim().max(64).optional(),
  action: z.string().trim().max(40).optional(),
  q: z.string().trim().max(120).optional(),
  from: dateParam,
  to: dateParam,
});

const listSchema = filterSchema.extend({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function createActivityLogRouter(service: ActivityLogService): Router {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const filter = parseWithSchema(listSchema, req.query);
      res.setHeader("Cache-Control", "private, no-store");
      sendSuccess(res, await service.list(req.identity, filter), 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  });

  router.get("/summary", async (req, res, next) => {
    try {
      sendSuccess(res, await service.summary(req.identity), 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  });

  router.get("/verify", async (req, res, next) => {
    try {
      sendSuccess(res, await service.verify(req.identity), 200, req.correlationId);
    } catch (error) {
      next(error);
    }
  });

  router.get("/export.csv", async (req, res, next) => {
    try {
      const filter = parseWithSchema(filterSchema, req.query);
      const { csv } = await service.exportCsv(req.identity, filter);
      const day = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="activity-log-${day}.csv"`);
      res.status(200).send(csv);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
