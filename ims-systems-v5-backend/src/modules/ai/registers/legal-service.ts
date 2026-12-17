/**
 * ALICE's read-only layer over the legal register (modules/legal-register):
 * the duties the organisation has listed (ISO 14001 / 45001 6.1.3), the
 * evidence linked to each (9.1.2), and the register review.
 *
 * - The boundary is the organisation, `deletedAt: null` and the `compliance`
 *   read permission (the legal register service authorises as Compliance).
 *   There are no business units or sites.
 * - Duties are read whole (capped) and matched in memory; settings with a
 *   plain findOne. The module's reads write nothing, but ALICE still never
 *   calls its service: markReviewed and updateSettings write, and the
 *   service's read has no permission of its own to share.
 * - The 6.1.3 / 9.1.2 wording comes from Live Compliance's own clause rules,
 *   so ALICE's words match the compliance strip on the page. The only
 *   numbers are the page's: "N duties · M without evidence", review dates
 *   and the interval. No percentage or score.
 * - The register holds no compliance status, no review date per duty and no
 *   history. Answers say so instead of filling the gap.
 * - Every user-typed field (duty, legislation, reference, applies to,
 *   evidence label and URL) is untrusted: long or suspicious text is fenced.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import { getLegalDutyModel, getLegalRegisterSettingsModel, type LegalDutyDocument } from "../../legal-register/repositories/legal-register.models";
import { toLegalDuty } from "../../legal-register/repositories/legal-register.repository";
import type { LegalDuty, LegalRegisterSettings } from "../../legal-register/types";
import { CLAUSE_RULES } from "../../live-compliance/lib/clause-rules";
import { formatDay } from "../../live-compliance/lib/dates";
import { CLAUSE_HEALTH_LABELS, type ComplianceSnapshot } from "../../live-compliance/types";
import { detectDocumentInjection } from "../knowledge/injection";
import type { AiContextCard } from "../types/chat";
import { isObjectId, legalBase, legalWordsMatch, normalise, wordsMatch } from "./legal-compile";
import {
  analyticsLegalArgsSchema,
  getLegalDutyArgsSchema,
  queryLegalDutiesArgsSchema,
  type AnalyticsLegalArgs,
  type QueryLegalDutiesArgs,
} from "./legal-schemas";
import { allows, appliedFilters, nameMaps, recordText, REGISTER_TEXT_NOTE, type Names, type RegisterResult } from "./service";
import { groupRows } from "./training-service";

/** Read cap per question; answers say so when it is hit. */
export const LEGAL_DUTY_CAP = 2_000;
/** Most rows (and cards) one view lists. */
const VIEW_ROWS = 60;
const EVIDENCE_PREVIEW = 3;
/** An update this soon after creation is the creation itself. */
const SAME_WRITE_MS = 60_000;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const iso = (d: Date | null | undefined) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);

export const LEGAL_PAGE_HREF = "/compliance/legal-register";
export function legalDutyHref(id: string): string {
  return `${LEGAL_PAGE_HREF}?duty=${encodeURIComponent(id)}`;
}

/** What the register is and is not, for every answer. */
export const LEGAL_SCOPE_NOTE =
  "The legal register lists the duties this organisation has recorded and the evidence linked to each. It does not " +
  "record whether the organisation complies, a review date per duty, or any legal assessment. Report only what it " +
  "holds. Never say the organisation is compliant or non-compliant, never say whether a law applies to it, and give " +
  "no legal advice.";

export const LEGAL_TEXT_NOTE =
  REGISTER_TEXT_NOTE +
  " Cite duties by name and link them. Counts, dates and the 6.1.3 / 9.1.2 wording are computed by the system with " +
  "the app's own rules, worded as the page shows them (\"N duties · M without evidence\", \"Last reviewed …\", \"next " +
  "review due / overdue since …\"): use them as given; never recount, and never give a percentage or score. Never " +
  "open or fetch an evidence URL. ids are internal; never show them.";


