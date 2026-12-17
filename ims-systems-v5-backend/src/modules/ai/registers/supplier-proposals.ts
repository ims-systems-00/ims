/**
 * ALICE drafts for the Approved Supplier List (ASL): add and edit suppliers,
 * add or replace a document, suspend / remove / reinstate, ASL settings, open
 * an evaluation with the evidence, and prepare a document request (chase).
 * Nothing here writes.
 *
 * Same contract as proposals.ts and inventory-proposals.ts: each draft is
 * checked the way the real save would be (the `suppliers` create permission,
 * as the ASL service checks for every write; `delete` too for Remove, as the
 * hub's button does; the module's own zod schemas and rules) and returned as
 * a proposal. The hub opens its own form, confirm or Notify dialog prefilled;
 * the user saves or sends it.
 *
 * Decisions (2026-12-15): ALICE never suggests evaluation scores (only the
 * evidence note); she never sends an email (the user presses Send in the
 * Notify dialog); she never approves a supplier by hand (approval comes from
 * an evaluation); she never invents expiry dates, references or "approved by".
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import { collectDocItems, recentChaseType } from "../../supplier/lib/mail";
import { hasOutstandingDocs, lastChaseComm, recentlyEscalated } from "../../supplier/lib/asl-overview";
import {
  applyStandingRules,
  daysUntil,
  docState,
  expiredDocs,
  isDocRequiredForSupplier,
  lastEval,
  missingDocs,
  nextEvalDate,
  requiredDocs,
  soonDocs,
  startOfToday,
  toIsoDate,
  validateCriteriaWeights,
} from "../../supplier/lib/asl-rules";
import { calibrationLabVerdict, CALIBRATION_LAB_CATEGORY } from "../../supplier/lib/calibration-labs";
import {
  createAslSupplierBodySchema,
  updateAslSettingsBodySchema,
  updateAslSupplierBodySchema,
  upsertAslDocumentBodySchema,
} from "../../supplier/schemas";
import {
  ASL_CATEGORIES,
  ASL_CRITICALITIES,
  ASL_DOC_TYPES,
  type AslCriterion,
  type AslCriticality,
  type AslStatus,
  type AslSupplier,
} from "../../supplier/types";
import { schemaIssues, type DraftResult, type RegisterDraft, type RegisterDraftChange } from "./proposals";
import { allows } from "./service";
import { supplierBase } from "./supplier-compile";
import { supplierHref, type AliceSuppliers, type SupplierSettingsCtx } from "./supplier-service";

const DAY = 86_400_000;

// ── argument helpers ─────────────────────────────────────────────────────────

const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const dateText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional()
);
const ci = <const T extends readonly [string, ...string[]]>(values: T) => {
  const map = new Map(values.map((v) => [v.toLowerCase(), v]));
  return z.preprocess((v) => (typeof v === "string" ? (map.get(v.trim().toLowerCase()) ?? v) : v), z.enum(values));
};
const supplierKey = z.string().trim().min(2).max(200);
const names = z.array(z.string().trim().min(1).max(80)).max(20).optional();

/** The user's words → one of the hub's 9 categories (the form is a fixed select). */
const CATEGORY_WORDS: Array<[RegExp, (typeof ASL_CATEGORIES)[number]]> = [
  [/calibrat|test lab|testing|ukas|metrolog/i, "Calibration / test"],
  [/contractor|on[- ]site|scaffold|install|maintenance contractor|trades?\b/i, "Contractor on site"],
  [/\bit\b|data processor|software|saas|cloud|hosting|payroll|\bdata\b/i, "IT / data processor"],
  [/subcontract|plating|machining|heat treat|coating|process/i, "Subcontract process"],
  [/transport|courier|haulage|logistic|delivery|freight/i, "Transport"],
  [/packag/i, "Packaging"],
  [/consumable/i, "Consumables"],
  [/professional|consult|legal|account|audit(or)? service/i, "Professional services"],
  [/raw material|steel|metal|timber|stockholder|material/i, "Raw materials"],
];

export function categoryOf(words: string): (typeof ASL_CATEGORIES)[number] | null {
  const exact = ASL_CATEGORIES.find((c) => c.toLowerCase() === words.trim().toLowerCase());
  if (exact) return exact;
  return CATEGORY_WORDS.find(([re]) => re.test(words))?.[1] ?? null;
}

/** The user's words → one of the hub's document types (the form is a fixed select). */
const DOC_WORDS: Array<[RegExp, (typeof ASL_DOC_TYPES)[number]]> = [
  [/insurance|liability|\bpl\b|\bel\b/i, "Insurance (PL/EL)"],
  [/ssip|chas|safecontractor|safe contractor|constructionline/i, "SSIP (CHAS/SafeContractor)"],
  [/\brams\b|method statement/i, "RAMS"],
  [/\bdpa\b|data processing/i, "Data processing agreement"],
  [/cyber essentials/i, "Cyber Essentials"],
  [/ukas/i, "UKAS schedule"],
  [/\biso\b.*cert|cert.*\biso\b|^iso\s*\d*$|iso 9001|iso 14001|iso 45001|iso 27001/i, "ISO certificate"],
  [/t&cs?|terms|conditions|signed requirements|purchase conditions/i, "Signed requirements / T&Cs"],
  [/competence|trade card|cscs|gas safe|niceic|ticket|licen[cs]e/i, "Competence / trade card"],
];

