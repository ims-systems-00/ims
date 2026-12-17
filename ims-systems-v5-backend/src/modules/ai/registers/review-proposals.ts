/**
 * ALICE drafts for management reviews and KPIs & objectives. Nothing here
 * writes.
 *
 * Same contract as legal-proposals.ts and training-proposals.ts: each draft is
 * checked the way the real save would be (the permission the module service
 * checks, the module's own zod body schemas, its service rules) and returned
 * as a proposal. The page opens its own form prefilled; the user saves it.
 *
 * Decisions (2026-12-16): ALICE drafts only these seven:
 * - schedule a review (management-reviews create; an interval makes a series);
 * - edit an open review: title, date, time, add attendees (the service checks
 *   `create` for updates; completed reviews are locked);
 * - mark inputs ready: only the inputs the user names, notes in their words;
 * - a follow-up action: a task linked to a review (tasks create);
 * - add an objective (kpi-objectives create);
 * - edit an objective's wording, and set its target / current (kpi-objectives
 *   update; only the creator, as the service checks).
 * She never completes or deletes a review, never touches agenda or minutes
 * files, never removes an attendee, never deletes an objective, never writes
 * decisions or minutes, never runs the input pack task, and never invents
 * titles, dates, attendees, notes, targets or results: she asks.
 *
 * Reads go through review-service.ts (permission, privacy scope, deletedAt),
 * never the module services.
 */
import { z } from "zod";
import type { SecurityIdentity } from "../../../security";
import type { KpiObjective } from "../../kpi-objectives/types";
import { createKpiObjectiveBodySchema, updateKpiObjectiveBodySchema } from "../../kpi-objectives/schemas";
import { formatDay } from "../../live-compliance/lib/dates";
import { createManagementReviewBodySchema, updateManagementReviewBodySchema } from "../../management-reviews/schemas";
import { buildScheduleDates } from "../../management-reviews/services/management-review.service";
import {
  INTERVAL_OCCURRENCES,
  MANAGEMENT_REVIEWS_SOURCE_MODULE,
  REVIEW_INPUTS,
  REVIEW_INTERVALS,
  type ManagementReview,
  type ReviewInterval,
} from "../../management-reviews/types";
import { TASK_PRIORITIES } from "../../tasks/types";
import { createTaskBodySchema } from "../../tasks/schemas";
import {
  KPI_MEASURES_ON_PAGE,
  loadObjectivesReadOnly,
  loadReviewsReadOnly,
  objectiveHref,
  resolveReview,
  reviewClauses,
  reviewHref,
} from "./review-service";
import { isResult, person, schemaIssues, type DraftResult, type RegisterDraft, type RegisterDraftChange } from "./proposals";
import { resolveRegisterScope, type RegisterScope } from "./scope";
import { allows, nameMaps, resolveName, type AliceRegisters } from "./service";
import { isObjectId, normalise, wordsMatch } from "./training-compile";

// ── Arguments ──────────────────────────────────────────────────────────────

const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const day = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional()
);
const time = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)").optional()
);
const names = z.array(z.string().trim().min(1).max(120)).max(30).optional();
const why = opt(300);
const num = z.preprocess((v) => (typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v), z.number().optional());
const reviewKey = { review: opt(200), which: z.enum(["next", "last", "overdue"]).optional(), id: opt(40) };
const objectiveKey = { objective: opt(200), id: opt(40) };

export const proposeScheduleReviewArgsSchema = z.object({
  title: opt(200),
  date: day,
  time,
  interval: z.enum(REVIEW_INTERVALS).optional(),
  attendeeNames: names,
  privacy: z.enum(["Organisational", "Business unit"]).optional(),
  unitName: opt(120),
  reason: why,
});

export const proposeUpdateReviewArgsSchema = z.object({
  ...reviewKey,
  title: opt(200),
  date: day,
  time,
  clearTime: z.boolean().optional(),
  addAttendeeNames: names,
  reason: why,
});

