/**
 * Tender v2 (N4, release 4 Dec 2026), built into the existing Tender
 * Autopilot behind a per-organisation `tender_v2` flag:
 *
 *  - who gets v2 (env list or the organisation's own setting; kill switch;
 *    `?classic=1` always opens the classic screen)
 *  - director sign-off, recorded by the server; export and send need it
 *  - the bid's gaps, each of which can become one owned task
 *  - plain-English fallbacks for ALICE's bid/no-bid, review and summary
 *    when ALICE is slow, off, or returns something unusable
 *
 * Pure functions: the service loads and saves.
 */
import { createHash } from "node:crypto";
import { AppError } from "../../../shared";
import {
  coverage,
  daysBetween,
  gate,
  unresolvedAnswers,
} from "./tender-rules";
import type {
  TenderGateResult,
  TenderQuestionnaire,
  TenderRulesModel,
} from "../types";

/* ------------------------------- flags ------------------------------- */

export type TenderV2Env = {
  /** "*" for everyone, or a comma list of organisation ids. */
  orgs: string;
  /** Turns v2 off everywhere, whatever else says. */
  kill: boolean;
};

export type TenderRoute = {
  v2: boolean;
  reason: "kill-switch" | "classic-requested" | "env" | "setting" | "off";
};

/** Port of the kit's resolveTenderRoute (tender/engine.js). */
export function resolveTenderRoute(input: {
  env: TenderV2Env;
  organizationId: string;
  orgSetting?: boolean;
  classic?: boolean;
}): TenderRoute {
  if (input.env.kill) return { v2: false, reason: "kill-switch" };
  if (input.classic) return { v2: false, reason: "classic-requested" };
  const list = input.env.orgs
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.includes("*") || list.includes(input.organizationId)) {
    return { v2: true, reason: "env" };
  }
  if (input.orgSetting) return { v2: true, reason: "setting" };
  return { v2: false, reason: "off" };
}

/* ------------------------------ sign-off ----------------------------- */

/** 422: the request is understood, but the bid is not in a state to allow it. */
export class TenderSignOffError extends AppError {
  constructor(message: string) {
    super({ message, statusCode: 422, code: "TENDER_SIGN_OFF" });
  }
}

/** What stops a director signing this bid off. Empty: it can be signed. */
export function signOffBlockers(
  M: Pick<TenderRulesModel, "facts" | "library" | "settings">,
  Q: TenderQuestionnaire,
  now?: Date | null
): string[] {
  const out: string[] = [];
  if (Q.status === "submitted") out.push("This bid has already been submitted");
  const c = coverage(Q);
  const blank = c.blank + c.needsInput;
  if (blank) out.push(`${blank} answer${blank === 1 ? "" : "s"} still blank or needing input`);
  const unresolved = unresolvedAnswers(M, Q);
  if (unresolved.length) {
    out.push(
      `${unresolved.length} answer${unresolved.length === 1 ? "" : "s"} still contain text to fill in (${unresolved
        .slice(0, 5)
        .map((u) => u.ref)
        .join(", ")})`
    );
  }
  const notApproved = Q.questions.filter((q) => q.status !== "approved").length;
  if (notApproved && !blank) {
    out.push(`${notApproved} answer${notApproved === 1 ? "" : "s"} not yet approved`);
  }
  const bad = gate(M as TenderRulesModel, Q, now).issues.filter((i) => i.sev === "bad");
  for (const issue of bad) {
    // Already said above in other words.
    if (/text to fill in/.test(issue.text)) continue;
    out.push(issue.text);
  }
  return out;
}

/** Export and send need a sign-off on v2; the sign-off must be for this version. */
export function assertSignedOff(Q: TenderQuestionnaire, action: string): void {
  if (!Q.signoff) {
    throw new TenderSignOffError(
      `A director must sign this bid off before you can ${action} it`
    );
  }
}

