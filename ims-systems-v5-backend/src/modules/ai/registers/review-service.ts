/**
 * ALICE's read-only layer over management reviews (ISO 9.3,
 * modules/management-reviews) and KPIs & objectives (6.2,
 * modules/kpi-objectives), with the actions from reviews (tasks linked to a
 * review, modules/tasks).
 *
 * - Boundaries: the organisation; for reviews `deletedAt: null`, the
 *   `management-reviews` read permission and the module's privacy scope
 *   (scope.ts privacyScopeClause); for objectives the `kpi-objectives` read
 *   permission and the same privacy scope (objectives are hard-deleted, so
 *   there is no `deletedAt`); for actions `tasks` read, `deletedAt: null` and
 *   the tasks module's own rule (manage sees every task; otherwise only tasks
 *   the user created or is assigned to, as the review's "Linked tasks" shows).
 * - Records are read whole (capped) and matched in memory. The module
 *   services are never called: ALICE checks permission and scope herself.
 * - The 9.3 / 6.2 wording comes from Live Compliance's own clause rules and
 *   its review snapshot builder, so ALICE's words match the compliance strip.
 *   The only numbers are the page's: the schedule stat cards, "N of 9 ready",
 *   counts of linked tasks. No percentage or score.
 * - A review holds no decisions, minutes text or action list; an objective
 *   holds no due date, status or progress the page shows. Answers say so.
 * - Every user-typed field (review title, input notes, file names, objective
 *   statements, task names) is untrusted: fenced or withheld.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import { getKpiObjectiveModel, type KpiObjectiveDocument } from "../../kpi-objectives/repositories/kpi-objective.model";
import { toKpiObjective } from "../../kpi-objectives/repositories/kpi-objective.repository";
import type { KpiObjective } from "../../kpi-objectives/types";
import { reviewsSnapshotFromDocs, type ReviewTaskLean } from "../../live-compliance/adapters/collectors";
import { CLAUSE_RULES } from "../../live-compliance/lib/clause-rules";
import { formatDay } from "../../live-compliance/lib/dates";
import { CLAUSE_HEALTH_LABELS, type ComplianceSnapshot } from "../../live-compliance/types";
import { getManagementReviewModel, type ManagementReviewDocument } from "../../management-reviews/repositories/management-review.model";
import { toManagementReview } from "../../management-reviews/repositories/management-review.repository";
import { MANAGEMENT_REVIEWS_SOURCE_MODULE, REVIEW_INPUTS, type ManagementReview } from "../../management-reviews/types";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { scheduleState, startOfUtcDay, summarizeSchedule } from "../../../shared/schedule/schedule-state";
import { detectDocumentInjection } from "../knowledge/injection";
import type { AiContextCard } from "../types/chat";
import { auditsFor } from "../tools/audit-tools";
import { legalFor } from "../tools/legal-tools";
import { suppliersFor } from "../tools/supplier-tools";
import { trainingFor } from "../tools/training-tools";
import {
  analyticsReviewsArgsSchema,
  getReviewArgsSchema,
  queryObjectivesArgsSchema,
  queryReviewsArgsSchema,
  type AnalyticsReviewsArgs,
  type QueryObjectivesArgs,
  type QueryReviewsArgs,
} from "./review-schemas";
import { resolveRegisterScope, withPrivacyScope, type RegisterScope } from "./scope";
import {
  allows,
  appliedFilters,
  nameMaps,
  recordText,
  REGISTER_TEXT_NOTE,
  resolveName,
  type AliceRegisters,
  type Names,
  type RegisterResult,
} from "./service";
import { isObjectId, normalise, wordsMatch } from "./training-compile";

/** Read caps per question; answers say so when one is hit. */
export const REVIEW_CAP = 2_000;
export const OBJECTIVE_CAP = 2_000;
export const REVIEW_TASK_CAP = 2_000;
/** Most rows (and cards) one view lists. */
const VIEW_ROWS = 60;
const ATTENDEE_PREVIEW = 12;
/** Records each module contributes to the inputs pack, by name. */
const PACK_NAMES = 5;

/**
 * Whether the KPI page shows an objective's target and current value. Phase 3
 * (2026-12-16) put them on the page as "current of target unit", so ALICE may
 * report them the same way (decision, 2026-12-16: only figures the page
 * shows; never a percentage or an on / off track verdict).
 */
export const KPI_MEASURES_ON_PAGE = true;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const iso = (d: Date | null | undefined) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const DAY = 86_400_000;

export const REVIEWS_PAGE_HREF = "/management-reviews";
export const OBJECTIVES_PAGE_HREF = "/kpi-objectives";
export function reviewHref(id: string): string {
  return `${REVIEWS_PAGE_HREF}?review=${encodeURIComponent(id)}`;
}
export function objectiveHref(id: string): string {
  return `${OBJECTIVES_PAGE_HREF}?objective=${encodeURIComponent(id)}`;
}
export function taskHref(id: string): string {
  return `/tasks?task=${encodeURIComponent(id)}`;
}

/** What the modules are and are not, for every answer. */
export const REVIEW_SCOPE_NOTE =
  "A management review in iMS holds its date, interval, attendees, the 9 ISO 9.3.2 inputs (ready or not, with an " +
  "optional note) and agenda and minutes as uploaded files. It holds no decisions, minutes text or outcomes: those " +
  "are only in the minutes files (search_documents with sourceModules ['management-reviews'] reads them; cite the " +
  "file). Actions from a review are the tasks linked to it. Report only what is held; never invent decisions, " +
  "attendees, minutes, actions or dates.";

export const OBJECTIVES_SCOPE_NOTE =
  "KPIs & objectives holds each objective as a statement (free text), Organisational or for one business unit, with " +
  "who added it and when. Some have a target and current value the user typed, shown as \"current of target unit\" " +
  "(measure). It stores no due date, owner or status. Report the statements and measures as written; never invent " +
  "targets, results or dates.";

export const OFF_TRACK_NOTE =
  "Whether an objective is on or off track is not recorded: there is no due date or status on the KPIs & objectives " +
  "page. Say exactly that and list the objectives, with the measure (\"current of target unit\") where one is shown. " +
  "Never estimate progress, never turn a measure into a percentage, a score or an on / off track verdict.";

export const REVIEW_TEXT_NOTE =
  REGISTER_TEXT_NOTE +
  " Cite reviews by reference and title, objectives by reference, actions by task reference, and link them. Counts, " +
  "dates and the 9.3 / 6.2 wording are computed by the system with the app's own rules, worded as the pages show them " +
  "(Total, Scheduled, Upcoming, Overdue, Needs a date, Completed; \"N of 9 ready\"): use them as given; never recount, " +
  "and never give a percentage or score. ids are internal; never show them.";

