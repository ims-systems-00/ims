/**
 * ALICE tools over the legal register: the duties the organisation has
 * recorded, the evidence linked to each, and the register review.
 *
 * Same contract as training-tools.ts and supplier-tools.ts: the model fills
 * typed arguments; registers/legal-service.ts checks the compliance read
 * permission, applies the organisation and `deletedAt: null`, and words every
 * figure as the page does. Nothing here writes: the draft tools return
 * proposals the user saves in the page's own form.
 */
import type { SecurityIdentity } from "../../../security";
import { LEGAL_VIEWS } from "../registers/legal-schemas";
import { createLegalProposals, type LegalProposals } from "../registers/legal-proposals";
import { createAliceLegal, type AliceLegal } from "../registers/legal-service";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import type { GptToolDefinition } from "../types";

export const LEGAL_QUERY_TOOL_NAMES = new Set(["query_legal_duties", "get_legal_duty", "analytics_legal_register"]);

const REGISTER_ONLY =
  "Reports only what the organisation's legal register holds: never whether a law applies, never whether the " +
  "organisation complies, never legal advice.";
const day = (description: string) => ({ type: "string", description: `${description} (YYYY-MM-DD)` });

export const ALICE_LEGAL_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_legal_duties",
      description:
        "Find, list, count or group the duties in the legal register (legal and other requirements, ISO 14001 / 45001 " +
        "6.1.3). Use for 'what legislation applies to us' (= what the register lists), 'list our legal duties', " +
        "'which duties have no evidence', 'what applies to the workshop', 'duties added this year'. Each duty comes " +
        "with its legislation, reference, applies to, evidence (Linked or Missing, as the page shows) and the date it " +
        `was added. ${REGISTER_ONLY}`,
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words in the duty, legislation, reference or applies to." },
          legislation: { type: "string", description: "Legislation words or a short name, e.g. 'COSHH', 'LOLER', 'waste', 'Fire Safety Order'." },
          appliesTo: { type: "string", description: "Words in 'applies to' (activities or sites)." },
          hasEvidence: { type: "boolean", description: "true: evidence linked; false: none (the page's 'Missing')." },
          addedSince: day("Duties added on or after"),
          addedBefore: day("Duties added before"),
          evidenceAddedSince: day("Duties with evidence added on or after"),
          groupBy: { type: "string", enum: ["legislation", "evidence"] },
          sort: { type: "string", enum: ["legislation", "name", "added_desc"], description: "Default: legislation, as the page lists them." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Rows to return (default 20)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_legal_duty",
      description:
        "One duty in full, or every duty recorded under a law the user names: legislation, reference, applies to, each " +
        "evidence item with who added it and when, when the duty was added, plus the register's review state and the " +
        "9.1.2 evidence check. Use for 'are we compliant with COSHH', 'what do we hold for LOLER', 'show the evidence " +
        "for fire risk assessment', 'do we cover RIDDOR'. Not found means the register holds no such duty, nothing " +
        `more. ${REGISTER_ONLY}`,
      parameters: {
        type: "object",
        properties: {
          duty: { type: "string", description: "Duty name or words, or the legislation / short name the user said." },
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_legal_register",
      description:
        "Ready-made views of the legal register, worded as the page and its compliance strip show them. " +
        "overview: the page's figures ('N duties · M without evidence', last reviewed, next review due or overdue, the " +
        "interval) with the 6.1.3 and 9.1.2 results. review_status: 'is the register ready for the audit', 'is the " +
        "review overdue', 'which items are overdue for review' (the register is reviewed as a whole; duties with no " +
        "evidence are listed). coverage: duties with and without evidence, with the last evidence date. changes: what " +
        "was added or changed in a window (default this calendar year; set since/until for others). by_legislation: " +
        "duties grouped by law. since_last_review: duties and evidence added since the register was last reviewed. " +
        "No scores or percentages.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...LEGAL_VIEWS] },
          since: day("changes: window start"),
          until: day("changes: window end"),
        },
        required: ["view"],
      },
    },
  },
];

const cache = new WeakMap<AliceRegisters, AliceLegal>();

/** The legal layer shares the registers' authorizer and clock. */
export function legalFor(registers: AliceRegisters): AliceLegal {
  let legal = cache.get(registers);
  if (!legal) {
    legal = createAliceLegal({ authorizer: registers.authorizer, ...(registers.now ? { now: registers.now } : {}) });
    cache.set(registers, legal);
  }
  return legal;
}

