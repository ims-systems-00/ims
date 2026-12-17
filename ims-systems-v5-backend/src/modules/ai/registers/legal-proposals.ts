/**
 * ALICE drafts for the legal register: add a duty, edit a duty, link
 * evidence to a duty, and change the review interval. Nothing here writes.
 *
 * Same contract as supplier-proposals.ts and training-proposals.ts: each
 * draft is checked the way the real save would be (the `compliance`
 * permission the legal register service checks: `create` to add a duty,
 * `update` to edit one, link evidence or change the interval; the module's
 * own zod body schemas) and returned as a proposal. The page opens its own
 * form prefilled; the user saves it.
 *
 * Decisions (2026-12-16): ALICE drafts only these four. She never marks the
 * register reviewed (the user's sign-off), never adds the common UK duties,
 * never removes a duty or evidence, never suggests legislation by herself,
 * and never invents legislation, references, evidence labels or dates: she
 * asks. Effects (Missing → Linked, the 6.1.3 / 9.1.2 wording, the next
 * review date) are worked out with the same rules as the read tools.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  addEvidenceBodySchema,
  createLegalDutyBodySchema,
  settingsBodySchema,
  updateLegalDutyBodySchema,
} from "../../legal-register/schemas";
import type { LegalDuty } from "../../legal-register/types";
import { formatDay } from "../../live-compliance/lib/dates";
import { normalise } from "./legal-compile";
import {
  legalClauses,
  legalDutyHref,
  loadLegalRegisterReadOnly,
  resolveDuty,
  type LegalClauseResult,
  type LoadedLegal,
} from "./legal-service";
import { schemaIssues, type DraftResult, type RegisterDraft, type RegisterDraftChange } from "./proposals";
import { allows } from "./service";

// ── Arguments ──────────────────────────────────────────────────────────────

const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const why = opt(300);

export const proposeAddLegalDutyArgsSchema = z.object({
  name: opt(200),
  legislation: opt(200),
  reference: opt(100),
  /** Only when the user says the duty has no regulation / article reference. */
  noReference: z.boolean().optional(),
  appliesTo: opt(300),
  reason: why,
});

export const proposeUpdateLegalDutyArgsSchema = z.object({
  /** The duty to change: its name or words, or its legislation. */
  duty: opt(200),
  id: opt(40),
  name: opt(200),
  legislation: opt(200),
  reference: opt(100),
  clearReference: z.boolean().optional(),
  appliesTo: opt(300),
  clearAppliesTo: z.boolean().optional(),
  reason: why,
});

export const proposeLinkLegalEvidenceArgsSchema = z.object({
  duty: opt(200),
  id: opt(40),
  /** What shows the duty is met, in the user's words, e.g. "Waste transfer notes 2026". */
  label: opt(300),
  url: opt(1000),
  reason: why,
});

export const proposeLegalReviewIntervalArgsSchema = z.object({
  months: z.preprocess((v) => (typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v), z.number().int().optional()),
  reason: why,
});

/** Months the page's select offers. */
export const PAGE_INTERVALS = [3, 6, 12, 24] as const;

/** Things ALICE never drafts, if the model tries to pass them to a draft tool. */
const NEVER_KEYS = ["remove", "delete", "deleted", "deletedAt", "reviewed", "markReviewed", "lastReviewedOn", "evidence", "removeEvidence", "addCommon"];

const NEVER_MESSAGE =
  "ALICE does not do this. Removing a duty or evidence, marking the register reviewed and adding the common UK duties " +
  "are done by the user on the legal register page. Tell the user which button to press; do not draft it.";

// ── Helpers ────────────────────────────────────────────────────────────────

