/**
 * PDF copies of Office files through OnlyOffice Document Server's
 * ConvertService (the same server the in-preview editor uses).
 *
 * Async conversion: the request is repeated (same key) until the server
 * reports endConvert; the result is then downloaded from its cache URL.
 * https://api.onlyoffice.com/docs/docs-api/additional-api/conversion-api/
 */

import { getFileExtension, signOnlyOfficePayload } from "./onlyoffice";

/** Office formats the server turns into PDF copies. */
const CONVERTIBLE_EXTENSIONS = new Set([
  "doc",
  "docx",
  "odt",
  "rtf",
  "ppt",
  "pptx",
  "odp",
  "xls",
  "xlsx",
  "ods",
]);

/** What a document needs to be viewed and signed as PDF. */
export function renditionKindFor(fileName: string): "pdf" | "convert" | "none" {
  const ext = getFileExtension(fileName);
  if (ext === "pdf") return "pdf";
  return CONVERTIBLE_EXTENSIONS.has(ext) ? "convert" : "none";
}

export function pdfCopyName(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/, "");
  return `${base || "document"}.pdf`;
}

/** Document Server error codes → readable reasons. */
const CONVERT_ERRORS: Record<number, string> = {
  [-1]: "Unknown conversion error",
  [-2]: "Conversion timed out",
  [-3]: "The file could not be converted",
  [-4]: "Document Server could not download the file",
  [-5]: "The file is password protected",
  [-6]: "Document Server database error",
  [-7]: "Invalid conversion request",
  [-8]: "Document Server rejected the request token",
  [-9]: "The file format could not be detected",
};

export class ConversionError extends Error {
  constructor(
    message: string,
    /** False when retrying cannot help (bad file, password, …). */
    readonly retryable: boolean
  ) {
    super(message);
    this.name = "ConversionError";
  }
}

export type ConvertToPdfInput = {
  /** Document Server base reachable from the API (no trailing slash). */
  serverUrl: string;
  jwtSecret: string;
  /** URL Document Server downloads the original from. */
  sourceUrl: string;
  fileName: string;
  /** Stable per source file, so repeated calls reuse one conversion. */
  key: string;
};

export type ConvertDeps = {
  fetch?: typeof fetch;
  pollIntervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/** Document Server keys: at most 128 of [0-9a-zA-Z.=_-]. */
export function conversionKey(raw: string): string {
  return raw.replace(/[^0-9a-zA-Z.=_-]/g, "_").slice(0, 128);
}

type ConvertResponse = {
  endConvert?: boolean;
  fileUrl?: string;
  percent?: number;
  error?: number;
};

export async function convertToPdf(
  input: ConvertToPdfInput,
  deps: ConvertDeps = {}
): Promise<Buffer> {
  const doFetch = deps.fetch ?? fetch;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const pollMs = deps.pollIntervalMs ?? 1500;
  const deadline = Date.now() + (deps.timeoutMs ?? 120_000);
  const fileType = getFileExtension(input.fileName);
  if (!CONVERTIBLE_EXTENSIONS.has(fileType)) {
    throw new ConversionError(`Cannot convert .${fileType || "?"} files`, false);
  }

  const params = {
    async: true,
    filetype: fileType,
    key: conversionKey(input.key),
    outputtype: "pdf",
    title: input.fileName,
    url: input.sourceUrl,
  };
  const endpoint = `${input.serverUrl.replace(/\/+$/, "")}/ConvertService.ashx`;

  for (;;) {
    const token = await signOnlyOfficePayload(input.jwtSecret, params, "5m");
    let body: ConvertResponse;
    try {
      const response = await doFetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ ...params, token }),
      });
      if (!response.ok) {
        throw new ConversionError(
          `Document Server answered ${response.status}`,
          response.status >= 500 || response.status === 429
        );
      }
      body = (await response.json()) as ConvertResponse;
    } catch (error) {
      if (error instanceof ConversionError) throw error;
      throw new ConversionError(
        `Document Server is unreachable (${error instanceof Error ? error.message : "network error"})`,
        true
      );
    }

    if (typeof body.error === "number" && body.error < 0) {
      // Timeouts, downloads and db errors may pass; bad files will not.
      const retryable = [-1, -2, -4, -6].includes(body.error);
      throw new ConversionError(
        CONVERT_ERRORS[body.error] ?? `Conversion error ${body.error}`,
        retryable
      );
    }
    if (body.endConvert && body.fileUrl) {
      return download(doFetch, body.fileUrl);
    }
    if (Date.now() + pollMs > deadline) {
      throw new ConversionError("Conversion timed out", true);
    }
    await sleep(pollMs);
  }
}

async function download(doFetch: typeof fetch, url: string): Promise<Buffer> {
  let response: Response;
  try {
    response = await doFetch(url);
  } catch (error) {
    throw new ConversionError(
      `Could not download the PDF copy (${error instanceof Error ? error.message : "network error"})`,
      true
    );
  }
  if (!response.ok) {
    throw new ConversionError(
      `Could not download the PDF copy (${response.status})`,
      true
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ConversionError("Document Server did not return a PDF", true);
  }
  return bytes;
}
