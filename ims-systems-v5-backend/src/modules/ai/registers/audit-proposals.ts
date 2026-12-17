/**
 * ALICE drafts for audits, findings and OFIs. Nothing here writes.
 *
 * Same contract as proposals.ts: each draft is checked the way the real save
 * would be (permission, the user's units, the module's own zod schema, lock
 * rules, names resolved to exactly one person or unit) and returned as a
 * proposal. The app opens its own form prefilled; the user saves it.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  createAuditBodySchema,
  createEmbeddedRiskBodySchema,
  createIdentificationBodySchema,
  createOfiBodySchema as createAuditOfiBodySchema,
  setFindingStatusBodySchema,
} from "../../audits/schemas";
import { AUDIT_INTERVALS, AUDIT_TYPES } from "../../audits/types";
import { getFunctionalUnitModel } from "../../functional-units/repositories/functional-unit.model";
import { isComplianceAccessType, type AccessType } from "../../functional-units/types";
import { createOfiBodySchema, updateOfiBodySchema, addActivityBodySchema } from "../../ofi/schemas";
import { riskScoreBand } from "../../risks/types";
import { clampedInt } from "../tools/schemas";
import { auditHref, ofiHref, type AliceAudits } from "./audit-service";
import { isResult, person, schemaIssues, unit, type DraftResult, type RegisterDraftChange } from "./proposals";
import { scopeAllowsRecord } from "./scope";
import { allows, nameMaps, resolveName } from "./service";

type Row = Record<string, unknown>;

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const isoDay = (v: unknown) => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null);
const normalise = (s: unknown) => str(s).trim().toLowerCase();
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
const reference = z.string().trim().min(2).max(40);
const score = clampedInt(1, 5).optional();

/** Occurrences the audit service creates per interval (buildScheduleDates). */
const OCCURRENCES: Record<(typeof AUDIT_INTERVALS)[number], number> = { Quarterly: 4, "Half yearly": 2, Yearly: 1 };

// ── Tool arguments ─────────────────────────────────────────────────────────

export const FINDING_DRAFT_KINDS = ["nc", "risk", "ofi"] as const;

export const proposeAddFindingArgsSchema = z.object({
  auditReference: reference,
  kind: ci(FINDING_DRAFT_KINDS),
  /** nc */
  nonConformity: opt(4000),
  rootCause: opt(4000),
  clause: opt(20),
  dueDate: dateText,
  /** risk and ofi */
  title: opt(200),
  /** risk */
  description: opt(4000),
  likelihood: score,
  consequence: score,
  /** ofi */
  opportunityForImprovement: opt(4000),
  reason: opt(600),
});

export const proposeSetFindingStatusArgsSchema = z.object({
  auditReference: reference,
  findingId: z.string().trim().min(1).max(80),
  status: ci(["open", "closed"] as const),
  closureNote: opt(2000),
  reason: opt(600),
});

export const proposeScheduleAuditArgsSchema = z.object({
  title: z.string().trim().min(3).max(200),
  focusArea: z.string().trim().min(3).max(400),
  type: ci(AUDIT_TYPES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  interval: ci(AUDIT_INTERVALS).optional(),
  unitName: z.string().trim().min(1).max(120),
  complianceBodyName: z.string().trim().min(1).max(120),
  auditorName: opt(120),
  time: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM").optional()
  ),
  reason: opt(600),
});

export const proposeRaiseOfiArgsSchema = z.object({
  title: z.string().trim().min(3).max(200),
  opportunityForImprovement: z.string().trim().min(3).max(4000),
  /** Required on save; ALICE asks when it is missing. */
  unitName: opt(120),
  ownerName: opt(120),
  cost: z.coerce.number().int().min(0).max(100_000_000).optional(),
  reason: opt(600),
});

export const proposeUpdateOfiArgsSchema = z.object({
  reference,
  ownerName: opt(120),
  cost: z.coerce.number().int().min(0).max(100_000_000).optional(),
  title: opt(200),
  opportunityForImprovement: opt(4000),
  progressNote: opt(2000),
  reason: opt(600),
});

export const proposeImplementOfiArgsSchema = z.object({
  reference,
  reason: opt(600),
});

// ── Helpers ────────────────────────────────────────────────────────────────

