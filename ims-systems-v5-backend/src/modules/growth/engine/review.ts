/**
 * Full bid review: the whole response as one document to read, edit, approve
 * answer by answer, sign off and export. Works on a neutral bid shape built
 * from a Tender Autopilot questionnaire (see services/bid-review.service.ts).
 *
 * Ported from growth/bids/review.js.
 */

import { BLOCKING, fnv, type CiteIssue, type CiteResult, type Citation } from "./citations";

export type MatrixItem = {
  ref: string;
  text: string;
  /** pass_fail | scored | price | info */
  type: string;
  weight?: number | null;
  limit?: { kind: "words" | "chars"; n: number } | null;
  section?: string;
};

export type BidAnswer = {
  text: string;
  sources?: string[];
  status?: string;
  engine?: string | null;
  gap?: string | null;
  editedBy?: string | null;
  editedAt?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  approvedHash?: string | null;
};

export type BidSignoff = {
  by: string;
  userId: string | null;
  at: string;
  contentHash: string;
  answers: number;
};

export type ReviewBid = {
  id: string;
  title: string;
  buyer: string;
  deadline: string | null;
  contractStart?: string | null;
  sections?: Record<string, string>;
  matrix: MatrixItem[];
  answers: Record<string, BidAnswer>;
  signoff: BidSignoff | null;
};

const MARKER = /\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/;
export const words = (s: string | null | undefined) =>
  (String(s || "").replace(/\[\d+\]/g, "").match(/\S+/g) || []).length;
