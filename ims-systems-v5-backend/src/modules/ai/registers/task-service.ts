/**
 * ALICE's read-only layer over tasks (modules/tasks).
 *
 * - Boundaries: the organisation, `deletedAt: null`, the `tasks` read
 *   permission and the tasks module's own rule (tasks/lib/visibility.ts): a
 *   task manager (Super Admin) sees every task; anyone else only the tasks
 *   they created or are assigned to. The module service is never called.
 * - Records are read whole (capped) and matched in memory.
 * - The app's rules: a task is overdue when it is not Complete and its due
 *   date is before today (UTC), as the tasks page's "Overdue" filter. The
 *   status words are the page's: Pending, In progress, Complete; each
 *   assignee's acceptance is Pending, Accepted or Declined.
 * - The record a task came from is named only when the user may read that
 *   module (and, for unit-scoped modules, that unit); otherwise only its kind.
 * - Every user-typed field (task names, descriptions, file names, activity
 *   messages) is untrusted: fenced or withheld.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import { startOfUtcDay } from "../../../shared/schedule/schedule-state";
import { getAuditModel } from "../../audits/repositories/audit.model";
import { getCustomerModel } from "../../customers/repositories/customer.model";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { getInventoryAssetModel } from "../../inventory/repositories/inventory-asset.model";
import { getInventoryStockModel } from "../../inventory/repositories/inventory-stock.model";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getRiskModel } from "../../risks/repositories/risk.model";
import { getAslSupplierModel } from "../../supplier/repositories/asl-supplier.model";
import { resolveTaskAccess, withTaskVisibility, type TaskAccess } from "../../tasks/lib/visibility";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { detectDocumentInjection } from "../knowledge/injection";
import type { AiContextCard } from "../types/chat";
import { auditHref, ofiHref } from "./audit-service";
import { assetHref, STOCK_HREF } from "./inventory-service";
import { reviewHref } from "./review-service";
import { resolveRegisterScope, withPrivacyScope, withScope, type RegisterScope } from "./scope";
import {
  allows,
  appliedFilters,
  incidentHref,
  nameMaps,
  recordText,
  REGISTER_TEXT_NOTE,
  resolveName,
  riskHref,
  type AliceRegisters,
  type Names,
  type RegisterResult,
} from "./service";
import { supplierHref } from "./supplier-service";
import {
  analyticsTasksArgsSchema,
  getTaskArgsSchema,
  queryTasksArgsSchema,
  TASK_SOURCE_MODULES,
  type QueryTasksArgs,
  type TaskSourceModule,
} from "./task-schemas";
import { isObjectId, normalise, wordsMatch } from "./training-compile";

/** Read cap per question; answers say so when it is hit. */
export const TASK_CAP = 2_000;
/** Most rows (and cards) one view lists. */
const VIEW_ROWS = 40;
const ACTIVITY_ROWS = 8;
const DEFAULT_STALE_DAYS = 30;
const DAY = 86_400_000;

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const iso = (d: Date | null | undefined) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const PRIORITY_RANK: Record<string, number> = { High: 0, Medium: 1, Low: 2 };

export const TASKS_PAGE_HREF = "/tasks";
export function taskHref(id: string): string {
  return `${TASKS_PAGE_HREF}?task=${encodeURIComponent(id)}`;
}

export const TASK_SCOPE_NOTE =
  "A task in iMS holds a name, description, due date, priority (High, Medium, Low), status (Pending, In progress, " +
  "Complete), assignees each with an acceptance (Pending, Accepted, Declined), optionally a team (a business unit) and " +
  "the record it was raised from, files and an activity log. Overdue = not Complete and due before today. Report only " +
  "what is held; never invent assignees, dates or progress.";

export const TASK_TEXT_NOTE =
  REGISTER_TEXT_NOTE +
  " Cite tasks by TSK- reference and name, and link them. Counts and overdue states are computed by the system with " +
  "the tasks page's rules: use them as given; never recount, and never give a percentage or score. ids are internal; " +
  "never show them.";

const PERSONAL_NOTE =
  "Only tasks this user created or is assigned to are included: the tasks page shows everyone else's tasks only to " +
  "people who manage tasks (Super Admin). Say so if they ask about the whole organisation or someone else's work.";

// ── Untrusted text ─────────────────────────────────────────────────────────

