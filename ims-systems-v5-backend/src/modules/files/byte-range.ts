/**
 * Single HTTP byte-range support for streamed file reads (pdf.js asks for
 * ranges so large PDFs start rendering before the whole file arrives).
 */

import type { Readable } from "node:stream";

/** `bytes=start-[end]` or `bytes=-suffixLength`. */
export type ByteRange =
  | { start: number; end?: number }
  | { suffix: number };

export type OpenedObject = {
  body: Readable;
  /** Bytes in this response (the range length, or the whole file). */
  contentLength: number;
  /** Size of the whole stored object. */
  totalSize: number;
  /** Served range, inclusive; null when the whole object is served. */
  range: { start: number; end: number } | null;
  contentType?: string;
};

export class StoredObjectNotFoundError extends Error {
  constructor(message = "Stored file not found") {
    super(message);
    this.name = "StoredObjectNotFoundError";
  }
}

export class RangeNotSatisfiableError extends Error {
  constructor(readonly totalSize: number | null) {
    super("Requested range not satisfiable");
    this.name = "RangeNotSatisfiableError";
  }
}

/**
 * Parse a Range header. Returns null when absent or not a single bytes
 * range we support (callers then serve the whole file, which is valid HTTP),
 * or "invalid" for a malformed bytes range (→ 416).
 */
export function parseRangeHeader(
  header: string | undefined
): ByteRange | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) {
    // Multi-range or other units: ignore and serve the full body.
    return header.trim().startsWith("bytes=") && header.includes(",")
      ? null
      : header.trim().startsWith("bytes=")
        ? "invalid"
        : null;
  }
  const [, startText, endText] = match;
  if (!startText && !endText) return "invalid";
  if (!startText) {
    const suffix = Number(endText);
    return suffix > 0 ? { suffix } : "invalid";
  }
  const start = Number(startText);
  if (!endText) return { start };
  const end = Number(endText);
  return end >= start ? { start, end } : "invalid";
}

/** Resolve a range against a known size (inclusive bounds). */
export function resolveByteRange(
  range: ByteRange,
  totalSize: number
): { start: number; end: number } {
  if ("suffix" in range) {
    if (totalSize === 0) throw new RangeNotSatisfiableError(totalSize);
    const length = Math.min(range.suffix, totalSize);
    return { start: totalSize - length, end: totalSize - 1 };
  }
  if (range.start >= totalSize) throw new RangeNotSatisfiableError(totalSize);
  const end = Math.min(range.end ?? totalSize - 1, totalSize - 1);
  return { start: range.start, end };
}

/** Header value for S3 GetObject `Range`. */
export function toRangeHeader(range: ByteRange): string {
  if ("suffix" in range) return `bytes=-${range.suffix}`;
  return `bytes=${range.start}-${range.end ?? ""}`;
}