function recordRef(module: "audits" | "ofi", doc: Row) {
  const id = str(doc._id);
  return {
    id,
    reference: str(doc.reference),
    title: str(doc.title),
    updatedAt: (doc.updatedAt as Date | undefined)?.toISOString() ?? null,
    href: module === "audits" ? auditHref(doc) : ofiHref(id),
  };
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** A compliance body: a unit of a compliance kind. Names only; not scoped. */
async function complianceBody(organizationId: string, name: string): Promise<{ id: string; name: string } | DraftResult> {
  const r = await resolveName(organizationId, "unit", "complianceBodyName", name);
  if ("clarify" in r) return { status: "clarify", message: String(r.clarify.question), detail: r.clarify };
  if (!("ids" in r)) return { status: "zero_results", message: r.none };
  const id = r.ids[0]!;
  const doc = (await getFunctionalUnitModel().findOne({ _id: id, organizationId }, { name: 1, accessType: 1 }).lean()) as Row | null;
  if (!doc) return { status: "zero_results", message: `No functional unit matched "${name}".` };
  if (!isComplianceAccessType(doc.accessType as AccessType)) {
    return {
      status: "invalid",
      message: `"${str(doc.name)}" is a business unit, not a compliance body. Name the internal compliance team or the certification body.`,
    };
  }
  return { id, name: str(doc.name) };
}

async function unitKind(organizationId: string, id: string): Promise<"business" | "compliance" | null> {
  const doc = (await getFunctionalUnitModel().findOne({ _id: id, organizationId }, { accessType: 1 }).lean()) as Row | null;
  if (!doc) return null;
  return isComplianceAccessType(doc.accessType as AccessType) ? "compliance" : "business";
}

const isAuditSourced = (doc: Row) => normalise((doc.source as Row | undefined)?.moduleType).includes("audit");
const ofiState = (doc: Row) => str((doc.implemented as Row | undefined)?.status) || "Pending";

// ── Drafts ─────────────────────────────────────────────────────────────────

export function createAuditProposals(deps: { authorizer: Authorizer; audits: AliceAudits }) {
  const { authorizer, audits } = deps;

  /** In-scope record + the permission the module's endpoint checks (create). */
  async function editable(
    module: "audits" | "ofi",
    identity: SecurityIdentity,
    organizationId: string,
    ref: string
  ): Promise<{ doc: Row } | DraftResult> {
    const found = await audits.findRecord(module, identity, organizationId, { reference: ref });
    if ("status" in found) {
      return {
        status: found.status === "forbidden" ? "forbidden" : "not_found",
        message: String((found.payload as Row).message ?? "Not found"),
      };
    }
    // Audit and OFI updates are guarded by the create permission in their services.
    if (!(await allows(authorizer, identity, module, "create"))) {
      return { status: "forbidden", message: `You do not have permission to change ${module === "ofi" ? "OFIs" : "audits"}.` };
    }
    return { doc: found.doc };
  }

  async function addFinding(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeAddFindingArgsSchema.parse(raw ?? {});
    const target = await editable("audits", identity, organizationId, args.auditReference);
    if (isResult(target)) return target;
    const doc = target.doc;
    if ((doc.completed as Row | undefined)?.status) {
      return {
        status: "blocked",
        message:
          `${str(doc.reference)} is completed, so its findings are locked. ` +
          (args.kind === "nc"
            ? "Report it as an incident instead (propose_report_incident)."
            : args.kind === "risk"
              ? "Raise it on the risk register instead (propose_raise_risk)."
              : "Raise it as a standalone OFI instead (propose_raise_ofi)."),
      };
    }
    const warnings: string[] = [];
    const changes: RegisterDraftChange[] = [];
    let fields: Row;
    const existingTitles = (key: string, list: unknown) =>
      new Set(((list as Row[] | undefined) ?? []).map((f) => normalise(f[key])));

    if (args.kind === "nc") {
      if (!args.nonConformity) return { status: "invalid", message: "A non-conformity needs nonConformity (what was found, against what requirement)." };
      if (!args.rootCause) return { status: "invalid", message: "A non-conformity needs rootCause. Ask the user why it happened." };
      if (existingTitles("nonConformity", doc.identifications).has(normalise(args.nonConformity))) {
        return { status: "invalid", message: `${str(doc.reference)} already has this non-conformity.` };
      }
      fields = {
        nonConformity: args.nonConformity,
        rootCause: args.rootCause,
        ...(args.clause ? { clause: args.clause } : {}),
        ...(args.dueDate ? { dueDate: args.dueDate } : {}),
      };
      const parsed = createIdentificationBodySchema.safeParse(fields);
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      if (!args.dueDate) warnings.push("No due date: the finding cannot go overdue, and auditors expect a target date for the correction.");
      else if (args.dueDate < todayIso()) warnings.push(`Due date ${args.dueDate} is in the past: the finding will show as overdue straight away.`);
      if (!args.clause) warnings.push("No clause: linking the finding to a clause helps the trend view and certification readiness.");
      changes.push(
        { field: "nonConformity", label: "Non-conformity", before: null, after: args.nonConformity },
        { field: "rootCause", label: "Root cause", before: null, after: args.rootCause },
        ...(args.clause ? [{ field: "clause", label: "Clause", before: null, after: args.clause }] : []),
        ...(args.dueDate ? [{ field: "dueDate", label: "Due", before: null, after: args.dueDate }] : [])
      );
    } else if (args.kind === "risk") {
      if (!args.title || !args.description) return { status: "invalid", message: "A risk finding needs title and description." };
      if (existingTitles("title", doc.risks).has(normalise(args.title))) {
        return { status: "invalid", message: `${str(doc.reference)} already has a risk titled "${args.title}".` };
      }
      fields = { title: args.title, description: args.description, likelihood: args.likelihood ?? 1, consequence: args.consequence ?? 1 };
      const parsed = createEmbeddedRiskBodySchema.safeParse(fields);
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      if (!args.likelihood || !args.consequence) warnings.push("Not scored: likelihood and consequence left at 1. Ask the user to score it.");
      const l = fields.likelihood as number;
      const c = fields.consequence as number;
      changes.push(
        { field: "title", label: "Risk", before: null, after: args.title },
        { field: "score", label: "Score", before: null, after: `${l}×${c}=${l * c} (${riskScoreBand(l * c)})` }
      );
    } else {
      if (!args.title || !args.opportunityForImprovement) {
        return { status: "invalid", message: "An OFI finding needs title and opportunityForImprovement." };
      }
      if (existingTitles("title", doc.ofis).has(normalise(args.title))) {
        return { status: "invalid", message: `${str(doc.reference)} already has an OFI titled "${args.title}".` };
      }
      fields = { title: args.title, opportunityForImprovement: args.opportunityForImprovement };
      const parsed = createAuditOfiBodySchema.safeParse(fields);
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      changes.push({ field: "title", label: "OFI", before: null, after: args.title });
    }
    warnings.push(
      args.kind === "nc"
        ? "When the audit is completed this becomes an incident."
        : args.kind === "risk"
          ? "When the audit is completed this becomes a risk on the register."
          : "When the audit is completed this becomes an OFI; its title and text are then locked."
    );
    return {
      status: "ok",
      draft: {
        kind: "add_finding",
        module: "audits",
        record: recordRef("audits", doc),
        fields: { findingKind: args.kind, ...fields },
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function setFindingStatus(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeSetFindingStatusArgsSchema.parse(raw ?? {});
    const target = await editable("audits", identity, organizationId, args.auditReference);
    if (isResult(target)) return target;
    const doc = target.doc;
    const nc = ((doc.identifications as Row[] | undefined) ?? []).find((f) => str(f.id) === args.findingId);
    if (!nc) {
      return { status: "not_found", message: `${str(doc.reference)} has no non-conformity ${args.findingId}. Use get_audit for the finding ids.` };
    }
    const current = str(nc.status) === "closed" ? "closed" : "open";
    if (current === args.status) return { status: "invalid", message: `That non-conformity is already ${current}.` };
    const fields = { identificationId: args.findingId, status: args.status, ...(args.closureNote ? { closureNote: args.closureNote } : {}) };
    const parsed = setFindingStatusBodySchema.safeParse({ status: args.status, closureNote: args.closureNote ?? null });
    if (!parsed.success) {
      return { status: "invalid", message: "Closing needs closureNote: the corrective action taken or the evidence it is fixed." };
    }
    const warnings: string[] = [];
    if ((doc.completed as Row | undefined)?.status) {
      warnings.push(
        args.status === "closed"
          ? "This audit is completed, so the finding was also raised as an incident. Closing the finding does not resolve that incident."
          : "This audit is completed; reopening the finding does not reopen the linked incident."
      );
    }
    if (args.status === "open" && str(nc.closureNote)) warnings.push("The earlier closure note is kept for the record.");
    const text = str(nc.nonConformity);
    return {
      status: "ok",
      draft: {
        kind: "set_finding_status",
        module: "audits",
        record: recordRef("audits", doc),
        fields: { ...fields, nonConformity: text.slice(0, 200) },
        labels: {},
        changes: [
          { field: "status", label: "Non-conformity", before: current === "closed" ? "Closed" : "Open", after: args.status === "closed" ? "Closed" : "Reopened" },
          ...(args.closureNote ? [{ field: "closureNote", label: "Closure note", before: str(nc.closureNote) || null, after: args.closureNote }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function scheduleAudit(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeScheduleAuditArgsSchema.parse(raw ?? {});
    if (!(await allows(authorizer, identity, "audits", "create"))) {
      return { status: "forbidden", message: "You do not have permission to schedule audits." };
    }
    const scope = await audits.scopeOf(identity, organizationId);
    const bu = await unit(organizationId, args.unitName, scope);
    if (isResult(bu)) return bu;
    if (bu.id && (await unitKind(organizationId, bu.id)) === "compliance") {
      return { status: "invalid", message: `"${bu.name}" is a compliance body. unitName must be the business unit being audited.` };
    }
    const body = await complianceBody(organizationId, args.complianceBodyName);
    if (isResult(body)) return body;
    const auditor = await person(organizationId, args.auditorName, "auditorName");
    if (isResult(auditor)) return auditor;
    const interval = args.interval ?? "Yearly";
    const fields = {
      title: args.title,
      focusArea: args.focusArea,
      type: args.type,
      startDate: args.startDate,
      interval,
      businessUnitId: bu.id,
      complianceBodyId: body.id,
      ...(auditor.id ? { auditorId: auditor.id } : {}),
      ...(args.time ? { time: args.time } : {}),
    };
    // The auditor is required on save; the form asks for one if not given.
    const parsed = createAuditBodySchema.safeParse({ ...fields, auditorId: auditor.id ?? "pending" });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    const n = OCCURRENCES[interval];
    if (n > 1) warnings.push(`${interval} creates ${n} audits over the next year, one per occurrence.`);
    if (args.startDate < todayIso()) warnings.push(`Start date ${args.startDate} is in the past: the audit will show as overdue.`);
    if (!auditor.id) warnings.push("No auditor named. The form asks for one.");
    return {
      status: "ok",
      draft: {
        kind: "schedule_audit",
        module: "audits",
        fields,
        labels: {
          ...(bu.name ? { businessUnitId: bu.name } : {}),
          complianceBodyId: body.name,
          ...(auditor.name ? { auditorId: auditor.name } : {}),
        },
        changes: [
          { field: "title", label: "Title", before: null, after: args.title },
          { field: "type", label: "Type", before: null, after: args.type },
          { field: "startDate", label: "Starts", before: null, after: args.time ? `${args.startDate} ${args.time}` : args.startDate },
          { field: "interval", label: "Repeats", before: null, after: interval },
          ...(bu.name ? [{ field: "businessUnitId", label: "Unit", before: null, after: bu.name }] : []),
          { field: "complianceBodyId", label: "Compliance body", before: null, after: body.name },
          ...(auditor.name ? [{ field: "auditorId", label: "Auditor", before: null, after: auditor.name }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function raiseOfi(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeRaiseOfiArgsSchema.parse(raw ?? {});
    if (!(await allows(authorizer, identity, "ofi", "create"))) {
      return { status: "forbidden", message: "You do not have permission to raise OFIs." };
    }
    if (!args.unitName) {
      return {
        status: "clarify",
        message: "Which functional unit is this improvement for?",
        detail: { field: "unitName", question: "Which functional unit is this improvement for?" },
      };
    }
    const scope = await audits.scopeOf(identity, organizationId);
    const bu = await unit(organizationId, args.unitName, scope);
    if (isResult(bu)) return bu;
    if (!bu.id || !scopeAllowsRecord(scope, bu.id)) {
      return { status: "forbidden", message: `You cannot file OFIs in "${args.unitName}".` };
    }
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const fields = {
      title: args.title,
      opportunityForImprovement: args.opportunityForImprovement,
      businessUnitId: bu.id,
      ...(owner.id ? { ownerId: owner.id } : {}),
      ...(args.cost != null ? { cost: args.cost } : {}),
    };
    const parsed = createOfiBodySchema.safeParse({ ...fields, ownerId: owner.id ?? "pending" });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    if (!owner.id) warnings.push("No owner suggested. The form asks for one.");
    return {
      status: "ok",
      draft: {
        kind: "raise_ofi",
        module: "ofi",
        fields,
        labels: { businessUnitId: bu.name ?? args.unitName, ...(owner.name ? { ownerId: owner.name } : {}) },
        changes: [
          { field: "title", label: "Title", before: null, after: args.title },
          { field: "businessUnitId", label: "Unit", before: null, after: bu.name ?? args.unitName },
          ...(owner.name ? [{ field: "ownerId", label: "Owner", before: null, after: owner.name }] : []),
          ...(args.cost != null ? [{ field: "cost", label: "Cost", before: null, after: String(args.cost) }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function updateOfi(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeUpdateOfiArgsSchema.parse(raw ?? {});
    const target = await editable("ofi", identity, organizationId, args.reference);
    if (isResult(target)) return target;
    const doc = target.doc;
    const state = ofiState(doc);
    if (state === "Implemented") return { status: "blocked", message: `${str(doc.reference)} is implemented; implemented OFIs cannot be changed.` };
    const locked = isAuditSourced(doc);
    const changesText = (next: string | undefined, cur: unknown) => next != null && next.trim() !== str(cur).trim();
    if (locked && (changesText(args.title, doc.title) || changesText(args.opportunityForImprovement, doc.opportunityForImprovement))) {
      return {
        status: "blocked",
        message: `${str(doc.reference)} came from an audit, so its title and text are locked. Owner, cost and progress notes can still change.`,
      };
    }
    const owner = await person(organizationId, args.ownerName, "ownerName");
    if (isResult(owner)) return owner;
    const names = await nameMaps(organizationId, [doc.ownerId], []);
    const fields: Row = {};
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = [];
    if (owner.id && owner.id !== str(doc.ownerId)) {
      fields.ownerId = owner.id;
      changes.push({ field: "ownerId", label: "Owner", before: names.person(doc.ownerId), after: owner.name! });
    }
    if (args.cost != null && args.cost !== doc.cost) {
      fields.cost = args.cost;
      changes.push({ field: "cost", label: "Cost", before: typeof doc.cost === "number" ? String(doc.cost) : null, after: String(args.cost) });
    }
    if (changesText(args.title, doc.title)) {
      fields.title = args.title;
      changes.push({ field: "title", label: "Title", before: str(doc.title), after: args.title! });
    }
    if (changesText(args.opportunityForImprovement, doc.opportunityForImprovement)) {
      fields.opportunityForImprovement = args.opportunityForImprovement;
      changes.push({ field: "opportunityForImprovement", label: "Opportunity", before: str(doc.opportunityForImprovement), after: args.opportunityForImprovement! });
    }
    const formFields = { ...fields };
    if (Object.keys(formFields).length) {
      const parsed = updateOfiBodySchema.safeParse(formFields);
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    }
    if (args.progressNote) {
      const parsed = addActivityBodySchema.safeParse({ message: args.progressNote });
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      fields.progressNote = args.progressNote;
      changes.push({ field: "progressNote", label: "Progress note", before: null, after: args.progressNote });
      if (state === "Pending") {
        changes.push({ field: "status", label: "Status", before: "Pending", after: "In Progress" });
        warnings.push("The first progress note moves this OFI from Pending to In Progress.");
      }
    }
    if (!changes.length) return { status: "invalid", message: "Nothing would change. Propose at least one different value." };
    return {
      status: "ok",
      draft: {
        kind: "update_ofi",
        module: "ofi",
        record: recordRef("ofi", doc),
        fields,
        labels: owner.name ? { ownerId: owner.name } : {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  async function implementOfi(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeImplementOfiArgsSchema.parse(raw ?? {});
    const target = await editable("ofi", identity, organizationId, args.reference);
    if (isResult(target)) return target;
    const doc = target.doc;
    const state = ofiState(doc);
    if (state === "Implemented") return { status: "blocked", message: `${str(doc.reference)} is already implemented.` };
    const notes = ((doc.activity as Row[] | undefined) ?? []).filter((a) => str(a.type) !== "created");
    const warnings = ["Implemented OFIs are locked: no more edits or notes."];
    if (!notes.length) warnings.push("No progress note recorded: auditors expect evidence of what was done. Consider adding one first.");
    const last = notes.map((a) => a.at).filter((d): d is Date => d instanceof Date).sort((a, b) => b.getTime() - a.getTime())[0];
    if (last && Date.now() - last.getTime() > 90 * DAY) warnings.push(`Last progress note was on ${isoDay(last)}.`);
    return {
      status: "ok",
      draft: {
        kind: "implement_ofi",
        module: "ofi",
        record: recordRef("ofi", doc),
        fields: {},
        labels: {},
        changes: [{ field: "status", label: "Status", before: state, after: "Implemented" }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  return { addFinding, setFindingStatus, scheduleAudit, raiseOfi, updateOfi, implementOfi };
}

export type AuditProposals = ReturnType<typeof createAuditProposals>;