/** Signed-off answers are locked until the sign-off is withdrawn. */
export function assertNotSignedOff(Q: TenderQuestionnaire): void {
  if (Q.signoff) {
    throw new TenderSignOffError(
      `Answers are locked: ${Q.signoff.name} signed this bid off. Withdraw the sign-off to change them`
    );
  }
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/* -------------------------------- gaps ------------------------------- */

export type TenderGap = {
  /** Stable for the life of the bid: one task per key. */
  key: string;
  kind: "requirement" | "answer" | "certificate";
  ref: string;
  text: string;
  severity: "blocker" | "warn";
  /** Where to fix it in the app. */
  fixHref: string;
  taskId: string | null;
};

export function tenderGaps(
  M: Pick<TenderRulesModel, "facts" | "library">,
  Q: TenderQuestionnaire
): TenderGap[] {
  const bid = `/tender?bid=${encodeURIComponent(Q.id)}`;
  const tasks = Q.gapTasks ?? {};
  const out: TenderGap[] = [];
  const add = (gap: Omit<TenderGap, "taskId">) =>
    out.push({ ...gap, taskId: tasks[gap.key] ?? null });

  for (const r of Q.requirements ?? []) {
    if (r.level !== "mandatory") continue;
    if (r.status === "no") {
      add({
        key: `req:${r.id}`,
        kind: "requirement",
        ref: r.ref,
        text: `Mandatory requirement ${r.ref} marked cannot comply: ${r.text}`,
        severity: "blocker",
        fixHref: `${bid}&tab=requirements`,
      });
    } else if (r.status === "unassessed") {
      add({
        key: `req:${r.id}`,
        kind: "requirement",
        ref: r.ref,
        text: `Assess mandatory requirement ${r.ref}: ${r.text}`,
        severity: "warn",
        fixHref: `${bid}&tab=requirements`,
      });
    }
  }
  const unresolved = new Map(unresolvedAnswers(M, Q).map((u) => [u.ref, u.issue]));
  for (const q of Q.questions) {
    const issue = unresolved.get(q.ref);
    if (q.status === "blank" || q.status === "needs-input") {
      add({
        key: `q:${q.id}`,
        kind: "answer",
        ref: q.ref,
        text: `Answer question ${q.ref}${q.gap ? `: ${q.gap}` : ""}`,
        severity: "blocker",
        fixHref: `${bid}&question=${encodeURIComponent(q.id)}`,
      });
    } else if (issue) {
      add({
        key: `q:${q.id}`,
        kind: "answer",
        ref: q.ref,
        text: issue,
        severity: "blocker",
        fixHref: `${bid}&question=${encodeURIComponent(q.id)}`,
      });
    }
  }
  const deadline = Q.due || Q.dates?.deadline || null;
  if (deadline) {
    for (const c of M.library.certificates ?? []) {
      if (c.expires && c.expires < deadline) {
        add({
          key: `cert:${c.id}`,
          kind: "certificate",
          ref: c.name,
          text: `Renew ${c.name}: it expires ${c.expires}, before the deadline`,
          severity: "warn",
          fixHref: "/tender?view=library",
        });
      }
    }
  }
  return out;
}

/** Task due date: two working days before the deadline, never in the past. */
export function gapTaskDue(Q: TenderQuestionnaire, now: Date = new Date()): Date | undefined {
  const deadline = Q.due || Q.dates?.deadline || null;
  if (!deadline) return undefined;
  const due = new Date(`${deadline}T17:00:00.000Z`);
  let back = 2;
  while (back > 0) {
    due.setUTCDate(due.getUTCDate() - 1);
    const day = due.getUTCDay();
    if (day !== 0 && day !== 6) back -= 1;
  }
  return due < now ? now : due;
}

/* --------------------------- ALICE fallbacks -------------------------- */

export type BidDecision = {
  verdict: "bid" | "review" | "no-bid";
  headline: string;
  reasons: string[];
  engine: "alice" | "rules";
};

/** The rules' own explanation of the gate verdict. */
export function explainBidDecision(
  gateResult: TenderGateResult,
  Q: TenderQuestionnaire,
  now: Date = new Date()
): BidDecision {
  const bad = gateResult.issues.filter((i) => i.sev === "bad").map((i) => i.text);
  const warn = gateResult.issues.filter((i) => i.sev === "warn").map((i) => i.text);
  const deadline = Q.due || Q.dates?.deadline || null;
  const days = deadline ? daysBetween(now.toISOString().slice(0, 10), deadline) : null;
  if (bad.length) {
    return {
      verdict: "no-bid",
      headline: `clear ${bad.length} blocker${bad.length === 1 ? "" : "s"} first`,
      reasons: [...bad, ...warn],
      engine: "rules",
    };
  }
  if (gateResult.verdict === "review") {
    return {
      verdict: "review",
      headline: `worth bidding once ${warn.length} point${warn.length === 1 ? " is" : "s are"} checked`,
      reasons: warn,
      engine: "rules",
    };
  }
  return {
    verdict: "bid",
    headline:
      days != null && days >= 0
        ? `requirements met, ${days} day${days === 1 ? "" : "s"} to the deadline`
        : "requirements met",
    reasons: [...gateResult.checks.filter((c) => c.ok).map((c) => c.text), ...warn],
    engine: "rules",
  };
}

export type BidReview = {
  ok: boolean;
  issues: Array<{ sev: "bad" | "warn"; text: string }>;
  suggestions: string[];
  engine: "alice" | "rules";
};

export function reviewFallback(
  M: Pick<TenderRulesModel, "facts" | "library" | "settings">,
  Q: TenderQuestionnaire
): BidReview {
  const blockers = signOffBlockers(M, Q);
  const g = gate(M as TenderRulesModel, Q);
  const warn = g.issues.filter((i) => i.sev === "warn").map((i) => ({ sev: "warn" as const, text: i.text }));
  return {
    ok: !blockers.length,
    issues: [...blockers.map((text) => ({ sev: "bad" as const, text })), ...warn],
    suggestions: [],
    engine: "rules",
  };
}

export type BidSummary = {
  executiveSummary: string;
  coverLetter: string;
  winThemes: string[];
  engine: "alice" | "rules";
};

export function summaryFallback(
  M: Pick<TenderRulesModel, "facts">,
  Q: TenderQuestionnaire,
  tenant: string
): BidSummary {
  const company = M.facts.company || tenant;
  const ref = Q.reference ? ` (${Q.reference})` : "";
  return {
    executiveSummary: `${company} is pleased to submit this response to ${Q.buyer} for ${Q.title}${ref}. Our answers draw on our approved policies, certificates and live records in iMS OS.`,
    coverLetter: `Dear ${Q.buyerContact || "Sir or Madam"},\n\nPlease find enclosed our response to ${Q.title}${ref}.\n\nYours faithfully,\n${company}`,
    winThemes: [],
    engine: "rules",
  };
}

/* ---------------------------- ALICE calls ---------------------------- */

export const ALICE_TIMEOUT_MS = 20_000;

/**
 * ALICE with a deadline. Resolves `null` on timeout, error or no answer:
 * callers then use the rules' fallback, so the bid never waits on ALICE.
 */
export async function aliceWithin<T>(
  call: () => Promise<T | null>,
  ms: number = ALICE_TIMEOUT_MS
): Promise<{ value: T | null; why: "ok" | "timeout" | "error" | "empty" }> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    const result = await Promise.race([call(), timeout]);
    if (result === "timeout") return { value: null, why: "timeout" };
    return result == null ? { value: null, why: "empty" } : { value: result as T, why: "ok" };
  } catch {
    return { value: null, why: "error" };
  } finally {
    clearTimeout(timer);
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 12) : [];

