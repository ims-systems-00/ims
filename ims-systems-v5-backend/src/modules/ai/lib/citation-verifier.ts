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
  // Approved supplier list references, in capitals like the app: SUP-010, ASL-MB2K8A-7TQD.
  SUPPLIER_REF_RE(),
  // Management reviews and objectives, in capitals like the app: MR-LXYZ12-AB3C, KPI-LXYZ12-AB3C.
  REVIEW_REF_RE(),
  // Tasks, in capitals like the app: TSK-MB2K8A-7TQD.
  TASK_REF_RE(),
];

function TASK_REF_RE(): RegExp {
  return /\bTSK-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g;
}

function REVIEW_REF_RE(): RegExp {
  return /\b(?:MR|KPI)-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g;
}

function SUPPLIER_REF_RE(): RegExp {
  return /\b(?:SUP-\d{2,6}|ASL-[A-Z0-9]{4,10}-[A-Z0-9]{3,8})\b/g;
}

/** Asset tags with one of these prefixes (e.g. LE-0201), case-sensitive like the app. */
function tagPattern(prefixes: string[]): RegExp | null {
  const safe = prefixes.filter((p) => /^[A-Z]{2,4}$/.test(p));
  return safe.length ? new RegExp(String.raw`\b(?:${safe.join("|")})-\d{2,6}\b`, "g") : null;
}

export function extractClaimedReferences(text: string, tagPrefixes: string[] = []): string[] {
  const found = new Set<string>();
  const tags = tagPattern(tagPrefixes);
  for (const re of tags ? [...REF_PATTERNS, tags] : REF_PATTERNS) {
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
  cards: AiContextCard[],
  opts: {
    /** Asset-tag prefixes this organisation uses; their tags must come from tools too. */
    tagPrefixes?: string[];
    /** The user's own message: a tag they typed may be repeated back. */
    alsoAllowed?: string;
    /** Live tool results: a task reference they name (a workload row, a review's actions) is real. */
    toolText?: string;
  } = {}
): CitationVerifyResult {
  const tagPrefixes = opts.tagPrefixes ?? [];
  const claimed = extractClaimedReferences(answer, tagPrefixes);
  if (claimed.length === 0) {
    return { ok: true, invented: [], sanitizedText: answer };
  }
  const allowed = allowedReferencesFromCards(cards);
  const tags = tagPattern(tagPrefixes);
  const userTyped = new Set([
    ...(tags && opts.alsoAllowed ? (opts.alsoAllowed.toUpperCase().match(tags) ?? []) : []),
    // A supplier reference the user typed may be repeated back ("SUP-099 is not on the list").
    ...(opts.alsoAllowed ? (opts.alsoAllowed.toUpperCase().match(SUPPLIER_REF_RE()) ?? []) : []),
    // Likewise a review or objective reference ("MR-X is not one of ours").
    ...(opts.alsoAllowed ? (opts.alsoAllowed.toUpperCase().match(REVIEW_REF_RE()) ?? []) : []),
    // And a task reference ("TSK-999 is not one you can see").
    ...(opts.alsoAllowed ? (opts.alsoAllowed.toUpperCase().match(TASK_REF_RE()) ?? []) : []),
    ...(opts.toolText ? (opts.toolText.match(TASK_REF_RE()) ?? []) : []),
  ]);
  const invented = claimed.filter((ref) => {
    if (userTyped.has(ref)) return false;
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

// ── Links to records with no reference code (training, legal register) ────

/** A training hub link naming one person, course or session (with or without the app origin). */
const TRAINING_LINK_RE = /(?:https?:\/\/[^\s)\]]+)?\/training\?[^\s)\]]*?\b(person|course|session)=([A-Za-z0-9_-]{6,64})[^\s)\]]*/g;
/** A management review link (review=) or a KPIs & objectives link (objective=). */
const REVIEW_LINK_RE = /(?:https?:\/\/[^\s)\]]+)?\/management-reviews\?[^\s)\]]*?\b(review)=([A-Za-z0-9_-]{6,64})[^\s)\]]*/g;
const OBJECTIVE_LINK_RE = /(?:https?:\/\/[^\s)\]]+)?\/kpi-objectives\?[^\s)\]]*?\b(objective)=([A-Za-z0-9_-]{6,64})[^\s)\]]*/g;
/** A Tasks page link naming one task (task=). */
const TASK_LINK_RE = /(?:https?:\/\/[^\s)\]]+)?\/tasks\?[^\s)\]]*?\b(task)=([A-Za-z0-9_-]{6,64})[^\s)\]]*/g;
/** A legal register link naming one duty. */
const LEGAL_LINK_RE = /(?:https?:\/\/[^\s)\]]+)?\/compliance\/legal-register\?[^\s)\]]*?\b(duty)=([A-Za-z0-9_-]{6,64})[^\s)\]]*/g;