export const proposeReviewInputsArgsSchema = z.object({
  ...reviewKey,
  inputs: z
    .array(
      z.object({
        /** The input as the user named it: its key or words of its label ("audit results"). */
        input: z.string().trim().min(1).max(120),
        ready: z.boolean().optional(),
        /** The user's own words. */
        note: opt(1000),
      })
    )
    .max(REVIEW_INPUTS.length)
    .optional(),
  reason: why,
});

export const proposeReviewActionArgsSchema = z.object({
  ...reviewKey,
  name: opt(300),
  description: opt(2000),
  dueDate: day,
  assigneeName: opt(120),
  priority: z.enum(TASK_PRIORITIES).optional(),
  reason: why,
});

export const proposeAddObjectiveArgsSchema = z.object({
  statement: opt(4000),
  privacy: z.enum(["Organisational", "Business unit"]).optional(),
  unitName: opt(120),
  reason: why,
});

export const proposeUpdateObjectiveArgsSchema = z.object({ ...objectiveKey, statement: opt(4000), reason: why });

export const proposeObjectiveMeasuresArgsSchema = z.object({
  ...objectiveKey,
  target: num,
  current: num,
  unit: opt(100),
  reason: why,
});

/** Things ALICE never drafts, if the model tries to pass them to a draft tool. */
const NEVER_KEYS = [
  "complete",
  "completed",
  "markCompleted",
  "delete",
  "deleted",
  "deletedAt",
  "remove",
  "removeAttendee",
  "removeAttendeeNames",
  "attendees",
  "minutes",
  "agenda",
  "attachments",
  "decisions",
  "outcome",
  "deleteObjective",
  "runPack",
];

const NEVER_MESSAGE =
  "ALICE does not do this. Completing or deleting a review, adding or removing agenda and minutes files, removing an " +
  "attendee, deleting an objective and recording decisions or minutes are done by the user on the page. Tell the user " +
  "which button to press; do not draft it.";

// ── Helpers ────────────────────────────────────────────────────────────────

