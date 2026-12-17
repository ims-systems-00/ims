/**
 * ALICE drafts for the risk and incident registers. Nothing here writes.
 *
 * A draft is checked like a real save would be (permission, the user's
 * units, the module's own create/update schema, names resolved to one
 * person or unit) and returned as a proposal. The app opens its own form
 * prefilled with it; the user edits and saves through the normal path.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import { INCIDENT_PRIORITIES, INCIDENT_TYPES, INVESTIGATION_STATUSES } from "../../incidents/types";
import { createIncidentBodySchema, updateIncidentBodySchema } from "../../incidents/schemas";
import { RISK_TYPES, riskScoreBand } from "../../risks/types";
import { createRiskBodySchema, updateRiskBodySchema } from "../../risks/schemas";
import { createTaskBodySchema } from "../../tasks/schemas";
import { clampedInt } from "../tools/schemas";
import { riddorReason } from "./compile";
import { scopeAllowsRecord, type RegisterScope } from "./scope";
import {
  allows,
  incidentHref,
  nameMaps,
  resolveName,
  riskHref,
  type AliceRegisters,
  type RegisterModule,
} from "./service";

type Row = Record<string, unknown>;

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const isoDay = (v: unknown) => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null);
const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const score = clampedInt(1, 5).optional();
const dateText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use YYYY-MM-DD").optional()
);
const ci = <const T extends readonly [string, ...string[]]>(values: T) => {
  const map = new Map(values.map((v) => [v.toLowerCase(), v]));
  return z.preprocess(
    (v) => (typeof v === "string" ? (map.get(v.trim().toLowerCase()) ?? v) : v),
    z.enum(values).optional()
  );
};

// ── Tool arguments ─────────────────────────────────────────────────────────

export const proposeRaiseRiskArgsSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(4000),
  type: ci(RISK_TYPES).pipe(z.enum(RISK_TYPES)),
  unitName: opt(120),
  ownerName: opt(120),
  likelihood: score,
  consequence: score,
  area: opt(120),
  reviewIntervalMonths: clampedInt(1, 60).optional(),
  /** Why these scores and this owner (shown to the user). */
  reason: opt(600),
});

export const proposeReportIncidentArgsSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(4000),
  incidentType: ci(INCIDENT_TYPES),
  priority: ci(INCIDENT_PRIORITIES),
  occurredOn: dateText,
  area: opt(120),
  unitName: opt(120),
  ownerName: opt(120),
  reason: opt(600),
});

export const proposeUpdateRiskArgsSchema = z.object({
  reference: z.string().trim().min(2).max(40),
  ownerName: opt(120),
  likelihood: score,
  consequence: score,
  nextReviewDate: dateText,
  reviewIntervalMonths: clampedInt(1, 60).optional(),
  area: opt(120),
  mitigationText: opt(4000),
  markMitigated: z.boolean().optional(),
  acceptanceRationale: opt(4000),
  decisionMaker: opt(200),
  markAccepted: z.boolean().optional(),
  reason: opt(600),
});

export const proposeUpdateIncidentArgsSchema = z.object({
  reference: z.string().trim().min(2).max(40),
  ownerName: opt(120),
  priority: ci(INCIDENT_PRIORITIES),
  incidentType: ci(INCIDENT_TYPES),
  area: opt(120),
  investigationStatus: ci(INVESTIGATION_STATUSES),
  rootCause: opt(4000),
  lessonsLearned: opt(4000),
  resolution: opt(4000),
  markResolved: z.boolean().optional(),
  reason: opt(600),
});

export const proposeEscalateArgsSchema = z.object({
  reference: z.string().trim().min(2).max(40),
  reason: z.string().trim().min(3).max(600),
});

export const proposeCorrectiveTasksArgsSchema = z.object({
  reference: z.string().trim().min(2).max(40),
  tasks: z
    .array(
      z.object({
        name: z.string().trim().min(3).max(200),
        description: opt(2000),
        assigneeName: opt(120),
        dueInDays: clampedInt(1, 365).optional(),
      })
    )
    .min(1)
    .max(5),
  reason: opt(600),
});

// ── Result shape ───────────────────────────────────────────────────────────