/** Short labels people cite (task names): plain, clipped, fenced if they carry instructions. */
function shortText(field: string, value: unknown, max = 200): string | null {
  const t = str(value).trim();
  if (!t) return null;
  if (detectDocumentInjection(t)) return recordText(field, t, max);
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** Plain text for card titles (the UI shows them; never instructions). */
function plain(value: unknown, max = 120): string {
  const t = str(value).trim().replace(/\s+/g, " ");
  if (detectDocumentInjection(t)) return "(text withheld: it contains instructions)";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

// ── Loading ────────────────────────────────────────────────────────────────

export type TaskLean = {
  id: string;
  reference: string;
  name: string;
  description: string;
  dueDate: Date | null;
  priority: string;
  status: string;
  teamPriority: boolean;
  businessUnitId: string | null;
  assignees: Array<{ userId: string; acceptance: string }>;
  createdBy: string;
  createdOn: Date | null;
  completedBy: string | null;
  completedOn: Date | null;
  source: { moduleType: string; moduleId: string } | null;
  attachments: Array<{ fileName: string; uploadedAt: Date | null; uploadedBy: string }>;
  activity: Array<{ type: string; message: string; actorId: string | null; at: Date | null }>;
  updatedOn: Date | null;
  nextNudgeAt: Date | null;
};

function toLean(d: Row): TaskLean {
  const date = (v: unknown) => (v instanceof Date ? v : null);
  const source = d.source as { moduleType?: unknown; moduleId?: unknown } | undefined;
  return {
    id: str(d._id),
    reference: str(d.reference),
    name: str(d.name),
    description: str(d.description),
    dueDate: date(d.dueDate),
    priority: str(d.priority) || "Medium",
    status: str(d.status) || "Pending",
    teamPriority: Boolean(d.teamPriority),
    businessUnitId: str(d.businessUnitId) || null,
    assignees: ((d.assignees as Row[] | undefined) ?? []).map((a) => ({ userId: str(a.userId), acceptance: str(a.acceptance) || "Pending" })),
    createdBy: str(d.createdBy),
    createdOn: date(d.createdOn),
    completedBy: str(d.completedBy) || null,
    completedOn: date(d.completedOn),
    source: source?.moduleType && source.moduleId ? { moduleType: str(source.moduleType), moduleId: str(source.moduleId) } : null,
    attachments: ((d.attachments as Row[] | undefined) ?? []).map((a) => ({
      fileName: str(a.fileName),
      uploadedAt: date(a.uploadedAt),
      uploadedBy: str(a.uploadedBy),
    })),
    activity: ((d.activity as Row[] | undefined) ?? []).map((a) => ({
      type: str(a.type),
      message: str(a.message),
      actorId: str(a.actorId) || null,
      at: date(a.at),
    })),
    updatedOn: date(d.updatedOn),
    nextNudgeAt: date(d.nextNudgeAt),
  };
}

/** The tasks this user may see: organisation, not deleted, the tasks module's rule. */
export async function loadTasksReadOnly(organizationId: string, access: TaskAccess): Promise<{ tasks: TaskLean[]; capped: boolean }> {
  const docs = (await getTaskModel()
    .find(withTaskVisibility({ organizationId, deletedAt: null }, access))
    .sort({ dueDate: 1, _id: 1 })
    .limit(TASK_CAP + 1)
    .lean()) as unknown as Row[];
  return { tasks: docs.slice(0, TASK_CAP).map(toLean), capped: docs.length > TASK_CAP };
}

// ── The app's rules ────────────────────────────────────────────────────────

export const isOpen = (t: TaskLean) => t.status !== "Complete";
export function isOverdue(t: TaskLean, now: Date): boolean {
  return isOpen(t) && t.dueDate !== null && t.dueDate < startOfUtcDay(now);
}
export function lastActivityOf(t: TaskLean): Date | null {
  const times = [t.createdOn, t.updatedOn, ...t.activity.map((a) => a.at)].filter((d): d is Date => d instanceof Date);
  return times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;
}
const daysBetween = (from: Date, to: Date) => Math.floor((startOfUtcDay(to).getTime() - startOfUtcDay(from).getTime()) / DAY);

/** People's word for a stored source.moduleType. */
const SOURCE_LABELS: Record<string, string> = {
  risks: "risk",
  incidents: "incident",
  audits: "audit",
  cips: "OFI",
  ofi: "OFI",
  suppliers: "supplier",
  customers: "customer",
  inventory: "inventory record",
  managementreviews: "management review",
  controlstatuses: "compliance control",
  documenttrees: "document",
  tender: "tender record",
};
const sourceLabel = (moduleType: string) => SOURCE_LABELS[moduleType] ?? "record";
const moduleOfType = (moduleType: string): TaskSourceModule | null =>
  (Object.entries(TASK_SOURCE_MODULES).find(([, types]) => (types as readonly string[]).includes(moduleType))?.[0] as TaskSourceModule) ?? null;

export type SourceInfo = { kind: string; reference: string | null; title: string | null; href: string | null };

type Lookup = {
  /** The permission that module checks for read. */
  resource: string;
  /** Records by filter, inside the user's scope for that module. */
  find: (filter: Row) => Promise<Row[]>;
  /** Fields that hold the reference people cite. */
  refFields: string[];
  info: (d: Row) => Omit<SourceInfo, "kind">;
};

/** How each source module is read, scoped as that module scopes it. */
function sourceLookups(organizationId: string, scope: RegisterScope): Record<string, Lookup> {
  const model = <M>(m: M) => m as unknown as { find: (f: Row, p: Row) => { limit: (n: number) => { lean: () => Promise<Row[]> } } };
  const live = (filter: Row) => ({ organizationId, deletedAt: null, ...filter });
  const read = <M>(m: () => M, fields: Row, wrap: (f: Row) => Row = (f) => f) => (filter: Row) =>
    model(m()).find(wrap(live(filter)), fields).limit(200).lean();
  const unit = (f: Row) => withScope(f, scope);
  return {
    risks: {
      resource: "risks",
      find: read(getRiskModel, { reference: 1, title: 1 }, unit),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference), title: plain(d.title, 80), href: riskHref(str(d._id)) }),
    },
    incidents: {
      resource: "incidents",
      find: read(getIncidentModel, { reference: 1, title: 1 }, unit),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference), title: plain(d.title, 80), href: incidentHref(str(d._id)) }),
    },
    audits: {
      resource: "audits",
      find: read(getAuditModel, { reference: 1, title: 1, type: 1 }, unit),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference), title: plain(d.title, 80), href: auditHref(d) }),
    },
    cips: {
      resource: "ofi",
      find: read(getOfiModel, { reference: 1, title: 1 }, unit),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference), title: plain(d.title, 80), href: ofiHref(str(d._id)) }),
    },
    managementreviews: {
      resource: "management-reviews",
      find: read(getManagementReviewModel, { reference: 1, title: 1 }, (f) => withPrivacyScope(f, scope, "reviews")),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference), title: plain(d.title, 80), href: reviewHref(str(d._id)) }),
    },
    suppliers: {
      resource: "suppliers",
      find: read(getAslSupplierModel, { reference: 1, name: 1 }),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference) || null, title: plain(d.name, 80), href: supplierHref(str(d._id)) }),
    },
    customers: {
      resource: "customers",
      find: read(getCustomerModel, { reference: 1, name: 1 }),
      refFields: ["reference"],
      info: (d) => ({ reference: str(d.reference) || null, title: plain(d.name, 80), href: `/customers?customer=${encodeURIComponent(str(d._id))}` }),
    },
    inventory: {
      resource: "inventory",
      find: async (filter) => [
        ...(await read(getInventoryAssetModel, { tag: 1, name: 1 })(filter)),
        ...(await read(getInventoryStockModel, { code: 1, name: 1 })(filter)),
      ],
      refFields: ["tag", "code"],
      info: (d) =>
        d.tag
          ? { reference: str(d.tag), title: plain(d.name, 80), href: assetHref(str(d._id)) }
          : { reference: str(d.code), title: plain(d.name, 80), href: STOCK_HREF },
    },
  };
}

