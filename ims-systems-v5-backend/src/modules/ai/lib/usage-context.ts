/**
 * Who a model call is for. Set once per request, so every AI feature counts
 * towards the right user and organisation without passing ids around.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import type { GptUsageContext } from "../types";

const storage = new AsyncLocalStorage<GptUsageContext>();

export function currentUsageContext(): GptUsageContext {
  return storage.getStore() ?? {};
}

export function aiUsageContextMiddleware(): RequestHandler {
  return (req, _res, next) => {
    storage.run(
      { userId: req.identity?.subjectId ?? null, organizationId: req.identity?.organizationId ?? null },
      () => next()
    );
  };
}