export type RegisterDraftKind =
  | "raise_risk"
  | "report_incident"
  | "update_risk"
  | "update_incident"
  | "escalate"
  | "corrective_tasks"
  // Audits & OFI (audit-proposals.ts)
  | "add_finding"
  | "set_finding_status"
  | "schedule_audit"
  | "raise_ofi"
  | "update_ofi"
  | "implement_ofi"
  // Inventory (inventory-proposals.ts)
  | "record_check"
  | "asset_lifecycle"
  | "create_asset"
  | "update_asset"
  | "create_stock_item"
  | "update_stock_item"
  | "update_competent_persons"
  | "inspection_tasks"
  // Suppliers / ASL (supplier-proposals.ts)
  | "create_supplier"
  | "update_supplier"
  | "supplier_document"
  | "supplier_status"
  | "asl_settings"
  | "supplier_evaluation"
  | "supplier_chase"
  // Training & competency (training-proposals.ts)
  | "training_record"
  | "add_training_person"
  | "update_training_person"
  | "external_attendee"
  | "training_leaver"
  | "training_exemption"
  | "book_training_session"
  | "update_training_session"
  | "cancel_training_session"
  | "complete_training_session"
  | "create_training_course"
  | "update_training_course"
  | "update_training_role"
  | "training_settings"
  | "training_invite"
  // Legal register (legal-proposals.ts)
  | "create_legal_duty"
  | "update_legal_duty"
  | "legal_evidence"
  | "legal_review_interval"
  // Management reviews and KPIs & objectives (review-proposals.ts)
  | "create_management_review"
  | "update_management_review"
  | "management_review_inputs"
  | "review_action_task"
  | "create_kpi_objective"
  | "update_kpi_objective"
  | "kpi_objective_measures"
  // Tasks (task-proposals.ts)
  | "create_task"
  | "update_task"
  | "complete_task"
  | "nudge_task";

/** Modules a draft can target. */
export type DraftModule = RegisterModule | "audits" | "ofi" | "inventory" | "suppliers" | "training" | "legal_register" | "management_reviews" | "kpi_objectives" | "tasks";

export type RegisterDraftChange = { field: string; label: string; before: string | null; after: string };

export type RegisterDraft = {
  kind: RegisterDraftKind;
  module: DraftModule;
  record?: { id: string; reference: string; title: string; updatedAt: string | null; href: string };
  /** API-shaped values for the form (ids, enums, ISO dates). */
  fields: Record<string, unknown>;
  /** Display names for ids in fields (owner, unit, assignees). */
  labels: Record<string, string>;
  changes: RegisterDraftChange[];
  reason?: string;
  warnings: string[];
  tasks?: Array<{
    name: string;
    description?: string;
    assigneeId?: string;
    assigneeName?: string;
    dueDate: string;
    /** Per-task source record (inventory inspection tasks: one asset each). */
    sourceId?: string;
    sourceRef?: string;
  }>;
};

export type DraftResult =
  | { status: "ok"; draft: RegisterDraft }
  | { status: "forbidden" | "not_found" | "invalid" | "clarify" | "blocked" | "zero_results"; message: string; detail?: unknown };

const PROPOSAL_NOTE =
  "Nothing has been saved. The user will see this draft and open the form to check, edit and save it. " +
  "Tell them what will change (before → after) and that they must confirm; never say it is done.";

export const REGISTER_PROPOSAL_NOTE = PROPOSAL_NOTE;

// ── Helpers ────────────────────────────────────────────────────────────────

export async function person(
  organizationId: string,
  name: string | undefined,
  label: string
): Promise<{ id?: string; name?: string } | DraftResult> {
  if (!name) return {};
  const r = await resolveName(organizationId, "person", label, name);
  if ("ids" in r) {
    const names = await nameMaps(organizationId, r.ids, []);
    return { id: r.ids[0]!, name: names.person(r.ids[0]) ?? name };
  }
  if ("clarify" in r) return { status: "clarify", message: String(r.clarify.question), detail: r.clarify };
  return { status: "zero_results", message: r.none };
}