/**
 * Name the records tasks came from, only where the user may see them: the
 * module's read permission and, for risks, incidents, audits, OFIs and
 * reviews, their unit or privacy scope. Otherwise only the kind is given.
 */
async function sourceInfo(
  authorizer: Authorizer,
  identity: SecurityIdentity,
  organizationId: string,
  scope: RegisterScope,
  tasks: TaskLean[]
): Promise<Map<string, SourceInfo>> {
  const byType = new Map<string, string[]>();
  for (const t of tasks) {
    if (!t.source || !isObjectId(t.source.moduleId)) continue;
    byType.set(t.source.moduleType, [...(byType.get(t.source.moduleType) ?? []), t.source.moduleId]);
  }
  const out = new Map<string, SourceInfo>();
  const key = (type: string, id: string) => `${type}:${id}`;
  const lookups = sourceLookups(organizationId, scope);
  for (const [type, ids] of byType) {
    const lookup = lookups[type === "ofi" ? "cips" : type];
    if (!lookup || !(await allows(authorizer, identity, lookup.resource))) continue;
    const docs = await lookup.find({ _id: { $in: [...new Set(ids)] } }).catch(() => [] as Row[]);
    for (const d of docs) out.set(key(type, str(d._id)), { kind: sourceLabel(type), ...lookup.info(d) });
  }
  // Every task with a source gets an entry: named, or only its kind.
  for (const t of tasks) {
    if (!t.source) continue;
    const k = key(t.source.moduleType, t.source.moduleId);
    if (!out.has(k)) out.set(k, { kind: sourceLabel(t.source.moduleType), reference: null, title: null, href: null });
  }
  return out;
}

export type FoundSource = SourceInfo & { moduleType: string; moduleId: string };

/**
 * The record a new task is raised from, by the reference people cite (RK-014,
 * INC-003, AUD-001, OFI-001, MR-…, an asset tag or stock code, a supplier's
 * reference), among the records this user can see. Several matches get a
 * question.
 */