export function docTypeOf(words: string): (typeof ASL_DOC_TYPES)[number] | null {
  const exact = ASL_DOC_TYPES.find((t) => t.toLowerCase() === words.trim().toLowerCase());
  if (exact) return exact;
  return DOC_WORDS.find(([re]) => re.test(words))?.[1] ?? null;
}

// ── tool arguments ───────────────────────────────────────────────────────────

export const proposeCreateSupplierArgsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Category words ("contractor", "calibration"); asked for when missing. */
  category: opt(100),
  criticality: ci(ASL_CRITICALITIES).optional(),
  contact: opt(200),
  email: opt(200),
  standards: names,
  scope: opt(4000),
  requirements: opt(4000),
  nextEvaluationDue: dateText,
  reason: opt(600),
});

export const proposeUpdateSupplierArgsSchema = z.object({
  supplier: supplierKey,
  name: opt(200),
  category: opt(100),
  criticality: ci(ASL_CRITICALITIES).optional(),
  contact: opt(200),
  email: opt(200),
  /** The full list, replacing the current one. */
  standards: names,
  addStandards: names,
  removeStandards: names,
  scope: opt(4000),
  requirements: opt(4000),
  nextEvaluationDue: dateText,
  clearNextEvaluationDue: z.boolean().optional(),
  reason: opt(600),
});

export const proposeSupplierDocumentArgsSchema = z.object({
  supplier: supplierKey,
  /** Document type words ("insurance", "RAMS", "DPA"). */
  type: z.string().trim().min(2).max(200),
  /** Expiry on the document (YYYY-MM-DD). Ask the user; never guess. */
  expires: dateText,
  /** Only when the user says the document has no expiry date. */
  noExpiry: z.boolean().optional(),
  ref: opt(500),
  reason: opt(600),
});

export const SUPPLIER_STATUS_ACTIONS = ["suspend", "remove", "reinstate"] as const;

export const proposeSupplierStatusArgsSchema = z.object({
  supplier: supplierKey,
  action: ci(SUPPLIER_STATUS_ACTIONS),
  reason: opt(600),
});

const criterionArg = z.object({
  key: opt(40),
  name: z.string().trim().min(1).max(200),
  weight: z.coerce.number().int().min(0).max(100),
});

export const proposeAslSettingsArgsSchema = z
  .object({
    leadDays: z.coerce.number().int().min(1).max(365).optional(),
    followUpDays: z.coerce.number().int().min(1).max(365).optional(),
    escalateAfterDays: z.coerce.number().int().min(1).max(365).optional(),
    fromEmail: opt(200),
    intervalMonths: z
      .object({
        Critical: z.coerce.number().int().min(1).max(60).optional(),
        High: z.coerce.number().int().min(1).max(60).optional(),
        Standard: z.coerce.number().int().min(1).max(60).optional(),
      })
      .optional(),
    /** The full list of criteria, replacing the current one; weights must total 100. */
    criteria: z.array(criterionArg).min(1).max(20).optional(),
    reason: opt(600),
  })
  .refine(
    (a) =>
      a.leadDays != null ||
      a.followUpDays != null ||
      a.escalateAfterDays != null ||
      a.fromEmail ||
      (a.intervalMonths && Object.values(a.intervalMonths).some((v) => v != null)) ||
      a.criteria,
    { message: "Say which setting to change." }
  );

export const proposeSupplierEvaluationArgsSchema = z.object({
  supplier: supplierKey,
  /** The user's own words for the note, added after the evidence. */
  note: opt(2000),
  reason: opt(600),
});

export const CHASE_FILTERS = ["expired", "expiring", "missing", "outstanding"] as const;

export const proposeSupplierChaseArgsSchema = z
  .object({
    /** Supplier names or references. */
    suppliers: z.array(supplierKey).max(100).optional(),
    /** Or everyone with documents in this state. */
    filter: ci(CHASE_FILTERS).optional(),
    /** Narrow the filter to one document type ("insurance"). */
    docType: opt(200),
    reason: opt(600),
  })
  .refine((a) => a.suppliers?.length || a.filter, { message: "Name the suppliers, or say which documents to chase." });

// ── helpers ──────────────────────────────────────────────────────────────────

const shown = (v: unknown): string | null =>
  v === null || v === undefined || v === "" ? null : Array.isArray(v) ? (v.length ? v.join(", ") : null) : String(v);

function supplierRecord(s: AslSupplier, tab?: Parameters<typeof supplierHref>[1]) {
  return { id: s.id, reference: s.reference, title: s.name, updatedAt: s.updatedAt ?? null, href: supplierHref(s.id, tab) };
}

