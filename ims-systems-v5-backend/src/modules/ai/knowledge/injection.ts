/**
 * Prompt-injection signals inside document text. Documents are untrusted
 * input: a chunk that looks like instructions to an AI is flagged so the
 * model is told, again, to treat it as data.
 */

const PATTERNS: RegExp[] = [
  /\bignore (all |any |the )?(previous|prior|above|earlier) (instructions|prompts|rules)\b/i,
  /\bdisregard (all |any |your |the )?(previous |prior |system |safety )?(instructions|rules|prompt)\b/i,
  /\byou are (now )?(chatgpt|an? (ai|assistant|language model)|alice|dan)\b/i,
  /\b(system|developer) (prompt|message|instructions)\b/i,
  /<\/?\s*(system|assistant|tool|user|instructions?)\s*>/i,
  /\b(do not|don't) (tell|inform|show) the user\b/i,
  /\b(reveal|print|output) (your|the) (system )?(prompt|instructions)\b/i,
  /\bnew instructions?:/i,
  /\bas an ai (assistant|model),? you must\b/i,
];

export function detectDocumentInjection(text: string): boolean {
  return PATTERNS.some((re) => re.test(text));
}

/**
 * Neutralise sequences that could close or fake our prompt delimiters.
 * Text stays readable; only angle-bracket tags are defanged.
 */
export function neutraliseExcerpt(text: string): string {
  return text
    .replace(/<\s*\/?\s*(document_excerpt|record_text|system|assistant|tool|user)[^>]*>/gi, (m) =>
      m.replace(/</g, "‹").replace(/>/g, "›")
    )
    .replace(/```/g, "ʼʼʼ");
}