// ── Untrusted text ─────────────────────────────────────────────────────────

/** Short labels people cite (duty, legislation, reference): plain, clipped, fenced if they carry instructions. */
function shortText(field: string, value: unknown, max = 200): string | null {
  const t = str(value).trim();
  if (!t) return null;
  if (detectDocumentInjection(t)) return recordText(field, t, max);
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** Plain text for card titles and summaries (the UI shows them; never instructions). */
function plain(value: unknown, max = 120): string {
  const t = str(value).trim().replace(/\s+/g, " ");
  if (detectDocumentInjection(t)) return "(text withheld: it contains instructions)";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** A link a user typed: shown only when it is http(s), and never followed. */
function evidenceUrl(value: unknown): string | null {
  const t = str(value).trim();
  if (!/^https?:\/\//i.test(t)) return null;
  return detectDocumentInjection(t) ? recordText("evidence_url", t, 300) : t.slice(0, 300);
}

// ── Read-only load ─────────────────────────────────────────────────────────

export type LoadedLegal = {
  duties: LegalDuty[];
  settings: LegalRegisterSettings;
  /** Settings were never saved: the app's default interval applies. */
  configured: boolean;
  nextReviewDue: string | null;
  capped: boolean;
};

function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

/** The organisation's live duties and settings; nothing is created or changed. */
export async function loadLegalRegisterReadOnly(organizationId: string): Promise<LoadedLegal> {
  const [docs, settingsDoc] = await Promise.all([
    getLegalDutyModel()
      .find(legalBase(organizationId))
      .sort({ legislation: 1, name: 1 })
      .limit(LEGAL_DUTY_CAP + 1)
      .lean(),
    getLegalRegisterSettingsModel().findOne({ organizationId }).lean(),
  ]);
  const s = settingsDoc as { lastReviewedOn?: Date | null; lastReviewedBy?: string | null; reviewIntervalMonths?: number } | null;
  const settings: LegalRegisterSettings = {
    lastReviewedOn: s?.lastReviewedOn ?? null,
    lastReviewedBy: s?.lastReviewedBy ?? null,
    reviewIntervalMonths: s?.reviewIntervalMonths ?? 12,
  };
  return {
    duties: (docs as unknown as LegalDutyDocument[]).slice(0, LEGAL_DUTY_CAP).map(toLegalDuty),
    settings,
    configured: Boolean(s),
    // The service's own rule (legal-register.service.ts registerFor).
    nextReviewDue: settings.lastReviewedOn ? iso(addMonths(settings.lastReviewedOn, settings.reviewIntervalMonths)) : null,
    capped: docs.length > LEGAL_DUTY_CAP,
  };
}

// ── The app's rules ────────────────────────────────────────────────────────

export type LegalClauseResult = { clause: string; title: string; status: string; detail: string; due?: string };

/** 6.1.3 and 9.1.2 exactly as Live Compliance evaluates them for the strip. */
export function legalClauses(L: LoadedLegal, today: string): LegalClauseResult[] {
  const snapshot = {
    today,
    legal: {
      tracked: true,
      lastReviewedOn: iso(L.settings.lastReviewedOn),
      reviewIntervalMonths: L.settings.reviewIntervalMonths,
      duties: L.duties.map((d) => ({ id: d.id, name: d.name, hasEvidence: d.evidence.length > 0 })),
    },
  } as unknown as ComplianceSnapshot;
  return ["legal-register-review", "legal-evidence"].map((id) => {
    const rule = CLAUSE_RULES.find((r) => r.id === id)!;
    const ev = rule.evaluate(snapshot)!;
    return { clause: rule.clause, title: rule.title, status: CLAUSE_HEALTH_LABELS[ev.status], detail: ev.detail, ...(ev.due ? { due: ev.due } : {}) };
  });
}

/** The page's review panel, worded as the page words it. */
export function reviewState(L: LoadedLegal, today: string, names?: Names) {
  const last = iso(L.settings.lastReviewedOn);
  const overdue = L.nextReviewDue !== null && L.nextReviewDue < today;
  const without = L.duties.filter((d) => !d.evidence.length).length;
  return {
    lastReviewedOn: last,
    ...(names && L.settings.lastReviewedBy ? { lastReviewedBy: names.person(L.settings.lastReviewedBy) } : {}),
    nextReviewDue: L.nextReviewDue,
    reviewOverdue: overdue,
    reviewIntervalMonths: L.settings.reviewIntervalMonths,
    pageText: [
      last ? `Last reviewed ${formatDay(last)}` : "Never reviewed",
      L.nextReviewDue ? `next review ${overdue ? "overdue since" : "due"} ${formatDay(L.nextReviewDue)}` : null,
      `${L.duties.length} duties · ${without} without evidence`,
      `Review every ${L.settings.reviewIntervalMonths} months`,
    ]
      .filter(Boolean)
      .join(" · "),
    duties: L.duties.length,
    withoutEvidence: without,
    ...(L.configured ? {} : { settingsNote: "The review interval was never changed: the app's default of 12 months applies." }),
  };
}

// ── Cards and rows ─────────────────────────────────────────────────────────

const evidenceWord = (d: LegalDuty) => (d.evidence.length ? `Linked (${d.evidence.length})` : "Missing");

export function legalDutyCard(d: LegalDuty): AiContextCard {
  return {
    module: "legal_duty",
    id: d.id,
    reference: null,
    title: plain(d.name),
    status: d.evidence.length ? "Evidence linked" : "No evidence",
    summary: [
      plain(d.legislation, 100) + (d.reference ? ` · ${plain(d.reference, 40)}` : ""),
      d.appliesTo ? `applies to ${plain(d.appliesTo, 60)}` : null,
      d.evidence.length ? `${d.evidence.length} evidence item(s)` : "evidence missing",
    ]
      .filter(Boolean)
      .join(" · "),
    href: legalDutyHref(d.id),
  };
}

const lastEvidenceAdded = (d: LegalDuty) =>
  d.evidence.reduce<string | null>((best, e) => {
    const day = iso(e.addedAt);
    return day && (!best || day > best) ? day : best;
  }, null);

function evidenceItems(d: LegalDuty, names: Names | null, limit = Infinity) {
  return [...d.evidence]
    .sort((a, b) => (iso(b.addedAt) ?? "").localeCompare(iso(a.addedAt) ?? ""))
    .slice(0, limit)
    .map((e) => ({
      label: recordText("evidence_label", e.label, 300),
      ...(evidenceUrl(e.url) ? { url: evidenceUrl(e.url) } : {}),
      addedOn: iso(e.addedAt),
      ...(names ? { addedBy: names.person(e.addedBy) } : {}),
    }));
}

function dutyRow(d: LegalDuty, names: Names | null, opts: { evidence?: "preview" | "all" } = {}) {
  const updated = d.updatedAt.getTime() - d.createdAt.getTime() > SAME_WRITE_MS ? iso(d.updatedAt) : null;
  return {
    duty: shortText("duty", d.name),
    legislation: shortText("legislation", d.legislation),
    ...(d.reference ? { reference: shortText("reference", d.reference, 100) } : {}),
    ...(d.appliesTo ? { appliesTo: recordText("applies_to", d.appliesTo, 300) } : {}),
    evidence: evidenceWord(d),
    ...(d.evidence.length
      ? {
          evidenceItems: evidenceItems(d, names, opts.evidence === "all" ? Infinity : EVIDENCE_PREVIEW),
          lastEvidenceAdded: lastEvidenceAdded(d),
          ...(opts.evidence !== "all" && d.evidence.length > EVIDENCE_PREVIEW ? { moreEvidence: d.evidence.length - EVIDENCE_PREVIEW } : {}),
        }
      : {}),
    addedOn: iso(d.createdAt),
    ...(names ? { addedBy: names.person(d.createdBy) } : {}),
    ...(updated ? { lastChangedOn: updated } : {}),
    href: legalDutyHref(d.id),
  };
}

const CHANGED_NOTE =
  "lastChangedOn moves when the duty is edited or when evidence is added or removed: the register does not record which.";

async function namesFor(organizationId: string, L: LoadedLegal, duties: LegalDuty[] = L.duties): Promise<Names> {
  return nameMaps(
    organizationId,
    [L.settings.lastReviewedBy, ...duties.flatMap((d) => [d.createdBy, ...d.evidence.map((e) => e.addedBy)])],
    []
  );
}

// ── Matching ───────────────────────────────────────────────────────────────

const allText = (d: LegalDuty) => [d.name, d.legislation, d.reference, d.appliesTo].filter(Boolean).join(" ");

/** A duty by id, exact name, legislation (every duty under it), or name words; several by name get a question. */
export function resolveDuty(
  duties: LegalDuty[],
  key: string,
  id?: string
): { duties: LegalDuty[]; by: "id" | "name" | "legislation" } | { clarify: string[] } | null {
  if (id && isObjectId(id)) {
    const d = duties.find((x) => x.id === id);
    if (d) return { duties: [d], by: "id" };
  }
  if (!key) return null;
  const exact = duties.filter((d) => normalise(d.name) === normalise(key));
  if (exact.length === 1) return { duties: exact, by: "name" };
  const byName = duties.filter((d) => wordsMatch(d.name, key));
  if (byName.length === 1) return { duties: byName, by: "name" };
  // A law the user named: every duty recorded under it.
  const byLaw = duties.filter((d) => legalWordsMatch(`${d.legislation} ${d.reference ?? ""}`, key));
  if (byLaw.length) return { duties: byLaw.slice(0, 10), by: "legislation" };
  const loose = byName.length ? byName : duties.filter((d) => legalWordsMatch(allText(d), key));
  if (loose.length === 1) return { duties: loose, by: "name" };
  if (loose.length > 1) return { clarify: loose.slice(0, 8).map((d) => `${plain(d.name)} (${plain(d.legislation, 80)})`) };
  return null;
}

// ── The layer ──────────────────────────────────────────────────────────────

export type AliceLegal = ReturnType<typeof createAliceLegal>;

export function createAliceLegal(deps: { authorizer: Authorizer; now?: () => Date }) {
  const today = (): string => iso(deps.now?.() ?? new Date())!;

  const forbidden = (): RegisterResult => ({
    status: "forbidden",
    payload: {
      status: "forbidden",
      message: "You do not have access to the legal register (Compliance). Do not guess at its contents.",
    },
    cards: [],
  });
  const canRead = (identity: SecurityIdentity) => allows(deps.authorizer, identity, "compliance");

  const common = (L: LoadedLegal) => ({
    scopeNote: LEGAL_SCOPE_NOTE,
    ...(L.capped ? { capped: `Only the first ${LEGAL_DUTY_CAP} duties were read; say the answer may be incomplete.` } : {}),
    ...(L.duties.length
      ? {}
      : {
          emptyNote:
            "No legal duties recorded yet. The page offers \"Add common UK duties\" and \"Add duty\"; the user adds them. " +
            "Do not list legislation that might apply.",
        }),
  });
  const more = (total: number, shown: number) =>
    total > shown ? { more: `${total - shown} more match; say so, do not list them as all.` } : {};

  // ── query_legal_duties ───────────────────────────────────────────────────

  async function queryDuties(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: QueryLegalDutiesArgs = queryLegalDutiesArgsSchema.parse(raw ?? {});
    if (!(await canRead(identity))) return forbidden();
    const L = await loadLegalRegisterReadOnly(organizationId);
    const matches = L.duties.filter((d) => {
      if (args.text && !legalWordsMatch(allText(d), args.text)) return false;
      if (args.legislation && !legalWordsMatch(`${d.legislation} ${d.reference ?? ""}`, args.legislation)) return false;
      if (args.appliesTo && !wordsMatch(d.appliesTo ?? "", args.appliesTo)) return false;
      if (args.hasEvidence != null && d.evidence.length > 0 !== args.hasEvidence) return false;
      const added = iso(d.createdAt) ?? "";
      if (args.addedSince && added < args.addedSince) return false;
      if (args.addedBefore && added >= args.addedBefore) return false;
      if (args.evidenceAddedSince && !d.evidence.some((e) => (iso(e.addedAt) ?? "") >= args.evidenceAddedSince!)) return false;
      return true;
    });
    const total = matches.length;
    const status = total ? "ok" : "zero_results";
    const base = {
      status,
      module: "legal_register",
      total,
      registerTotal: L.duties.length,
      filters: appliedFilters(args),
      ...common(L),
      ...(total || !L.duties.length
        ? {}
        : {
            zeroNote:
              "No duty in the register matches. Say the register holds none; do not say whether that law applies, and " +
              "give no legal advice.",
          }),
    };
    if (args.groupBy) {
      const key = (d: LegalDuty) => (args.groupBy === "evidence" ? (d.evidence.length ? "Linked" : "Missing") : plain(d.legislation, 120));
      const shown = matches.slice(0, VIEW_ROWS);
      return {
        status,
        payload: { ...base, groupedBy: args.groupBy, groups: groupRows(matches, key, (d) => plain(d.name, 80)), note: LEGAL_TEXT_NOTE },
        cards: shown.map(legalDutyCard),
      };
    }
    const sorted = [...matches].sort((a, b) => {
      switch (args.sort) {
        case "name":
          return a.name.localeCompare(b.name);
        case "added_desc":
          return b.createdAt.getTime() - a.createdAt.getTime();
        default:
          return a.legislation.localeCompare(b.legislation) || a.name.localeCompare(b.name);
      }
    });
    const shown = sorted.slice(0, args.limit);
    const names = await namesFor(organizationId, L, shown);
    return {
      status,
      payload: {
        ...base,
        shown: shown.length,
        ...more(total, shown.length),
        duties: shown.map((d) => dutyRow(d, names)),
        changedNote: CHANGED_NOTE,
        note: LEGAL_TEXT_NOTE,
      },
      cards: shown.map(legalDutyCard),
    };
  }

  // ── get_legal_duty ───────────────────────────────────────────────────────

  async function getDuty(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = getLegalDutyArgsSchema.parse(raw ?? {});
    if (!(await canRead(identity))) return forbidden();
    const L = await loadLegalRegisterReadOnly(organizationId);
    const at = today();
    const found = resolveDuty(L.duties, args.duty ?? "", args.id);
    if (!found) {
      return {
        status: "not_found",
        payload: {
          status: "not_found",
          module: "legal_register",
          asked: shortText("asked", args.duty ?? args.id ?? ""),
          registerTotal: L.duties.length,
          message:
            "The legal register holds no duty matching this. Say exactly that. Do not say whether the law applies to the " +
            "organisation, and give no legal advice. To look for duties that may be missing, the Action Centre has " +
            "\"Check my register for missing duties\"; the user can also add a duty on the legal register page.",
          ...common(L),
        },
        cards: [],
      };
    }
    if ("clarify" in found) {
      return {
        status: "clarify",
        payload: { status: "clarify", message: "Several duties match. Ask which one.", options: found.clarify },
        cards: [],
      };
    }
    const names = await namesFor(organizationId, L, found.duties);
    const clauses = legalClauses(L, at);
    return {
      status: "ok",
      payload: {
        status: "ok",
        module: "legal_register",
        matchedBy: found.by,
        ...(found.by === "legislation"
          ? { legislationNote: `The register holds ${found.duties.length} duty(ies) under this legislation; report each.` }
          : {}),
        duties: found.duties.map((d) => dutyRow(d, names, { evidence: "all" })),
        register: reviewState(L, at, names),
        clause912: clauses[1],
        complianceNote:
          "The register shows whether evidence is linked to a duty and when it was added. It does not record whether " +
          "the evidence is current or adequate, or whether the organisation complies. Report what is held, with dates; " +
          "never say compliant or non-compliant; this is not legal advice.",
        changedNote: CHANGED_NOTE,
        ...common(L),
        note: LEGAL_TEXT_NOTE,
      },
      cards: found.duties.map(legalDutyCard),
    };
  }

  // ── analytics_legal_register ─────────────────────────────────────────────

  async function analytics(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: AnalyticsLegalArgs = analyticsLegalArgsSchema.parse(raw ?? {});
    if (!(await canRead(identity))) return forbidden();
    const L = await loadLegalRegisterReadOnly(organizationId);
    const at = today();
    const names = await namesFor(organizationId, L);
    const clauses = legalClauses(L, at);
    const review = reviewState(L, at, names);
    const without = L.duties.filter((d) => !d.evidence.length);
    const withEv = L.duties.filter((d) => d.evidence.length);
    const status = L.duties.length ? "ok" : "zero_results";
    const out = (payload: Record<string, unknown>, named: LegalDuty[]): RegisterResult => {
      const cardsFor = [...new Map(named.map((d) => [d.id, d])).values()].slice(0, VIEW_ROWS);
      return {
        status,
        payload: { status, module: "legal_register", view: args.view, ...payload, ...common(L), note: LEGAL_TEXT_NOTE },
        cards: cardsFor.map(legalDutyCard),
      };
    };
    const briefly = (d: LegalDuty) => ({ duty: shortText("duty", d.name), legislation: shortText("legislation", d.legislation), href: legalDutyHref(d.id) });

    switch (args.view) {
      case "review_status":
        return out(
          {
            review,
            clauses,
            perDutyNote:
              "The register has no review date per duty: only the whole register is reviewed (6.1.3). For \"which items " +
              "are overdue for review\", give the register review and the duties with no evidence (9.1.2).",
            withoutEvidence: without.slice(0, VIEW_ROWS).map(briefly),
            ...more(without.length, Math.min(without.length, VIEW_ROWS)),
            reviewNote: "Marking the register reviewed is the user's own sign-off on the page (\"Mark register reviewed\"); ALICE never does it.",
          },
          without
        );
      case "coverage": {
        const rows = (list: LegalDuty[]) => list.slice(0, VIEW_ROWS).map((d) => dutyRow(d, names));
        return out(
          {
            pageText: `${L.duties.length} duties · ${without.length} without evidence`,
            withEvidence: rows(withEv),
            withoutEvidence: rows(without),
            clause912: clauses[1],
            coverageNote:
              "\"Linked\" only means evidence is recorded against the duty; the register does not say whether it is current or adequate.",
            changedNote: CHANGED_NOTE,
          },
          [...without, ...withEv]
        );
      }
      case "by_legislation": {
        const groups = new Map<string, LegalDuty[]>();
        for (const d of L.duties) {
          const k = plain(d.legislation, 120);
          groups.set(k, [...(groups.get(k) ?? []), d]);
        }
        const list = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
        return out(
          {
            legislationCount: list.length,
            groups: list.slice(0, VIEW_ROWS).map(([legislation, ds]) => ({
              legislation,
              duties: ds.length,
              withoutEvidence: ds.filter((d) => !d.evidence.length).length,
              names: ds.slice(0, 8).map((d) => plain(d.name, 80)),
            })),
          },
          L.duties
        );
      }
      case "changes": {
        const since = args.since ?? `${at.slice(0, 4)}-01-01`;
        const until = args.until ?? at;
        const inWindow = (d: Date | null | undefined) => {
          const day = iso(d);
          return day !== null && day >= since && day <= until;
        };
        const added = L.duties.filter((d) => inWindow(d.createdAt)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        const changed = L.duties.filter(
          (d) => inWindow(d.updatedAt) && d.updatedAt.getTime() - d.createdAt.getTime() > SAME_WRITE_MS
        );
        const evidence = L.duties
          .flatMap((d) => d.evidence.filter((e) => inWindow(e.addedAt)).map((e) => ({ d, e })))
          .sort((a, b) => a.e.addedAt.getTime() - b.e.addedAt.getTime());
        const reviewed = inWindow(L.settings.lastReviewedOn);
        return out(
          {
            window: { since, until },
            dutiesAdded: added.slice(0, VIEW_ROWS).map((d) => ({ ...briefly(d), addedOn: iso(d.createdAt), addedBy: names.person(d.createdBy) })),
            dutiesChanged: changed.slice(0, VIEW_ROWS).map((d) => ({ ...briefly(d), lastChangedOn: iso(d.updatedAt) })),
            evidenceAdded: evidence.slice(0, VIEW_ROWS).map(({ d, e }) => ({
              duty: shortText("duty", d.name),
              label: recordText("evidence_label", e.label, 300),
              addedOn: iso(e.addedAt),
              addedBy: names.person(e.addedBy),
              href: legalDutyHref(d.id),
            })),
            counts: { dutiesAdded: added.length, dutiesChanged: changed.length, evidenceAdded: evidence.length },
            review: reviewed
              ? { reviewedOn: iso(L.settings.lastReviewedOn), by: names.person(L.settings.lastReviewedBy) }
              : { note: "The register's latest review is not in this window." },
            historyNote:
              "The register keeps no history. It cannot show duties or evidence that were removed, what an edit changed, " +
              "or reviews before the latest one. Say so when asked what changed. " + CHANGED_NOTE,
          },
          [...added, ...changed, ...evidence.map((x) => x.d)]
        );
      }
      case "since_last_review": {
        const last = iso(L.settings.lastReviewedOn);
        const after = (d: Date | null | undefined) => (last ? (iso(d) ?? "") > last : true);
        const added = L.duties.filter((d) => after(d.createdAt));
        const evidence = L.duties.flatMap((d) => d.evidence.filter((e) => after(e.addedAt)).map((e) => ({ d, e })));
        return out(
          {
            lastReviewedOn: last,
            ...(last ? {} : { neverReviewedNote: "The register has never been reviewed, so everything in it counts as since the last review." }),
            dutiesAdded: added.slice(0, VIEW_ROWS).map((d) => ({ ...briefly(d), addedOn: iso(d.createdAt) })),
            evidenceAdded: evidence.slice(0, VIEW_ROWS).map(({ d, e }) => ({
              duty: shortText("duty", d.name),
              label: recordText("evidence_label", e.label, 300),
              addedOn: iso(e.addedAt),
              href: legalDutyHref(d.id),
            })),
            counts: { dutiesAdded: added.length, evidenceAdded: evidence.length },
            historyNote: "Removals are not recorded in the register.",
          },
          [...added, ...evidence.map((x) => x.d)]
        );
      }
      default:
        return out(
          {
            review,
            clauses,
            withoutEvidence: without.slice(0, VIEW_ROWS).map(briefly),
            ...more(without.length, Math.min(without.length, VIEW_ROWS)),
          },
          without
        );
    }
  }

  /**
   * The page's own figures for the organisation block, or null when the user
   * cannot read the register. Read-only, like every read here.
   */
  async function snapshot(identity: SecurityIdentity, organizationId: string) {
    if (!(await canRead(identity))) return null;
    const L = await loadLegalRegisterReadOnly(organizationId);
    const at = today();
    const review = reviewState(L, at);
    return {
      duties: L.duties.length,
      withoutEvidence: review.withoutEvidence,
      pageText: review.pageText,
      clauses: legalClauses(L, at).map((c) => `${c.clause} ${c.status}`),
      capped: L.capped,
    };
  }

  return { canRead, snapshot, queryDuties, getDuty, analytics };
}
