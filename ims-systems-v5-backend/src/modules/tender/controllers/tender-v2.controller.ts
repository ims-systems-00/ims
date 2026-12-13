import type { Request, RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import {
  aliceBidParamSchema,
  flagsQuerySchema,
  gapTaskBodySchema,
  idParamSchema,
  signOffBodySchema,
} from "../schemas";
import type { TenderService } from "../services/tender.service";

export type TenderV2Controller = Record<
  "flags" | "signOff" | "withdrawSignOff" | "listGaps" | "makeGapTask" | "aliceBid",
  RequestHandler
>;

/** Tender v2 (N4): flags, director sign-off, gaps as tasks, ALICE on the bid. */
export function createTenderV2Controller(service: TenderService): TenderV2Controller {
  const handle =
    (status: number, run: (req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res, next) => {
      try {
        sendSuccess(res, await run(req), status, req.correlationId);
      } catch (error) {
        next(error);
      }
    };

  return {
    flags: handle(200, (req) => {
      const query = parseWithSchema(flagsQuerySchema, req.query ?? {});
      return service.flags(req.identity, { classic: Boolean(query.classic) });
    }),
    signOff: handle(200, (req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(signOffBodySchema, req.body ?? {});
      return service.signOff(req.identity, id, body);
    }),
    withdrawSignOff: handle(200, (req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.withdrawSignOff(req.identity, id);
    }),
    listGaps: handle(200, (req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.listGaps(req.identity, id);
    }),
    makeGapTask: handle(201, (req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(gapTaskBodySchema, req.body ?? {});
      return service.makeGapTask(req.identity, id, body);
    }),
    aliceBid: handle(200, (req) => {
      const { id, task } = parseWithSchema(aliceBidParamSchema, req.params);
      return service.aliceBid(req.identity, id, task);
    }),
  };
}