export async function unit(
  organizationId: string,
  name: string | undefined,
  scope: RegisterScope
): Promise<{ id?: string; name?: string } | DraftResult> {
  if (!name) return {};
  const r = await resolveName(organizationId, "unit", "unitName", name);
  if ("ids" in r) {
    const id = r.ids[0]!;
    if (!scopeAllowsRecord(scope, id)) {
      return { status: "forbidden", message: `You cannot file records in "${name}": it is not one of your units.` };
    }
    const names = await nameMaps(organizationId, [], [id]);
    return { id, name: names.unit(id) };
  }
  if ("clarify" in r) return { status: "clarify", message: String(r.clarify.question), detail: r.clarify };
  return { status: "zero_results", message: r.none };
}

export const isResult = (v: unknown): v is DraftResult => Boolean(v && typeof v === "object" && "status" in v);

export function schemaIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "value"}: ${i.message}`).join("; ");
}

function scoreLabel(l: number, c: number) {
  return `${l}×${c}=${l * c} (${riskScoreBand(l * c)})`;
}

function recordRef(module: RegisterModule, doc: Row) {
  const id = str(doc._id);
  return {
    id,
    reference: str(doc.reference),
    title: str(doc.title),
    updatedAt: (doc.updatedAt as Date | undefined)?.toISOString() ?? null,
    href: module === "risks" ? riskHref(id) : incidentHref(id),
  };
}

// ── Drafts ─────────────────────────────────────────────────────────────────

export function createRegisterProposals(deps: { authorizer: Authorizer; registers: AliceRegisters }) {
  const { authorizer, registers } = deps;

  async function raiseRisk(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeRaiseRiskArgsSchema.parse(raw ?? {});
    if (!(await allows(authorizer, identity, "risks", "create"))) {
      return { status: "forbidden", message: "You do not have permission to raise risks." };
    }
    const scope = await registers.scopeOf(identity, organizationId);
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const bu = await unit(organizationId, args.unitName, scope);
    if (isResult(bu)) return bu;
    if (!bu.id && !scopeAllowsRecord(scope, null)) {
      return { status: "invalid", message: "Say which of the user's units this risk belongs to (unitName)." };
    }
    const fields = {
      title: args.title,
      description: args.description,
      type: args.type,
      ...(bu.id ? { businessUnitId: bu.id } : {}),
      ...(owner.id ? { ownerId: owner.id } : {}),
      likelihood: args.likelihood ?? 1,
      consequence: args.consequence ?? 1,
      ...(args.area ? { area: args.area } : {}),
      ...(args.reviewIntervalMonths ? { reviewIntervalMonths: args.reviewIntervalMonths } : {}),
    };
    const parsed = createRiskBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    if (!args.likelihood || !args.consequence) warnings.push("Not scored: likelihood and consequence left at 1. Ask the user to score it.");
    if (!owner.id) warnings.push("No owner suggested. The form asks for one.");
    return {
      status: "ok",
      draft: {
        kind: "raise_risk",
        module: "risks",
        fields,
        labels: { ...(owner.name ? { ownerId: owner.name } : {}), ...(bu.name ? { businessUnitId: bu.name } : {}) },
        changes: [
          { field: "title", label: "Title", before: null, after: args.title },
          { field: "type", label: "Type", before: null, after: args.type },
          { field: "score", label: "Score", before: null, after: scoreLabel(fields.likelihood, fields.consequence) },
          ...(owner.name ? [{ field: "ownerId", label: "Owner", before: null, after: owner.name }] : []),
          ...(bu.name ? [{ field: "businessUnitId", label: "Unit", before: null, after: bu.name }] : []),
          ...(args.area ? [{ field: "area", label: "Area", before: null, after: args.area }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function reportIncident(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeReportIncidentArgsSchema.parse(raw ?? {});
    if (!(await allows(authorizer, identity, "incidents", "create"))) {
      return { status: "forbidden", message: "You do not have permission to report incidents." };
    }
    const scope = await registers.scopeOf(identity, organizationId);
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const bu = await unit(organizationId, args.unitName, scope);
    if (isResult(bu)) return bu;
    if (!bu.id && !scopeAllowsRecord(scope, null)) {
      return { status: "invalid", message: "Say which of the user's units this incident happened in (unitName)." };
    }
    const occurred = args.occurredOn ? new Date(args.occurredOn) : null;
    if (occurred && occurred.getTime() > Date.now() + DAY) {
      return { status: "invalid", message: "occurredOn is in the future." };
    }
    const fields = {
      title: args.title,
      description: args.description,
      ...(args.incidentType ? { incidentType: args.incidentType } : {}),
      priority: args.priority ?? "P3",
      ...(occurred ? { occurredOn: args.occurredOn } : {}),
      ...(args.area ? { area: args.area } : {}),
      ...(bu.id ? { businessUnitId: bu.id } : {}),
      ...(owner.id ? { ownerId: owner.id } : {}),
    };
    const parsed = createIncidentBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    const riddor = riddorReason({ incidentType: args.incidentType, description: args.description });
    if (riddor) warnings.push(`Possible RIDDOR report: ${riddor} A competent person should confirm.`);
    if (fields.priority === "P1") warnings.push("P1 escalates the incident when saved.");
    return {
      status: "ok",
      draft: {
        kind: "report_incident",
        module: "incidents",
        fields,
        labels: { ...(owner.name ? { ownerId: owner.name } : {}), ...(bu.name ? { businessUnitId: bu.name } : {}) },
        changes: [
          { field: "title", label: "Title", before: null, after: args.title },
          ...(args.incidentType ? [{ field: "incidentType", label: "Type", before: null, after: args.incidentType }] : []),
          { field: "priority", label: "Priority", before: null, after: fields.priority },
          ...(occurred ? [{ field: "occurredOn", label: "Occurred", before: null, after: args.occurredOn!.slice(0, 10) }] : []),
          ...(args.area ? [{ field: "area", label: "Area", before: null, after: args.area }] : []),
          ...(bu.name ? [{ field: "businessUnitId", label: "Unit", before: null, after: bu.name }] : []),
          ...(owner.name ? [{ field: "ownerId", label: "Owner", before: null, after: owner.name }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  /** In-scope record + update permission, or why not. */
  async function editable(
    module: RegisterModule,
    identity: SecurityIdentity,
    organizationId: string,
    reference: string,
    action: "update" | "create" = "update"
  ): Promise<{ doc: Row } | DraftResult> {
    const found = await registers.findRecord(module, identity, organizationId, { reference });
    if ("status" in found) {
      return { status: found.status === "forbidden" ? "forbidden" : "not_found", message: String(found.payload.message ?? "Not found") };
    }
    if (!(await allows(authorizer, identity, module, action))) {
      return { status: "forbidden", message: `You do not have permission to change ${module}.` };
    }
    return { doc: found.doc };
  }

  async function updateRisk(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateRiskArgsSchema.parse(raw ?? {});
    const target = await editable("risks", identity, organizationId, args.reference);
    if (isResult(target)) return target;
    const doc = target.doc;
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const names = await nameMaps(organizationId, [doc.ownerId], []);
    const cur = (doc.currentScore as { likelihood?: number; consequence?: number } | undefined) ?? {};
    const fields: Row = {};
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = [];
    if (owner.id && owner.id !== doc.ownerId) {
      fields.ownerId = owner.id;
      changes.push({ field: "ownerId", label: "Owner", before: names.person(doc.ownerId), after: owner.name! });
    }
    if (args.likelihood || args.consequence) {
      const l = args.likelihood ?? cur.likelihood ?? 1;
      const c = args.consequence ?? cur.consequence ?? 1;
      if (l !== cur.likelihood || c !== cur.consequence) {
        fields.likelihood = l;
        fields.consequence = c;
        changes.push({
          field: "score",
          label: "Current score",
          before: cur.likelihood && cur.consequence ? scoreLabel(cur.likelihood, cur.consequence) : null,
          after: scoreLabel(l, c),
        });
      }
    }
    if (args.nextReviewDate) {
      fields.nextReviewDate = args.nextReviewDate;
      changes.push({ field: "nextReviewDate", label: "Next review", before: isoDay(doc.nextReviewDate), after: args.nextReviewDate.slice(0, 10) });
    }
    if (args.reviewIntervalMonths && args.reviewIntervalMonths !== doc.reviewIntervalMonths) {
      fields.reviewIntervalMonths = args.reviewIntervalMonths;
      changes.push({ field: "reviewIntervalMonths", label: "Review every", before: doc.reviewIntervalMonths ? `${doc.reviewIntervalMonths} months` : null, after: `${args.reviewIntervalMonths} months` });
    }
    if (args.area && args.area !== doc.area) {
      fields.area = args.area;
      changes.push({ field: "area", label: "Area", before: str(doc.area) || null, after: args.area });
    }
    if (args.mitigationText) {
      fields.mitigationText = args.mitigationText;
      changes.push({ field: "mitigationText", label: "Mitigation", before: str(doc.mitigationText) || null, after: args.mitigationText });
    }
    if (args.markMitigated) {
      if ((doc.mitigated as { status?: boolean } | undefined)?.status) warnings.push("Already mitigated.");
      else if (!args.mitigationText && !str(doc.mitigationText)) {
        return { status: "invalid", message: "Marking mitigated needs mitigationText describing the controls in place." };
      } else {
        fields.mitigated = true;
        changes.push({ field: "mitigated", label: "Status", before: "Not mitigated", after: "Mitigated" });
      }
    }
    if (args.acceptanceRationale) {
      fields.acceptanceRationale = args.acceptanceRationale;
      changes.push({ field: "acceptanceRationale", label: "Acceptance rationale", before: str(doc.acceptanceRationale) || null, after: args.acceptanceRationale });
    }
    if (args.decisionMaker) {
      fields.decisionMaker = args.decisionMaker;
      changes.push({ field: "decisionMaker", label: "Decision maker", before: str(doc.decisionMaker) || null, after: args.decisionMaker });
    }
    if (args.markAccepted) {
      if ((doc.accepted as { status?: boolean } | undefined)?.status) warnings.push("Already accepted.");
      else if (!args.acceptanceRationale && !str(doc.acceptanceRationale)) {
        return { status: "invalid", message: "Accepting a risk needs acceptanceRationale (why the residual risk is tolerable)." };
      } else {
        fields.accepted = true;
        changes.push({ field: "accepted", label: "Status", before: "Not accepted", after: "Accepted" });
        if (!args.decisionMaker && !str(doc.decisionMaker)) warnings.push("No decision maker named: auditors expect who accepted the risk.");
      }
    }
    if (!changes.length) return { status: "invalid", message: "Nothing would change. Propose at least one different value." };
    const parsed = updateRiskBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    return {
      status: "ok",
      draft: {
        kind: "update_risk",
        module: "risks",
        record: recordRef("risks", doc),
        fields,
        labels: owner.name ? { ownerId: owner.name } : {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function updateIncident(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateIncidentArgsSchema.parse(raw ?? {});
    const target = await editable("incidents", identity, organizationId, args.reference);
    if (isResult(target)) return target;
    const doc = target.doc;
    if ((doc.resolved as { status?: boolean } | undefined)?.status) {
      return { status: "blocked", message: `${str(doc.reference)} is resolved; resolved incidents cannot be changed.` };
    }
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const names = await nameMaps(organizationId, [doc.ownerId], []);
    const inv = (doc.investigation as Row | undefined) ?? {};
    const fields: Row = {};
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = [];
    const set = (field: string, label: string, before: unknown, after: string | undefined) => {
      if (after == null || after === str(before)) return;
      fields[field] = after;
      changes.push({ field, label, before: str(before) || null, after });
    };
    if (owner.id && owner.id !== doc.ownerId) {
      fields.ownerId = owner.id;
      changes.push({ field: "ownerId", label: "Owner", before: names.person(doc.ownerId), after: owner.name! });
    }
    set("priority", "Priority", doc.priority, args.priority);
    set("incidentType", "Type", doc.incidentType, args.incidentType);
    set("area", "Area", doc.area, args.area);
    set("investigationStatus", "Investigation", inv.status ?? "not_started", args.investigationStatus);
    set("rootCause", "Root cause", inv.rootCause, args.rootCause);
    set("lessonsLearned", "Lessons learned", inv.lessonsLearned, args.lessonsLearned);
    set("resolution", "Resolution", doc.resolution, args.resolution);
    if (args.markResolved) {
      if (!args.resolution && !str(doc.resolution)) {
        return { status: "invalid", message: "Resolving needs a resolution describing what was done." };
      }
      fields.resolved = true;
      changes.push({ field: "resolved", label: "Status", before: "Open", after: "Resolved" });
      if (!args.rootCause && !str(inv.rootCause) && ["Major injury", "Minor injury", "Dangerous occurrence", "Ill health", "Near miss"].includes(str(doc.incidentType))) {
        warnings.push("No root cause recorded: auditors expect one before a safety incident is closed (ISO 45001 10.2).");
      }
    }
    if (args.priority === "P1" && doc.priority !== "P1") warnings.push("P1 escalates the incident when saved.");
    if (!changes.length) return { status: "invalid", message: "Nothing would change. Propose at least one different value." };
    const parsed = updateIncidentBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    return {
      status: "ok",
      draft: {
        kind: "update_incident",
        module: "incidents",
        record: recordRef("incidents", doc),
        fields,
        labels: owner.name ? { ownerId: owner.name } : {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  const moduleOf = (reference: string): RegisterModule | null =>
    /^rk-/i.test(reference) ? "risks" : /^inc-/i.test(reference) ? "incidents" : null;

  async function escalate(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeEscalateArgsSchema.parse(raw ?? {});
    const module = moduleOf(args.reference);
    if (!module) return { status: "invalid", message: "Give a risk (RK-) or incident (INC-) reference." };
    // The escalate endpoints use the create permission.
    const target = await editable(module, identity, organizationId, args.reference, "create");
    if (isResult(target)) return target;
    const doc = target.doc;
    const flag = (k: string) => Boolean((doc[k] as { status?: boolean } | undefined)?.status);
    if (flag("escalated")) return { status: "blocked", message: `${str(doc.reference)} is already escalated.` };
    if (module === "risks" && flag("mitigated")) return { status: "blocked", message: `${str(doc.reference)} is mitigated and cannot be escalated.` };
    if (module === "incidents" && flag("resolved")) return { status: "blocked", message: `${str(doc.reference)} is resolved and cannot be escalated.` };
    return {
      status: "ok",
      draft: {
        kind: "escalate",
        module,
        record: recordRef(module, doc),
        fields: {},
        labels: {},
        changes: [{ field: "escalated", label: "Status", before: module === "risks" ? "Open" : "Open", after: "Escalated" }],
        reason: args.reason,
        warnings: [],
      },
    };
  }

  async function correctiveTasks(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeCorrectiveTasksArgsSchema.parse(raw ?? {});
    const module = moduleOf(args.reference);
    if (!module) return { status: "invalid", message: "Give a risk (RK-) or incident (INC-) reference." };
    const found = await registers.findRecord(module, identity, organizationId, { reference: args.reference });
    if ("status" in found) return { status: "not_found", message: String(found.payload.message ?? "Not found") };
    if (!(await allows(authorizer, identity, "tasks", "create"))) {
      return { status: "forbidden", message: "You do not have permission to create tasks." };
    }
    const doc = found.doc;
    const tasks: NonNullable<RegisterDraft["tasks"]> = [];
    for (const t of args.tasks) {
      const who = await person(organizationId, t.assigneeName, "assigneeName");
      if (isResult(who)) return who;
      const due = new Date(Date.now() + (t.dueInDays ?? 14) * DAY).toISOString().slice(0, 10);
      const parsed = createTaskBodySchema.safeParse({
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        dueDate: due,
        teamPriority: false,
        ...(who.id ? { assigneeIds: [who.id] } : {}),
        source: { moduleType: module, moduleId: str(doc._id) },
      });
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      tasks.push({
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        ...(who.id ? { assigneeId: who.id, assigneeName: who.name } : {}),
        dueDate: due,
      });
    }
    return {
      status: "ok",
      draft: {
        kind: "corrective_tasks",
        module,
        record: recordRef(module, doc),
        fields: { businessUnitId: str(doc.businessUnitId) || null },
        labels: {},
        changes: tasks.map((t, i) => ({ field: `task${i}`, label: "New task", before: null, after: t.name })),
        ...(args.reason ? { reason: args.reason } : {}),
        warnings: [],
        tasks,
      },
    };
  }

  return { raiseRisk, reportIncident, updateRisk, updateIncident, escalate, correctiveTasks };
}

export type RegisterProposals = ReturnType<typeof createRegisterProposals>;