// ── Untrusted text ─────────────────────────────────────────────────────────

/** Short labels people cite (titles, task names): plain, clipped, fenced if they carry instructions. */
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

// ── Read-only loads ────────────────────────────────────────────────────────

export type LoadedReviews = { reviews: ManagementReview[]; capped: boolean };

/** The reviews this user can see: organisation, not deleted, the module's privacy scope. */
export async function loadReviewsReadOnly(organizationId: string, scope: RegisterScope): Promise<LoadedReviews> {
  const docs = await getManagementReviewModel()
    .find(withPrivacyScope({ organizationId, deletedAt: null }, scope, "reviews"))
    .sort({ date: 1 })
    .limit(REVIEW_CAP + 1)
    .lean();
  return {
    reviews: (docs as unknown as ManagementReviewDocument[]).slice(0, REVIEW_CAP).map(toManagementReview),
    capped: docs.length > REVIEW_CAP,
  };
}

export type LoadedObjectives = { objectives: KpiObjective[]; capped: boolean };

/** The objectives this user can see: organisation and the module's privacy scope (hard-deleted: no deletedAt). */
export async function loadObjectivesReadOnly(organizationId: string, scope: RegisterScope): Promise<LoadedObjectives> {
  const docs = await getKpiObjectiveModel()
    .find(withPrivacyScope({ organizationId }, scope, "kpis"))
    .sort({ createdOn: -1, _id: -1 })
    .limit(OBJECTIVE_CAP + 1)
    .lean();
  return {
    objectives: (docs as unknown as KpiObjectiveDocument[]).slice(0, OBJECTIVE_CAP).map(toKpiObjective),
    capped: docs.length > OBJECTIVE_CAP,
  };
}

export type ReviewAction = {
  id: string;
  reference: string;
  name: string;
  dueDate: Date | null;
  status: string;
  assigneeIds: string[];
  reviewId: string;
};

/**
 * Tasks linked to these reviews that the user may see in the tasks module:
 * every one with tasks manage, otherwise those they created or are assigned
 * to (the same rule as the review's "Linked tasks" list).
 */
export async function loadReviewActions(
  organizationId: string,
  reviewIds: string[],
  who: { subjectId: string; manage: boolean }
): Promise<{ actions: ReviewAction[]; capped: boolean }> {
  if (!reviewIds.length) return { actions: [], capped: false };
  const filter: Record<string, unknown> = {
    organizationId,
    deletedAt: null,
    "source.moduleType": MANAGEMENT_REVIEWS_SOURCE_MODULE,
    "source.moduleId": { $in: reviewIds },
    ...(who.manage ? {} : { $or: [{ createdBy: who.subjectId }, { "assignees.userId": who.subjectId }] }),
  };
  const docs = (await getTaskModel()
    .find(filter, { reference: 1, name: 1, dueDate: 1, status: 1, assignees: 1, source: 1 })
    .sort({ dueDate: 1 })
    .limit(REVIEW_TASK_CAP + 1)
    .lean()) as unknown as Array<Record<string, unknown>>;
  return {
    actions: docs.slice(0, REVIEW_TASK_CAP).map((d) => ({
      id: str(d._id),
      reference: str(d.reference),
      name: str(d.name),
      dueDate: d.dueDate instanceof Date ? d.dueDate : null,
      status: str(d.status) || "Pending",
      assigneeIds: ((d.assignees as Array<{ userId?: unknown }> | undefined) ?? []).map((a) => str(a.userId)).filter(Boolean),
      reviewId: str((d.source as { moduleId?: unknown } | undefined)?.moduleId),
    })),
    capped: docs.length > REVIEW_TASK_CAP,
  };
}

// ── The app's rules ────────────────────────────────────────────────────────

export type ReviewClauseResult = { clause: string; title: string; status: string; detail: string; due?: string };

const heldOn = (r: ManagementReview) => iso(r.completed.on ?? r.date);

/** 9.3 and 6.2 exactly as Live Compliance evaluates them, over what this user can see. */
export function reviewClauses(
  reviews: ManagementReview[],
  actions: ReviewAction[],
  objectiveCount: number,
  today: string
): ReviewClauseResult[] {
  const tasks: ReviewTaskLean[] = actions.map((a) => ({
    _id: a.id,
    name: a.name,
    reference: a.reference,
    dueDate: a.dueDate,
    status: a.status,
    source: { moduleType: MANAGEMENT_REVIEWS_SOURCE_MODULE, moduleId: a.reviewId },
  }));
  const snapshot = {
    today,
    reviews: reviewsSnapshotFromDocs(
      reviews.map((r) => ({
        _id: r.id,
        title: r.title,
        reference: r.reference,
        date: r.date,
        interval: r.interval,
        completed: { status: r.completed.status, on: r.completed.on },
        inputs: r.inputs,
      })),
      today,
      tasks
    ),
    objectives: { tracked: true, count: objectiveCount },
  } as unknown as ComplianceSnapshot;
  return ["management-review", "objectives"].map((id) => {
    const rule = CLAUSE_RULES.find((r) => r.id === id)!;
    const ev = rule.evaluate(snapshot)!;
    return { clause: rule.clause, title: rule.title, status: CLAUSE_HEALTH_LABELS[ev.status], detail: ev.detail, ...(ev.due ? { due: ev.due } : {}) };
  });
}

type Schedule = {
  next: ManagementReview | null;
  overdue: ManagementReview[];
  upcoming: ManagementReview[];
  needsDate: ManagementReview[];
  lastHeld: ManagementReview | null;
  held: ManagementReview[];
  summary: ReturnType<typeof summarizeSchedule>;
};

/** The page's schedule rule (shared/schedule): stat cards, next, overdue, last held. */
export function scheduleOf(reviews: ManagementReview[], now: Date): Schedule {
  const today = startOfUtcDay(now);
  const state = (r: ManagementReview) => scheduleState({ completed: r.completed.status, date: r.date }, today);
  const byDate = (a: ManagementReview, b: ManagementReview) => a.date.getTime() - b.date.getTime();
  const upcoming = reviews.filter((r) => state(r) === "upcoming").sort(byDate);
  const held = reviews
    .filter((r) => r.completed.status)
    .sort((a, b) => (heldOn(b) ?? "").localeCompare(heldOn(a) ?? ""));
  return {
    next: upcoming[0] ?? null,
    overdue: reviews.filter((r) => state(r) === "overdue").sort(byDate),
    upcoming,
    needsDate: reviews.filter((r) => state(r) === "needs-date"),
    lastHeld: held[0] ?? null,
    held,
    summary: summarizeSchedule(reviews.map((r) => ({ completed: r.completed.status, date: r.date })), today),
  };
}