export type TrainingLinkResult = { text: string; invented: string[] };
export type IdLinkResult = TrainingLinkResult;

/**
 * Records with no reference code are claimed by their links, so the links are
 * checked: every id in a matching link must be one the tools returned, as a
 * card or as an href in a tool's result this turn (lists name more records
 * than they carry cards for). An invented link keeps its words but loses the
 * link, and a note says so.
 */
function verifyIdLinks(
  answer: string,
  cards: AiContextCard[],
  toolText: string,
  opts: { path: string; re: RegExp; noun: string; openFrom: string }
): IdLinkResult {
  if (!answer.includes(opts.path)) return { text: answer, invented: [] };
  const known = new Set(cards.map((c) => c.id));
  // A fresh regex: matchAll copies lastIndex, which bad() below leaves set.
  for (const m of toolText.matchAll(new RegExp(opts.re.source, "g"))) known.add(m[2]!);
  const one = new RegExp(opts.re.source);
  const invented: string[] = [];
  const bad = (url: string) => {
    const m = one.exec(url);
    if (!m || known.has(m[2]!)) return false;
    invented.push(`${m[1]}=${m[2]}`);
    return true;
  };
  // Markdown links first: keep the words, drop the link.
  let text = answer.replace(/\[([^\]\n]{1,200})\]\(([^)\s]+)\)/g, (match, words: string, url: string) =>
    url.includes(opts.path) && bad(url) ? words : match
  );
  // Bare links left in the text.
  text = text.replace(new RegExp(opts.re.source, "g"), (url) => (bad(url) ? "" : url));
  if (!invented.length) return { text: answer, invented: [] };
  const n = invented.length;
  return {
    text: `${text.trim()}\n\n_Note: ${n === 1 ? `one ${opts.noun} link was` : `${n} ${opts.noun} links were`} not returned by live tools and ${n === 1 ? "was" : "were"} removed. ${opts.openFrom}_`,
    invented,
  };
}

/** Training people, courses and sessions: person=, course= and session= ids. */
export function verifyTrainingLinks(answer: string, cards: AiContextCard[], toolText = ""): TrainingLinkResult {
  return verifyIdLinks(answer, cards, toolText, {
    path: "/training?",
    re: TRAINING_LINK_RE,
    noun: "training",
    openFrom: "Open people, courses and sessions from the cited records above.",
  });
}

/** Legal register duties: duty= ids. */
export function verifyLegalLinks(answer: string, cards: AiContextCard[], toolText = ""): IdLinkResult {
  return verifyIdLinks(answer, cards, toolText, {
    path: "/compliance/legal-register?",
    re: LEGAL_LINK_RE,
    noun: "legal register",
    openFrom: "Open duties from the cited records above.",
  });
}

/**
 * Management reviews (review=) and objectives (objective=). They have
 * references, which verifyAliceCitations checks; their links carry the id,
 * so a real reference with an invented link is caught here.
 */
export function verifyReviewLinks(answer: string, cards: AiContextCard[], toolText = ""): IdLinkResult {
  const reviews = verifyIdLinks(answer, cards, toolText, {
    path: "/management-reviews?",
    re: REVIEW_LINK_RE,
    noun: "management review",
    openFrom: "Open reviews from the cited records above.",
  });
  const objectives = verifyIdLinks(reviews.text, cards, toolText, {
    path: "/kpi-objectives?",
    re: OBJECTIVE_LINK_RE,
    noun: "objective",
    openFrom: "Open objectives from the cited records above.",
  });
  return { text: objectives.text, invented: [...reviews.invented, ...objectives.invented] };
}

/**
 * Tasks (task=). Their references are checked by verifyAliceCitations; the
 * link carries the id, so a real reference with an invented link is caught
 * here, and a link to a task the user cannot see is never written.
 */
export function verifyTaskLinks(answer: string, cards: AiContextCard[], toolText = ""): IdLinkResult {
  return verifyIdLinks(answer, cards, toolText, {
    path: "/tasks?",
    re: TASK_LINK_RE,
    noun: "task",
    openFrom: "Open tasks from the cited records above.",
  });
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
