/**
 * Blocks → retrieval chunks of about 600–700 tokens.
 * Chunks follow sections (heading path) and remember their pages, so ALICE
 * can cite "§4.2 Access control, p.7". Long sections overlap by one
 * paragraph so a fact on a boundary is never lost.
 */

import type { ExtractedBlock, KnowledgeChunkDraft } from "./types";

export const CHUNK_TARGET_CHARS = 2400;
export const CHUNK_MAX_CHARS = 3200;
/** A size split needs at least this much in the chunk first. */
const CHUNK_MIN_CHARS = 300;
const OVERLAP_CHARS = 400;

type Piece = { text: string; page: number | null };

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && cur.length + s.length > max) {
      out.push(cur.trim());
      cur = "";
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max).trim());
      continue;
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function chunkBlocks(blocks: ExtractedBlock[]): KnowledgeChunkDraft[] {
  const chunks: KnowledgeChunkDraft[] = [];
  const headings: string[] = [];
  let buffer: Piece[] = [];
  let bufferSection: string | null = null;
  /** True once the buffer holds body text (not only headings). */
  let hasBody = false;
  let size = 0;

  const sectionNow = () => (headings.length ? headings.join(" › ") : null);

  const emit = (carry: boolean) => {
    if (!buffer.length) return;
    const text = buffer.map((p) => p.text).join("\n").trim();
    if (text) {
      const pages = buffer.map((p) => p.page).filter((p): p is number => p != null);
      chunks.push({
        ord: chunks.length,
        text,
        sectionPath: bufferSection,
        pageFrom: pages.length ? Math.min(...pages) : null,
        pageTo: pages.length ? Math.max(...pages) : null,
      });
    }
    hasBody = false;
    if (carry) {
      // Keep the tail paragraph(s) for context continuity.
      const kept: Piece[] = [];
      let n = 0;
      for (let i = buffer.length - 1; i >= 0; i -= 1) {
        const piece = buffer[i]!;
        if (n + piece.text.length > OVERLAP_CHARS && kept.length) break;
        if (piece.text.length > OVERLAP_CHARS) break;
        kept.unshift(piece);
        n += piece.text.length;
      }
      buffer = kept;
      size = n;
      hasBody = kept.length > 0;
    } else {
      buffer = [];
      size = 0;
    }
  };

  for (const block of blocks) {
    const text = block.text.trim();
    if (!text) continue;
    const page = block.page ?? null;

    if (block.headingLevel) {
      const level = Math.max(1, Math.min(4, block.headingLevel));
      // Every section with body text is its own chunk (or chunks), so a
      // citation's section always matches the fact. The context header keeps
      // short chunks meaningful for retrieval.
      if (hasBody) emit(false);
      headings.splice(level - 1, headings.length, text);
      bufferSection = sectionNow();
      buffer.push({ text: `## ${text}`, page });
      size += text.length + 3;
      continue;
    }

    for (const part of splitLong(text, CHUNK_MAX_CHARS - OVERLAP_CHARS)) {
      if (size + part.length > CHUNK_TARGET_CHARS && size >= CHUNK_MIN_CHARS) {
        emit(true);
      }
      if (!buffer.length) bufferSection = sectionNow();
      buffer.push({ text: part, page });
      hasBody = true;
      size += part.length + 1;
    }
  }
  emit(false);
  return chunks;
}

/** Rough token estimate (≈4 chars per token for English). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