export const chars = (s: string | null | undefined) => String(s || "").replace(/\s?\[\d+\]/g, "").length;
export const plain = (s: string | null | undefined) =>
  String(s || "")
    .replace(/\s?\[\d+\]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
export const hashOf = (text: string) => fnv(String(text));

/** Fingerprint of everything the buyer reads; a sign-off can't outlive an edit. */
export function contentHash(t: Pick<ReviewBid, "matrix" | "answers">): string {
  return fnv((t.matrix || []).map((m) => `${m.ref}\u0001${t.answers?.[m.ref]?.text || ""}`).join("\u0002"));
}

export type LimitState =
  | { state: "none" }
  | { state: "ok" | "near" | "over"; used: number; max: number; kind: string };

function limitState(text: string, limit: MatrixItem["limit"]): LimitState {
  if (!limit?.n) return { state: "none" };
  const used = limit.kind === "chars" ? chars(text) : words(text);
  return {
    used,
    max: limit.n,
    kind: limit.kind || "words",
    state: used > limit.n ? "over" : used > limit.n * 0.9 ? "near" : "ok",
  };
}

export type ReviewStatus = "approved" | "draft" | "edited" | "needs-you" | "n/a";

export type ReviewItem = {
  ref: string;
  section: { key: string; title: string };
  question: string;
  type: string;
  weight: number | null;
  mandatory: boolean;
  text: string;
  words: number;
  limit: LimitState;
  status: ReviewStatus;
  why: string;
  approvedBy: string | null;
  approvedAt: string | null;
  editedBy: string | null;
  editedAt: string | null;
  citations: Citation[];
  issues: CiteIssue[];
  coverage: CiteResult["coverage"] | null;
  engine: string | null;
};

export type ReviewCheck = { id: string; ok: boolean; label: string; detail?: string };

function sectionOf(m: MatrixItem, t: ReviewBid) {
  const key = m.section || String(m.ref).split(".")[0] || "1";
  return {
    key,
    title: t.sections?.[key] || (m.type === "pass_fail" ? "Selection questions" : `Section ${key}`),
  };
}

export function reviewModel(
  t: ReviewBid,
  { cites = {}, checks = [], now = new Date() }: { cites?: Record<string, CiteResult>; checks?: ReviewCheck[]; now?: Date } = {}
) {
  const hash = contentHash(t);
  const items: ReviewItem[] = [];
  for (const m of t.matrix || []) {
    const a: Partial<BidAnswer> = t.answers?.[m.ref] || {};
    const text = a.text || "";
    const c = cites[m.ref];
    const answerable = !["price", "info"].includes(m.type);
    const blocking = (c?.issues || []).filter((i) => BLOCKING.includes(i.kind));
    const lim = limitState(text, m.limit);
    let status: ReviewStatus = !answerable
      ? "n/a"
      : !text.trim()
        ? "needs-you"
        : MARKER.test(text)
          ? "needs-you"
          : a.status === "approved" && a.approvedHash === hashOf(text)
            ? "approved"
            : a.editedAt
              ? "edited"
              : "draft";
    const why = !answerable
      ? m.type === "price"
        ? "Pricing is completed by you, not drafted"
        : ""
      : !text.trim()
        ? a.gap || "No evidence on file to draft from"
        : MARKER.test(text)
          ? `Fill in ${text.match(MARKER)![0]}`
          : blocking.length
            ? blocking[0]!.message
            : lim.state === "over"
              ? `${lim.used - lim.max} ${lim.kind} over the limit`
              : "";
    if (answerable && (blocking.length || lim.state === "over")) status = "needs-you";
    items.push({
      ref: m.ref,
      section: sectionOf(m, t),
      question: m.text,
      type: m.type,
      weight: m.weight || null,
      mandatory: m.type === "pass_fail",
      text,
      words: words(text),
      limit: lim,
      status,
      why,
      approvedBy: status === "approved" ? (a.approvedBy ?? null) : null,
      approvedAt: status === "approved" ? (a.approvedAt ?? null) : null,
      editedBy: a.editedBy || null,
      editedAt: a.editedAt || null,
      citations: (c?.citations || []).filter((x) => x.used !== false),
      issues: c?.issues || [],
      coverage: c?.coverage || null,
      engine: a.engine || null,
    });
  }
  const sections: Array<{ key: string; title: string; items: ReviewItem[]; approved: number; total: number; needsYou: number }> = [];
  for (const it of items) {
    let s = sections.find((x) => x.key === it.section.key);
    if (!s) sections.push((s = { ...it.section, items: [], approved: 0, total: 0, needsYou: 0 }));
    s.items.push(it);
  }
  for (const s of sections) {
    const ans = s.items.filter((i) => i.status !== "n/a");
    s.approved = ans.filter((i) => i.status === "approved").length;
    s.total = ans.length;
    s.needsYou = ans.filter((i) => i.status === "needs-you").length;
  }
  const ans = items.filter((i) => i.status !== "n/a");
  const progress = {
    total: ans.length,
    approved: ans.filter((i) => i.status === "approved").length,
    needsYou: ans.filter((i) => i.status === "needs-you").length,
    toReview: ans.filter((i) => ["draft", "edited"].includes(i.status)).length,
    words: items.reduce((s, i) => s + i.words, 0),
  };
  const blockers = [
    ...ans.filter((i) => i.status === "needs-you").map((i) => ({ ref: i.ref, kind: "answer", message: `${i.ref}: ${i.why}` })),
    ...ans
      .filter((i) => ["draft", "edited"].includes(i.status))
      .map((i) => ({ ref: i.ref, kind: "approve", message: `${i.ref}: not approved yet` })),
    ...checks
      .filter((c) => !c.ok && c.id !== "approved")
      .map((c) => ({ ref: null as string | null, kind: "check", message: c.label + (c.detail ? ` (${c.detail})` : "") })),
  ];
  const signoff = t.signoff ? { ...t.signoff, valid: t.signoff.contentHash === hash } : null;
  return {
    tenderId: t.id,
    title: t.title,
    buyer: t.buyer,
    deadline: t.deadline || null,
    daysLeft: t.deadline ? Math.ceil((+new Date(t.deadline) - +now) / 864e5) : null,
    sections,
    items,
    progress,
    blockers,
    canSignOff: !blockers.length && !signoff?.valid,
    signoff,
    contentHash: hash,
    status: signoff?.valid ? "signed-off" : blockers.length ? "in-review" : "ready-to-sign",
  };
}

export type ReviewModel = ReturnType<typeof reviewModel>;

/** One block per question, ready to paste into a buyer's portal. */
export function portalCopy(t: Pick<ReviewBid, "matrix" | "answers">) {
  return (t.matrix || [])
    .filter((m) => !["price", "info"].includes(m.type))
    .map((m) => {
      const text = plain(t.answers?.[m.ref]?.text);
      return { ref: m.ref, question: m.text, text, words: words(text), chars: chars(text), limit: m.limit || null };
    });
}

/** The whole bid as Markdown, with the evidence references at the end. */
export function fullText(
  model: ReviewModel,
  { appendix = [] }: { appendix?: Array<{ key: number; label: string; status: string; verified: string; proof?: string | null; answers: string[] }> } = {}
): string {
  const out = [
    `# ${model.title || "Bid response"}`,
    model.buyer ? `For ${model.buyer}${model.deadline ? ` · due ${model.deadline}` : ""}` : "",
  ];
  for (const s of model.sections) {
    out.push("", `## ${s.title}`);
    for (const i of s.items)
      out.push("", `### ${i.ref} ${i.question}`, "", i.status === "n/a" ? `_${i.why || "Completed separately"}_` : i.text || "_Not answered yet_");
  }
  if (appendix.length) {
    out.push("", "## Evidence references");
    for (const r of appendix)
      out.push(`- [${r.key}] ${r.label} · ${r.status} · ${r.verified}${r.proof ? ` · ${r.proof}` : ""} (${r.answers.join(", ")})`);
  }
  if (model.signoff?.valid)
    out.push("", `Signed off by ${model.signoff.by} on ${String(model.signoff.at).slice(0, 10)} · content ${model.contentHash}`);
  return out.filter((x, i) => x !== "" || out[i - 1] !== "").join("\n");
}

export { MARKER };