function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join(", ")}. Do not make these up.` };
}

function recordOf(d: LegalDuty) {
  return { id: d.id, reference: "", title: d.name, updatedAt: d.updatedAt.toISOString(), href: legalDutyHref(d.id) };
}

/** 6.1.3 and 9.1.2 before → after, as the strip words them; only those that change. */
function clauseChanges(before: LegalClauseResult[], after: LegalClauseResult[]): string[] {
  return before.flatMap((b, i) => {
    const a = after[i]!;
    return b.status === a.status && b.detail === a.detail
      ? []
      : [`${b.clause} on the compliance strip: ${b.status} ("${b.detail}") → ${a.status} ("${a.detail}").`];
  });
}

const withDuties = (L: LoadedLegal, duties: LegalDuty[]): LoadedLegal => ({ ...L, duties });

const NOT_CHECKED =
  "ALICE did not check whether this law applies to you or what it requires: that is for you or a competent adviser. This is not legal advice.";

export type LegalProposals = ReturnType<typeof createLegalProposals>;

export function createLegalProposals(deps: { authorizer: Authorizer; now?: () => Date }) {
  const today = () => (deps.now?.() ?? new Date()).toISOString().slice(0, 10);

  async function writable(identity: SecurityIdentity, action: "create" | "update"): Promise<DraftResult | null> {
    if (!(await allows(deps.authorizer, identity, "compliance"))) {
      return { status: "forbidden", message: "You do not have access to the legal register (Compliance)." };
    }
    if (!(await allows(deps.authorizer, identity, "compliance", action))) {
      return {
        status: "forbidden",
        message: "You can view the legal register but not change it, so ALICE cannot draft this for you.",
      };
    }
    return null;
  }

  function refuseNever(raw: unknown): DraftResult | null {
    if (raw && typeof raw === "object" && NEVER_KEYS.some((k) => k in (raw as object))) {
      return { status: "invalid", message: NEVER_MESSAGE };
    }
    return null;
  }

  /** Exactly one duty, by id, name or legislation; several get a question. */
  function oneDuty(L: LoadedLegal, key: string | undefined, id: string | undefined): LegalDuty | DraftResult {
    if (!key && !id) return ask(["which duty (its name or legislation)"], "No duty named.");
    const found = resolveDuty(L.duties, key ?? "", id);
    if (!found) {
      return {
        status: "not_found",
        message: `The legal register holds no duty matching "${key ?? id}". Check the name, or add it as a new duty.`,
      };
    }
    if ("clarify" in found) {
      return { status: "clarify", message: `Which duty do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
    }
    if (found.duties.length > 1) {
      const options = found.duties.map((d) => `${d.name} (${d.reference ?? "no reference"})`);
      return { status: "clarify", message: `Which duty do you mean: ${options.join("; ")}?`, detail: { options } };
    }
    return found.duties[0]!;
  }

  const sameName = (L: LoadedLegal, name: string, except?: string) =>
    L.duties.find((d) => d.id !== except && normalise(d.name) === normalise(name));

  // ── add a duty ───────────────────────────────────────────────────────────

  async function addDuty(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeAddLegalDutyArgsSchema.parse(raw ?? {});
    const denied = await writable(identity, "create");
    if (denied) return denied;
    const missing = [
      ...(args.name ? [] : ["the duty (what must be done, e.g. 'Noise risk assessment')"]),
      ...(args.legislation ? [] : ["the legislation, in the user's words (ALICE does not choose it)"]),
      ...(args.reference || args.noReference ? [] : ["the regulation, article or section, or confirm there is none"]),
    ];
    if (missing.length) return ask(missing, "To add a legal duty ALICE needs it from you.");

    const L = await loadLegalRegisterReadOnly(organizationId);
    const dup = sameName(L, args.name!);
    if (dup) {
      return {
        status: "blocked",
        message: `"${dup.name}" is already in the register (${dup.legislation}${dup.reference ? `, ${dup.reference}` : ""}). Change it with propose_update_legal_duty instead of adding it again.`,
      };
    }
    const fields = {
      name: args.name!,
      legislation: args.legislation!,
      ...(args.reference ? { reference: args.reference } : {}),
      ...(args.appliesTo ? { appliesTo: args.appliesTo } : {}),
    };
    const parsed = createLegalDutyBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const at = today();
    const added: LegalDuty = {
      id: "draft",
      organizationId,
      ...parsed.data,
      evidence: [],
      lastCheckedOn: null,
      createdBy: identity.subjectId ?? "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const after = withDuties(L, [...L.duties, added]);
    const without = (x: LoadedLegal) => x.duties.filter((d) => !d.evidence.length).length;
    const sameLaw = L.duties.filter(
      (d) =>
        normalise(d.legislation) === normalise(parsed.data.legislation) &&
        normalise(d.reference ?? "") === normalise(parsed.data.reference ?? "")
    );
    const warnings = [
      `It is added with no evidence: the page will show "${after.duties.length} duties · ${without(after)} without evidence" (now "${L.duties.length} duties · ${without(L)} without evidence"). Link evidence once you have it.`,
      ...clauseChanges(legalClauses(L, at), legalClauses(after, at)),
      NOT_CHECKED,
      ...(args.noReference ? ["No regulation or article reference: add one in the form if the law has one."] : []),
      ...(sameLaw.length
        ? [`The register already has ${sameLaw.map((d) => `"${d.name}"`).join(", ")} under the same legislation and reference: check this is a separate duty.`]
        : []),
    ];
    const changes: RegisterDraftChange[] = [
      { field: "name", label: "Duty", before: null, after: parsed.data.name },
      { field: "legislation", label: "Legislation", before: null, after: parsed.data.legislation },
      ...(parsed.data.reference ? [{ field: "reference", label: "Regulation / article", before: null, after: parsed.data.reference }] : []),
      ...(parsed.data.appliesTo ? [{ field: "appliesTo", label: "Applies to", before: null, after: parsed.data.appliesTo }] : []),
    ];
    const draft: RegisterDraft = {
      kind: "create_legal_duty",
      module: "legal_register",
      fields: parsed.data,
      labels: {},
      changes,
      ...(args.reason ? { reason: args.reason } : {}),
      warnings,
    };
    return { status: "ok", draft };
  }

  // ── edit a duty ──────────────────────────────────────────────────────────

  async function updateDuty(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeUpdateLegalDutyArgsSchema.parse(raw ?? {});
    const denied = await writable(identity, "update");
    if (denied) return denied;
    const L = await loadLegalRegisterReadOnly(organizationId);
    const d = oneDuty(L, args.duty, args.id);
    if ("status" in d) return d;

    const patch: Record<string, string | null> = {};
    if (args.name && args.name !== d.name) patch.name = args.name;
    if (args.legislation && args.legislation !== d.legislation) patch.legislation = args.legislation;
    if (args.clearReference) {
      if (d.reference) patch.reference = null;
    } else if (args.reference && args.reference !== d.reference) patch.reference = args.reference;
    if (args.clearAppliesTo) {
      if (d.appliesTo) patch.appliesTo = null;
    } else if (args.appliesTo && args.appliesTo !== d.appliesTo) patch.appliesTo = args.appliesTo;
    if (!Object.keys(patch).length) {
      return {
        status: "invalid",
        message: `Nothing to change on "${d.name}": the values given are what it already holds. Ask what should change.`,
      };
    }
    if (patch.name) {
      const dup = sameName(L, patch.name, d.id);
      if (dup) return { status: "blocked", message: `Another duty is already called "${dup.name}". Choose a different name.` };
    }
    const parsed = updateLegalDutyBodySchema.safeParse(patch);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const LABEL: Record<string, string> = { name: "Duty", legislation: "Legislation", reference: "Regulation / article", appliesTo: "Applies to" };
    const current: Record<string, string | undefined> = { name: d.name, legislation: d.legislation, reference: d.reference, appliesTo: d.appliesTo };
    const changes: RegisterDraftChange[] = Object.entries(patch).map(([field, to]) => ({
      field,
      label: LABEL[field]!,
      before: current[field] ?? null,
      after: to ?? "(cleared)",
    }));
    const warnings = [
      ...(patch.legislation || "reference" in patch
        ? [
            d.evidence.length
              ? `Its ${d.evidence.length} evidence item(s) stay linked: check they still show the changed duty is met.`
              : "It still has no evidence linked.",
            NOT_CHECKED,
          ]
        : []),
      "The register keeps no history of edits: the old values will not be visible after saving.",
    ];
    return {
      status: "ok",
      draft: {
        kind: "update_legal_duty",
        module: "legal_register",
        record: recordOf(d),
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── link evidence ────────────────────────────────────────────────────────

  async function linkEvidence(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeLinkLegalEvidenceArgsSchema.parse(raw ?? {});
    const denied = await writable(identity, "update");
    if (denied) return denied;
    const L = await loadLegalRegisterReadOnly(organizationId);
    const d = oneDuty(L, args.duty, args.id);
    if ("status" in d) return d;
    if (!args.label) {
      return ask(
        ["what the evidence is, in their words (e.g. 'LEV examination report, Oct 2026'), and a link if there is one"],
        `To link evidence to "${d.name}" ALICE needs a description of it.`
      );
    }
    if (d.evidence.some((e) => normalise(e.label) === normalise(args.label!))) {
      return { status: "blocked", message: `"${d.name}" already has evidence called "${args.label}".` };
    }
    const parsed = addEvidenceBodySchema.safeParse({ label: args.label, ...(args.url ? { url: args.url } : {}) });
    if (!parsed.success) {
      return { status: "invalid", message: `${schemaIssues(parsed.error)}. A link must be a full web address (https://…); ask for it or leave it out.` };
    }
    if (parsed.data.url && !/^https?:\/\//i.test(parsed.data.url)) {
      return { status: "invalid", message: "A link must start with https:// or http://. Ask for it or leave it out." };
    }
    const at = today();
    const linked: LegalDuty = {
      ...d,
      evidence: [...d.evidence, { id: "draft", label: parsed.data.label, ...(parsed.data.url ? { url: parsed.data.url } : {}), addedBy: identity.subjectId ?? "", addedAt: new Date() }],
    };
    const after = withDuties(L, L.duties.map((x) => (x.id === d.id ? linked : x)));
    const without = (x: LoadedLegal) => x.duties.filter((y) => !y.evidence.length).length;
    const warnings = [
      d.evidence.length
        ? `"${d.name}" already has ${d.evidence.length} evidence item(s); this adds another.`
        : `"${d.name}" changes from Missing to Linked: the page will show "${L.duties.length} duties · ${without(after)} without evidence" (now ${without(L)}).`,
      ...clauseChanges(legalClauses(L, at), legalClauses(after, at)),
      "Linking records that this evidence exists. ALICE has not seen it, and the register does not judge whether it is current or enough.",
      ...(parsed.data.url ? ["ALICE has not opened the link."] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "legal_evidence",
        module: "legal_register",
        record: recordOf(d),
        fields: parsed.data,
        labels: {},
        changes: [
          { field: "evidence", label: "Evidence", before: d.evidence.length ? `${d.evidence.length} linked` : "Missing", after: parsed.data.label },
          ...(parsed.data.url ? [{ field: "url", label: "Link", before: null, after: parsed.data.url }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── review interval ──────────────────────────────────────────────────────

  async function reviewInterval(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeLegalReviewIntervalArgsSchema.parse(raw ?? {});
    const denied = await writable(identity, "update");
    if (denied) return denied;
    if (args.months == null) return ask(["how often to review the register, in months (the page offers 3, 6, 12 or 24)"], "No interval given.");
    const parsed = settingsBodySchema.safeParse({ reviewIntervalMonths: args.months });
    if (!parsed.success) return { status: "invalid", message: "The review interval must be between 1 and 36 months." };
    const L = await loadLegalRegisterReadOnly(organizationId);
    const months = parsed.data.reviewIntervalMonths;
    const was = L.settings.reviewIntervalMonths;
    if (months === was) return { status: "invalid", message: `The register is already reviewed every ${was} months.` };

    const at = today();
    const after: LoadedLegal = {
      ...L,
      settings: { ...L.settings, reviewIntervalMonths: months },
      nextReviewDue: L.settings.lastReviewedOn
        ? (() => {
            const n = new Date(L.settings.lastReviewedOn.getTime());
            n.setUTCMonth(n.getUTCMonth() + months);
            return n.toISOString().slice(0, 10);
          })()
        : null,
    };
    const due = (x: LoadedLegal) =>
      x.nextReviewDue ? `${x.nextReviewDue < at ? "overdue since" : "due"} ${formatDay(x.nextReviewDue)}` : "none (never reviewed)";
    const changes: RegisterDraftChange[] = [
      { field: "reviewIntervalMonths", label: "Review every", before: `${was} months`, after: `${months} months` },
      ...(L.settings.lastReviewedOn ? [{ field: "nextReviewDue", label: "Next review", before: due(L), after: due(after) }] : []),
    ];
    const warnings = [
      "This applies to the whole organisation's legal register.",
      ...(L.settings.lastReviewedOn
        ? clauseChanges(legalClauses(L, at), legalClauses(after, at))
        : ["The register has never been reviewed, so there is no due date yet: the interval counts from the first review."]),
      ...((PAGE_INTERVALS as readonly number[]).includes(months)
        ? []
        : [`The page's list offers ${PAGE_INTERVALS.join(", ")} months; ${months} months is allowed and will be shown in the form.`]),
    ];
    return {
      status: "ok",
      draft: {
        kind: "legal_review_interval",
        module: "legal_register",
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  return { addDuty, updateDuty, linkEvidence, reviewInterval };
}
