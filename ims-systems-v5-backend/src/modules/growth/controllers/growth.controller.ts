import type { Request, RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import { idParamSchema, passBodySchema, settingsBodySchema } from "../schemas";
import type { GrowthService } from "../services/growth.service";

const handle =
  (run: (req: Request) => Promise<unknown>, status = 200): RequestHandler =>
  async (req, res, next) => {
    try {
      sendSuccess(res, await run(req), status, req.correlationId);
    } catch (error) {
      next(error);
    }
  };
const id = (req: Request) => parseWithSchema(idParamSchema, req.params).id;

export type GrowthController = Record<
  | "overview"
  | "getSettings"
  | "updateSettings"
  | "getOpportunity"
  | "pass"
  | "restore"
  | "startBid",
  RequestHandler
>;

export function createGrowthController(
  service: GrowthService
): GrowthController {
  return {
    overview: handle((req) => service.overview(req.identity)),
    getSettings: handle((req) => service.getSettings(req.identity)),
    updateSettings: handle((req) =>
      service.updateSettings(
        req.identity,
        parseWithSchema(settingsBodySchema, req.body)
      )
    ),
    getOpportunity: handle((req) => service.getOpportunity(req.identity, id(req))),
    pass: handle((req) =>
      service.pass(req.identity, id(req), parseWithSchema(passBodySchema, req.body))
    ),
    restore: handle((req) => service.restore(req.identity, id(req))),
    startBid: handle((req) => service.startBid(req.identity, id(req)), 202),
  };
}
