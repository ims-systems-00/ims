import { Readable } from "node:stream";
import { Router, type Request, type RequestHandler } from "express";
import { AppError, parseWithSchema, sendSuccess, ValidationAppError } from "../../../shared";
import {
  contractPatchSchema,
  contractSchema,
  decisionSchema,
  docIdSchema,
  financialsSchema,
  fromTenderSchema,
  requestCopiesSchema,
  reviewActionSchema,
  shareSchema,
  sourceQuerySchema,
  suggestSchema,
  tenderIdSchema,
  trustDocumentPatchSchema,
  trustDocumentSchema,
  trustSettingsSchema,
  uploadUrlSchema,
  accountingCallbackSchema,
  accountingImportSchema,
  accountingProviderSchema,
  exportFormatSchema,
  passportDecisionSchema,
  passportReportSchema,
  passportRequestSchema,
  passportSettingsSchema,
  passportShareSchema,
  passportSlugSchema,
} from "../schemas/engine";
import type { PassportService } from "../services/passport.service";
import type { AccountingService } from "../services/accounting";
import type { BidReviewService } from "../services/bid-review.service";
import type { GrowthEngineService } from "../services/growth-engine.service";
import type { Inbox } from "../services/inbox";

export type EngineExtras = {
  inbox: Inbox;
  accounting: AccountingService;
  setup: (identity: Request["identity"]) => Promise<unknown>;
  passport: PassportService;
};

const handle =
  (run: (req: Request) => Promise<unknown>, status = 200): RequestHandler =>
  async (req, res, next) => {
    try {
      sendSuccess(res, await run(req), status, req.correlationId);
    } catch (error) {
      next(error);
    }
  };
const p = <T>(schema: { parse(v: unknown): T }, v: unknown) => parseWithSchema(schema as never, v) as T;
const id = (req: Request) => p(docIdSchema, req.params).id;
const tid = (req: Request) => p(tenderIdSchema, req.params).tenderId;