const stateLabel = (r: ManagementReview, now: Date) => {
  const s = scheduleState({ completed: r.completed.status, date: r.date }, startOfUtcDay(now));
  return s === "completed" ? "Completed" : s === "overdue" ? "Overdue" : s === "needs-date" ? "Needs a date" : "Upcoming";
};
const readyText = (r: ManagementReview) => `${r.inputs.filter((i) => i.ready).length} of ${r.inputs.length} ready`;

// ── Cards and rows ─────────────────────────────────────────────────────────

export function reviewCard(r: ManagementReview, now: Date): AiContextCard {
  return {
    module: "management_review",
    id: r.id,
    reference: r.reference,
    title: plain(r.title),
    status: stateLabel(r, now),
    summary: [
      iso(r.date) ? formatDay(iso(r.date)!) : "no date",
      r.interval,
      `inputs ${readyText(r)}`,
      r.minutes.length ? `${r.minutes.length} minutes file(s)` : "no minutes attached",
    ].join(" · "),
    href: reviewHref(r.id),
  };
}

export function objectiveCard(o: KpiObjective, names: Names | null): AiContextCard {
  return {
    module: "kpi_objective",
    id: o.id,
    reference: o.reference,
    title: plain(o.value, 120),
    status: o.privacy,
    summary: [o.privacy === "Business unit" && names ? names.unit(o.businessUnitId) : "Organisational", `added ${iso(o.createdOn)}`].join(" · "),
    href: objectiveHref(o.id),
  };
}

export function actionCard(a: ReviewAction, now: Date): AiContextCard {
  const overdue = a.status !== "Complete" && a.dueDate !== null && a.dueDate < startOfUtcDay(now);
  return {
    module: "tasks",
    id: a.id,
    reference: a.reference || null,
    title: plain(a.name || a.reference || "Task"),
    status: overdue ? "Overdue" : a.status,
    summary: [a.reference, a.dueDate ? `due ${iso(a.dueDate)}` : null, a.status].filter(Boolean).join(" · "),
    href: taskHref(a.id),
  };
}

function reviewRow(r: ManagementReview, names: Names, now: Date, opts: { full?: boolean } = {}) {
  const attendees = r.attendees.map((id) => names.person(id) ?? "Unknown person");
  return {
    reference: r.reference,
    title: shortText("title", r.title),
    date: iso(r.date),
    ...(r.time ? { time: shortText("time", r.time, 20) } : {}),
    interval: r.interval,
    status: r.completed.status ? "Completed" : "Scheduled",
    schedule: stateLabel(r, now),
    privacy: r.privacy,
    ...(r.privacy === "Business unit" || r.businessUnitId ? { unit: names.unit(r.businessUnitId) } : {}),
    attendees: opts.full ? attendees : attendees.slice(0, ATTENDEE_PREVIEW),
    ...(!opts.full && attendees.length > ATTENDEE_PREVIEW ? { moreAttendees: attendees.length - ATTENDEE_PREVIEW } : {}),
    inputs: readyText(r),
    agendaFiles: r.agenda.length,
    minutesFiles: r.minutes.length,
    ...(r.completed.status
      ? { completedOn: iso(r.completed.on), completedBy: names.person(r.completed.by) }
      : {}),
    href: reviewHref(r.id),
  };
}

function inputRows(r: ManagementReview) {
  return r.inputs.map((i) => ({
    input: i.label,
    ready: i.ready,
    ...(i.note ? { note: recordText("input_note", i.note, 600) } : {}),
  }));
}

function fileRows(r: ManagementReview, names: Names) {
  const row = (kind: string) => (f: ManagementReview["agenda"][number]) => ({
    kind,
    file: recordText("file_name", f.fileName, 200),
    uploadedOn: iso(f.uploadedAt),
    uploadedBy: names.person(f.uploadedBy),
  });
  return [...r.agenda.map(row("agenda")), ...r.minutes.map(row("minutes"))];
}

function actionRow(a: ReviewAction, names: Names, reviews: Map<string, ManagementReview>, now: Date) {
  const overdue = a.status !== "Complete" && a.dueDate !== null && a.dueDate < startOfUtcDay(now);
  const review = reviews.get(a.reviewId);
  return {
    reference: a.reference,
    task: shortText("task", a.name),
    status: a.status,
    dueDate: iso(a.dueDate),
    ...(overdue ? { overdue: true } : {}),
    assignees: a.assigneeIds.map((id) => names.person(id) ?? "Unknown person"),
    ...(review ? { fromReview: `${review.reference} ${plain(review.title, 80)}` } : {}),
    href: taskHref(a.id),
  };
}

function objectiveRow(o: KpiObjective, names: Names) {
  return {
    reference: o.reference,
    statement: recordText("objective", o.value, 800),
    privacy: o.privacy,
    ...(o.privacy === "Business unit" ? { unit: names.unit(o.businessUnitId) } : {}),
    addedOn: iso(o.createdOn),
    addedBy: names.person(o.createdBy),
    ...(o.updatedOn ? { lastChangedOn: iso(o.updatedOn) } : {}),
    ...(KPI_MEASURES_ON_PAGE && o.targetValue > 0
      ? { measure: `${o.currentValue} of ${o.targetValue}${o.unit ? ` ${shortText("unit", o.unit, 40)}` : ""}` }
      : {}),
    href: objectiveHref(o.id),
  };
}

// ── Matching ───────────────────────────────────────────────────────────────

/** A review by id, reference, or title words; several by title get a question (a series shares its title). */
export function resolveReview(
  reviews: ManagementReview[],
  key: string,
  id?: string
): { review: ManagementReview } | { clarify: string[] } | null {
  if (id && isObjectId(id)) {
    const r = reviews.find((x) => x.id === id);
    if (r) return { review: r };
  }
  if (!key) return null;
  const k = key.trim().toUpperCase();
  const byRef = reviews.filter((r) => r.reference.toUpperCase() === k || (k.startsWith("MR-") && r.reference.toUpperCase().startsWith(k)));
  if (byRef.length === 1) return { review: byRef[0]! };
  const exact = reviews.filter((r) => normalise(r.title) === normalise(key));
  const byTitle = exact.length ? exact : reviews.filter((r) => wordsMatch(r.title, key));
  if (byTitle.length === 1) return { review: byTitle[0]! };
  if (byTitle.length > 1) {
    return {
      clarify: byTitle.slice(0, 8).map((r) => `${r.reference} ${plain(r.title, 80)} (${iso(r.date) ? formatDay(iso(r.date)!) : "no date"})`),
    };
  }
  return null;
}

