/**
 * File bytes → structured text blocks (headings, pages, tables).
 * No OCR: scans and images are reported as unreadable, never guessed.
 */

import {
  isPdf,
  PdfTooLargeError,
  readDocx,
  readPdfPages,
  readPptx,
  readXlsx,
} from "../../../shared/office-io";
import type { ExtractedBlock, ExtractResult } from "./types";

/** Below this many non-space characters a PDF is treated as a scan. */
const MIN_TEXT_CHARS = 20;
/** Hard cap on extracted text so one file cannot dominate an org index. */
export const MAX_EXTRACT_CHARS = 1_500_000;

const UNSUPPORTED =
  /\.(doc|xls|ppt|png|jpe?g|gif|bmp|tiff?|webp|heic|svg|zip|rar|7z|mp4|mov|mp3|wav|exe|dwg|msg|eml)$/i;
const TEXT_LIKE = /\.(txt|md|markdown|log|json|xml|html?|rtf)$/i;

function extensionOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1]! : "";
}

function nonSpaceLength(text: string): number {
  return text.replace(/\s/g, "").length;
}

/**
 * Heading heuristic for plain text lines (PDF / txt): numbered clauses
 * ("4.2 Access control"), "Section 3", or short ALL CAPS lines.
 */
export function detectHeadingLevel(line: string): number | null {
  const text = line.trim();
  if (text.length < 3 || text.length > 90) return null;
  if (/[.;:,]$/.test(text) && !/^\d+(\.\d+)*\.?\s/.test(text)) return null;
  const numbered = text.match(/^(\d+(?:\.\d+){0,3})\.?\s+[A-Z][^.]{2,80}$/);
  if (numbered) {
    const depth = numbered[1]!.split(".").filter(Boolean).length;
    return Math.min(depth, 4);
  }
  if (/^(section|part|chapter|appendix|annex|schedule)\s+[\w.]+/i.test(text)) {
    return 1;
  }
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 4 && letters === letters.toUpperCase() && text.split(/\s+/).length <= 10) {
    return 1;
  }
  return null;
}

/** Split page/plain text into paragraph blocks with detected headings. */
function textToBlocks(text: string, page: number | null): ExtractedBlock[] {
  const blocks: ExtractedBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    const joined = para.join(" ").replace(/\s+/g, " ").trim();
    if (joined) blocks.push({ text: joined, page });
    para = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const md = line.match(/^(#{1,4})\s+(.+)$/);
    const level = md ? md[1]!.length : detectHeadingLevel(line);
    if (level) {
      flush();
      blocks.push({ text: md ? md[2]!.trim() : line, headingLevel: level, page });
      continue;
    }
    para.push(line);
    // PDF text often has no blank lines: close a paragraph at sentence end.
    if (/[.!?:]$/.test(line) && para.join(" ").length > 400) flush();
  }
  flush();
  return blocks;
}

function docxHeadingLevel(style: string | undefined): number | null {
  if (!style) return null;
  const m = style.match(/heading\s*(\d)/i) || style.match(/^h(\d)$/i);
  if (m) return Math.min(Number(m[1]), 4);
  if (/^title$/i.test(style)) return 1;
  return null;
}

function capBlocks(blocks: ExtractedBlock[]): ExtractedBlock[] {
  let total = 0;
  const out: ExtractedBlock[] = [];
  for (const block of blocks) {
    total += block.text.length;
    if (total > MAX_EXTRACT_CHARS) break;
    out.push(block);
  }
  return out;
}

function ok(blocks: ExtractedBlock[], pageCount: number | null): ExtractResult {
  const capped = capBlocks(blocks.filter((b) => b.text.trim()));
  const chars = capped.reduce((n, b) => n + nonSpaceLength(b.text), 0);
  if (chars < MIN_TEXT_CHARS) {
    return { status: "empty", reason: "The file has no readable text." };
  }
  return { status: "ok", blocks: capped, pageCount };
}

export async function extractDocumentText(
  fileName: string,
  buffer: Buffer
): Promise<ExtractResult> {
  const name = String(fileName || "").toLowerCase();
  const ext = extensionOf(name);
  try {
    if (isPdf(name, buffer)) {
      const pages = await readPdfPages(buffer);
      const chars = pages.reduce((n, p) => n + nonSpaceLength(p), 0);
      if (chars < MIN_TEXT_CHARS) {
        return {
          status: "scan_unreadable",
          reason:
            "This PDF has no text layer (it looks like a scan). ALICE does not read scans.",
        };
      }
      const blocks = pages.flatMap((text, i) => textToBlocks(text, i + 1));
      return ok(blocks, pages.length);
    }
    if (ext === "docx" || ext === "docm") {
      const paragraphs = readDocx(new Uint8Array(buffer));
      return ok(
        paragraphs.map((p) => ({
          text: p.text,
          headingLevel: p.table ? null : docxHeadingLevel(p.style),
          table: Boolean(p.table),
          page: null,
        })),
        null
      );
    }
    if (ext === "xlsx" || ext === "xlsm") {
      const sheets = readXlsx(new Uint8Array(buffer));
      const blocks: ExtractedBlock[] = [];
      for (const sheet of sheets) {
        blocks.push({ text: sheet.name || "Sheet", headingLevel: 1 });
        for (const row of sheet.rows) {
          const cells = row.map((c) => String(c ?? "").trim()).filter(Boolean);
          if (cells.length) blocks.push({ text: cells.join(" | "), table: true });
        }
      }
      return ok(blocks, null);
    }
    if (ext === "pptx") {
      const slides = readPptx(new Uint8Array(buffer));
      const blocks = slides.flatMap((text, i) => textToBlocks(text, i + 1));
      return ok(blocks, slides.length);
    }
    if (ext === "csv") {
      const lines = buffer.toString("utf8").split(/\r?\n/).filter((l) => l.trim());
      return ok(lines.map((l) => ({ text: l, table: true })), null);
    }
    if (TEXT_LIKE.test(name)) {
      let text = buffer.toString("utf8");
      if (/\.(html?|xml|rtf)$/i.test(name)) {
        text = text
          .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
          .replace(/<[^>]+>/g, "\n")
          .replace(/\\[a-z]+\d* ?/g, " ");
      }
      return ok(textToBlocks(text, null), null);
    }
    if (UNSUPPORTED.test(name) || !ext) {
      const old = /\.(doc|xls|ppt)$/i.test(name);
      return {
        status: "unsupported",
        reason: old
          ? "Older Office formats (.doc, .xls, .ppt) can't be read. Save as .docx, .xlsx or .pptx."
          : "ALICE can't read this file type (images and media have no text she can use).",
      };
    }
    return {
      status: "unsupported",
      reason: `ALICE can't read .${ext} files yet.`,
    };
  } catch (err) {
    if (err instanceof PdfTooLargeError) {
      return { status: "too_large", reason: err.message };
    }
    return {
      status: "failed",
      reason: err instanceof Error ? err.message.slice(0, 300) : "Could not read the file.",
    };
  }
}
