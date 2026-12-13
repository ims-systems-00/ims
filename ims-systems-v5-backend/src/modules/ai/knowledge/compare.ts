/**
 * What changed between two versions of a document: a deterministic
 * sentence-level diff of the indexed text. ALICE explains it; she does
 * not compute it.
 */

import { getKnowledgeChunkModel } from "./models";

const MAX_ITEMS = 25;

export function sentences(text: string): string[] {
  return (
    text
      .replace(/^## .*$/gm, "")
      .replace(/\s+/g, " ")
      .match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? []
  )
    .map((s) => s.trim())
    .filter((s) => s.length > 12);
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Pair removed/added sentences that share most words: they were edited. */
function similarity(a: string, b: string): number {
  const wa = new Set(key(a).split(" "));
  const wb = new Set(key(b).split(" "));
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  return shared / Math.max(wa.size, wb.size, 1);
}

export function diffSentences(fromText: string, toText: string) {
  const before = sentences(fromText);
  const after = sentences(toText);
  const beforeKeys = new Set(before.map(key));
  const afterKeys = new Set(after.map(key));
  const removed = before.filter((s) => !afterKeys.has(key(s)));
  const added = after.filter((s) => !beforeKeys.has(key(s)));
  const changed: Array<{ before: string; after: string }> = [];
  const usedAdded = new Set<number>();
  const stillRemoved: string[] = [];
  for (const r of removed) {
    let best = -1;
    let bestScore = 0.6;
    added.forEach((a, i) => {
      if (usedAdded.has(i)) return;
      const score = similarity(r, a);
      if (score >= bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best >= 0) {
      usedAdded.add(best);
      changed.push({ before: r, after: added[best]! });
    } else {
      stillRemoved.push(r);
    }
  }
  return {
    changed: changed.slice(0, MAX_ITEMS),
    added: added.filter((_, i) => !usedAdded.has(i)).slice(0, MAX_ITEMS),
    removed: stillRemoved.slice(0, MAX_ITEMS),
    unchangedSentences: after.length - added.length,
  };
}

export async function sourceText(organizationId: string, sourceId: string): Promise<string> {
  const chunks = await getKnowledgeChunkModel()
    .find({ organizationId, sourceId }, { text: 1, ord: 1 })
    .sort({ ord: 1 })
    .lean();
  // Overlapping chunks repeat a paragraph; sentence sets absorb duplicates.
  return chunks.map((c) => c.text).join("\n");
}