// ── The layer ──────────────────────────────────────────────────────────────

export type AliceReviews = ReturnType<typeof createAliceReviews>;

export function createAliceReviews(deps: { registers: AliceRegisters }) {
  const { registers } = deps;
  const authorizer: Authorizer = registers.authorizer;
  const now = (): Date => registers.now?.() ?? new Date();
  const today = (): string => iso(now())!;

  const forbiddenReviews = (): RegisterResult => ({
    status: "forbidden",
    payload: {
      status: "forbidden",
      message: "You do not have access to management reviews. Do not guess at their contents.",
    },
    cards: [],
  });
  const forbiddenObjectives = (): RegisterResult => ({
    status: "forbidden",
    payload: {
      status: "forbidden",
      message: "You do not have access to KPIs & objectives. Do not guess at their contents.",
    },
    cards: [],
  });
  const canReadReviews = (identity: SecurityIdentity) => allows(authorizer, identity, "management-reviews");
  const canReadObjectives = (identity: SecurityIdentity) => allows(authorizer, identity, "kpi-objectives");
  const scopeFor = (identity: SecurityIdentity, organizationId: string) =>
    resolveRegisterScope(registers.recordScope, identity, organizationId);

  /** Task visibility: none without tasks read; every task with manage; else the user's own. */
  async function taskAccess(identity: SecurityIdentity): Promise<{ read: boolean; manage: boolean }> {
    const read = await allows(authorizer, identity, "tasks");
    if (!read) return { read: false, manage: false };
    const manage = await authorizer
      .allow({ identity, action: "manage", resourceType: "tasks", organizationId: identity.organizationId })
      .catch(() => false);
    return { read, manage };
  }

  async function actionsFor(identity: SecurityIdentity, organizationId: string, reviewIds: string[]) {
    const access = await taskAccess(identity);
    if (!access.read) {
      return {
        access,
        actions: [] as ReviewAction[],
        capped: false,
        note:
          "Actions from reviews are tasks, and this user cannot read tasks. Say the actions cannot be shown to them; do " +
          "not guess how many there are.",
      };
    }
    const loaded = await loadReviewActions(organizationId, reviewIds, { subjectId: identity.subjectId, manage: access.manage });
    return {
      access,
      ...loaded,
      note: access.manage
        ? "Actions are the tasks linked to the review."
        : "Actions are the tasks linked to the review. Only tasks this user created or is assigned to are included, as " +
          "on the review's Linked tasks; say so if they ask about every action.",
    };
  }

  const scopeNoteOf = (scope: RegisterScope) =>
    scope.mode === "all"
      ? {}
      : {
          visibility:
            "Only reviews and objectives this user can see are included (Organisational ones and those of their own " +
            "business units). Say so if they ask about the whole organisation.",
        };
  const more = (total: number, shown: number) =>
    total > shown ? { more: `${total - shown} more match; say so, do not list them as all.` } : {};
  const emptyReviews = {
    emptyNote:
      "No management reviews are recorded (that this user can see). The page's \"Schedule review\" button adds one; " +
      "do not invent dates or attendees.",
  };

  // ── query_management_reviews ─────────────────────────────────────────────

  async function queryReviews(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: QueryReviewsArgs = queryReviewsArgsSchema.parse(raw ?? {});
    if (!(await canReadReviews(identity))) return forbiddenReviews();
    let attendeeIds: string[] | null = null;
    let unitIds: string[] | null = null;
    for (const [kind, label, value] of [
      ["person", "attendeeName", args.attendeeName],
      ["unit", "unitName", args.unitName],
    ] as const) {
      if (!value) continue;
      const r = await resolveName(organizationId, kind, label, value);
      if ("clarify" in r) return { status: "clarify", payload: { status: "clarify", ...r.clarify }, cards: [] };
      if ("none" in r) return { status: "zero_results", payload: { status: "zero_results", message: r.none }, cards: [] };
      if (kind === "person") attendeeIds = r.ids;
      else unitIds = r.ids;
    }
    const scope = await scopeFor(identity, organizationId);
    const L = await loadReviewsReadOnly(organizationId, scope);
    const at = now();
    const dayStart = startOfUtcDay(at);
    const matches = L.reviews.filter((r) => {
      if (args.text && !wordsMatch(`${r.title} ${r.reference}`, args.text) && !r.reference.toUpperCase().includes(args.text.toUpperCase())) return false;
      if (args.interval && r.interval !== args.interval) return false;
      if (args.state) {
        const s = scheduleState({ completed: r.completed.status, date: r.date }, dayStart);
        const want = args.state === "needs_date" ? "needs-date" : args.state;
        if (want === "scheduled" ? s === "completed" : s !== want) return false;
      }
      const d = iso(r.date) ?? "";
      if (args.since && d < args.since) return false;
      if (args.until && d > args.until) return false;
      if (attendeeIds && !r.attendees.some((a) => attendeeIds!.includes(a))) return false;
      if (unitIds && !(r.businessUnitId && unitIds.includes(r.businessUnitId))) return false;
      return true;
    });
    const sorted = [...matches].sort((a, b) =>
      args.sort === "date_desc" ? b.date.getTime() - a.date.getTime() : a.date.getTime() - b.date.getTime()
    );
    const shown = sorted.slice(0, args.limit);
    const names = await nameMaps(
      organizationId,
      shown.flatMap((r) => [...r.attendees, r.completed.by]),
      shown.map((r) => r.businessUnitId)
    );
    const total = matches.length;
    const status = total ? "ok" : "zero_results";
    return {
      status,
      payload: {
        status,
        module: "management_reviews",
        total,
        visibleTotal: L.reviews.length,
        filters: appliedFilters(args),
        shown: shown.length,
        ...more(total, shown.length),
        reviews: shown.map((r) => reviewRow(r, names, at)),
        scopeNote: REVIEW_SCOPE_NOTE,
        ...scopeNoteOf(scope),
        ...(L.capped ? { capped: `Only the first ${REVIEW_CAP} reviews were read; say the answer may be incomplete.` } : {}),
        ...(L.reviews.length ? {} : emptyReviews),
        seriesNote: "A review scheduled with an interval is a series of separate reviews that share a title.",
        note: REVIEW_TEXT_NOTE,
      },
      cards: shown.map((r) => reviewCard(r, at)),
    };
  }

  // ── get_management_review ────────────────────────────────────────────────

  async function getReview(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args = getReviewArgsSchema.parse(raw ?? {});
    if (!(await canReadReviews(identity))) return forbiddenReviews();
    const scope = await scopeFor(identity, organizationId);
    const L = await loadReviewsReadOnly(organizationId, scope);
    const at = now();
    const S = scheduleOf(L.reviews, at);
    let review: ManagementReview | null = null;
    if (args.id || args.review) {
      const found = resolveReview(L.reviews, args.review ?? "", args.id);
      if (found && "clarify" in found) {
        return {
          status: "clarify",
          payload: { status: "clarify", message: "Several reviews match (a series shares its title). Ask which one.", options: found.clarify },
          cards: [],
        };
      }
      review = found?.review ?? null;
    } else {
      review = args.which === "last" ? S.lastHeld : args.which === "overdue" ? (S.overdue[0] ?? null) : S.next;
    }
    if (!review) {
      return {
        status: "not_found",
        payload: {
          status: "not_found",
          module: "management_reviews",
          asked: shortText("asked", args.review ?? args.which ?? args.id ?? ""),
          message:
            args.which === "last"
              ? "No management review has been held (completed) that this user can see. Say exactly that."
              : args.which === "overdue"
                ? "No scheduled review is overdue. Say exactly that."
                : args.which
                  ? "No review is scheduled from today on. Say exactly that; the page's \"Schedule review\" button adds one."
                  : "No management review matches this. Say exactly that; do not guess.",
          visibleTotal: L.reviews.length,
          ...scopeNoteOf(scope),
        },
        cards: [],
      };
    }
    const acts = await actionsFor(identity, organizationId, [review.id]);
    const names = await nameMaps(
      organizationId,
      [...review.attendees, review.completed.by, ...review.agenda.map((f) => f.uploadedBy), ...review.minutes.map((f) => f.uploadedBy), ...acts.actions.flatMap((a) => a.assigneeIds)],
      [review.businessUnitId]
    );
    const byId = new Map([[review.id, review]]);
    const open = acts.actions.filter((a) => a.status !== "Complete");
    return {
      status: "ok",
      payload: {
        status: "ok",
        module: "management_reviews",
        review: reviewRow(review, names, at, { full: true }),
        inputs: inputRows(review),
        inputsText: readyText(review),
        files: fileRows(review, names),
        ...(review.minutes.length
          ? { minutesNote: "The minutes are files. To say what was decided, read them with search_documents (sourceModules ['management-reviews']) and cite the file; otherwise say only that minutes are attached." }
          : { minutesNote: "No minutes are attached to this review, so no decisions are recorded in iMS for it." }),
        actions: acts.access.read
          ? {
              total: acts.actions.length,
              open: open.length,
              rows: acts.actions.slice(0, VIEW_ROWS).map((a) => actionRow(a, names, byId, at)),
              note: acts.note,
            }
          : { note: acts.note },
        ...(review.completed.status
          ? { lockedNote: "Completed reviews are locked: agenda, minutes, attendees and inputs can no longer be changed." }
          : {}),
        scopeNote: REVIEW_SCOPE_NOTE,
        note: REVIEW_TEXT_NOTE,
      },
      cards: [reviewCard(review, at), ...acts.actions.slice(0, VIEW_ROWS).map((a) => actionCard(a, at))],
    };
  }

  // ── query_objectives ─────────────────────────────────────────────────────

  async function queryObjectives(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: QueryObjectivesArgs = queryObjectivesArgsSchema.parse(raw ?? {});
    if (!(await canReadObjectives(identity))) return forbiddenObjectives();
    let unitIds: string[] | null = null;
    if (args.unitName) {
      const r = await resolveName(organizationId, "unit", "unitName", args.unitName);
      if ("clarify" in r) return { status: "clarify", payload: { status: "clarify", ...r.clarify }, cards: [] };
      if ("none" in r) return { status: "zero_results", payload: { status: "zero_results", message: r.none }, cards: [] };
      unitIds = r.ids;
    }
    const scope = await scopeFor(identity, organizationId);
    const L = await loadObjectivesReadOnly(organizationId, scope);
    const matches = L.objectives.filter((o) => {
      if (args.text && !wordsMatch(`${o.value} ${o.reference}`, args.text) && !o.reference.toUpperCase().includes(args.text.toUpperCase())) return false;
      if (args.privacy && o.privacy !== args.privacy) return false;
      if (unitIds && !(o.businessUnitId && unitIds.includes(o.businessUnitId))) return false;
      if (args.addedSince && (iso(o.createdOn) ?? "") < args.addedSince) return false;
      // Only among the objectives this user can see (loaded with the privacy scope above).
      if (args.id && o.id !== args.id) return false;
      return true;
    });
    const sorted = [...matches].sort((a, b) =>
      args.sort === "oldest"
        ? a.createdOn.getTime() - b.createdOn.getTime()
        : args.sort === "reference"
          ? a.reference.localeCompare(b.reference)
          : b.createdOn.getTime() - a.createdOn.getTime()
    );
    const shown = sorted.slice(0, args.limit);
    const names = await nameMaps(organizationId, shown.map((o) => o.createdBy), shown.map((o) => o.businessUnitId));
    const total = matches.length;
    const status = total ? "ok" : "zero_results";
    return {
      status,
      payload: {
        status,
        module: "kpi_objectives",
        total,
        visibleTotal: L.objectives.length,
        // The internal id is never echoed back.
        filters: appliedFilters({ ...args, id: undefined }),
        shown: shown.length,
        ...more(total, shown.length),
        objectives: shown.map((o) => objectiveRow(o, names)),
        scopeNote: OBJECTIVES_SCOPE_NOTE,
        offTrackNote: OFF_TRACK_NOTE,
        ...scopeNoteOf(scope),
        ...(L.capped ? { capped: `Only the first ${OBJECTIVE_CAP} objectives were read; say the answer may be incomplete.` } : {}),
        ...(L.objectives.length
          ? {}
          : { emptyNote: "No objectives are recorded (that this user can see). The page's Add tab adds one; do not suggest invented targets." }),
        note: REVIEW_TEXT_NOTE,
      },
      cards: shown.map((o) => objectiveCard(o, names)),
    };
  }

  // ── analytics_management_reviews ─────────────────────────────────────────

  /** The inputs pack: what each of the 9 inputs can draw on, from modules this user can read. */
  async function prepareInputs(
    identity: SecurityIdentity,
    organizationId: string,
    target: ManagementReview | null,
    S: Schedule,
    objectives: KpiObjective[] | null,
    acts: Awaited<ReturnType<typeof actionsFor>>,
    names: Names
  ) {
    const at = now();
    const lastDay = S.lastHeld ? heldOn(S.lastHeld) : null;
    const windowDays = lastDay ? Math.max(1, Math.min(3650, Math.round((startOfUtcDay(at).getTime() - Date.parse(lastDay)) / DAY))) : 365;
    const windowText = lastDay ? `since the last review (${formatDay(lastDay)})` : "in the last 12 months (no review held yet)";
    const cards: AiContextCard[] = [];
    const notChecked: string[] = [];
    type Sub = RegisterResult | null;
    const safe = async (p: Promise<RegisterResult>): Promise<Sub> => p.catch(() => null);
    const total = (r: Sub) => (r && (r.status === "ok" || r.status === "zero_results") ? Number(r.payload.total ?? 0) : null);
    const named = (r: Sub) => {
      const list = (r?.cards ?? []).slice(0, PACK_NAMES);
      cards.push(...list);
      return list.map((c) => ({ reference: c.reference, title: plain(c.title, 100), href: c.href }));
    };
    const source = (module: string, line: string, r: Sub) => ({ module, line, ...(r?.cards.length ? { records: named(r) } : {}) });

    const audits = auditsFor(registers);
    const [incRaised, incOpen, risksOpen, risksReview, auditsDone, ncsOpen, ofisOpen] = await Promise.all([
      safe(registers.queryIncidents(identity, organizationId, { raised: { withinDays: windowDays }, limit: PACK_NAMES })),
      safe(registers.queryIncidents(identity, organizationId, { status: ["Open", "Escalated"], limit: PACK_NAMES })),
      safe(registers.queryRisks(identity, organizationId, { status: ["Open", "Escalated", "Accepted"], limit: PACK_NAMES })),
      safe(registers.queryRisks(identity, organizationId, { status: ["Open", "Escalated", "Accepted"], review: "overdue", limit: PACK_NAMES })),
      safe(audits.queryAudits(identity, organizationId, { completed: { withinDays: windowDays }, limit: PACK_NAMES })),
      safe(audits.queryFindings(identity, organizationId, { kind: "nc", status: ["open", "overdue"], limit: PACK_NAMES })),
      safe(audits.queryOfis(identity, organizationId, { status: ["Open"], limit: PACK_NAMES })),
    ]);
    const [sup, tr, lg] = await Promise.all([
      suppliersFor(registers).snapshot(identity, organizationId).catch(() => null),
      trainingFor(registers).snapshot(identity, organizationId).catch(() => null),
      legalFor(registers).snapshot(identity, organizationId).catch(() => null),
    ]);

    const sections: Record<string, Array<Record<string, unknown>>> = {};
    const put = (key: string, entry: Record<string, unknown>) => (sections[key] = [...(sections[key] ?? []), entry]);
    const cannot = (what: string) => notChecked.push(`${what} (no read access)`);

    // previous-actions
    if (!acts.access.read) cannot("Actions from previous reviews (tasks)");
    else if (!S.lastHeld) put("previous-actions", { module: "management_reviews", line: "No review has been held yet, so there are no actions from a previous review." });
    else {
      const fromLast = acts.actions.filter((a) => a.reviewId === S.lastHeld!.id);
      const open = fromLast.filter((a) => a.status !== "Complete");
      const overdue = open.filter((a) => a.dueDate && a.dueDate < startOfUtcDay(at));
      cards.push(...open.slice(0, PACK_NAMES).map((a) => actionCard(a, at)));
      put("previous-actions", {
        module: "management_reviews",
        line: `${fromLast.length} action(s) linked to ${S.lastHeld.reference} (held ${formatDay(lastDay!)}): ${open.length} open, ${overdue.length} overdue`,
        records: open.slice(0, PACK_NAMES).map((a) => ({ reference: a.reference, title: plain(a.name, 100), href: taskHref(a.id) })),
        note: acts.note,
      });
    }
    // performance: incidents, suppliers (external providers), objectives listed separately
    if (total(incRaised) === null) cannot("Incidents");
    else {
      put("performance", source("incidents", `${total(incRaised)} incident(s) raised ${windowText}`, incRaised));
      put("performance", source("incidents", `${total(incOpen) ?? 0} unresolved now`, incOpen));
    }
    if (sup) {
      put("performance", {
        module: "suppliers",
        line:
          `External providers: ${sup.live} live suppliers (${sup.approved} Approved, ${sup.conditional} Conditional, ${sup.suspended} Suspended); ` +
          `evaluations ${sup.evaluationsOverdue} overdue; documents ${sup.docsExpired} expired`,
      });
    } else cannot("Approved supplier list");
    // audit-results
    if (total(auditsDone) === null) cannot("Audits");
    else {
      put("audit-results", source("audits", `${total(auditsDone)} audit(s) completed ${windowText}`, auditsDone));
      put("audit-results", source("audits", `${total(ncsOpen) ?? 0} open nonconformities`, ncsOpen));
    }
    // objectives
    if (!objectives) cannot("KPIs & objectives");
    else {
      cards.push(...objectives.slice(0, PACK_NAMES).map((o) => objectiveCard(o, names)));
      put("objectives", {
        module: "kpi_objectives",
        line: `${objectives.length} objective(s) recorded`,
        records: objectives.slice(0, PACK_NAMES).map((o) => ({ reference: o.reference, title: plain(o.value, 100), href: objectiveHref(o.id) })),
        note: OFF_TRACK_NOTE,
      });
    }
    // compliance-obligations
    if (lg) put("compliance-obligations", { module: "legal_register", line: lg.duties ? `Legal register: ${lg.pageText}; ${lg.clauses.join(", ")}` : "Legal register: no duties recorded yet" });
    else cannot("Legal register");
    // resources: competence from the training matrix
    if (tr) {
      put("resources", {
        module: "training",
        line: tr.setUp
          ? `Training matrix: ${tr.active} active people, ${tr.fullyCompliant} fully compliant; ${tr.expired} expired, ${tr.neverRecorded} never recorded, ${tr.dueSoon} due within ${tr.leadDays} days`
          : `Training matrix not set up yet; ${tr.active} active people`,
      });
    } else cannot("Training");
    // risks-opportunities
    if (total(risksOpen) === null) cannot("Risks");
    else {
      put("risks-opportunities", source("risks", `${total(risksOpen)} open risk(s)`, risksOpen));
      put("risks-opportunities", source("risks", `${total(risksReview) ?? 0} with the review overdue`, risksReview));
    }
    if (total(ofisOpen) !== null) put("risks-opportunities", source("ofi", `${total(ofisOpen)} open improvement(s) (OFI)`, ofisOpen));

    const inputs = REVIEW_INPUTS.map((def) => {
      const stored = target?.inputs.find((i) => i.key === def.key);
      return {
        key: def.key,
        input: def.label,
        ...(target ? { readyOnReview: Boolean(stored?.ready) } : {}),
        ...(stored?.note ? { noteOnReview: recordText("input_note", stored.note, 600) } : {}),
        from: sections[def.key] ?? [],
        ...(sections[def.key]?.length
          ? {}
          : {
              notHeld:
                def.key === "context-changes" || def.key === "interested-parties"
                  ? "iMS holds nothing ALICE can read for this input: the user brings it to the review."
                  : "Nothing could be read for this input (see notChecked).",
            }),
      };
    });
    return {
      forReview: target ? { reference: target.reference, title: shortText("title", target.title), date: iso(target.date), inputs: readyText(target), href: reviewHref(target.id) } : null,
      window: windowText,
      inputs,
      notChecked,
      packNote:
        "Read-only: nothing is saved to the review. Report each input from the lines given, with their figures, and " +
        "cite the records named. Never mark an input ready and never write its note: the user ticks inputs on the " +
        "review. Do not invent decisions or conclusions for management.",
      cards,
    };
  }

  async function analytics(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<RegisterResult> {
    const args: AnalyticsReviewsArgs = analyticsReviewsArgsSchema.parse(raw ?? {});
    if (args.view === "objectives") {
      if (!(await canReadObjectives(identity))) return forbiddenObjectives();
    } else if (!(await canReadReviews(identity))) return forbiddenReviews();

    const scope = await scopeFor(identity, organizationId);
    const at = now();
    const day = today();
    const readObjectives = await canReadObjectives(identity);
    const [L, O] = await Promise.all([
      args.view === "objectives" ? Promise.resolve<LoadedReviews>({ reviews: [], capped: false }) : loadReviewsReadOnly(organizationId, scope),
      readObjectives ? loadObjectivesReadOnly(organizationId, scope) : Promise.resolve<LoadedObjectives | null>(null),
    ]);
    const S = scheduleOf(L.reviews, at);

    const common = {
      ...scopeNoteOf(scope),
      ...(L.capped ? { capped: `Only the first ${REVIEW_CAP} reviews were read; say the answer may be incomplete.` } : {}),
    };

    if (args.view === "objectives") {
      const list = O!.objectives;
      const names = await nameMaps(organizationId, list.map((o) => o.createdBy), list.map((o) => o.businessUnitId));
      const org = list.filter((o) => o.privacy === "Organisational");
      const bu = list.filter((o) => o.privacy === "Business unit");
      const shown = list.slice(0, VIEW_ROWS);
      const status = list.length ? "ok" : "zero_results";
      const clause62 = reviewClauses([], [], list.length, day)[1]!;
      return {
        status,
        payload: {
          status,
          module: "kpi_objectives",
          view: args.view,
          total: list.length,
          organisational: org.length,
          businessUnit: bu.length,
          byUnit: Object.entries(
            bu.reduce<Record<string, number>>((m, o) => ((m[names.unit(o.businessUnitId)] = (m[names.unit(o.businessUnitId)] ?? 0) + 1), m), {})
          ).map(([unit, count]) => ({ unit, count })),
          objectives: shown.map((o) => objectiveRow(o, names)),
          ...more(list.length, shown.length),
          clause62,
          scopeNote: OBJECTIVES_SCOPE_NOTE,
          offTrackNote: OFF_TRACK_NOTE,
          ...common,
          ...(O!.capped ? { capped: `Only the first ${OBJECTIVE_CAP} objectives were read.` } : {}),
          note: REVIEW_TEXT_NOTE,
        },
        cards: shown.map((o) => objectiveCard(o, names)),
      };
    }

    const heldIds = S.held.map((r) => r.id);
    const acts = await actionsFor(identity, organizationId, heldIds);
    const objectiveCount = O?.objectives.length ?? 0;
    const clauses = reviewClauses(L.reviews, acts.actions, objectiveCount, day);
    const clause93 = clauses[0]!;
    const clause62 = O ? clauses[1]! : null;
    const byId = new Map(L.reviews.map((r) => [r.id, r]));
    const names = await nameMaps(
      organizationId,
      [...L.reviews.flatMap((r) => [...r.attendees, r.completed.by]), ...acts.actions.flatMap((a) => a.assigneeIds), ...(O?.objectives.map((o) => o.createdBy) ?? [])],
      [...L.reviews.map((r) => r.businessUnitId), ...(O?.objectives.map((o) => o.businessUnitId) ?? [])]
    );
    const status = L.reviews.length ? "ok" : "zero_results";
    const brief = (r: ManagementReview) => ({ reference: r.reference, title: shortText("title", r.title), date: iso(r.date), inputs: readyText(r), href: reviewHref(r.id) });
    const pageText =
      `Total ${S.summary.scheduled + S.summary.completed} · Scheduled ${S.summary.scheduled} · Upcoming ${S.summary.upcoming} · ` +
      `Overdue ${S.summary.overdue} · Needs a date ${S.summary.needsDate} · Completed ${S.summary.completed}`;
    const out = (payload: Record<string, unknown>, reviews: ManagementReview[], extra: AiContextCard[] = []): RegisterResult => {
      const unique = [...new Map(reviews.map((r) => [r.id, r])).values()].slice(0, VIEW_ROWS);
      const cards = [...unique.map((r) => reviewCard(r, at)), ...extra];
      return {
        status,
        payload: {
          status,
          module: "management_reviews",
          view: args.view,
          ...payload,
          ...common,
          ...(L.reviews.length ? {} : emptyReviews),
          scopeNote: REVIEW_SCOPE_NOTE,
          note: REVIEW_TEXT_NOTE,
        },
        cards: [...new Map(cards.map((c) => [`${c.module}:${c.id}`, c])).values()],
      };
    };
    const nextBlock = {
      next: S.next ? brief(S.next) : null,
      nextNote: S.next ? undefined : "No review is scheduled from today on.",
      overdue: S.overdue.slice(0, VIEW_ROWS).map(brief),
      overdueCount: S.overdue.length,
      lastHeld: S.lastHeld ? { ...brief(S.lastHeld), heldOn: heldOn(S.lastHeld), interval: S.lastHeld.interval ?? null } : null,
      ...(clause93.due ? { reviewDue: clause93.due } : {}),
      dueNote:
        "The review is due at the interval of the last held review after the day it was held (9.3 rule). \"Overdue\" on " +
        "the page means a scheduled review whose date has passed without being completed.",
    };

    switch (args.view) {
      case "next_review":
        return out({ ...nextBlock, clause93, pageText }, [...(S.next ? [S.next] : []), ...S.overdue, ...(S.lastHeld ? [S.lastHeld] : [])]);
      case "open_actions": {
        const from = args.actionsFrom === "all" ? S.held : S.lastHeld ? [S.lastHeld] : [];
        const ids = new Set(from.map((r) => r.id));
        const list = acts.actions.filter((a) => ids.has(a.reviewId));
        const open = list.filter((a) => a.status !== "Complete");
        const overdue = open.filter((a) => a.dueDate && a.dueDate < startOfUtcDay(at));
        const shown = open.slice(0, VIEW_ROWS);
        return out(
          {
            from: from.length ? (args.actionsFrom === "all" ? `${from.length} held review(s)` : brief(from[0]!)) : null,
            ...(from.length ? {} : { fromNote: "No review has been held yet, so there are no actions from a previous review." }),
            ...(acts.access.read
              ? {
                  linked: list.length,
                  open: open.length,
                  overdue: overdue.length,
                  complete: list.length - open.length,
                  actions: shown.map((a) => actionRow(a, names, byId, at)),
                  ...more(open.length, shown.length),
                }
              : {}),
            actionsNote: acts.note,
          },
          from,
          shown.map((a) => actionCard(a, at))
        );
      }
      case "inputs": {
        const target = args.review ? resolveReview(L.reviews, args.review) : null;
        if (target && "clarify" in target) {
          return { status: "clarify", payload: { status: "clarify", message: "Several reviews match. Ask which one.", options: target.clarify }, cards: [] };
        }
        const r = target?.review ?? S.next ?? S.overdue[0] ?? null;
        return out(
          r
            ? {
                review: brief(r),
                inputsText: readyText(r),
                inputs: inputRows(r),
                notReady: r.inputs.filter((i) => !i.ready).map((i) => i.label),
                inputsNote: "These are the review's own ticks. Ticking an input ready is the user's choice on the review page (Required inputs).",
              }
            : { inputsNote: "No review is scheduled, so there is no inputs checklist to report." },
          r ? [r] : []
        );
      }
      case "readiness": {
        const overdueActions = acts.actions.filter((a) => a.status !== "Complete" && a.dueDate && a.dueDate < startOfUtcDay(at));
        const nextR = S.next ?? S.overdue[0] ?? null;
        return out(
          {
            clause93,
            ...(clause62 ? { clause62 } : { objectivesNote: "This user cannot read KPIs & objectives, so 6.2 was not checked." }),
            ...nextBlock,
            ...(nextR ? { nextInputs: { review: nextR.reference, inputsText: readyText(nextR), notReady: nextR.inputs.filter((i) => !i.ready).map((i) => i.label) } } : {}),
            ...(S.lastHeld
              ? { lastHeldMinutes: S.lastHeld.minutes.length ? `${S.lastHeld.minutes.length} minutes file(s) attached` : "No minutes attached to the last held review" }
              : {}),
            ...(acts.access.read
              ? {
                  overdueActions: overdueActions.length,
                  overdueActionRows: overdueActions.slice(0, VIEW_ROWS).map((a) => actionRow(a, names, byId, at)),
                }
              : {}),
            actionsNote: acts.note,
            readinessNote:
              "Report the 9.3 (and 6.2) result in the strip's words, then what stands in the way: overdue reviews, inputs " +
              "not ready, missing minutes, overdue actions. No score or percentage. For readiness across the whole " +
              "standard, get_audit_readiness covers it.",
          },
          [...(S.next ? [S.next] : []), ...S.overdue, ...(S.lastHeld ? [S.lastHeld] : [])],
          overdueActions.slice(0, VIEW_ROWS).map((a) => actionCard(a, at))
        );
      }
      case "prepare_inputs": {
        const target = args.review ? resolveReview(L.reviews, args.review) : null;
        if (target && "clarify" in target) {
          return { status: "clarify", payload: { status: "clarify", message: "Several reviews match. Ask which one.", options: target.clarify }, cards: [] };
        }
        const r = target?.review ?? S.next ?? S.overdue[0] ?? null;
        const pack = await prepareInputs(identity, organizationId, r, S, O?.objectives ?? null, acts, names);
        const { cards: packCards, ...rest } = pack;
        return out(
          { ...rest, ...(r ? {} : { forReviewNote: "No review is scheduled: the pack is for the next review once one is scheduled." }) },
          [...(r ? [r] : []), ...(S.lastHeld ? [S.lastHeld] : [])],
          packCards
        );
      }
      default:
        return out(
          {
            pageText,
            stats: { ...S.summary, total: S.summary.scheduled + S.summary.completed, next: S.next ? iso(S.next.date) : null },
            ...nextBlock,
            clause93,
            ...(clause62 ? { clause62 } : {}),
          },
          [...(S.next ? [S.next] : []), ...S.overdue.slice(0, 10), ...(S.lastHeld ? [S.lastHeld] : [])]
        );
    }
  }

  /**
   * The page's own figures for the organisation block, or null when the user
   * can read neither module. Read-only, like every read here.
   */
  async function snapshot(identity: SecurityIdentity, organizationId: string) {
    const [reviewsOk, objectivesOk] = await Promise.all([canReadReviews(identity), canReadObjectives(identity)]);
    if (!reviewsOk && !objectivesOk) return null;
    const scope = await scopeFor(identity, organizationId);
    const at = now();
    const [L, O] = await Promise.all([
      reviewsOk ? loadReviewsReadOnly(organizationId, scope) : Promise.resolve(null),
      objectivesOk ? loadObjectivesReadOnly(organizationId, scope) : Promise.resolve(null),
    ]);
    const S = L ? scheduleOf(L.reviews, at) : null;
    const clauses = L ? reviewClauses(L.reviews, [], O?.objectives.length ?? 0, iso(at)!) : null;
    return {
      reviews: S
        ? {
            total: S.summary.scheduled + S.summary.completed,
            overdue: S.summary.overdue,
            upcoming: S.summary.upcoming,
            completed: S.summary.completed,
            next: S.next ? `${S.next.reference} on ${formatDay(iso(S.next.date)!)}` : null,
            lastHeld: S.lastHeld ? formatDay(heldOn(S.lastHeld)!) : null,
            clause93: `9.3 ${clauses![0]!.status} (${clauses![0]!.detail})`,
          }
        : null,
      objectives: O
        ? { total: O.objectives.length, clause62: `6.2 ${reviewClauses([], [], O.objectives.length, iso(at)!)[1]!.status}` }
        : null,
      capped: Boolean(L?.capped || O?.capped),
    };
  }

  return { canReadReviews, canReadObjectives, snapshot, queryReviews, getReview, queryObjectives, analytics };
}
