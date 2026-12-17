/**
 * ALICE tools over the Approved Supplier List (ASL): suppliers, their
 * documents and evaluations, and ready-made views.
 *
 * Same contract as register-tools.ts and inventory-tools.ts: the model fills
 * typed arguments; registers/supplier-service.ts checks the suppliers
 * permission, applies the organisation and computes document states, issues
 * and evaluation dates with the ASL's own rules. Nothing here writes.
 */
import type { SecurityIdentity } from "../../../security";
import { ASL_CATEGORIES, ASL_CRITICALITIES, ASL_DOC_TYPES, ASL_STATUSES } from "../../supplier/types";
import {
  CHASE_FILTERS,
  createSupplierProposals,
  SUPPLIER_STATUS_ACTIONS,
  type SupplierProposals,
} from "../registers/supplier-proposals";
import { SUPPLIER_DOC_STATES, SUPPLIER_ISSUES, SUPPLIER_VIEWS } from "../registers/supplier-schemas";
import { createAliceSuppliers, type AliceSuppliers } from "../registers/supplier-service";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import type { GptToolDefinition } from "../types";

export const SUPPLIER_QUERY_TOOL_NAMES = new Set([
  "query_suppliers",
  "query_supplier_documents",
  "query_supplier_evaluations",
  "get_supplier",
  "analytics_suppliers",
]);

const many = (values: readonly string[], description: string) => ({
  type: "array",
  items: { type: "string", enum: [...values] },
  description,
});

const common = {
  category: { type: "string", description: "Category words, e.g. 'calibration', 'contractor', 'data processor' (contains)." },
  criticality: many(ASL_CRITICALITIES, "Criticality."),
  supplier: { type: "string", description: "Supplier name or reference words." },
  limit: { type: "integer", minimum: 1, maximum: 25, description: "Rows to return (default 10)." },
} as const;