export async function runLegalQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const legal = legalFor(ctx.registers);
  switch (name) {
    case "query_legal_duties":
      return legal.queryDuties(ctx.identity, ctx.organizationId, args);
    case "get_legal_duty":
      return legal.getDuty(ctx.identity, ctx.organizationId, args);
    default:
      return legal.analytics(ctx.identity, ctx.organizationId, args);
  }
}

// ── Drafts ─────────────────────────────────────────────────────────────────

export const LEGAL_PROPOSAL_TOOLS = new Map<string, keyof LegalProposals>([
  ["propose_add_legal_duty", "addDuty"],
  ["propose_update_legal_duty", "updateDuty"],
  ["propose_link_legal_evidence", "linkEvidence"],
  ["propose_legal_review_interval", "reviewInterval"],
]);

const legalDraftNote =
  "Drafts only: nothing is saved. The user checks the draft in the legal register page's own form and saves it. " +
  "Use the user's own words: never choose legislation, a reference or an evidence description for them, and never " +
  "say whether a law applies (no legal advice); ask instead. ALICE never removes a duty or evidence, never marks the " +
  "register reviewed and never adds the common UK duties: the user does those on the page. Never claim the change was made.";

const str = (description: string) => ({ type: "string", description });
const why = str("One line on why, shown on the draft.");
const dutyKey = {
  duty: str("The duty to change: its name or words, or the legislation the user named."),
  id: str("Internal id, only when the page context gives one. Never show it."),
};
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): GptToolDefinition => ({
  type: "function",
  function: { name, description: `${description} ${legalDraftNote}`, parameters: { type: "object", properties, ...(required.length ? { required } : {}) } },
});

/**
 * Draft tools: each returns a register_draft that the chat card opens in the
 * legal register page's own form (frontend alice-register-proposal-card.tsx
 * and legal-register-page.tsx).
 */
export const ALICE_LEGAL_DRAFT_TOOLS: GptToolDefinition[] = [
  fn(
    "propose_add_legal_duty",
    "Draft a new duty in the legal register with the duty, legislation, regulation / article and what it applies to, " +
      "all as the user gave them. Asks for anything missing (set noReference only when the user says there is none).",
    {
      name: str("The duty, e.g. 'Noise risk assessment'."),
      legislation: str("The legislation as the user named it."),
      reference: str("Regulation, article or section, e.g. 'reg 6'."),
      noReference: { type: "boolean", description: "Only when the user says the duty has no reference." },
      appliesTo: str("Activities or sites it applies to."),
      reason: why,
    }
  ),
  fn(
    "propose_update_legal_duty",
    "Draft a change to one duty's name, legislation, reference or applies to (use clearReference / clearAppliesTo to " +
      "empty them). Use query_legal_duties or get_legal_duty first.",
    {
      ...dutyKey,
      name: str("New duty name."),
      legislation: str("New legislation."),
      reference: str("New regulation / article."),
      clearReference: { type: "boolean" },
      appliesTo: str("New applies to."),
      clearAppliesTo: { type: "boolean" },
      reason: why,
    }
  ),
  fn(
    "propose_link_legal_evidence",
    "Draft linking evidence to one duty (ISO 9.1.2): a description in the user's words and, if they give one, a web " +
      "link. Turns a duty from Missing to Linked. ALICE never opens the link or judges the evidence.",
    { ...dutyKey, label: str("What the evidence is, e.g. 'Waste transfer notes 2026'."), url: str("Full web link, if the user gives one."), reason: why }
  ),
  fn(
    "propose_legal_review_interval",
    "Draft how often the whole legal register is reviewed (months, 1 to 36; the page offers 3, 6, 12, 24). Shows the " +
      "next review date and the 6.1.3 status before and after.",
    { months: { type: "integer", minimum: 1, maximum: 36 }, reason: why },
    ["months"]
  ),
];

export function runLegalProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = LEGAL_PROPOSAL_TOOLS.get(name)!;
  const proposals = createLegalProposals({
    authorizer: ctx.registers.authorizer,
    ...(ctx.registers.now ? { now: ctx.registers.now } : {}),
  });
  return proposals[method](ctx.identity, ctx.organizationId, args);
}
