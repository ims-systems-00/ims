/**
 * Reject invented IMS references in Alice answers (Phase 3 grounding).
 */

import type { AiContextCard } from "../types/chat";

const REF_PATTERNS = [
  /\bRK-[\w.-]+\b/gi,
  /\bTASK-[\w.-]+\b/gi,
  /\bINC-[\w.-]+\b/gi,
  /\bAUD-[\w.-]+\b/gi,
  /\bDOC-[\w.-]+\b/gi,
  /\bOFI-[\w.-]+\b/gi,
  /\bCIP-[\w.-]+\b/gi,
];

export function extractClaimedReferences(text: string): string[] {
  const found = new Set<string>();
  for (const re of REF_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      found.add(match[0]!);
    }
  }
  return [...found];
}

export function allowedReferencesFromCards(cards: AiContextCard[]): Set<string> {
  const allowed = new Set<string>();
  for (const card of cards) {
    if (card.reference?.trim()) allowed.add(card.reference.trim());
    if (card.id?.trim()) allowed.add(card.id.trim());
  }
  return allowed;
}

export type CitationVerifyResult = {
  ok: boolean;
  invented: string[];
  sanitizedText: string;
};

/**
 * If the model invents refs not present in tool cards, append a correction note.
 */
export function verifyAliceCitations(
  answer: string,
  cards: AiContextCard[]
): CitationVerifyResult {
  const claimed = extractClaimedReferences(answer);
  if (claimed.length === 0) {
    return { ok: true, invented: [], sanitizedText: answer };
  }
  const allowed = allowedReferencesFromCards(cards);
  const invented = claimed.filter((ref) => {
    const lower = ref.toLowerCase();
    return ![...allowed].some((a) => {
      const al = a.toLowerCase();
      return al === lower || al.includes(lower) || lower.includes(al);
    });
  });
  if (invented.length === 0) {
    return { ok: true, invented: [], sanitizedText: answer };
  }
  const note =
    `\n\n_Note: Some references in the draft were not returned by live tools ` +
    `(${invented.join(", ")}) and should be ignored. Rely only on cited records above._`;
  return {
    ok: false,
    invented,
    sanitizedText: `${answer.trim()}${note}`,
  };
}

// ── Document quotes and citation locations ──────────────────────────────────

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9%£$€'".,:;/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const MIN_QUOTE_CHARS = 15;

export type QuoteVerifyResult = {
  text: string;
  unverifiedQuotes: string[];
  unverifiedCites: string[];
};

/**
 * Every quoted phrase (“…” / "…" / > blockquote) must appear word-for-word
 * in a passage the tools returned; otherwise quotation marks are removed
 * and a note is added. Every [… § … / p.N] location label must be one the
 * tools produced; otherwise only its reference is kept.
 */
export function verifyAliceQuotes(
  answer: string,
  passages: string[],
  citeLabels: string[]
): QuoteVerifyResult {
  const corpus = norm(passages.join("\n"));
  const unverifiedQuotes: string[] = [];
  const inCorpus = (q: string) => corpus.includes(norm(q).replace(/^["']|["']$/g, ""));

  let text = answer.replace(/(“([^”\n]{15,600})”|"([^"\n]{15,600})")/g, (match, _all, a, b) => {
    const inner = String(a ?? b ?? "");
    if (inner.length < MIN_QUOTE_CHARS || /^https?:/.test(inner) || inCorpus(inner)) return match;
    unverifiedQuotes.push(inner);
    return inner;
  });

  text = text
    .split("\n")
    .map((line) => {
      const m = line.match(/^>\s?(.*)$/);
      if (!m) return line;
      const inner = m[1]!.replace(/^\*|\*$/g, "").trim();
      if (inner.length < MIN_QUOTE_CHARS || inCorpus(inner)) return line;
      unverifiedQuotes.push(inner);
      return inner;
    })
    .join("\n");

  const known = new Set(citeLabels.map(norm));
  const unverifiedCites: string[] = [];
  text = text.replace(/\[([^\]\n]{3,160})\]/g, (match, inner: string, offset: number, whole: string) => {
    if (whole[offset + match.length] === "(") return match; // Markdown link text.
    if (!/§|\bp{1,2}\.\s?\d/.test(inner)) return match;
    const n = norm(inner);
    if (known.has(n) || [...known].some((k) => k.startsWith(n) || n.startsWith(k))) return match;
    unverifiedCites.push(inner);
    const ref = inner.match(/\b[A-Z]{2,6}-[\w.-]+/);
    return ref ? `[${ref[0]}]` : "";
  });

  if (unverifiedQuotes.length) {
    text = `${text.trim()}\n\n_Note: ${unverifiedQuotes.length === 1 ? "one quoted phrase" : `${unverifiedQuotes.length} quoted phrases`} could not be matched word-for-word to the document text, so ${unverifiedQuotes.length === 1 ? "it is" : "they are"} shown as a paraphrase. Check the cited document for the exact wording._`;
  }
  return { text, unverifiedQuotes, unverifiedCites };
}