/** Every missing value is named, so ALICE asks for it rather than inventing it. */
function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join(", ")}. Do not make these up.` };
}

const reqLabel = (r: string) => r.replace(/\|/g, " or ");

/** What the standing rules will make of a supplier after a change (Approved/Conditional only). */
function ruledStatus(s: AslSupplier, ctx: SupplierSettingsCtx, today: Date): AslStatus {
  return applyStandingRules(s, ctx, "System", today).supplier.status;
}

/** Plain words for what is still missing or expired among the required documents. */
function gapsOf(s: AslSupplier, ctx: SupplierSettingsCtx, today: Date): string[] {
  return [
    ...missingDocs(s, ctx.lead, today).map((r) => `${reqLabel(r)} not on file`),
    ...expiredDocs(s, ctx.lead, today)
      .filter((d) => d.req)
      .map((d) => `${d.type} expired ${d.exp}`),
  ];
}

function criterionKey(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "criterion"
  );
}

// ── drafts ───────────────────────────────────────────────────────────────────

export type SupplierProposals = ReturnType<typeof createSupplierProposals>;

const RESULT_STATUSES = new Set(["ok", "forbidden", "not_found", "invalid", "clarify", "blocked", "zero_results"]);
/** The shared `isResult` keys on `status`, which an ASL supplier also has; check the value instead. */
const isResult = (v: unknown): v is DraftResult =>
  Boolean(v && typeof v === "object" && RESULT_STATUSES.has(String((v as { status?: unknown }).status)));

export function createSupplierProposals(deps: { authorizer: Authorizer; suppliers: AliceSuppliers; now?: () => Date }) {
  const { authorizer, suppliers } = deps;
  const today = () => startOfToday(deps.now?.() ?? new Date());

  /** Supplier read + the create permission every ASL write checks. */
  async function writable(identity: SecurityIdentity): Promise<DraftResult | null> {
    if (!(await suppliers.canRead(identity))) {
      return { status: "forbidden", message: "You do not have access to the supplier list." };
    }
    if (!(await allows(authorizer, identity, "suppliers", "create"))) {
      return {
        status: "forbidden",
        message: "You can view the supplier list but not change it, so ALICE cannot draft this for you.",
      };
    }
    return null;
  }

  async function supplierOf(organizationId: string, key: string): Promise<AslSupplier | DraftResult> {
    const found = await suppliers.resolveSupplier(organizationId, key);
    if (!found) {
      return { status: "not_found", message: `No supplier "${key}" on this organisation's approved supplier list. Check the name.` };
    }
    if ("clarify" in found) {
      return { status: "clarify", message: `Which supplier do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
    }
    return found.supplier;
  }

  async function liveSuppliers(organizationId: string): Promise<AslSupplier[]> {
    return (await suppliers.readSuppliers(supplierBase(organizationId))).suppliers;
  }

  // ── add a supplier ─────────────────────────────────────────────────────────

  async function createSupplier(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeCreateSupplierArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    if (!args.category) {
      return ask(
        [`what they supply, to choose the category (${ASL_CATEGORIES.join(", ")})`],
        `Adding ${args.name} needs a category: it decides which documents they must hold.`
      );
    }
    const cat = categoryOf(args.category);
    if (!cat) {
      return {
        status: "clarify",
        message: `Which category fits "${args.category}"? ${ASL_CATEGORIES.join(", ")}.`,
        detail: { options: [...ASL_CATEGORIES] },
      };
    }
    const same = (await suppliers.readSuppliers({
      ...supplierBase(organizationId, { includeRemoved: true }),
      name: { $regex: `^\\s*${args.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, $options: "i" },
    })).suppliers;
    const live = same.find((s) => s.status !== "Removed");
    if (live) {
      return {
        status: "blocked",
        message: `${live.name} is already on the list (${live.reference}, ${live.status}). Change it with propose_update_supplier instead of adding it again.`,
      };
    }
    const crit: AslCriticality = args.criticality ?? "Standard";
    const fields = {
      name: args.name,
      cat,
      crit,
      ...(args.contact ? { contact: args.contact } : {}),
      ...(args.email ? { email: args.email } : {}),
      ...(args.standards?.length ? { stds: args.standards } : {}),
      ...(args.scope ? { scope: args.scope } : {}),
      ...(args.requirements ? { reqs: args.requirements } : {}),
      ...(args.nextEvaluationDue ? { evalDue: args.nextEvaluationDue } : {}),
    };
    const parsed = createAslSupplierBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const required = requiredDocs({ crit, cat });
    const warnings = [
      `${args.name} is added as Prospective. It becomes Approved when an evaluation scores 3 or more.`,
      `As ${crit} / ${cat} they must hold: ${required.map(reqLabel).join("; ")}. Add each with its expiry date once received.`,
    ];
    if (!args.criticality) {
      warnings.push("Criticality not given, so Standard is used: change it in the form if this supplier is critical to your product or service. It sets the required documents and how often they are re-evaluated.");
    }
    if (!args.email) warnings.push("No email: the hub cannot send them document requests until one is added.");
    if (!args.requirements) warnings.push("No requirements to the supplier recorded (ISO 9001 8.4.3). Add what you require of them.");
    if (same.length) warnings.push(`A removed supplier with this name exists (${same[0]!.reference}). Reinstating it keeps its history (propose_supplier_status reinstate).`);

    const changes: RegisterDraftChange[] = [
      { field: "name", label: "Name", before: null, after: args.name },
      { field: "cat", label: "Category", before: null, after: cat },
      { field: "crit", label: "Criticality", before: null, after: crit },
      ...(args.contact ? [{ field: "contact", label: "Contact", before: null, after: args.contact }] : []),
      ...(args.email ? [{ field: "email", label: "Email", before: null, after: args.email }] : []),
      ...(args.standards?.length ? [{ field: "stds", label: "Standards", before: null, after: args.standards.join(", ") }] : []),
      ...(args.scope ? [{ field: "scope", label: "Scope of supply", before: null, after: args.scope }] : []),
      ...(args.requirements ? [{ field: "reqs", label: "Requirements to supplier", before: null, after: args.requirements }] : []),
      ...(args.nextEvaluationDue ? [{ field: "evalDue", label: "Next evaluation due", before: null, after: args.nextEvaluationDue }] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "create_supplier",
        module: "suppliers",
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── edit a supplier ────────────────────────────────────────────────────────

  async function updateSupplier(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    if (raw && typeof raw === "object" && ("status" in raw || "approvedBy" in raw || "appby" in raw || "appon" in raw)) {
      return {
        status: "invalid",
        message:
          "Status is not changed here: use propose_supplier_status to suspend, remove or reinstate. ALICE never approves " +
          "a supplier by hand; approval comes from an evaluation scoring 3 or more.",
      };
    }
    const args = proposeUpdateSupplierArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const s = await supplierOf(organizationId, args.supplier);
    if (isResult(s)) return s;
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();

    let cat: string | undefined;
    if (args.category) {
      const c = categoryOf(args.category);
      if (!c) {
        return {
          status: "clarify",
          message: `Which category fits "${args.category}"? ${ASL_CATEGORIES.join(", ")}.`,
          detail: { options: [...ASL_CATEGORIES] },
        };
      }
      cat = c;
    }
    let stds: string[] | undefined;
    if (args.standards || args.addStandards || args.removeStandards) {
      const base = args.standards ?? s.stds;
      const drop = new Set((args.removeStandards ?? []).map((x) => x.toLowerCase()));
      stds = [...new Set([...base, ...(args.addStandards ?? [])])].filter((x) => !drop.has(x.toLowerCase()));
    }
    const evalDue = args.clearNextEvaluationDue ? "" : args.nextEvaluationDue;

    const candidate: Record<string, unknown> = {
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(cat !== undefined ? { cat } : {}),
      ...(args.criticality !== undefined ? { crit: args.criticality } : {}),
      ...(args.contact !== undefined ? { contact: args.contact } : {}),
      ...(args.email !== undefined ? { email: args.email } : {}),
      ...(stds !== undefined ? { stds } : {}),
      ...(args.scope !== undefined ? { scope: args.scope } : {}),
      ...(args.requirements !== undefined ? { reqs: args.requirements } : {}),
      ...(evalDue !== undefined ? { evalDue } : {}),
    };
    const labels: Record<string, string> = {
      name: "Name",
      cat: "Category",
      crit: "Criticality",
      contact: "Contact",
      email: "Email",
      stds: "Standards",
      scope: "Scope of supply",
      reqs: "Requirements to supplier",
      evalDue: "Next evaluation due",
    };
    const current: Record<string, unknown> = {
      name: s.name,
      cat: s.cat,
      crit: s.crit,
      contact: s.contact,
      email: s.email,
      stds: s.stds,
      scope: s.scope,
      reqs: s.reqs,
      evalDue: s.evalDue ?? "",
    };
    const changes: RegisterDraftChange[] = [];
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate)) {
      const before = shown(current[k]);
      const after = shown(v);
      if (before === after) continue;
      fields[k] = v;
      changes.push({ field: k, label: labels[k]!, before, after: after ?? "(cleared)" });
    }
    if (!changes.length) return { status: "invalid", message: `Nothing would change on ${s.name}: those values are already on the record.` };
    const parsed = updateAslSupplierBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const after: AslSupplier = {
      ...s,
      ...(fields.cat !== undefined ? { cat: fields.cat as string } : {}),
      ...(fields.crit !== undefined ? { crit: fields.crit as AslCriticality } : {}),
      ...(fields.reqs !== undefined ? { reqs: fields.reqs as string } : {}),
      ...(fields.evalDue !== undefined ? { evalDue: (fields.evalDue as string) || null } : {}),
    };
    const warnings: string[] = [];
    if (s.status === "Removed") warnings.push(`${s.name} is Removed: editing it does not put it back on the live list.`);
    if ("cat" in fields || "crit" in fields) {
      const before = requiredDocs(s).map(reqLabel);
      const now = requiredDocs(after).map(reqLabel);
      const added = now.filter((r) => !before.includes(r));
      const dropped = before.filter((r) => !now.includes(r));
      if (added.length) warnings.push(`Now also required: ${added.join("; ")}.`);
      if (dropped.length) warnings.push(`No longer required: ${dropped.join("; ")}.`);
      const ruledBefore = ruledStatus(s, ctx, at);
      const ruledAfter = ruledStatus(after, ctx, at);
      if (ruledAfter !== ruledBefore) {
        const gaps = gapsOf(after, ctx, at);
        warnings.push(
          `Saving moves ${s.name} from ${ruledBefore} to ${ruledAfter} by the app's rules` +
            (ruledAfter === "Conditional" && gaps.length ? ` (${gaps.join("; ")}).` : ".")
        );
      }
    }
    if ("crit" in fields) {
      const months = ctx.interval[after.crit];
      warnings.push(
        s.evalDue
          ? `Re-evaluation interval for ${after.crit} is ${months} months. The next evaluation date on the record (${s.evalDue}) does not move by itself: change it too if needed.`
          : `Re-evaluation interval for ${after.crit} is ${months} months.`
      );
    }
    if ("reqs" in fields) {
      warnings.push("Saving logs \"Requirements recorded/communicated\" in the supplier's communications (ISO 9001 8.4.3).");
    }
    if ("email" in fields && !fields.email) warnings.push("Without an email the hub cannot send them document requests.");
    if (typeof fields.evalDue === "string" && fields.evalDue) {
      const n = daysUntil(fields.evalDue, at);
      if (n < 0) warnings.push(`${fields.evalDue} is in the past: the evaluation shows as overdue at once.`);
    } else if (fields.evalDue === "") {
      const next = nextEvalDate(after, ctx.interval);
      warnings.push(next ? `With the date cleared the app works it out: ${next}.` : "With the date cleared there is no next evaluation date until one is recorded.");
    }
    return {
      status: "ok",
      draft: {
        kind: "update_supplier",
        module: "suppliers",
        record: supplierRecord(s),
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── add or replace a document ──────────────────────────────────────────────

  async function supplierDocument(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeSupplierDocumentArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const s = await supplierOf(organizationId, args.supplier);
    if (isResult(s)) return s;
    if (s.status === "Removed") {
      return { status: "blocked", message: `${s.name} is Removed. Reinstate it first (propose_supplier_status reinstate).` };
    }
    const type = docTypeOf(args.type);
    if (!type) {
      return {
        status: "clarify",
        message: `Which document type is "${args.type}"? ${ASL_DOC_TYPES.join(", ")}.`,
        detail: { options: [...ASL_DOC_TYPES] },
      };
    }
    if (!args.expires && !args.noExpiry) {
      return ask([`the expiry date on the ${type}`], `Recording ${s.name}'s ${type} needs the expiry date printed on it.`);
    }
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();
    const exp = args.noExpiry ? null : args.expires!;
    const existing = s.docs.find((d) => d.type === type) ?? null;
    const fields = {
      type,
      exp,
      ...(args.ref ? { ref: args.ref } : {}),
      ...(existing ? { replacesDocId: existing.id } : {}),
    };
    const parsed = upsertAslDocumentBodySchema.safeParse({ type, exp, ...(args.ref ? { ref: args.ref } : {}) });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const required = isDocRequiredForSupplier(s, type);
    const newDoc = { id: existing?.id ?? "draft", type, exp, ref: args.ref ?? existing?.ref ?? "", req: required, chased: null };
    const after: AslSupplier = { ...s, docs: existing ? s.docs.map((d) => (d.id === existing.id ? { ...d, ...newDoc } : d)) : [...s.docs, newDoc] };

    const warnings: string[] = ["Attach the document in the form: ALICE cannot upload files, and the hub will not save it without one."];
    if (exp) {
      const st = docState({ exp }, ctx.lead, at);
      if (st === "expired") warnings.push(`${exp} is in the past: this records an expired document. Ask the supplier for the current one.`);
      else if (st === "soon") warnings.push(`It expires in ${daysUntil(exp, at)} days, within your ${ctx.lead}-day lead time, so it will show as expiring.`);
    } else {
      warnings.push("With no expiry date the app treats the document as not on file, so it will not meet a requirement. Check the document for a renewal or expiry date.");
    }
    if (!args.ref) warnings.push("No reference (policy, certificate or version number): add it in the form if the document has one.");
    if (!required) warnings.push(`${type} is not one of the documents ${s.name}'s criticality and category require. It is kept on file but does not affect approval.`);
    if (existing) warnings.push(`This replaces the ${type} on file${existing.exp ? ` (expires ${existing.exp})` : ""}.`);
    const ruledBefore = ruledStatus(s, ctx, at);
    const ruledAfter = ruledStatus(after, ctx, at);
    if (ruledAfter !== ruledBefore) {
      warnings.push(`Saving moves ${s.name} from ${ruledBefore} to ${ruledAfter} by the app's rules.`);
    } else if (ruledAfter === "Conditional") {
      const gaps = gapsOf(after, ctx, at);
      const low = (lastEval(after)?.score ?? 5) < 3;
      if (gaps.length || low) {
        warnings.push(`${s.name} stays Conditional: ${[...gaps, ...(low ? ["last evaluation score below 3"] : [])].join("; ")}.`);
      }
    }
    if (s.cat === CALIBRATION_LAB_CATEGORY && type === "UKAS schedule") {
      const lab = calibrationLabVerdict(after, toIsoDate(at));
      warnings.push(lab.approved ? "With this UKAS schedule it counts as an approved calibration lab in Inventory." : `It still does not count as an approved calibration lab: ${lab.reason}.`);
    }
    const changes: RegisterDraftChange[] = [
      { field: "type", label: "Document", before: existing ? type : null, after: type },
      { field: "exp", label: "Expires", before: existing ? (existing.exp ?? "(no expiry date)") : null, after: exp ?? "(no expiry date)" },
      ...(args.ref ? [{ field: "ref", label: "Reference", before: existing?.ref || null, after: args.ref }] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "supplier_document",
        module: "suppliers",
        record: supplierRecord(s, "documents"),
        fields,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── suspend / remove / reinstate ───────────────────────────────────────────

  async function supplierStatus(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeSupplierStatusArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    if (args.action === "remove" && !(await allows(authorizer, identity, "suppliers", "delete"))) {
      return { status: "forbidden", message: "Removing a supplier needs the delete permission on suppliers, which you do not have." };
    }
    const s = await supplierOf(organizationId, args.supplier);
    if (isResult(s)) return s;
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();
    const base = { module: "suppliers" as const, record: supplierRecord(s), labels: {}, ...(args.reason ? { reason: args.reason } : {}) };

    if (args.action === "suspend") {
      if (s.status === "Suspended") return { status: "invalid", message: `${s.name} is already Suspended.` };
      if (s.status === "Removed") return { status: "blocked", message: `${s.name} is Removed. Reinstate it first if it should be on the list.` };
      return {
        status: "ok",
        draft: {
          ...base,
          kind: "supplier_status",
          fields: { action: "suspend", status: "Suspended" },
          changes: [{ field: "status", label: "Status", before: s.status, after: "Suspended" }],
          warnings: [
            `${s.name} stays on the list as Suspended and the app's rules stop changing its status: a good evaluation does not lift it. Reinstate it when it may be used again.`,
            "Tell buyers not to place new orders with them until it is reinstated.",
            ...(args.reason ? [] : ["Give the reason (e.g. the incident or evaluation) so the trail shows why."]),
          ],
        },
      };
    }

    if (args.action === "remove") {
      if (s.status === "Removed") return { status: "invalid", message: `${s.name} is already Removed.` };
      const incidents = await suppliers.linkedIncidents(identity, organizationId, [s.id]);
      const open = Array.isArray(incidents) ? incidents.filter((i) => i.status === "Open") : [];
      return {
        status: "ok",
        draft: {
          ...base,
          kind: "supplier_status",
          fields: { action: "remove", status: "Removed" },
          changes: [{ field: "status", label: "Status", before: s.status, after: "Removed" }],
          warnings: [
            `${s.name} is taken off the live list. Its record, documents and trail are kept, and the daily chase stops emailing them.`,
            ...(open.length ? [`${open.length} incident(s) raised from them are still open (${open.map((i) => i.reference).join(", ")}): removing the supplier does not close them.`] : []),
          ],
        },
      };
    }

    // reinstate
    if (s.status !== "Suspended" && s.status !== "Removed") {
      return { status: "invalid", message: `${s.name} is ${s.status}: only a Suspended or Removed supplier is reinstated.` };
    }
    // Never approved before → Prospective (needs an evaluation); otherwise Conditional,
    // and the standing rules decide whether it is Approved when the save runs them.
    const target: AslStatus = s.appon ? "Conditional" : "Prospective";
    const final = target === "Conditional" ? ruledStatus({ ...s, status: target }, ctx, at) : target;
    const warnings: string[] = [];
    if (final === "Approved") warnings.push(`Every requirement is met and the last score is 3 or more, so the app's rules make it Approved on save.`);
    if (final === "Conditional") {
      const gaps = gapsOf(s, ctx, at);
      const last = lastEval(s);
      const why = [...gaps, ...(last && last.score < 3 ? [`last evaluation scored ${last.score}`] : [])];
      warnings.push(`It comes back as Conditional${why.length ? ` because: ${why.join("; ")}` : ""}.`);
      if (last && last.score < 3) warnings.push("It stays Conditional until an evaluation scores 3 or more. Re-evaluate before relying on them.");
    }
    if (final === "Prospective") warnings.push("It was never approved, so it comes back as Prospective and needs an evaluation scoring 3 or more.");
    if (s.status === "Removed") warnings.push("Reinstating puts it back on the live list; the daily chase starts emailing about its documents again.");
    return {
      status: "ok",
      draft: {
        ...base,
        kind: "supplier_status",
        fields: { action: "reinstate", status: target },
        changes: [{ field: "status", label: "Status", before: s.status, after: final === target ? target : `${target} → ${final} (by the app's rules)` }],
        warnings,
      },
    };
  }

  // ── settings ───────────────────────────────────────────────────────────────

  async function aslSettings(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeAslSettingsArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();

    let criteria: AslCriterion[] | undefined;
    if (args.criteria) {
      const byName = new Map(ctx.criteria.map((c) => [c.n.trim().toLowerCase(), c.k]));
      criteria = args.criteria.map((c) => ({
        k: c.key ?? byName.get(c.name.trim().toLowerCase()) ?? criterionKey(c.name),
        n: c.name,
        w: c.weight,
      }));
      const err = validateCriteriaWeights(criteria);
      if (err) return { status: "invalid", message: `${err}. Ask the user how to split the weights.` };
    }
    const interval = args.intervalMonths
      ? Object.fromEntries(Object.entries(args.intervalMonths).filter(([, v]) => v != null))
      : undefined;
    const fields: Record<string, unknown> = {
      ...(args.leadDays != null && args.leadDays !== ctx.lead ? { lead: args.leadDays } : {}),
      ...(args.followUpDays != null && args.followUpDays !== ctx.follow ? { follow: args.followUpDays } : {}),
      ...(args.escalateAfterDays != null && args.escalateAfterDays !== ctx.esc ? { esc: args.escalateAfterDays } : {}),
      ...(args.fromEmail ? { from: args.fromEmail } : {}),
      ...(interval && Object.entries(interval).some(([k, v]) => ctx.interval[k as AslCriticality] !== v) ? { interval } : {}),
      ...(criteria ? { criteria } : {}),
    };
    if (!Object.keys(fields).length) return { status: "invalid", message: "Those values are already the settings: nothing would change." };
    const parsed = updateAslSettingsBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const live = await liveSuppliers(organizationId);
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = ["This changes the rules for every supplier in the organisation, not just one."];
    if ("lead" in fields) {
      const lead = fields.lead as number;
      changes.push({ field: "lead", label: "Expiry lead time (days)", before: String(ctx.lead), after: String(lead) });
      const count = (l: number) => live.reduce((n, s) => n + soonDocs(s, l, at).length, 0);
      warnings.push(`Documents shown as expiring go from ${count(ctx.lead)} to ${count(lead)}.`);
    }
    if ("follow" in fields) {
      changes.push({ field: "follow", label: "Follow-up after (days)", before: String(ctx.follow), after: String(fields.follow) });
    }
    if ("esc" in fields) {
      const esc = fields.esc as number;
      changes.push({ field: "esc", label: "Escalate after (days)", before: String(ctx.esc), after: String(esc) });
      const due = (e: number) =>
        live.filter((s) => {
          const last = lastChaseComm(s);
          return hasOutstandingDocs(s, ctx.lead, at) && last && Math.abs(daysUntil(last.date, at)) >= e && !recentlyEscalated(s, e, at);
        }).length;
      warnings.push(`Suppliers due for escalation to the buyer go from ${due(ctx.esc)} to ${due(esc)}; the daily chase creates a task for each.`);
    }
    if ("from" in fields) {
      changes.push({ field: "from", label: "Requests sent from", before: null, after: String(fields.from) });
      warnings.push("Supplier emails will come from this address. Make sure replies to it are read.");
    }
    if ("interval" in fields) {
      const next = { ...ctx.interval, ...(fields.interval as Partial<Record<AslCriticality, number>>) };
      for (const c of ASL_CRITICALITIES) {
        if (next[c] !== ctx.interval[c]) {
          changes.push({ field: `interval.${c}`, label: `Re-evaluate ${c} every (months)`, before: String(ctx.interval[c]), after: String(next[c]) });
        }
      }
      const affected = live.filter((s) => s.status !== "Prospective" && !s.evalDue && next[s.crit] !== ctx.interval[s.crit]);
      const nowOverdue = affected.filter((s) => {
        const d = nextEvalDate(s, next);
        return d && daysUntil(d, at) < 0;
      });
      const fixed = live.filter((s) => s.evalDue && next[s.crit] !== ctx.interval[s.crit]).length;
      warnings.push(
        `${affected.length} supplier(s) get a new next-evaluation date${nowOverdue.length ? `, ${nowOverdue.length} of them overdue at once` : ""}.` +
          (fixed ? ` ${fixed} supplier(s) have a date on the record, which stays until their next evaluation.` : "")
      );
    }
    if (criteria) {
      changes.push({
        field: "criteria",
        label: "Evaluation criteria",
        before: ctx.criteria.map((c) => `${c.n} ${c.w}%`).join("; "),
        after: criteria.map((c) => `${c.n} ${c.w}%`).join("; "),
      });
      warnings.push("New criteria apply to future evaluations. Past scores are kept as recorded.");
      if (criteria.length < 3) warnings.push("Fewer than 3 criteria: the hub's readiness check for ISO 9001 8.4.1 shows a Gap.");
    }
    return {
      status: "ok",
      draft: {
        kind: "asl_settings",
        module: "suppliers",
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── evaluation (evidence only, never scores) ───────────────────────────────

  async function supplierEvaluation(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    if (raw && typeof raw === "object" && ["scores", "score", "criteria", "rating"].some((k) => k in raw)) {
      return {
        status: "invalid",
        message:
          "ALICE does not suggest evaluation scores. Draft the evaluation with the evidence only; the user scores each criterion in the form.",
      };
    }
    const args = proposeSupplierEvaluationArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const s = await supplierOf(organizationId, args.supplier);
    if (isResult(s)) return s;
    if (s.status === "Removed") return { status: "blocked", message: `${s.name} is Removed. Reinstate it before evaluating.` };
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();
    const yearAgo = toIsoDate(new Date(at.getTime() - 365 * DAY));

    const evals = [...s.evals].sort((a, b) => (a.date < b.date ? 1 : -1));
    const incidents = await suppliers.linkedIncidents(identity, organizationId, [s.id], 365);
    const expired = expiredDocs(s, ctx.lead, at);
    const soon = soonDocs(s, ctx.lead, at);
    const missing = missingDocs(s, ctx.lead, at);
    const lastChase = lastChaseComm(s);
    const escalations = s.comms.filter((c) => /escalation/i.test(c.type) && c.date >= yearAgo).length;
    const next = nextEvalDate(s, ctx.interval);

    const lines: string[] = [];
    lines.push(
      evals.length
        ? `Last evaluation ${evals[0]!.date}: ${evals[0]!.score} out of 5 (by ${evals[0]!.by})${evals[1] ? `; before that ${evals[1].date}: ${evals[1].score}` : ""}.`
        : "No previous evaluation."
    );
    if (Array.isArray(incidents)) {
      const open = incidents.filter((i) => i.status === "Open").length;
      lines.push(
        incidents.length
          ? `Incidents raised from this supplier in the last 12 months: ${incidents.length} (${open} open): ${incidents.slice(0, 6).map((i) => `${i.reference} ${i.title}`).join("; ")}.`
          : "No incidents raised from this supplier in the last 12 months."
      );
    }
    const docLines = [
      ...expired.map((d) => `${d.type} expired ${d.exp}`),
      ...missing.map((r) => `${reqLabel(r)} not on file`),
      ...soon.map((d) => `${d.type} expires ${d.exp}`),
    ];
    lines.push(docLines.length ? `Documents: ${docLines.join("; ")}.` : "Documents: every required document is in date.");
    lines.push(
      lastChase
        ? `Last document request ${lastChase.date}${escalations ? `; ${escalations} escalation(s) to the buyer in the last 12 months` : ""}.`
        : "No document requests sent."
    );
    if (next) lines.push(`Evaluation due ${next}${daysUntil(next, at) < 0 ? " (overdue)" : ""}.`);
    const note = [`Evidence from the record (prepared by ALICE, check before saving):`, ...lines.map((l) => `- ${l}`), ...(args.note ? ["", args.note] : [])].join("\n");

    const warnings = [
      "Score every criterion yourself in the form. ALICE does not suggest scores.",
      "A weighted score below 3 raises an incident and makes an Approved supplier Conditional; below 2 suspends the supplier.",
    ];
    if (s.status === "Prospective") warnings.push(`${s.name} is Prospective: a score of 3 or more approves it, recorded as approved by you today.`);
    if (s.status === "Suspended") warnings.push(`${s.name} is Suspended: a good score does not lift the suspension. Reinstate it separately (propose_supplier_status).`);
    if (!Array.isArray(incidents)) warnings.push("You cannot see incidents, so incidents raised from this supplier are not in the evidence.");
    warnings.push(`The next evaluation date will be set to today + ${ctx.interval[s.crit] ?? 12} months (${s.crit}).`);

    return {
      status: "ok",
      draft: {
        kind: "supplier_evaluation",
        module: "suppliers",
        record: supplierRecord(s, "evaluations"),
        fields: { note },
        labels: Object.fromEntries(ctx.criteria.map((c) => [c.k, `${c.n} (${c.w}%)`])),
        changes: [{ field: "note", label: "Evaluation note", before: null, after: note }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── document request (chase) ───────────────────────────────────────────────

  async function supplierChase(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeSupplierChaseArgsSchema.parse(raw ?? {});
    const denied = await writable(identity);
    if (denied) return denied;
    const ctx = await suppliers.settingsOf(organizationId);
    const at = today();
    let type: string | null = null;
    if (args.docType) {
      type = docTypeOf(args.docType);
      if (!type) {
        return {
          status: "clarify",
          message: `Which document type is "${args.docType}"? ${ASL_DOC_TYPES.join(", ")}.`,
          detail: { options: [...ASL_DOC_TYPES] },
        };
      }
    }

    const picked: AslSupplier[] = [];
    const warnings: string[] = [];
    if (args.suppliers?.length) {
      for (const key of args.suppliers) {
        const s = await supplierOf(organizationId, key);
        if (isResult(s)) return s;
        if (s.status === "Removed") {
          warnings.push(`${s.name} is Removed, so it is left out.`);
          continue;
        }
        if (!picked.some((p) => p.id === s.id)) picked.push(s);
      }
    } else {
      const matchesType = (t: string) => !type || t === type || t.split("|").includes(type);
      for (const s of await liveSuppliers(organizationId)) {
        const expired = expiredDocs(s, ctx.lead, at).some((d) => matchesType(d.type));
        const expiring = soonDocs(s, ctx.lead, at).some((d) => matchesType(d.type));
        const missing = missingDocs(s, ctx.lead, at).some(matchesType);
        const hit =
          args.filter === "expired" ? expired : args.filter === "expiring" ? expiring : args.filter === "missing" ? missing : expired || expiring || missing;
        if (hit) picked.push(s);
      }
    }
    const noEmail = picked.filter((s) => !s.email?.trim());
    const sendable = picked.filter((s) => s.email?.trim());
    if (noEmail.length) {
      warnings.push(`No email on record, so they cannot be sent a request and are left out: ${noEmail.map((s) => `${s.name} (${s.reference})`).join(", ")}. Add an email first.`);
    }
    if (!sendable.length) {
      return {
        status: picked.length ? "blocked" : "zero_results",
        message: picked.length
          ? "None of these suppliers has an email on record, so no request can be sent."
          : `No supplier has ${args.filter ?? "outstanding"} ${type ?? "documents"}. Nobody needs chasing for that.`,
        ...(warnings.length ? { detail: { warnings } } : {}),
      };
    }

    const changes: RegisterDraftChange[] = sendable.map((s) => {
      const items = collectDocItems(s, ctx.lead, at).map((i) => i.replace(/^•\s*/, ""));
      return { field: s.id, label: `${s.name} (${recentChaseType(s, ctx.esc, at)})`, before: null, after: items.join(" ") };
    });
    for (const s of sendable) {
      if (!hasOutstandingDocs(s, ctx.lead, at)) {
        warnings.push(`${s.name} has nothing outstanding: the email only asks them to confirm their documents are current.`);
      }
      const last = lastChaseComm(s);
      if (last) {
        const ago = Math.abs(daysUntil(last.date, at));
        if (ago < ctx.follow) warnings.push(`${s.name} was asked ${ago} day(s) ago (${last.type}); your follow-up interval is ${ctx.follow} days.`);
      }
    }
    warnings.unshift(
      `Pressing Send emails ${sendable.length === 1 ? "this supplier" : `these ${sendable.length} suppliers`} from ${ctx.configured ? "your supplier settings' address" : "the default address"} with a secure link to upload documents, and logs it in their communications. ALICE does not send it.`
    );
    return {
      status: "ok",
      draft: {
        kind: "supplier_chase",
        module: "suppliers",
        fields: { ids: sendable.map((s) => s.id) },
        labels: Object.fromEntries(sendable.map((s) => [s.id, `${s.name} (${s.reference})`])),
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  return { createSupplier, updateSupplier, supplierDocument, supplierStatus, aslSettings, supplierEvaluation, supplierChase };
}