/** Signed-in routes, mounted inside /api/v1/growth. */
export function engineRoutes(router: Router, engine: GrowthEngineService, review: BidReviewService, x: EngineExtras) {
  router.get("/nav", handle((r) => engine.navSummary(r.identity)));
  router.get("/setup", handle((r) => x.setup(r.identity)));
  router.get("/inbox", handle((r) => x.inbox.address(r.identity)));

  const provider = (r: Request) => p(accountingProviderSchema, r.params).provider;
  router.get("/accounting", handle((r) => x.accounting.status(r.identity)));
  router.post("/accounting/:provider/start", handle((r) => x.accounting.start(r.identity, provider(r))));
  router.post("/accounting/:provider/callback", handle((r) => x.accounting.callback(r.identity, provider(r), p(accountingCallbackSchema, r.body))));
  router.post("/accounting/:provider/import", handle((r) => x.accounting.importFigures(r.identity, provider(r), p(accountingImportSchema, r.body))));
  router.delete("/accounting/:provider", handle((r) => x.accounting.disconnect(r.identity, provider(r))));

  router.get("/bids/:tenderId/export/:format", async (req, res, next) => {
    try {
      const { tenderId, format } = p(exportFormatSchema, req.params);
      const f = await review.exportFile(req.identity, tenderId, format);
      res.setHeader("Content-Type", f.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${f.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
      res.setHeader("Cache-Control", "no-store");
      res.end(f.data);
    } catch (error) {
      next(error);
    }
  });

  router.get("/trust", handle((r) => engine.trustOverview(r.identity)));
  router.post("/trust/upload-url", handle((r) => engine.uploadUrl(r.identity, p(uploadUrlSchema, r.body))));
  router.post("/trust/documents", handle((r) => engine.createDocument(r.identity, p(trustDocumentSchema, r.body)), 201));
  router.patch("/trust/documents/:id", handle((r) => engine.updateDocument(r.identity, id(r), p(trustDocumentPatchSchema, r.body))));
  router.delete("/trust/documents/:id", handle((r) => engine.archiveDocument(r.identity, id(r))));
  router.get("/trust/documents/:id/file", handle((r) => engine.documentUrl(r.identity, id(r))));
  router.put("/trust/settings", handle((r) => engine.updateSettings(r.identity, p(trustSettingsSchema, r.body))));
  router.get("/trust/activity", handle((r) => engine.trustActivity(r.identity)));
  router.get("/trust/preview", handle((r) => engine.previewTrust(r.identity)));
  router.post("/trust/requests/:id", handle((r) => engine.decideRequest(r.identity, id(r), p(decisionSchema, r.body).decision)));

  const pp = x.passport;
  router.get("/passport", handle((r) => pp.ownerPassport(r.identity)));
  router.put("/passport/settings", handle((r) => pp.updateSettings(r.identity, p(passportSettingsSchema, r.body))));
  router.post("/passport/shares", handle((r) => pp.createShare(r.identity, p(passportShareSchema, r.body)), 201));
  router.delete("/passport/shares/:id", handle((r) => pp.revokeShare(r.identity, id(r))));
  router.post("/passport/report", handle((r) => pp.report(r.identity, p(passportReportSchema, r.body ?? {}).level)));
  router.post("/passport/requests/:id", handle((r) => {
    const d = p(passportDecisionSchema, r.body);
    return pp.decideRequest(r.identity, id(r), d.decision, d.days);
  }));

  router.get("/won", handle((r) => engine.wonOverview(r.identity)));
  router.post("/contracts", handle((r) => engine.createContract(r.identity, p(contractSchema, r.body)), 201));
  router.post("/contracts/suggest", handle(async (r) => engine.suggest(p(suggestSchema, r.body).text)));
  router.post("/contracts/from-tender/:tenderId", handle((r) => engine.contractFromTender(r.identity, tid(r), p(fromTenderSchema, r.body ?? {})), 201));
  router.patch("/contracts/:id", handle((r) => engine.updateContract(r.identity, id(r), p(contractPatchSchema, r.body))));
  router.delete("/contracts/:id", handle((r) => engine.archiveContract(r.identity, id(r))));

  router.get("/value", handle((r) => engine.valueOverview(r.identity)));
  router.put("/value/financials", handle((r) => engine.updateFinancials(r.identity, p(financialsSchema, r.body))));
  router.get("/value/shares", handle((r) => engine.listShares(r.identity)));
  router.post("/value/shares", handle((r) => engine.createShare(r.identity, p(shareSchema, r.body)), 201));
  router.delete("/value/shares/:id", handle((r) => engine.revokeShare(r.identity, id(r))));

  router.get("/bids", handle((r) => review.listBids(r.identity)));
  router.get("/bids/:tenderId/review", handle((r) => review.getReview(r.identity, tid(r))));
  router.post("/bids/:tenderId/review", handle((r) => review.act(r.identity, tid(r), p(reviewActionSchema, r.body))));
  router.get("/bids/:tenderId/portal-copy", handle((r) => review.getPortalCopy(r.identity, tid(r))));
  router.post("/bids/:tenderId/export", handle((r) => review.exportBid(r.identity, tid(r))));
  router.get("/bids/:tenderId/source", handle((r) => review.source(r.identity, tid(r), p(sourceQuerySchema, r.query).record)));
}

/** A small fixed-window limit per address for the public pages. */
function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { n: number; until: number }>();
  return (req, _res, next) => {
    const key = req.ip || "unknown";
    const at = Date.now();
    const h = hits.get(key);
    if (!h || h.until < at) {
      if (hits.size > 10000) hits.clear();
      hits.set(key, { n: 1, until: at + windowMs });
      return next();
    }
    if (++h.n > max) return next(new AppError({ message: "Too many requests. Try again in a minute.", statusCode: 429, code: "RATE_LIMITED" }));
    next();
  };
}

/** No sign-in: trust pages, proof links and investor links. Mounted at /api/v1/public/growth. */
export function publicEngineRouter(engine: GrowthEngineService, inbox?: Inbox, passport?: PassportService): Router {
  const router = Router();
  // SendGrid Inbound Parse (multipart). Before the per-address limit: all mail arrives from SendGrid.
  if (inbox)
    router.post("/inbound/:token", async (req, res, next) => {
      try {
        const secret = String(req.params.token || "").slice(0, 100);
        inbox.authorize(secret);
        // SendGrid posts at most 30 MB.
        if (Number(req.headers["content-length"] ?? 0) > 35 * 1024 * 1024) throw new ValidationAppError("Message too large");
        const web = new globalThis.Request("http://inbound.local/", {
          method: "POST",
          headers: { "content-type": String(req.headers["content-type"] ?? "") },
          body: Readable.toWeb(req) as unknown as ReadableStream,
          duplex: "half",
        } as RequestInit);
        const form = await web.formData().catch(() => {
          throw new ValidationAppError("Expected a multipart message from Inbound Parse");
        });
        sendSuccess(res, await inbox.receive(secret, form), 200, req.correlationId);
      } catch (error) {
        next(error);
      }
    });
  router.use(rateLimit(60, 60_000));
  const token = (req: Request) => String(req.params.token || "").slice(0, 600);
  router.get("/trust/:slug", handle((r) => engine.publicTrust(String(r.params.slug).slice(0, 60), typeof r.query.ref === "string" ? r.query.ref : null)));
  router.post("/trust/:slug/requests", rateLimit(5, 60 * 60_000), handle((r) => engine.requestCopies(String(r.params.slug).slice(0, 60), p(requestCopiesSchema, r.body)), 201));
  router.get("/proof/:token", handle((r) => engine.publicProofView(token(r))));
  router.get("/value/:token", handle((r) => engine.publicValue(token(r))));

  if (passport) {
    const slug = (r: Request) => p(passportSlugSchema, r.params).slug;
    const ip = (r: Request) => r.ip || null;
    router.get("/passport/s/:token", handle((r) => passport.sharedPassport(token(r), ip(r))));
    router.get("/passport/verify/:token", handle((r) => passport.verify(token(r), ip(r))));
    router.get("/passport/:slug/badge.svg", async (req, res, next) => {
      try {
        const svg = await passport.badge(slug(req), req.query.theme === "light" ? "light" : "dark");
        res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=3600");
        // Shown on other websites.
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.end(svg);
      } catch (error) {
        next(error);
      }
    });
    router.get("/passport/:slug", handle((r) => passport.publicPassport(slug(r), ip(r))));
    router.post("/passport/:slug/requests", rateLimit(5, 60 * 60_000), handle((r) => passport.requestAccess(slug(r), p(passportRequestSchema, r.body)), 201));
  }
  return router;
}