export const ALICE_SUPPLIER_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_suppliers",
      description:
        "Find, count or group suppliers and contractors on the approved supplier list (ASL). Use for 'which " +
        "suppliers are Conditional', 'critical suppliers', 'who supplies calibration', 'suppliers with no email', " +
        "'who's still prospective', 'suppliers with problems'. Issues are the hub's attention rules: doc_expired, " +
        "doc_missing (a required document not on file), doc_expiring (within the lead days), never_evaluated, " +
        "eval_overdue, eval_due_soon (within 30 days), low_score (last score below 3), reqs_not_recorded " +
        "(requirements to the supplier, ISO 9001 8.4.3). Removed suppliers are left out unless asked.",
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "Exact supplier reference." },
          text: { type: "string", description: "Words in name, category, contact, email or scope of supply." },
          category: common.category,
          criticality: common.criticality,
          status: many(ASL_STATUSES, "Status on the list."),
          standard: { type: "string", description: "A standard the supplier holds, e.g. 'ISO 9001'." },
          issue: many(SUPPLIER_ISSUES, "Any of these issues."),
          hasIssues: { type: "boolean", description: "true = at least one issue; false = none." },
          noEmail: { type: "boolean", description: "No email on record (the app cannot send them requests)." },
          evalDueWithinDays: { type: "integer", minimum: 1, maximum: 730, description: "Next evaluation due within N days (overdue included)." },
          lastScoreBelow: { type: "number", minimum: 1, maximum: 5, description: "Last evaluation score below this." },
          includeRemoved: { type: "boolean" },
          groupBy: { type: "string", enum: ["status", "category", "criticality", "issue", "standard"] },
          sort: { type: "string", enum: ["name_asc", "next_eval_asc", "issues_desc", "score_asc", "updated_desc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_supplier_documents",
      description:
        "Find, count or group supplier documents (insurance, ISO certificates, SSIP, RAMS, DPAs, Cyber Essentials, " +
        "UKAS schedules, competence cards, signed T&Cs), one row per document on file plus one per required " +
        "document not on file. Use for 'what's expired', 'what expires next month', 'who's missing insurance', " +
        "'which contractors have no RAMS', 'expired documents we haven't chased'. States: expired; expiring " +
        "(within the lead days or expiringWithinDays); ok; no_expiry_date (on file with no expiry, which the app " +
        "treats as not on file); missing (required, not on file).",
      parameters: {
        type: "object",
        properties: {
          state: many(SUPPLIER_DOC_STATES, "Document state; several = any of them."),
          docType: { type: "string", description: "Document type words, e.g. 'insurance', 'RAMS', 'UKAS'." },
          requiredOnly: { type: "boolean", description: "Only documents the supplier's criticality or category requires." },
          supplier: common.supplier,
          category: common.category,
          criticality: common.criticality,
          supplierStatus: many(ASL_STATUSES, "Supplier status."),
          expiringWithinDays: { type: "integer", minimum: 1, maximum: 730 },
          notChased: { type: "boolean", description: "Expired or expiring documents not chased since they expired." },
          includeRemoved: { type: "boolean" },
          groupBy: { type: "string", enum: ["type", "state", "supplier", "month"] },
          sort: { type: "string", enum: ["expiry_asc", "supplier_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_supplier_evaluations",
      description:
        "Past supplier evaluations: date, who recorded it, the weighted score out of 5, each criterion's score, and " +
        "the note. Use for 'how has X scored', 'evaluations below 3 this year', 'who did the last evaluations'. " +
        "For who is due or overdue for evaluation use analytics_suppliers view evaluation_queue.",
      parameters: {
        type: "object",
        properties: {
          supplier: common.supplier,
          category: common.category,
          criticality: common.criticality,
          scoreBelow: { type: "number", minimum: 1, maximum: 5 },
          withinDays: { type: "integer", minimum: 1, maximum: 3650, description: "Only the last N days." },
          by: { type: "string", description: "Who recorded it (contains)." },
          latestOnly: { type: "boolean", description: "Only each supplier's latest evaluation." },
          groupBy: { type: "string", enum: ["supplier", "month", "by"] },
          sort: { type: "string", enum: ["date_desc", "date_asc", "score_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_supplier",
      description:
        "One supplier in full, by reference or name: status (and the status the app's rules give), required " +
        "documents and which one meets each, every document with its state, issues, next evaluation and why, past " +
        "evaluations, chase history, communications, trail, calibration-lab standing, and the incidents and tasks " +
        "raised from it. Use for 'what's on file for X', 'can we use X on site', 'is X approved'.",
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "Supplier reference, or the supplier's name." },
        },
        required: ["reference"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_suppliers",
      description:
        "Ready-made supplier views. attention: every issue on the list in the hub's order, with counts. " +
        "document_health: expired, expiring, missing and no-expiry documents by type, and which were not chased. " +
        "evaluation_queue: overdue, never evaluated, due within N days (days, default 30) and prospective suppliers " +
        "awaiting a first evaluation. score_trends: latest vs previous score per supplier in the last N days (default " +
        "365), below 3, below 2, falling. asl_readiness: the hub's own audit-readiness checklist (ISO 9001 8.4, " +
        "45001 8.1.4.2, 27001 A.5.19–5.22) as Pass / Gap with the suppliers behind each gap. supplier_incidents: " +
        "incidents raised from suppliers in the last N days (default 365), per supplier. chasing: who has outstanding " +
        "documents, when they were last chased, follow-up and escalation due, and what the daily chase will send. " +
        "Use for 'what needs attention', 'are we ready for the 8.4 audit', 'who should we chase', 'who's due for evaluation'.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...SUPPLIER_VIEWS] },
          days: { type: "integer", minimum: 1, maximum: 1095 },
          criticality: common.criticality,
          category: common.category,
        },
        required: ["view"],
      },
    },
  },
];

// ── Drafts ─────────────────────────────────────────────────────────────────

export const SUPPLIER_PROPOSAL_TOOLS = new Map<string, keyof SupplierProposals>([
  ["propose_create_supplier", "createSupplier"],
  ["propose_update_supplier", "updateSupplier"],
  ["propose_supplier_document", "supplierDocument"],
  ["propose_supplier_status", "supplierStatus"],
  ["propose_asl_settings", "aslSettings"],
  ["propose_supplier_evaluation", "supplierEvaluation"],
  ["propose_supplier_chase", "supplierChase"],
]);

const supplierDraftNote =
  "Drafts only: nothing is saved or sent. The user checks the draft in the hub's own form, confirm or Notify dialog " +
  "and saves or sends it. Use get_supplier first for changes to an existing supplier. Never invent expiry dates, " +
  "references, scores or who approved a supplier: ask. Never claim the change was made or an email was sent.";

const str = (description: string) => ({ type: "string", description });
const strList = (description: string) => ({ type: "array", items: { type: "string" }, description });

/**
 * Draft tools: each returns a register_draft that the chat card opens in the
 * hub's own form, dialog or button (frontend alice-register-proposal-card.tsx).
 * Nothing here writes.
 */
export const ALICE_SUPPLIER_DRAFT_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "propose_create_supplier",
      description:
        "Draft adding a supplier or contractor to the approved supplier list. It starts as Prospective and is approved " +
        `by an evaluation scoring 3 or more. category is required (ask if unknown): ${ASL_CATEGORIES.join(", ")}. ` +
        "Criticality (Critical / High / Standard) sets the required documents and re-evaluation interval. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          name: str("Supplier name."),
          category: str("What they supply, e.g. 'contractor on site', 'calibration', 'raw materials'."),
          criticality: { type: "string", enum: [...ASL_CRITICALITIES] },
          contact: str("Contact name."),
          email: str("Contact email (needed to send document requests)."),
          standards: strList("Certified standards, e.g. ['ISO 9001']."),
          scope: str("Scope of supply."),
          requirements: str("Requirements to the supplier (ISO 9001 8.4.3)."),
          nextEvaluationDue: str("YYYY-MM-DD, optional."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_supplier",
      description:
        "Draft changes to a supplier's details: name, category, criticality, contact, email, standards, scope, " +
        "requirements to the supplier, next evaluation date. Shows what the change does to required documents and " +
        "status. Status changes use propose_supplier_status; approval comes only from an evaluation. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          supplier: str("Supplier name or reference."),
          name: str("New name."),
          category: str("New category words."),
          criticality: { type: "string", enum: [...ASL_CRITICALITIES] },
          contact: str("Contact name."),
          email: str("Contact email."),
          standards: strList("The full list of standards (replaces the current one)."),
          addStandards: strList("Standards to add."),
          removeStandards: strList("Standards to remove."),
          scope: str("Scope of supply."),
          requirements: str("Requirements to the supplier (ISO 9001 8.4.3)."),
          nextEvaluationDue: str("YYYY-MM-DD."),
          clearNextEvaluationDue: { type: "boolean", description: "Let the app work the date out from the interval." },
          reason: str("One line on why, shown on the draft."),
        },
        required: ["supplier"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_supplier_document",
      description:
        "Draft adding or replacing a supplier document (insurance, ISO certificate, SSIP, RAMS, T&Cs, DPA, Cyber " +
        "Essentials, UKAS schedule, competence card). The expiry date is required: ask the user for the date on the " +
        "document; set noExpiry only if they say it has none. The user attaches the file in the form. Shows whether " +
        `it changes the supplier's status. Types: ${ASL_DOC_TYPES.join(", ")}. ${supplierDraftNote}`,
      parameters: {
        type: "object",
        properties: {
          supplier: str("Supplier name or reference."),
          type: str("Document type words, e.g. 'insurance', 'RAMS', 'DPA'."),
          expires: str("YYYY-MM-DD, from the document."),
          noExpiry: { type: "boolean", description: "Only when the user says the document has no expiry date." },
          ref: str("Policy, certificate or version reference."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["supplier", "type"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_supplier_status",
      description:
        "Draft suspending, removing or reinstating a supplier. suspend: stays listed, rules stop changing its status. " +
        "remove: off the live list, history kept (needs delete permission). reinstate: a Suspended or Removed " +
        "supplier returns as Conditional (the rules may make it Approved) or Prospective if never approved. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          supplier: str("Supplier name or reference."),
          action: { type: "string", enum: [...SUPPLIER_STATUS_ACTIONS] },
          reason: str("Why (e.g. the incident or evaluation), shown on the draft."),
        },
        required: ["supplier", "action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_asl_settings",
      description:
        "Draft a change to the supplier settings for the whole organisation: expiry lead time, follow-up and " +
        "escalation days, the address requests are sent from, re-evaluation intervals per criticality, and the " +
        "evaluation criteria (full list; weights must total 100). Shows how many suppliers it affects. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          leadDays: { type: "integer", minimum: 1, maximum: 365 },
          followUpDays: { type: "integer", minimum: 1, maximum: 365 },
          escalateAfterDays: { type: "integer", minimum: 1, maximum: 365 },
          fromEmail: str("Address supplier emails are sent from."),
          intervalMonths: {
            type: "object",
            properties: {
              Critical: { type: "integer", minimum: 1, maximum: 60 },
              High: { type: "integer", minimum: 1, maximum: 60 },
              Standard: { type: "integer", minimum: 1, maximum: 60 },
            },
          },
          criteria: {
            type: "array",
            description: "The full list of criteria (replaces the current one).",
            items: {
              type: "object",
              properties: { name: str("Criterion."), weight: { type: "integer", minimum: 0, maximum: 100 }, key: str("Existing key, if known.") },
              required: ["name", "weight"],
            },
          },
          reason: str("One line on why, shown on the draft."),
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_supplier_evaluation",
      description:
        "Open a supplier evaluation with a note listing the evidence from the record (past scores, incidents, " +
        "document gaps, chases). Never pass or suggest scores: the user scores each criterion in the form. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          supplier: str("Supplier name or reference."),
          note: str("The user's own words to add after the evidence (optional)."),
          reason: str("One line on why, shown on the draft."),
        },
        required: ["supplier"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_supplier_chase",
      description:
        "Prepare a document request email to suppliers: opens the hub's Notify dialog with them selected; the user " +
        "presses Send. Name suppliers, or use filter (expired / expiring / missing / outstanding) with an optional " +
        "docType (e.g. 'insurance'). Suppliers without an email are left out. " +
        supplierDraftNote,
      parameters: {
        type: "object",
        properties: {
          suppliers: strList("Supplier names or references."),
          filter: { type: "string", enum: [...CHASE_FILTERS] },
          docType: str("Only this document type, e.g. 'insurance'."),
          reason: str("One line on why, shown on the draft."),
        },
      },
    },
  },
];

export function runSupplierProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = SUPPLIER_PROPOSAL_TOOLS.get(name)!;
  const proposals = createSupplierProposals({
    authorizer: ctx.registers.authorizer,
    suppliers: suppliersFor(ctx.registers),
    ...(ctx.registers.now ? { now: ctx.registers.now } : {}),
  });
  return proposals[method](ctx.identity, ctx.organizationId, args);
}

const cache = new WeakMap<AliceRegisters, AliceSuppliers>();

/** The supplier layer shares the registers' authorizer, scope port (for linked incidents) and clock. */
export function suppliersFor(registers: AliceRegisters): AliceSuppliers {
  let suppliers = cache.get(registers);
  if (!suppliers) {
    suppliers = createAliceSuppliers({
      authorizer: registers.authorizer,
      ...(registers.recordScope ? { recordScope: registers.recordScope } : {}),
      ...(registers.now ? { now: registers.now } : {}),
    });
    cache.set(registers, suppliers);
  }
  return suppliers;
}

export async function runSupplierQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const suppliers = suppliersFor(ctx.registers);
  const { identity, organizationId } = ctx;
  switch (name) {
    case "query_suppliers":
      return suppliers.querySuppliers(identity, organizationId, args);
    case "query_supplier_documents":
      return suppliers.queryDocuments(identity, organizationId, args);
    case "query_supplier_evaluations":
      return suppliers.queryEvaluations(identity, organizationId, args);
    case "get_supplier":
      return suppliers.getSupplier(identity, organizationId, args);
    default:
      return suppliers.analytics(identity, organizationId, args);
  }
}
