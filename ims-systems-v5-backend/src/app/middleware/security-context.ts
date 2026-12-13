import type { RequestHandler } from "express";
import type { SecurityPorts } from "../../security";

/**
 * Resolves identity via the configured Authenticator port and attaches
 * security ports to the request for downstream handlers.
 */
export function securityContextMiddleware(
  security: SecurityPorts,
  options: { resolveDisplayName?: (subjectId: string) => Promise<string | null> } = {}
): RequestHandler {
  return async (req, _res, next) => {
    try {
      req.security = security;
      req.identity = await security.authenticator.authenticate({
        headers: req.headers,
        cookies: req.cookies as Record<string, string | undefined> | undefined,
      });
      if (req.identity?.subjectId && !req.identity.displayName && options.resolveDisplayName) {
        const name = await options.resolveDisplayName(req.identity.subjectId);
        if (name) req.identity = { ...req.identity, displayName: name };
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
