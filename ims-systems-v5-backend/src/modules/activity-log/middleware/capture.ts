/**
 * Logs every successful write (POST/PUT/PATCH/DELETE) in the caller's
 * organisation to the Activity Log (N1): who, which module, what action,
 * which record, and which fields changed.
 *
 * Handlers can add a detail line or skip the automatic entry by setting
 * `res.locals.activity = { detail?, changes?, skip? }`.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { classify, recordFrom } from "../lib/classify";
import { diff } from "../lib/diff";
import { captureStorage, type CaptureContext, type TouchedRecord } from "../lib/capture-context";
import { ACTIVITY_SOURCES, type ActivityChange, type ActivityInput, type ActivitySource } from "../types";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type ActivityLocals = { detail?: string; changes?: ActivityChange[]; skip?: boolean };

export type ActivityCaptureDeps = {
  log(input: ActivityInput): Promise<unknown>;
  /** The actor's display name (never "Unknown"). */
  resolveName?(subjectId: string): Promise<string | null>;
  onError?(error: unknown): void;
};

function pickTouched(touched: TouchedRecord[], recordId: string | null): TouchedRecord | null {
  if (!touched.length) return null;
  return (recordId && touched.find((t) => t.id === recordId)) || touched[0]!;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null;
}

export function createActivityCaptureMiddleware(deps: ActivityCaptureDeps): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!WRITES.has(req.method) || !req.identity?.organizationId) {
      next();
      return;
    }
    const classified = classify(req.method, req.path);
    if (!classified) {
      next();
      return;
    }

    const ctx: CaptureContext = { capture: true, touched: [] };
    let body: unknown;
    const originalJson = res.json.bind(res);
    res.json = (payload: unknown) => {
      body = payload;
      return originalJson(payload);
    };

    res.on("finish", () => {
      ctx.capture = false;
      const identity = req.identity;
      const organizationId = identity?.organizationId;
      if (res.statusCode >= 400 || !organizationId) return;
      const locals = (res.locals.activity ?? {}) as ActivityLocals;
      if (locals.skip) return;

      void (async () => {
        const data =
          body && typeof body === "object" && "data" in (body as Record<string, unknown>)
            ? (body as Record<string, unknown>).data
            : body;
        let record = recordFrom(data, req.path);
        const touched = pickTouched(ctx.touched, record?.id ?? null);
        const doc = touched?.after ?? touched?.before ?? null;
        if (doc) {
          record = {
            id: record?.id ?? touched!.id,
            ref: record?.ref ?? str(doc.reference) ?? str(doc.tag),
            title: record?.title ?? str(doc.title) ?? str(doc.name) ?? str(doc.subject),
          };
        }
        const changes =
          locals.changes ??
          (classified.action === "deleted" ? [] : diff(touched?.before ?? null, touched?.after ?? null));

        const subjectId = identity?.subjectId ?? null;
        const name =
          (subjectId ? await deps.resolveName?.(subjectId) : null) ??
          identity?.displayName ??
          identity?.email ??
          "A signed-in user";
        const header = String(req.headers["x-ims-source"] ?? "");
        const source: ActivitySource =
          classified.source ??
          ((ACTIVITY_SOURCES as readonly string[]).includes(header) ? (header as ActivitySource) : "web");

        await deps.log({
          organizationId,
          actor: subjectId ? { id: subjectId, name } : null,
          source,
          module: classified.module,
          action: classified.action,
          record,
          detail: locals.detail ?? "",
          changes,
        });
      })().catch((error) => deps.onError?.(error));
    });

    captureStorage.run(ctx, () => next());
  };
}
