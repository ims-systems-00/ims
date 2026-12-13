import type { RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import { navSummaryQuerySchema } from "../schemas";
import type { NavSummaryService } from "../services/nav-summary.service";

export function createNavSummaryController(service: NavSummaryService): {
  get: RequestHandler;
} {
  return {
    get: async (req, res, next) => {
      try {
        const { modules } = parseWithSchema(navSummaryQuerySchema, req.query);
        const data = await service.getSummary(req.identity, modules);
        res.setHeader("Cache-Control", "private, no-store");
        sendSuccess(res, data, 200, req.correlationId);
      } catch (error) {
        next(error);
      }
    },
  };
}