/** Accept ALICE's JSON only when it has the expected shape. */
export function parseAliceDecision(raw: Record<string, unknown> | null): BidDecision | null {
  if (!raw) return null;
  const verdict = str(raw.verdict);
  const headline = str(raw.headline);
  if (!["bid", "review", "no-bid"].includes(verdict) || !headline) return null;
  return { verdict: verdict as BidDecision["verdict"], headline, reasons: strs(raw.reasons), engine: "alice" };
}

export function parseAliceReview(raw: Record<string, unknown> | null): BidReview | null {
  if (!raw || typeof raw.ok !== "boolean" || !Array.isArray(raw.issues)) return null;
  const issues = (raw.issues as unknown[])
    .map((i) => {
      const o = (i ?? {}) as Record<string, unknown>;
      const sev = o.sev === "bad" ? "bad" : o.sev === "warn" ? "warn" : null;
      const text = str(o.text);
      return sev && text ? { sev, text } : null;
    })
    .filter((i): i is BidReview["issues"][number] => i !== null);
  return { ok: raw.ok, issues, suggestions: strs(raw.suggestions), engine: "alice" };
}

export function parseAliceSummary(raw: Record<string, unknown> | null): BidSummary | null {
  if (!raw) return null;
  const executiveSummary = str(raw.executiveSummary);
  const coverLetter = str(raw.coverLetter);
  if (!executiveSummary || !coverLetter) return null;
  return { executiveSummary, coverLetter, winThemes: strs(raw.winThemes), engine: "alice" };
}

/* ------------------------- nav and brief facts ------------------------ */

export type TenderV2Facts = {
  /** Open bids with every answer approved but no director sign-off. */
  awaitingSignoff: number;
  /** Earliest open deadline (YYYY-MM-DD). */
  nextDeadline: string | null;
};

export function tenderV2Facts(Qs: TenderQuestionnaire[]): TenderV2Facts {
  const open = Qs.filter((q) => q.status !== "submitted");
  const awaitingSignoff = open.filter(
    (q) => !q.signoff && q.questions.length > 0 && q.questions.every((x) => x.status === "approved")
  ).length;
  const deadlines = open
    .map((q) => q.due || q.dates?.deadline || null)
    .filter((d): d is string => Boolean(d))
    .sort();
  return { awaitingSignoff, nextDeadline: deadlines[0] ?? null };
}