function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join(", ")}. Do not make these up.` };
}

const iso = (d: Date | null | undefined) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const dayText = (d: Date | null | undefined) => (iso(d) ? formatDay(iso(d)!) : "no date");
const readyText = (r: ManagementReview) => `${r.inputs.filter((i) => i.ready).length} of ${r.inputs.length} ready`;

function reviewRecord(r: ManagementReview) {
  return { id: r.id, reference: r.reference, title: r.title, updatedAt: r.updatedAt?.toISOString?.() ?? null, href: reviewHref(r.id) };
}
function objectiveRecord(o: KpiObjective) {
  return { id: o.id, reference: o.reference, title: o.value.slice(0, 120), updatedAt: o.updatedAt?.toISOString?.() ?? null, href: objectiveHref(o.id) };
}

/** 9.3 before → after, as the strip words it; nothing when it does not change. */
function clause93Change(before: ManagementReview[], after: ManagementReview[], today: string): string[] {
  const b = reviewClauses(before, [], 0, today)[0]!;
  const a = reviewClauses(after, [], 0, today)[0]!;
  return b.status === a.status && b.detail === a.detail
    ? []
    : [`9.3 on the compliance strip: ${b.status} ("${b.detail}") → ${a.status} ("${a.detail}").`];
}

/** One input by key or label words; several get a question. */
function resolveInput(words: string): (typeof REVIEW_INPUTS)[number] | { clarify: string[] } | null {
  const n = normalise(words);
  const byKey = REVIEW_INPUTS.find((i) => i.key === words.trim().toLowerCase() || normalise(i.key) === n);
  if (byKey) return byKey;
  const exact = REVIEW_INPUTS.find((i) => normalise(i.label) === n);
  if (exact) return exact;
  const hits = REVIEW_INPUTS.filter((i) => wordsMatch(`${i.label} ${i.key.replace(/-/g, " ")}`, words));
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) return { clarify: hits.map((i) => i.label) };
  return null;
}

/** An objective by id, reference, or statement words; several get a question. */
function resolveObjective(list: KpiObjective[], key: string | undefined, id: string | undefined): KpiObjective | DraftResult {
  if (id && isObjectId(id)) {
    const o = list.find((x) => x.id === id);
    if (o) return o;
  }
  if (!key) return ask(["which objective (its KPI- reference or words of it)"], "No objective named.");
  const k = key.trim().toUpperCase();
  const byRef = list.filter((o) => o.reference.toUpperCase() === k || (k.startsWith("KPI-") && o.reference.toUpperCase().startsWith(k)));
  if (byRef.length === 1) return byRef[0]!;
  const hits = list.filter((o) => wordsMatch(o.value, key));
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) {
    const options = hits.slice(0, 8).map((o) => `${o.reference} ${o.value.slice(0, 80)}`);
    return { status: "clarify", message: `Which objective do you mean: ${options.join("; ")}?`, detail: { options } };
  }
  return { status: "not_found", message: `No objective you can see matches "${key}".` };
}

export type ReviewProposals = ReturnType<typeof createReviewProposals>;

export function createReviewProposals(deps: { registers: AliceRegisters }) {
  const { registers } = deps;
  const authorizer = registers.authorizer;
  const now = () => registers.now?.() ?? new Date();
  const today = () => iso(now())!;
  const scopeFor = (identity: SecurityIdentity, organizationId: string) =>
    resolveRegisterScope(registers.recordScope, identity, organizationId);

  async function can(
    identity: SecurityIdentity,
    resource: "management-reviews" | "kpi-objectives" | "tasks",
    action: "create" | "update",
    label: string
  ): Promise<DraftResult | null> {
    if (!(await allows(authorizer, identity, resource))) return { status: "forbidden", message: `You do not have access to ${label}.` };
    if (!(await allows(authorizer, identity, resource, action))) {
      return { status: "forbidden", message: `You can view ${label} but not change them, so ALICE cannot draft this for you.` };
    }
    return null;
  }

  function refuseNever(raw: unknown): DraftResult | null {
    if (raw && typeof raw === "object" && NEVER_KEYS.some((k) => k in (raw as object))) {
      return { status: "invalid", message: NEVER_MESSAGE };
    }
    return null;
  }

  /** Exactly one review the user can see; a series sharing its title gets a question. */
  async function oneReview(
    identity: SecurityIdentity,
    organizationId: string,
    key: { review?: string; which?: "next" | "last" | "overdue"; id?: string }
  ): Promise<{ review: ManagementReview; all: ManagementReview[] } | DraftResult> {
    const scope = await scopeFor(identity, organizationId);
    const { reviews } = await loadReviewsReadOnly(organizationId, scope);
    if (key.review || key.id) {
      const found = resolveReview(reviews, key.review ?? "", key.id);
      if (!found) return { status: "not_found", message: `No management review you can see matches "${key.review ?? key.id}".` };
      if ("clarify" in found) {
        return { status: "clarify", message: `Which review do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
      }
      return { review: found.review, all: reviews };
    }
    if (!key.which) return ask(["which review (its MR- reference, title and date, or 'the next one')"], "No review named.");
    const dayStart = Date.parse(`${today()}T00:00:00.000Z`);
    const open = reviews.filter((r) => !r.completed.status).sort((a, b) => a.date.getTime() - b.date.getTime());
    const held = reviews.filter((r) => r.completed.status).sort((a, b) => (iso(b.completed.on ?? b.date) ?? "").localeCompare(iso(a.completed.on ?? a.date) ?? ""));
    const pick =
      key.which === "last" ? held[0] : key.which === "overdue" ? open.find((r) => r.date.getTime() < dayStart) : open.find((r) => r.date.getTime() >= dayStart);
    if (!pick) return { status: "not_found", message: key.which === "last" ? "No review has been held yet." : key.which === "overdue" ? "No review is overdue." : "No review is scheduled from today on." };
    return { review: pick, all: reviews };
  }

  const locked = (r: ManagementReview): DraftResult => ({
    status: "blocked",
    message: `${r.reference} was completed on ${dayText(r.completed.on)} and is locked: it can no longer be changed.`,
  });

  async function attendeeIds(organizationId: string, list: string[] | undefined): Promise<{ ids: string[]; names: string[] } | DraftResult> {
    const ids: string[] = [];
    const shown: string[] = [];
    for (const n of list ?? []) {
      const who = await person(organizationId, n, "attendeeNames");
      if (isResult(who)) return who;
      if (who.id && !ids.includes(who.id)) {
        ids.push(who.id);
        shown.push(who.name ?? n);
      }
    }
    return { ids, names: shown };
  }

  async function unitIn(organizationId: string, name: string, scope: RegisterScope): Promise<{ id: string; name: string } | DraftResult> {
    const r = await resolveName(organizationId, "unit", "unitName", name);
    if ("clarify" in r) return { status: "clarify", message: String(r.clarify.question), detail: r.clarify };
    if ("none" in r) return { status: "zero_results", message: r.none };
    const id = r.ids[0]!;
    if (scope.mode !== "all" && !scope.businessUnitIds.includes(id)) {
      return { status: "forbidden", message: `"${name}" is not one of your business units.` };
    }
    const n = await nameMaps(organizationId, [], [id]);
    return { id, name: n.unit(id) };
  }

  // ── schedule a review ────────────────────────────────────────────────────

  async function scheduleReview(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeScheduleReviewArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "management-reviews", "create", "management reviews");
    if (denied) return denied;
    const privacy = args.privacy ?? (args.unitName ? "Business unit" : "Organisational");
    const missing = [
      ...(args.title ? [] : ["the review's title"]),
      ...(args.date ? [] : ["the date of the (first) review"]),
      ...(args.interval ? [] : ["how often it repeats: Monthly, Quarterly, Half yearly or Yearly (Yearly schedules one review)"]),
      ...(privacy === "Business unit" && !args.unitName ? ["which business unit it is for"] : []),
    ];
    if (missing.length) return ask(missing, "To schedule a management review ALICE needs it from you.");

    const scope = await scopeFor(identity, organizationId);
    let unit: { id: string; name: string } | null = null;
    if (privacy === "Business unit") {
      const u = await unitIn(organizationId, args.unitName!, scope);
      if (isResult(u)) return u;
      unit = u;
    }
    const people = await attendeeIds(organizationId, args.attendeeNames);
    if (isResult(people)) return people;

    const fields = {
      title: args.title!,
      date: args.date!,
      interval: args.interval!,
      privacy,
      ...(unit ? { businessUnitId: unit.id } : {}),
      ...(args.time ? { time: args.time } : {}),
      ...(people.ids.length ? { attendees: people.ids } : {}),
    };
    const parsed = createManagementReviewBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const interval = args.interval as ReviewInterval;
    const dates = buildScheduleDates(new Date(`${args.date}T00:00:00.000Z`), interval);
    const { reviews } = await loadReviewsReadOnly(organizationId, scope);
    const at = today();
    const drafted = dates.map(
      (d, i) =>
        ({
          id: `draft-${i}`,
          reference: "",
          title: args.title!,
          date: d,
          interval,
          privacy,
          attendees: people.ids,
          agenda: [],
          minutes: [],
          inputs: REVIEW_INPUTS.map((x) => ({ key: x.key, label: x.label, ready: false })),
          completed: { status: false, by: null, on: null },
        }) as unknown as ManagementReview
    );
    const sameDay = reviews.filter((r) => !r.completed.status && dates.some((d) => iso(d) === iso(r.date)));
    const count = INTERVAL_OCCURRENCES[interval];
    const warnings = [
      count > 1
        ? `"${interval}" schedules ${count} separate reviews in one go: ${dates.map((d) => dayText(d)).join(", ")}. Each can be moved or deleted on its own later.`
        : `This schedules one review on ${dayText(dates[0])}.`,
      ...(iso(dates[0]) !== args.date ? [`${formatDay(args.date!)} is a weekend: the app moves it to ${dayText(dates[0])}.`] : []),
      ...(args.date! < at ? ["The date is in the past: the review will show as Overdue until it is completed."] : []),
      ...(people.ids.length
        ? [`${people.names.join(", ")} will get one notification for the whole series, and a calendar entry for each date.`]
        : ["No attendees yet: they can be added in the form or later."]),
      ...(sameDay.length ? [`Already scheduled on the same day: ${sameDay.map((r) => `${r.reference} ${r.title}`).join("; ")}. Check this is not a duplicate.`] : []),
      ...clause93Change(reviews, [...reviews, ...drafted], at),
    ];
    const changes: RegisterDraftChange[] = [
      { field: "title", label: "Title", before: null, after: parsed.data.title },
      { field: "date", label: count > 1 ? "First review" : "Date", before: null, after: dayText(dates[0]) },
      ...(args.time ? [{ field: "time", label: "Time", before: null, after: args.time }] : []),
      { field: "interval", label: "Repeats", before: null, after: count > 1 ? `${interval} (${count} reviews)` : interval },
      { field: "privacy", label: "Privacy", before: null, after: unit ? `Business unit (${unit.name})` : "Organisational" },
      ...(people.names.length ? [{ field: "attendees", label: "Attendees", before: null, after: people.names.join(", ") }] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "create_management_review",
        module: "management_reviews",
        fields: parsed.data,
        labels: { ...(unit ? { [unit.id]: unit.name } : {}), ...Object.fromEntries(people.ids.map((id, i) => [id, people.names[i]!])) },
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── edit an open review ──────────────────────────────────────────────────

  async function updateReview(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeUpdateReviewArgsSchema.parse(raw ?? {});
    // The service checks `create` for every change to a review.
    const denied = await can(identity, "management-reviews", "create", "management reviews");
    if (denied) return denied;
    const found = await oneReview(identity, organizationId, args);
    if (isResult(found)) return found;
    const r = found.review;
    if (r.completed.status) return locked(r);

    const people = await attendeeIds(organizationId, args.addAttendeeNames);
    if (isResult(people)) return people;
    const newPeople = people.ids.filter((id) => !r.attendees.includes(id));
    const patch: Record<string, unknown> = {};
    if (args.title && args.title !== r.title) patch.title = args.title;
    if (args.date && args.date !== iso(r.date)) patch.date = args.date;
    if (args.clearTime) {
      if (r.time) patch.time = null;
    } else if (args.time && args.time !== r.time) patch.time = args.time;
    if (newPeople.length) patch.attendees = [...r.attendees, ...newPeople];
    if (!Object.keys(patch).length) {
      return {
        status: "invalid",
        message: people.ids.length
          ? `Everyone named already attends ${r.reference}. Ask what should change.`
          : `Nothing to change on ${r.reference}: the values given are what it already holds. Ask what should change.`,
      };
    }
    const parsed = updateManagementReviewBodySchema.safeParse(patch);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const at = today();
    const current = await nameMaps(organizationId, r.attendees, []);
    const changes: RegisterDraftChange[] = [
      ...(patch.title ? [{ field: "title", label: "Title", before: r.title, after: String(patch.title) }] : []),
      ...(patch.date ? [{ field: "date", label: "Date", before: dayText(r.date), after: formatDay(String(patch.date)) }] : []),
      ...("time" in patch ? [{ field: "time", label: "Time", before: r.time ?? null, after: patch.time ? String(patch.time) : "(cleared)" }] : []),
      ...(newPeople.length
        ? [{
            field: "attendees",
            label: "Attendees",
            before: r.attendees.map((id) => current.person(id) ?? "Unknown person").join(", ") || "none",
            after: `adds ${people.names.filter((_, i) => newPeople.includes(people.ids[i]!)).join(", ")}`,
          }]
        : []),
    ];
    const moved = patch.date ? { ...r, date: new Date(`${patch.date}T00:00:00.000Z`) } : r;
    const after = found.all.map((x) => (x.id === r.id ? moved : x));
    const series = found.all.filter((x) => x.id !== r.id && x.title === r.title && x.interval === r.interval && !x.completed.status);
    const warnings = [
      ...(patch.date && series.length ? [`Only ${r.reference} moves: the other ${series.length} review(s) in its series keep their dates.`] : []),
      ...(patch.date && String(patch.date) < at ? ["The new date is in the past: the review will show as Overdue until it is completed."] : []),
      ...(patch.date ? clause93Change(found.all, after, at) : []),
      ...(newPeople.length || patch.date || "time" in patch ? ["Its calendar entry is updated when the change is saved."] : []),
      ...(people.ids.length > newPeople.length ? ["Some of the people named already attend."] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "update_management_review",
        module: "management_reviews",
        record: reviewRecord(r),
        fields: parsed.data,
        labels: Object.fromEntries(people.ids.map((id, i) => [id, people.names[i]!])),
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── mark inputs ready ────────────────────────────────────────────────────

  async function reviewInputs(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeReviewInputsArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "management-reviews", "create", "management reviews");
    if (denied) return denied;
    if (!args.inputs?.length) {
      return ask(["which of the 9 inputs to mark (ALICE marks only the inputs the user names)"], "No input named.");
    }
    const found = await oneReview(identity, organizationId, args.review || args.id || args.which ? args : { which: "next" });
    if (isResult(found)) return found;
    const r = found.review;
    if (r.completed.status) return locked(r);

    const out: Array<{ key: string; ready: boolean; note: string | null }> = [];
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = [];
    for (const want of args.inputs) {
      const def = resolveInput(want.input);
      if (!def) return { status: "not_found", message: `"${want.input}" is not one of the 9 review inputs. The inputs are: ${REVIEW_INPUTS.map((i) => i.label).join("; ")}.` };
      if ("clarify" in def) return { status: "clarify", message: `Which input do you mean: ${def.clarify.join("; ")}?`, detail: { options: def.clarify } };
      if (out.some((o) => o.key === def.key)) continue;
      const cur = r.inputs.find((i) => i.key === def.key)!;
      const ready = want.ready ?? true;
      // The service clears a note that is not sent: keep the current one unless the user gave a new one.
      const note = want.note ?? cur.note ?? null;
      if (cur.ready === ready && (want.note === undefined || want.note === cur.note)) continue;
      out.push({ key: def.key, ready, note });
      changes.push({
        field: `inputs.${def.key}`,
        label: def.label,
        before: cur.ready ? "Ready" : "Not ready",
        after: `${ready ? "Ready" : "Not ready"}${want.note ? ` · note: ${want.note}` : ""}`,
      });
      if (want.note === undefined && cur.note) warnings.push(`"${def.label}" keeps its current note.`);
    }
    if (!out.length) return { status: "invalid", message: `Those inputs on ${r.reference} are already as asked. Ask what should change.` };
    const parsed = updateManagementReviewBodySchema.safeParse({ inputs: out });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const changed = { ...r, inputs: r.inputs.map((i) => { const o = out.find((x) => x.key === i.key); return o ? { ...i, ready: o.ready, ...(o.note ? { note: o.note } : {}) } : i; }) };
    const at = today();
    warnings.unshift(`${r.reference} will show "${readyText(changed)}" (now "${readyText(r)}").`);
    warnings.push(
      ...clause93Change(found.all, found.all.map((x) => (x.id === r.id ? changed : x)), at),
      "Marking an input ready records that it is prepared for the meeting. ALICE has not checked the material."
    );
    return {
      status: "ok",
      draft: {
        kind: "management_review_inputs",
        module: "management_reviews",
        record: reviewRecord(r),
        fields: parsed.data,
        labels: {},
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── follow-up action (a task linked to the review) ───────────────────────

  async function reviewAction(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeReviewActionArgsSchema.parse(raw ?? {});
    if (!(await allows(authorizer, identity, "management-reviews"))) return { status: "forbidden", message: "You do not have access to management reviews." };
    if (!(await allows(authorizer, identity, "tasks", "create"))) {
      return { status: "forbidden", message: "You do not have permission to create tasks, so ALICE cannot draft an action." };
    }
    const missing = [
      ...(args.review || args.id || args.which ? [] : ["which review the action comes from"]),
      ...(args.name ? [] : ["what the action is, in their words"]),
      ...(args.dueDate ? [] : ["when it is due"]),
    ];
    if (missing.length) return ask(missing, "To draft an action from a review ALICE needs it from you.");
    const found = await oneReview(identity, organizationId, args);
    if (isResult(found)) return found;
    const r = found.review;
    const who = await person(organizationId, args.assigneeName, "assigneeName");
    if (isResult(who)) return who;
    const parsed = createTaskBodySchema.safeParse({
      name: args.name,
      ...(args.description ? { description: args.description } : {}),
      dueDate: args.dueDate,
      ...(args.priority ? { priority: args.priority } : {}),
      teamPriority: false,
      ...(who.id ? { assigneeIds: [who.id] } : {}),
      source: { moduleType: MANAGEMENT_REVIEWS_SOURCE_MODULE, moduleId: r.id },
    });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const at = today();
    const warnings = [
      `It is linked to ${r.reference} and appears under its Linked tasks${r.completed.status ? " (the review is completed, so this is an action from it)" : ""}.`,
      ...(args.dueDate! < at ? ["The due date is in the past: the task will show as overdue."] : []),
      ...(who.id ? [] : ["No assignee: the task is yours until it is assigned."]),
      ...(who.id ? [`${who.name} will be notified when the task is saved.`] : []),
      ...(args.description ? [] : ["The task form needs a description: ALICE leaves it for you to write."]),
    ];
    return {
      status: "ok",
      draft: {
        kind: "review_action_task",
        module: "management_reviews",
        record: reviewRecord(r),
        fields: { ...parsed.data, dueDate: args.dueDate },
        labels: who.id ? { [who.id]: who.name ?? args.assigneeName ?? "" } : {},
        changes: [
          { field: "name", label: "New task", before: null, after: parsed.data.name },
          { field: "dueDate", label: "Due", before: null, after: formatDay(args.dueDate!) },
          ...(who.id ? [{ field: "assignee", label: "Assignee", before: null, after: who.name ?? "" }] : []),
          ...(args.priority ? [{ field: "priority", label: "Priority", before: null, after: args.priority }] : []),
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
        tasks: [
          {
            name: parsed.data.name,
            ...(args.description ? { description: args.description } : {}),
            ...(who.id ? { assigneeId: who.id, assigneeName: who.name } : {}),
            dueDate: args.dueDate!,
            sourceId: r.id,
            sourceRef: r.reference,
          },
        ],
      },
    };
  }

  // ── objectives ───────────────────────────────────────────────────────────

  async function addObjective(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeAddObjectiveArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "kpi-objectives", "create", "KPIs & objectives");
    if (denied) return denied;
    const privacy = args.privacy ?? (args.unitName ? "Business unit" : "Organisational");
    const missing = [
      ...(args.statement ? [] : ["the objective, in their words"]),
      ...(privacy === "Business unit" && !args.unitName ? ["which business unit it is for"] : []),
    ];
    if (missing.length) return ask(missing, "To add an objective ALICE needs it from you.");
    const scope = await scopeFor(identity, organizationId);
    let unit: { id: string; name: string } | null = null;
    if (privacy === "Business unit") {
      const u = await unitIn(organizationId, args.unitName!, scope);
      if (isResult(u)) return u;
      unit = u;
    }
    const parsed = createKpiObjectiveBodySchema.safeParse({ value: args.statement, privacy, ...(unit ? { businessUnitId: unit.id } : {}) });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const { objectives } = await loadObjectivesReadOnly(organizationId, scope);
    const dup = objectives.find((o) => normalise(o.value) === normalise(parsed.data.value));
    if (dup) return { status: "blocked", message: `${dup.reference} already says this. Change its wording instead of adding it again.` };
    const warnings = [
      "It is saved as a statement: the KPIs & objectives page records no due date, owner or status for it.",
      ...(objectives.length ? [] : ["This is the first objective: 6.2 on the compliance strip changes from Not started to Sustained (\"1 objective recorded\")."]),
      ...(unit ? [`The Heads of Service of ${unit.name} are notified when it is saved.`] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "create_kpi_objective",
        module: "kpi_objectives",
        fields: parsed.data,
        labels: unit ? { [unit.id]: unit.name } : {},
        changes: [
          { field: "value", label: "KPI/Objective", before: null, after: parsed.data.value },
          { field: "privacy", label: "Privacy", before: null, after: unit ? `Business unit (${unit.name})` : "Organisational" },
        ],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  /** One objective the user can see and, as the service requires, created themselves. */
  async function ownObjective(identity: SecurityIdentity, organizationId: string, key: { objective?: string; id?: string }): Promise<KpiObjective | DraftResult> {
    const scope = await scopeFor(identity, organizationId);
    const { objectives } = await loadObjectivesReadOnly(organizationId, scope);
    const o = resolveObjective(objectives, key.objective, key.id);
    if (isResult(o)) return o;
    if (o.createdBy !== identity.subjectId) {
      const n = await nameMaps(organizationId, [o.createdBy], []);
      return { status: "blocked", message: `Only the person who added ${o.reference} (${n.person(o.createdBy)}) can change it.` };
    }
    return o;
  }

  async function updateObjective(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeUpdateObjectiveArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "kpi-objectives", "update", "KPIs & objectives");
    if (denied) return denied;
    const o = await ownObjective(identity, organizationId, args);
    if (isResult(o)) return o;
    if (!args.statement) return ask(["the new wording, in their words"], `To change ${o.reference} ALICE needs it from you.`);
    if (normalise(args.statement) === normalise(o.value)) return { status: "invalid", message: `${o.reference} already says this.` };
    const parsed = updateKpiObjectiveBodySchema.safeParse({ value: args.statement });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    return {
      status: "ok",
      draft: {
        kind: "update_kpi_objective",
        module: "kpi_objectives",
        record: objectiveRecord(o),
        fields: parsed.data,
        labels: {},
        changes: [{ field: "value", label: "KPI/Objective", before: o.value, after: parsed.data.value! }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings: ["The page keeps no history of the wording: the old text will not be visible after saving."],
      },
    };
  }

  async function objectiveMeasures(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeObjectiveMeasuresArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "kpi-objectives", "update", "KPIs & objectives");
    if (denied) return denied;
    const o = await ownObjective(identity, organizationId, args);
    if (isResult(o)) return o;
    if (args.target == null && args.current == null && args.unit == null) {
      return ask(["the target, the current value and the unit, as the user gives them"], `To set measures on ${o.reference} ALICE needs them from you.`);
    }
    const hasTarget = o.targetValue > 0;
    if (args.target == null && !hasTarget) return ask(["the target (it has none yet)"], `${o.reference} has no target.`);
    const target = args.target ?? o.targetValue;
    const current = args.current ?? o.currentValue;
    if (current > target) {
      return { status: "invalid", message: `The current value (${current}) cannot be more than the target (${target}): the app refuses it. Ask the user to check the figures.` };
    }
    const patch = {
      ...(args.target != null && args.target !== o.targetValue ? { targetValue: args.target } : {}),
      ...(args.current != null && args.current !== o.currentValue ? { currentValue: args.current } : {}),
      ...(args.unit != null && args.unit !== o.unit ? { unit: args.unit } : {}),
    };
    if (!Object.keys(patch).length) return { status: "invalid", message: `${o.reference} already has these values.` };
    const parsed = updateKpiObjectiveBodySchema.safeParse(patch);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const u = args.unit ?? o.unit;
    const show = (t: number, c: number, unit: string) => (t > 0 ? `${c} of ${t}${unit ? ` ${unit}` : ""}` : "none");
    return {
      status: "ok",
      draft: {
        kind: "kpi_objective_measures",
        module: "kpi_objectives",
        record: objectiveRecord(o),
        fields: parsed.data,
        labels: {},
        changes: [{ field: "measure", label: "Current of target", before: show(o.targetValue, o.currentValue, o.unit), after: show(target, current, u) }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings: [
          "These are the figures the user gave. ALICE has not checked them against any record.",
          ...(KPI_MEASURES_ON_PAGE ? [] : ["The KPIs & objectives page does not show target and current yet."]),
          "The app records no due date or status, so this does not make the objective on or off track.",
        ],
      },
    };
  }

  return { scheduleReview, updateReview, reviewInputs, reviewAction, addObjective, updateObjective, objectiveMeasures };
}
