/**
 * Serve a stored document file from the API's own origin: ETag revalidation,
 * single byte ranges (pdf.js streams large PDFs), and locked-down headers.
 */

import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import { NotFoundError } from "../../../shared";
import {
  parseRangeHeader,
  RangeNotSatisfiableError,
  StoredObjectNotFoundError,
} from "../../files/byte-range";
import { contentTypeForKey } from "../../files/content-type";
import type { StreamableFile } from "../services/document-management.service";

function contentDisposition(
  disposition: "inline" | "attachment",
  fileName: string
): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
  return `${disposition}; filename="${ascii || "file"}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .includes(etag);
}

export async function streamStoredFile(
  req: Request,
  res: Response,
  file: StreamableFile,
  disposition: "inline" | "attachment"
): Promise<void> {
  res.setHeader("ETag", file.etag);
  // Private (behind auth); revalidate every time: a pending revision can
  // replace the file of the same node, and the ETag changes with it.
  res.setHeader("Cache-Control", "private, no-cache");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Opened directly, the response can never run script (e.g. an SVG).
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader("Content-Disposition", contentDisposition(disposition, file.fileName));

  if (etagMatches(req.get("if-none-match"), file.etag)) {
    res.status(304).end();
    return;
  }

  // If-Range: only honour the range when the client's copy is current.
  const ifRange = req.get("if-range");
  const rangeAllowed = !ifRange || ifRange.trim() === file.etag;
  const parsed = rangeAllowed ? parseRangeHeader(req.get("range")) : null;
  if (parsed === "invalid") {
    res.status(416).end();
    return;
  }

  let opened;
  try {
    opened = await file.open(parsed ?? undefined);
  } catch (error) {
    if (error instanceof RangeNotSatisfiableError) {
      if (error.totalSize !== null) {
        res.setHeader("Content-Range", `bytes */${error.totalSize}`);
      }
      res.status(416).end();
      return;
    }
    if (error instanceof StoredObjectNotFoundError) {
      throw new NotFoundError("The stored file for this document is missing");
    }
    throw error;
  }

  res.setHeader(
    "Content-Type",
    contentTypeForKey(file.fileName) ?? opened.contentType ?? "application/octet-stream"
  );
  res.setHeader("Content-Length", String(opened.contentLength));
  if (opened.range) {
    res.setHeader(
      "Content-Range",
      `bytes ${opened.range.start}-${opened.range.end}/${opened.totalSize}`
    );
    res.status(206);
  } else {
    res.status(200);
  }

  if (req.method === "HEAD") {
    opened.body.destroy();
    res.end();
    return;
  }
  try {
    await pipeline(opened.body, res);
  } catch {
    // Client went away or storage dropped mid-stream; headers are already
    // sent, so just make sure both ends are closed.
    opened.body.destroy();
    if (!res.writableEnded) res.destroy();
  }
}