export async function findSourceRecord(
  authorizer: Authorizer,
  identity: SecurityIdentity,
  organizationId: string,
  scope: RegisterScope,
  reference: string
): Promise<{ found: FoundSource } | { clarify: string[] } | null> {
  const ref = reference.trim();
  if (!ref) return null;
  const exact = { $regex: `^${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" };
  const hits: FoundSource[] = [];
  for (const [type, lookup] of Object.entries(sourceLookups(organizationId, scope))) {
    if (!(await allows(authorizer, identity, lookup.resource))) continue;
    const docs = await lookup.find({ $or: lookup.refFields.map((f) => ({ [f]: exact })) }).catch(() => [] as Row[]);
    for (const d of docs) hits.push({ kind: sourceLabel(type), moduleType: type, moduleId: str(d._id), ...lookup.info(d) });
  }
  if (hits.length === 1) return { found: hits[0]! };
  if (hits.length > 1) return { clarify: hits.slice(0, 8).map((h) => `${h.kind} ${h.reference}${h.title ? ` ${h.title}` : ""}`) };
  return null;
}

const sourceOf = (t: TaskLean, sources: Map<string, SourceInfo>) =>
  t.source ? (sources.get(`${t.source.moduleType}:${t.source.moduleId}`) ?? null) : null;

// ── Cards and rows ─────────────────────────────────────────────────────────

export function taskCard(t: TaskLean, now: Date): AiContextCard {
  const overdue = isOverdue(t, now);
  return {
    module: "tasks",
    id: t.id,
    reference: t.reference || null,
    title: plain(t.name || t.reference || "Task"),
    status: overdue ? "Overdue" : t.status,
    summary: [t.reference, t.dueDate ? `due ${iso(t.dueDate)}` : null, t.priority, t.status].filter(Boolean).join(" · "),
    href: taskHref(t.id),
  };
}

function sourceRow(info: SourceInfo | null) {
  if (!info) return {};
  if (!info.reference && !info.title) {
    return { raisedFrom: { kind: info.kind, note: "The linked record is not shown: this user cannot see it, or it was removed." } };
  }
  return { raisedFrom: { kind: info.kind, reference: info.reference, title: info.title, href: info.href } };
}

function taskRow(t: TaskLean, names: Names, sources: Map<string, SourceInfo>, now: Date) {
  const overdue = isOverdue(t, now);
  return {
    reference: t.reference,
    task: shortText("task", t.name),
    status: t.status,
    ...(overdue ? { overdue: true, daysOverdue: daysBetween(t.dueDate!, now) } : {}),
    priority: t.priority,
    dueDate: iso(t.dueDate),
    ...(t.teamPriority ? { team: names.unit(t.businessUnitId) } : {}),
    assignees: t.assignees.map((a) => ({ name: names.person(a.userId) ?? "Unknown person", acceptance: a.acceptance })),
    createdBy: names.person(t.createdBy),
    ...(t.status === "Complete" ? { completedOn: iso(t.completedOn) } : {}),
    ...sourceRow(sourceOf(t, sources)),
    href: taskHref(t.id),
  };
}

const peopleOf = (tasks: TaskLean[]) => tasks.flatMap((t) => [t.createdBy, t.completedBy, ...t.assignees.map((a) => a.userId)]);
const unitsOf = (tasks: TaskLean[]) => tasks.map((t) => t.businessUnitId);

// ── Matching ───────────────────────────────────────────────────────────────

/** A task by id, reference, or name words; several by name get a question. */
export function resolveTask(tasks: TaskLean[], key: string, id?: string): { task: TaskLean } | { clarify: string[] } | null {
  if (id && isObjectId(id)) {
    const t = tasks.find((x) => x.id === id);
    if (t) return { task: t };
  }
  if (!key) return null;
  const k = key.trim().toUpperCase();
  const byRef = tasks.filter((t) => t.reference.toUpperCase() === k);
  if (byRef.length === 1) return { task: byRef[0]! };
  const exact = tasks.filter((t) => normalise(t.name) === normalise(key));
  const byName = exact.length ? exact : tasks.filter((t) => wordsMatch(t.name, key));
  if (byName.length === 1) return { task: byName[0]! };
  if (byName.length > 1) return { clarify: byName.slice(0, 8).map((t) => `${t.reference} ${plain(t.name, 80)} (due ${iso(t.dueDate) ?? "no date"})`) };
  return null;
}

function sortTasks(tasks: TaskLean[], sort: QueryTasksArgs["sort"]): TaskLean[] {
  const due = (t: TaskLean) => t.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const out = [...tasks];
  switch (sort) {
    case "due_desc":
      return out.sort((a, b) => due(b) - due(a));
    case "priority":
      return out.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3) || due(a) - due(b));
    case "newest":
      return out.sort((a, b) => (b.createdOn?.getTime() ?? 0) - (a.createdOn?.getTime() ?? 0));
    case "recently_updated":
      return out.sort((a, b) => (lastActivityOf(b)?.getTime() ?? 0) - (lastActivityOf(a)?.getTime() ?? 0));
    default:
      return out.sort((a, b) => due(a) - due(b));
  }
}

// ── The layer ──────────────────────────────────────────────────────────────

export type AliceTasks = ReturnType<typeof createAliceTasks>;

export function createAliceTasks(deps: { registers: AliceRegisters }) {
  const { registers } = deps;
  const authorizer: Authorizer = registers.authorizer;
  const now = (): Date => registers.now?.() ?? new Date();
  const scopeFor = (identity: SecurityIdentity, organizationId: string) =>
    resolveRegisterScope(registers.recordScope, identity, organizationId);

  const forbidden = (): RegisterResult => ({
    status: "forbidden",
    payload: { status: "forbidden", message: "You do not have access to tasks. Do not guess at them." },
    cards: [],
  });
  const clarify = (payload: Row): RegisterResult => ({ status: "clarify", payload: { status: "clarify", ...payload }, cards: [] });
  const more = (total: number, shown: number) =>
    total > shown ? { more: `${total - shown} more match; say so, do not list them as all.` } : {};
  const visibility = (access: TaskAccess) => (access.manage ? {} : { visibility: PERSONAL_NOTE });
  const cappedNote = (capped: boolean) =>
    capped ? { capped: `Only the first ${TASK_CAP} tasks were read; say the answer may be incomplete.` } : {};
  const emptyNote = (total: number) =>
    total ? {} : { emptyNote: "This user has no tasks (none they created or are assigned to, unless they manage tasks)." };

  async function load(identity: SecurityIdentity, organizationId: string) {
    const access = await resolveTaskAccess(authorizer, identity);
    if (!access.read) return null;
    const L = await loadTasksReadOnly(organizationId, access);
    return { access, ...L };
  }

  async function rowsFor(identity: SecurityIdentity, organizationId: string, tasks: TaskLean[], at: Date) {
    const [names, sources] = await Promise.all([
      nameMaps(organizationId, peopleOf(tasks), unitsOf(tasks)),
      sourceInfo(authorizer, identity, organizationId, await scopeFor(identity, organizationId), tasks),
    ]);
    return { names, sources, rows: tasks.map((t) => taskRow(t, names, sources, at)) };
  }

  // ── query_tasks ──────────────────────────────────────────────────────────

  async function queryTasks(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: QueryTasksArgs = queryTasksArgsSchema.parse(raw ?? {});
    const L = await load(identity, organizationId);
    if (!L) return forbidden();
    let assigneeIds: string[] | null = null;
    let creatorIds: string[] | null = null;
    let unitIds: string[] | null = null;
    if (args.unitName) {
      const r = await resolveName(organizationId, "unit", "unitName", args.unitName);
      if ("clarify" in r) return clarify(r.clarify);
      if ("none" in r) return { status: "zero_results", payload: { status: "zero_results", message: r.none }, cards: [] };
      unitIds = r.ids;
    }
    for (const [label, value] of [
      ["assigneeName", args.assigneeName],
      ["createdByName", args.createdByName],
    ] as const) {
      if (!value) continue;
      const r = await resolveName(organizationId, "person", label, value);
      if ("clarify" in r) return clarify(r.clarify);
      if ("none" in r) return { status: "zero_results", payload: { status: "zero_results", message: r.none }, cards: [] };
      if (label === "assigneeName") assigneeIds = r.ids;
      else creatorIds = r.ids;
    }
    const at = now();
    const me = identity.subjectId;
    const todayStart = startOfUtcDay(at);
    const windowEnd = args.dueWithinDays ? new Date(todayStart.getTime() + (args.dueWithinDays + 1) * DAY) : null;
    const wantTypes = args.sourceModule ? (TASK_SOURCE_MODULES[args.sourceModule] as readonly string[]) : null;
    const sources = args.sourceReference
      ? await sourceInfo(authorizer, identity, organizationId, await scopeFor(identity, organizationId), L.tasks.filter((t) => t.source))
      : null;
    const wantRef = args.sourceReference?.trim().toUpperCase();
    const matches = L.tasks.filter((t) => {
      if (args.text && !wordsMatch(`${t.name} ${t.description} ${t.reference}`, args.text) && !t.reference.toUpperCase().includes(args.text.toUpperCase())) return false;
      if (args.state === "open" && !isOpen(t)) return false;
      if (args.state === "pending" && t.status !== "Pending") return false;
      if (args.state === "in_progress" && t.status !== "In progress") return false;
      if (args.state === "complete" && t.status !== "Complete") return false;
      if (args.state === "overdue" && !isOverdue(t, at)) return false;
      if (args.priority && t.priority !== args.priority) return false;
      const mine = t.assignees.find((a) => a.userId === me);
      if (args.mine === "mine" && t.createdBy !== me && !mine) return false;
      if (args.mine === "created_by_me" && t.createdBy !== me) return false;
      if (args.mine === "assigned_to_me" && !mine) return false;
      if (args.mine === "awaiting_my_acceptance" && !(mine?.acceptance === "Pending" && isOpen(t))) return false;
      if (assigneeIds && !t.assignees.some((a) => assigneeIds!.includes(a.userId))) return false;
      if (creatorIds && !creatorIds.includes(t.createdBy)) return false;
      if (unitIds && !(t.teamPriority && t.businessUnitId && unitIds.includes(t.businessUnitId))) return false;
      if (args.declined !== undefined && t.assignees.some((a) => a.acceptance === "Declined") !== args.declined) return false;
      if (args.awaitingAcceptance !== undefined && (isOpen(t) && t.assignees.some((a) => a.acceptance === "Pending")) !== args.awaitingAcceptance) return false;
      if (windowEnd && !(isOpen(t) && t.dueDate && t.dueDate >= todayStart && t.dueDate < windowEnd)) return false;
      const due = iso(t.dueDate) ?? "";
      if (args.dueAfter && due < args.dueAfter) return false;
      if (args.dueBefore && due > args.dueBefore) return false;
      if (args.team === "team" && !t.teamPriority) return false;
      if (args.team === "individual" && t.teamPriority) return false;
      if (wantTypes && !(t.source && wantTypes.includes(t.source.moduleType))) return false;
      if (wantRef) {
        const info = sources && sourceOf(t, sources);
        if (!info?.reference || info.reference.toUpperCase() !== wantRef) return false;
      }
      return true;
    });
    const shown = sortTasks(matches, args.sort).slice(0, args.limit);
    const { rows } = await rowsFor(identity, organizationId, shown, at);
    const total = matches.length;
    const status = total ? "ok" : "zero_results";
    return {
      status,
      payload: {
        status,
        module: "tasks",
        total,
        visibleTotal: L.tasks.length,
        overdueInMatches: matches.filter((t) => isOverdue(t, at)).length,
        filters: appliedFilters(args),
        shown: shown.length,
        ...more(total, shown.length),
        tasks: rows,
        scopeNote: TASK_SCOPE_NOTE,
        ...visibility(L.access),
        ...cappedNote(L.capped),
        ...emptyNote(L.tasks.length),
        ...(wantRef && !total
          ? { sourceNote: `No task this user can see was raised from ${shortText("ref", args.sourceReference)}, or that record is not visible to them.` }
          : {}),
        note: TASK_TEXT_NOTE,
      },
      cards: shown.map((t) => taskCard(t, at)),
    };
  }

  // ── get_task ─────────────────────────────────────────────────────────────

  async function getTask(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = getTaskArgsSchema.parse(raw ?? {});
    const L = await load(identity, organizationId);
    if (!L) return forbidden();
    const found = resolveTask(L.tasks, args.task ?? "", args.id);
    if (found && "clarify" in found) return clarify({ message: "Several tasks match. Ask which one.", options: found.clarify });
    if (!found) {
      return {
        status: "not_found",
        payload: {
          status: "not_found",
          module: "tasks",
          asked: shortText("asked", args.task ?? args.id ?? ""),
          message: L.access.manage
            ? "No task matches this. Say exactly that; do not guess."
            : "No task this user can see matches this (they see tasks they created or are assigned to). Say exactly that; do not guess.",
          visibleTotal: L.tasks.length,
        },
        cards: [],
      };
    }
    const t = found.task;
    const at = now();
    const activityPeople = t.activity.map((a) => a.actorId);
    const names = await nameMaps(organizationId, [...peopleOf([t]), ...activityPeople, ...t.attachments.map((a) => a.uploadedBy)], unitsOf([t]));
    const sources = await sourceInfo(authorizer, identity, organizationId, await scopeFor(identity, organizationId), [t]);
    const mine = t.assignees.find((a) => a.userId === identity.subjectId);
    const nudgeWait = t.nextNudgeAt && t.nextNudgeAt > at ? t.nextNudgeAt.toISOString().slice(0, 16).replace("T", " ") + " UTC" : null;
    const last = lastActivityOf(t);
    return {
      status: "ok",
      payload: {
        status: "ok",
        module: "tasks",
        record: {
          ...taskRow(t, names, sources, at),
          description: recordText("description", t.description, 1_500),
          createdOn: iso(t.createdOn),
          ...(t.status === "Complete" ? { completedBy: names.person(t.completedBy) } : {}),
          files: t.attachments.map((a) => ({ file: recordText("file_name", a.fileName, 200), uploadedOn: iso(a.uploadedAt), uploadedBy: names.person(a.uploadedBy) })),
          recentActivity: t.activity
            .slice(-ACTIVITY_ROWS)
            .map((a) => ({ on: iso(a.at), by: names.person(a.actorId), what: recordText("activity", a.message, 200) })),
          lastActivity: iso(last),
          ...(nudgeWait ? { nudge: `A reminder was sent recently; the next nudge is allowed after ${nudgeWait}.` } : {}),
          you: {
            creator: t.createdBy === identity.subjectId,
            assignee: mine ? mine.acceptance : null,
            managesTasks: L.access.manage,
          },
        },
        rulesNote:
          "Only the creator can change the assignees, team, priority or due date, and only the creator can delete the " +
          "task. The creator or an assignee completes it; a completed task is locked. Reading changes nothing: a change " +
          "the user asks for is drafted with propose_task_update / propose_task_complete / propose_task_nudge and confirmed on the page.",
        scopeNote: TASK_SCOPE_NOTE,
        note: TASK_TEXT_NOTE,
      },
      cards: [taskCard(t, at)],
    };
  }

  // ── analytics_tasks ──────────────────────────────────────────────────────

  async function analytics(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = analyticsTasksArgsSchema.parse(raw ?? {});
    const L = await load(identity, organizationId);
    if (!L) return forbidden();
    const at = now();
    const me = identity.subjectId;
    const todayStart = startOfUtcDay(at);
    const weekEnd = new Date(todayStart.getTime() + 8 * DAY);
    const open = L.tasks.filter(isOpen);
    const overdue = open.filter((t) => isOverdue(t, at));
    const base = {
      module: "tasks",
      view: args.view,
      visibleTotal: L.tasks.length,
      scopeNote: TASK_SCOPE_NOTE,
      ...visibility(L.access),
      ...cappedNote(L.capped),
      ...emptyNote(L.tasks.length),
      note: TASK_TEXT_NOTE,
    };
    const done = async (extra: Row, listed: TaskLean[]): Promise<RegisterResult> => ({
      status: "ok",
      payload: { status: "ok", ...base, ...extra },
      cards: listed.slice(0, VIEW_ROWS).map((t) => taskCard(t, at)),
    });
    const rows = async (tasks: TaskLean[]) => (await rowsFor(identity, organizationId, tasks.slice(0, VIEW_ROWS), at)).rows;
    const byDue = (a: TaskLean, b: TaskLean) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0);

    switch (args.view) {
      case "my_work": {
        const assigned = open.filter((t) => t.assignees.some((a) => a.userId === me && a.acceptance !== "Declined")).sort(byDue);
        const awaiting = open.filter((t) => t.assignees.some((a) => a.userId === me && a.acceptance === "Pending")).sort(byDue);
        const created = open.filter((t) => t.createdBy === me).sort(byDue);
        const createdDeclined = created.filter((t) => t.assignees.some((a) => a.acceptance === "Declined"));
        const assignedOverdue = assigned.filter((t) => isOverdue(t, at));
        const dueThisWeek = assigned.filter((t) => !isOverdue(t, at) && t.dueDate && t.dueDate < weekEnd);
        const listed = [...new Map([...assignedOverdue, ...dueThisWeek, ...awaiting, ...createdDeclined, ...assigned, ...created].map((t) => [t.id, t])).values()];
        return done(
          {
            assignedToMe: {
              open: assigned.length,
              overdue: await rows(assignedOverdue),
              dueInNext7Days: await rows(dueThisWeek),
              later: assigned.length - assignedOverdue.length - dueThisWeek.length,
            },
            awaitingMyAcceptance: await rows(awaiting),
            createdByMe: {
              open: created.length,
              overdue: created.filter((t) => isOverdue(t, at)).length,
              declinedByAnAssignee: await rows(createdDeclined),
            },
            hint: "Lead with what is overdue, then what is due this week, then tasks waiting for their acceptance.",
          },
          listed
        );
      }
      case "overview": {
        const count = (xs: TaskLean[], p: (t: TaskLean) => boolean) => xs.filter(p).length;
        return done(
          {
            counts: {
              total: L.tasks.length,
              open: open.length,
              pending: count(L.tasks, (t) => t.status === "Pending"),
              inProgress: count(L.tasks, (t) => t.status === "In progress"),
              complete: count(L.tasks, (t) => t.status === "Complete"),
              overdue: overdue.length,
              dueInNext7Days: count(open, (t) => !isOverdue(t, at) && !!t.dueDate && t.dueDate < weekEnd),
              teamTasks: count(L.tasks, (t) => t.teamPriority),
              individualTasks: count(L.tasks, (t) => !t.teamPriority),
              withADeclinedAssignee: count(L.tasks, (t) => t.assignees.some((a) => a.acceptance === "Declined")),
              awaitingAcceptance: count(open, (t) => t.assignees.some((a) => a.acceptance === "Pending")),
              openByPriority: Object.fromEntries(["High", "Medium", "Low"].map((p) => [p, count(open, (t) => t.priority === p)])),
            },
            overdueTasks: await rows([...overdue].sort(byDue)),
          },
          [...overdue].sort(byDue)
        );
      }
      case "overdue": {
        const list = [...overdue].sort(byDue);
        return done({ overdue: list.length, tasks: await rows(list), ...more(list.length, Math.min(list.length, VIEW_ROWS)) }, list);
      }
      case "by_assignee": {
        if (!L.access.manage) {
          return {
            status: "forbidden",
            payload: {
              status: "forbidden",
              module: "tasks",
              view: "by_assignee",
              message:
                "Workload by person is only for people who manage tasks (Super Admin): the tasks page shows others' " +
                "tasks only to them. Say so, and offer the user's own work (view my_work) instead.",
            },
            cards: [],
          };
        }
        const people = new Map<string, TaskLean[]>();
        for (const t of open) for (const a of t.assignees) people.set(a.userId, [...(people.get(a.userId) ?? []), t]);
        const names = await nameMaps(organizationId, [...people.keys()], []);
        const groups = [...people.entries()]
          .map(([id, list]) => ({
            person: names.person(id) ?? "Unknown person",
            open: list.length,
            overdue: list.filter((t) => isOverdue(t, at)).length,
            awaitingAcceptance: list.filter((t) => t.assignees.some((a) => a.userId === id && a.acceptance === "Pending")).length,
            declined: list.filter((t) => t.assignees.some((a) => a.userId === id && a.acceptance === "Declined")).length,
            overdueTasks: list.filter((t) => isOverdue(t, at)).map((t) => t.reference),
          }))
          .sort((a, b) => b.overdue - a.overdue || b.open - a.open);
        return done({ people: groups, unassignedOpen: open.filter((t) => !t.assignees.length).length }, [...overdue].sort(byDue));
      }
      case "by_source": {
        const sources = await sourceInfo(authorizer, identity, organizationId, await scopeFor(identity, organizationId), L.tasks);
        const groups = new Map<string, TaskLean[]>();
        for (const t of L.tasks) {
          const k = t.source ? (moduleOfType(t.source.moduleType) ?? "other") : "none";
          groups.set(k, [...(groups.get(k) ?? []), t]);
        }
        const out = [...groups.entries()]
          .map(([module, list]) => {
            const records = new Map<string, { record: string; open: number; overdue: number }>();
            for (const t of list) {
              const info = sourceOf(t, sources);
              if (!info?.reference) continue;
              const r = records.get(info.reference) ?? { record: `${info.reference}${info.title ? ` ${info.title}` : ""}`, open: 0, overdue: 0 };
              if (isOpen(t)) r.open += 1;
              if (isOverdue(t, at)) r.overdue += 1;
              records.set(info.reference, r);
            }
            return {
              raisedFrom: module === "none" ? "no record (standalone tasks)" : module,
              total: list.length,
              open: list.filter(isOpen).length,
              overdue: list.filter((t) => isOverdue(t, at)).length,
              records: [...records.values()].sort((a, b) => b.open - a.open).slice(0, 8),
            };
          })
          .sort((a, b) => b.open - a.open);
        return done({ groups: out }, [...overdue].sort(byDue));
      }
      case "declined_or_unaccepted": {
        const declined = L.tasks.filter((t) => isOpen(t) && t.assignees.some((a) => a.acceptance === "Declined")).sort(byDue);
        const waiting = open
          .filter((t) => t.assignees.some((a) => a.acceptance === "Pending"))
          .sort((a, b) => (a.createdOn?.getTime() ?? 0) - (b.createdOn?.getTime() ?? 0));
        const waitingRows = (await rows(waiting)).map((r, i) => ({
          ...r,
          waitingDays: waiting[i]!.createdOn ? daysBetween(waiting[i]!.createdOn!, at) : null,
        }));
        return done(
          {
            declined: await rows(declined),
            awaitingAcceptance: waitingRows,
            hint: "A declined task still needs someone: only its creator can change the assignees.",
          },
          [...declined, ...waiting]
        );
      }
      case "stale": {
        const days = args.staleDays ?? DEFAULT_STALE_DAYS;
        const cutoff = new Date(at.getTime() - days * DAY);
        const stale = open
          .filter((t) => {
            const last = lastActivityOf(t);
            return !last || last < cutoff;
          })
          .sort((a, b) => (lastActivityOf(a)?.getTime() ?? 0) - (lastActivityOf(b)?.getTime() ?? 0));
        const staleRows = (await rows(stale)).map((r, i) => {
          const last = lastActivityOf(stale[i]!);
          return { ...r, lastActivity: iso(last), daysSinceActivity: last ? daysBetween(last, at) : null };
        });
        return done({ staleDays: days, stale: stale.length, tasks: staleRows, rule: `Open tasks with no activity or update for ${days} days or more.` }, stale);
      }
    }
  }

  // ── Chat context ─────────────────────────────────────────────────────────

  /** Whether the user can open the Tasks page at all. */
  async function canRead(identity: SecurityIdentity): Promise<boolean> {
    return (await resolveTaskAccess(authorizer, identity)).read;
  }

  /**
   * The org line's figures, for the tasks this user can see (everything for a
   * manager, else what they created or are assigned to). Null without read.
   */
  async function snapshot(identity: SecurityIdentity, organizationId: string) {
    const L = await load(identity, organizationId);
    if (!L) return null;
    const at = now();
    const me = identity.subjectId;
    const weekEnd = new Date(startOfUtcDay(at).getTime() + 8 * DAY);
    const open = L.tasks.filter(isOpen);
    const mineOpen = open.filter((t) => t.assignees.some((a) => a.userId === me && a.acceptance !== "Declined"));
    return {
      manage: L.access.manage,
      capped: L.capped,
      open: open.length,
      overdue: open.filter((t) => isOverdue(t, at)).length,
      dueInNext7Days: open.filter((t) => !isOverdue(t, at) && !!t.dueDate && t.dueDate < weekEnd).length,
      assignedToMe: mineOpen.length,
      assignedToMeOverdue: mineOpen.filter((t) => isOverdue(t, at)).length,
      awaitingMyAcceptance: open.filter((t) => t.assignees.some((a) => a.userId === me && a.acceptance === "Pending")).length,
    };
  }

  return { queryTasks, getTask, analytics, canRead, snapshot };
}
