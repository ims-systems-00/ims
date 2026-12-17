/**
 * ALICE drafts for Training & competency: record a result, people (add,
 * edit, external attendee, leaver), exemptions, book a session, change a
 * session (edit, cancel, complete), courses, the courses on a role,
 * settings, and session invitations. Nothing here writes.
 *
 * Same contract as supplier-proposals.ts and inventory-proposals.ts: each
 * draft is checked the way the real save would be (the `training` create
 * permission, which the training service checks for every write; the
 * module's own zod body schemas and rules: validateRecord, validatePerson,
 * validateCompetencyInput, validateSettingsInput) and returned as a
 * proposal. The hub opens its own sheet, form, confirm or Invite dialog
 * prefilled; the user saves or sends it.
 *
 * Data is read with loadTrainingReadOnly (never the training service, whose
 * reads write). Effects are worked out by applying the change to that
 * in-memory model and running the app's rules again (requirements, cells,
 * gaps, plan, isCompetent), so before → after figures match the hub.
 *
 * Decisions (2026-12-15): ALICE never verifies a result, never sends an
 * invitation or reminder (the user presses Send), never acknowledges a
 * policy for someone, never answers an RSVP, never archives a course or
 * removes a role (both need the delete permission and stay in the hub), and
 * never invents dates, certificate references, results, providers,
 * verifiers or exemption reasons: she asks.
 */
import { z } from "zod";
import type { Authorizer, SecurityIdentity } from "../../../security";
import {
  activePeople,
  addDays,
  findCompetency,
  findRole,
  gaps as appGaps,
  isCompetent,
  isoDate,
  matrixRow,
  plan as appPlan,
  todayUtc,
  validateCompetencyInput,
  validatePerson,
  validateRecord,
  validateSettingsInput,
} from "../../training/lib/training-rules";
import {
  completeSessionBodySchema,
  createCompetencyBodySchema,
  createExternalBodySchema,
  createPersonBodySchema,
  createRecordBodySchema,
  createSessionBodySchema,
  cancelSessionBodySchema,
  exemptBodySchema,
  inviteSessionBodySchema,
  leaverBodySchema,
  updateCompetencyBodySchema,
  updatePersonBodySchema,
  updateRoleBodySchema,
  updateSessionBodySchema,
  updateSettingsBodySchema,
} from "../../training/schemas";
import {
  TRAINING_EVIDENCE_TYPES,
  type TrainingCompetency,
  type TrainingEvidenceType,
  type TrainingModel,
  type TrainingPerson,
  type TrainingRecord,
  type TrainingRole,
  type TrainingSession,
} from "../../training/types";
import { getInventoryAssetModel } from "../../inventory/repositories/inventory-asset.model";
import { resolvePersonIdsByName } from "../lib/resolve-directory";
import { clampedInt } from "../tools/schemas";
import { schemaIssues, type DraftResult, type RegisterDraft, type RegisterDraftChange } from "./proposals";
import { allows } from "./service";
import { normalise, wordsMatch } from "./training-compile";
import { TRAINING_RECORD_RESULTS, TRAINING_STATE_LABELS } from "./training-schemas";
import {
  courseMatches,
  loadTrainingReadOnly,
  personFigures,
  resolveCourse,
  resolvePerson,
  stateWord,
  trainingCourseHref,
  trainingPersonHref,
  trainingSessionHref,
  type LoadedTraining,
} from "./training-service";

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
const key = z.string().trim().min(1).max(200);
const names = z.array(z.string().trim().min(1).max(200)).max(50).optional();
const reason = opt(600);

const OUTCOME_RESULTS = ["Pass", "Pass with observations", "Fail", "Absent"] as const;

// ── tool arguments ───────────────────────────────────────────────────────────

export const proposeTrainingRecordArgsSchema = z.object({
  person: key,
  course: key,
  /** The date it was completed (YYYY-MM-DD). Ask; never guess. */
  date: dateText,
  result: ci(TRAINING_RECORD_RESULTS).optional(),
  provider: opt(200),
  /** Certificate or card number, as the user gives it. */
  ref: opt(200),
  note: opt(2000),
  reason,
});

export const proposeAddTrainingPersonArgsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  site: opt(200),
  roles: names,
  manager: opt(200),
  start: dateText,
  email: opt(200),
  /** Courses required of this person beyond their roles. */
  extraCourses: names,
  reason,
});

export const proposeUpdateTrainingPersonArgsSchema = z.object({
  person: key,
  name: opt(200),
  email: opt(200),
  site: opt(200),
  manager: opt(200),
  start: dateText,
  /** The full list of roles, replacing the current one. */
  roles: names,
  addRoles: names,
  removeRoles: names,
  addCourses: names,
  removeCourses: names,
  status: ci(["Active", "Pre-start"] as const).optional(),
  reason,
});

export const proposeExternalAttendeeArgsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: opt(200),
  company: opt(200),
  reason,
});

export const proposeTrainingLeaverArgsSchema = z.object({
  person: key,
  /** Their last day (YYYY-MM-DD). Ask; never guess. */
  date: dateText,
  reason,
});

export const EXEMPTION_ACTIONS = ["exempt", "apply_again"] as const;

export const proposeTrainingExemptionArgsSchema = z.object({
  person: key,
  course: key,
  action: ci(EXEMPTION_ACTIONS).default("exempt"),
  /** Why the course does not apply, in the user's words. Ask; never write it. */
  why: opt(1000),
  reason,
});

const sessionDetails = {
  time: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().regex(/^\d{1,2}:\d{2}$/, "Use HH:MM").optional()),
  durationMinutes: clampedInt(0, 24 * 60).optional(),
  location: opt(500),
  trainer: opt(200),
  provider: opt(200),
  cost: z.coerce.number().min(0).max(10_000_000).optional(),
  note: opt(4000),
};

export const proposeBookTrainingSessionArgsSchema = z.object({
  course: key,
  date: dateText,
  ...sessionDetails,
  /** Names; default: the plan's unbooked people for this course. */
  attendees: z.array(key).max(200).optional(),
  reason,
});

export const SESSION_ACTIONS = ["edit", "cancel", "complete"] as const;

export const proposeChangeTrainingSessionArgsSchema = z.object({
  /** Session id, or the course words. */
  session: key,
  /** The session's current date, when the course has several. */
  sessionDate: dateText,
  action: ci(SESSION_ACTIONS),
  // edit
  newDate: dateText,
  ...sessionDetails,
  addAttendees: z.array(key).max(200).optional(),
  removeAttendees: z.array(key).max(200).optional(),
  // cancel
  cancelReason: opt(1000),
  // complete
  outcomes: z
    .array(
      z.object({
        person: key,
        result: ci(OUTCOME_RESULTS),
        ref: opt(200),
        note: opt(2000),
      })
    )
    .max(500)
    .optional(),
  /** Only when the user says everyone not named passed. */
  everyoneElsePassed: z.boolean().optional(),
  reason,
});

export const proposeTrainingCourseArgsSchema = z.object({
  /** An existing course to edit; leave out to add a new one. */
  course: opt(200),
  name: opt(200),
  /** Renewal period in months; 0 = never expires. */
  renewalMonths: clampedInt(0, 240).optional(),
  /** Evidence words ("certificate", "attendance", "licence"). */
  evidence: opt(100),
  basis: opt(500),
  /** Inventory equipment categories this course makes someone competent for (full list). */
  covers: names,
  addCovers: names,
  removeCovers: names,
  description: opt(4000),
  provider: opt(200),
  reason,
});

export const proposeTrainingRoleArgsSchema = z
  .object({
    role: key,
    addMandatory: names,
    addDesirable: names,
    remove: names,
    reason,
  })
  .refine((a) => a.addMandatory?.length || a.addDesirable?.length || a.remove?.length, {
    message: "Say which courses to add to the role or remove from it.",
  });

export const proposeTrainingSettingsArgsSchema = z
  .object({
    leadDays: clampedInt(0, 365).optional(),
    inductionDays: clampedInt(0, 90).optional(),
    reminderDays: z.array(z.coerce.number().int().min(0).max(90)).max(10).optional(),
    allowSelfUpload: z.boolean().optional(),
    requireVerification: z.boolean().optional(),
    reason,
  })
  .refine(
    (a) => a.leadDays != null || a.inductionDays != null || a.reminderDays || a.allowSelfUpload != null || a.requireVerification != null,
    { message: "Say which setting to change." }
  );

export const proposeTrainingInviteArgsSchema = z.object({
  session: key,
  sessionDate: dateText,
  /** Attendees to invite; default: those not yet sent one. */
  people: z.array(key).max(200).optional(),
  reason,
});

// ── helpers ──────────────────────────────────────────────────────────────────

const RESULT_STATUSES = new Set(["ok", "forbidden", "not_found", "invalid", "clarify", "blocked", "zero_results"]);
/** A training person or session also has a `status`: check the value. */
const isResult = (v: unknown): v is DraftResult =>
  Boolean(v && typeof v === "object" && RESULT_STATUSES.has(String((v as { status?: unknown }).status)));

/** Every missing value is named, so ALICE asks for it rather than inventing it. */
function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join("; ")}. Do not make these up.` };
}

const shown = (v: unknown): string | null =>
  v === null || v === undefined || v === "" ? null : Array.isArray(v) ? (v.length ? v.join(", ") : null) : String(v);

const list = (xs: string[], max = 10) => (xs.length > max ? `${xs.slice(0, max).join(", ")} and ${xs.length - max} more` : xs.join(", "));

/** The user's evidence words → the hub's fixed list. */
const EVIDENCE_WORDS: Array<[RegExp, TrainingEvidenceType]> = [
  [/licen[cs]e|card|ticket|cpcs|npors|cscs|ipaf|pasma/i, "Licence / card"],
  [/acknowledg|read (and|&) understood|policy|sign[- ]?off/i, "Acknowledgement"],
  [/attendance|register|sign[- ]?in|attended/i, "Attendance record"],
  [/observ|on the job|witness/i, "Observation"],
  [/assess|test|exam|quiz|practical/i, "Assessment"],
  [/certif|cert\b/i, "Certificate"],
];

export function evidenceOf(words: string): TrainingEvidenceType | null {
  const exact = TRAINING_EVIDENCE_TYPES.find((t) => t.toLowerCase() === words.trim().toLowerCase());
  if (exact) return exact;
  return EVIDENCE_WORDS.find(([re]) => re.test(words))?.[1] ?? null;
}

const stateLabel = (M: TrainingModel, p: TrainingPerson, comp: TrainingCompetency, at: Date): string => {
  const c = matrixRow(M, p, at).find((x) => x.req.comp.id === comp.id);
  if (!c) return "not required";
  const label = TRAINING_STATE_LABELS[stateWord(c.st)];
  if (!c.next) return label;
  return c.st === "over" ? `${label} ${c.next}` : c.st === "ok" ? `${label} until ${c.next}` : c.st === "soon" ? `${label} (${c.next})` : label;
};

/** The hub's gap counts (mandatory, active people), by state. */
function gapCounts(M: TrainingModel, at: Date) {
  const g = appGaps(M, at);
  const by = (st: string) => g.filter((x) => x.st === st).length;
  return { total: g.length, missing: by("none"), expired: by("over"), due_soon: by("soon"), induction_window: by("grace") };
}

/**
 * Before → after in the hub's words. The hub's "Missing" card counts never
 * recorded and induction window together, so the two are named apart here.
 */
function gapShift(before: ReturnType<typeof gapCounts>, after: ReturnType<typeof gapCounts>): string {
  const parts = (
    [
      ["Never recorded", "missing"],
      ["Induction window", "induction_window"],
      ["Expired", "expired"],
      ["Due soon", "due_soon"],
    ] as const
  )
    .filter(([, k]) => before[k] !== after[k])
    .map(([label, k]) => `${label} ${before[k]} → ${after[k]}`);
  if (!parts.length) return `Gaps across the organisation stay at ${before.total}.`;
  return before.total === after.total
    ? `Gaps across the organisation stay at ${before.total} (${parts.join(", ")}).`
    : `Gaps across the organisation: ${before.total} → ${after.total} (${parts.join(", ")}).`;
}

/** Who changes state for a course when the model changes (active people). */
function stateChanges(before: TrainingModel, after: TrainingModel, at: Date, only?: (p: TrainingPerson) => boolean): string[] {
  const out: string[] = [];
  for (const p of activePeople(after)) {
    if (only && !only(p)) continue;
    const pb = before.people.find((x) => x.id === p.id);
    const rowB = pb ? matrixRow(before, pb, at) : [];
    const rowA = matrixRow(after, p, at);
    const ids = new Set([...rowB, ...rowA].map((c) => c.req.comp.id));
    for (const id of ids) {
      const b = rowB.find((c) => c.req.comp.id === id);
      const a = rowA.find((c) => c.req.comp.id === id);
      const wb = b ? (b.req.level === "desirable" ? `${TRAINING_STATE_LABELS[stateWord(b.st)]} (desirable)` : TRAINING_STATE_LABELS[stateWord(b.st)]) : "not required";
      const wa = a ? (a.req.level === "desirable" ? `${TRAINING_STATE_LABELS[stateWord(a.st)]} (desirable)` : TRAINING_STATE_LABELS[stateWord(a.st)]) : "not required";
      if (wb !== wa) out.push(`${p.name}: ${(a ?? b)!.req.comp.name} ${wb} → ${wa}`);
    }
  }
  return out;
}

const withPerson = (M: TrainingModel, p: TrainingPerson): TrainingModel => ({
  ...M,
  people: M.people.some((x) => x.id === p.id) ? M.people.map((x) => (x.id === p.id ? p : x)) : [...M.people, p],
});

function personRecord(p: TrainingPerson) {
  return { id: p.id, reference: "", title: p.name, updatedAt: p.updatedAt || null, href: trainingPersonHref(p.id) };
}

function sessionRecord(M: TrainingModel, s: TrainingSession) {
  const comp = findCompetency(M, s.cid);
  return { id: s.id, reference: "", title: `${comp?.name ?? "Training"} · ${s.date}`, updatedAt: s.updatedAt || null, href: trainingSessionHref(s.id) };
}

function draft(
  kind: RegisterDraft["kind"],
  parts: Omit<RegisterDraft, "kind" | "module" | "warnings" | "reason"> & { warnings: string[]; reason?: string | undefined }
): DraftResult {
  const { reason: why, ...rest } = parts;
  return { status: "ok", draft: { kind, module: "training", ...rest, ...(why ? { reason: why } : {}) } };
}

const NOT_FOUND_PERSON = (key: string) =>
  `No one called "${key}" in this organisation's training matrix. Check the name. If they have just joined, the hub adds organisation members to the matrix when it is next opened.`;

// ── drafts ───────────────────────────────────────────────────────────────────

export type TrainingProposals = ReturnType<typeof createTrainingProposals>;

export function createTrainingProposals(deps: { authorizer: Authorizer; now?: () => Date }) {
  const { authorizer } = deps;
  const today = (): Date => {
    if (!deps.now) return todayUtc();
    const t = deps.now();
    return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  };

  /** Training read + the create permission every training write checks. */
  async function writable(identity: SecurityIdentity): Promise<DraftResult | null> {
    if (!(await allows(authorizer, identity, "training"))) {
      return { status: "forbidden", message: "You do not have access to Training & competency." };
    }
    if (!(await allows(authorizer, identity, "training", "create"))) {
      return {
        status: "forbidden",
        message: "You can view training but not change it, so ALICE cannot draft this for you.",
      };
    }
    return null;
  }

  function personOf(M: TrainingModel, k: string): TrainingPerson | DraftResult {
    const found = resolvePerson(M, k, k);
    if (!found) return { status: "not_found", message: NOT_FOUND_PERSON(k) };
    if ("clarify" in found) {
      return { status: "clarify", message: `Which person do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
    }
    return found.person;
  }

  function courseOf(M: TrainingModel, k: string, opts: { archivedOk?: boolean } = {}): TrainingCompetency | DraftResult {
    const found = resolveCourse(M, k, k);
    if (!found) {
      return {
        status: "not_found",
        message: `No course "${k}" in this organisation's training catalogue. Check the name, or add it first (propose_training_course).`,
      };
    }
    if ("clarify" in found) {
      return { status: "clarify", message: `Which course do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
    }
    if (found.comp.archived && !opts.archivedOk) {
      return { status: "blocked", message: `${found.comp.name} is archived: it is no longer a requirement and cannot be used. Pick a live course.` };
    }
    return found.comp;
  }

  function roleOf(M: TrainingModel, k: string): TrainingRole | DraftResult {
    const n = normalise(k);
    if (/^(all|all staff|everyone|everybody)$/.test(n)) {
      const all = findRole(M, "all");
      if (all) return all;
    }
    const exact = M.roles.filter((r) => normalise(r.name) === n || r.key === k.trim().toLowerCase() || r.id === k.trim());
    if (exact.length === 1) return exact[0]!;
    const words = M.roles.filter((r) => wordsMatch(r.name, k) || wordsMatch(r.key.replace(/-/g, " "), k));
    if (words.length === 1) return words[0]!;
    if (words.length > 1) {
      return { status: "clarify", message: `Which role do you mean: ${words.map((r) => r.name).join("; ")}?`, detail: { options: words.map((r) => r.name) } };
    }
    return {
      status: "not_found",
      message: `No role "${k}". Roles here: ${M.roles.map((r) => r.name).join(", ") || "none yet"}. New roles are added in the hub.`,
    };
  }

  function sessionOf(M: TrainingModel, k: string, date: string | undefined): TrainingSession | DraftResult {
    const byId = M.sessions.find((s) => s.id === k.trim());
    if (byId) return byId;
    let found = M.sessions.filter((s) => {
      const comp = findCompetency(M, s.cid);
      return comp && courseMatches(comp, k);
    });
    if (date) found = found.filter((s) => s.date === date);
    const live = found.filter((s) => s.status !== "Cancelled");
    if (live.length) found = live;
    // Changes and invitations are about what is coming up: one planned session wins.
    const planned = found.filter((s) => s.status === "Planned");
    if (!date && planned.length === 1) found = planned;
    if (!found.length) {
      return { status: "not_found", message: `No ${date ? `session on ${date} for "${k}"` : `session for "${k}"`} in this organisation. Check the course and date.` };
    }
    if (found.length > 1) {
      const options = found
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 8)
        .map((s) => `${findCompetency(M, s.cid)?.name ?? "Training"} on ${s.date} (${s.status})`);
      return { status: "clarify", message: `Which session do you mean: ${options.join("; ")}?`, detail: { options } };
    }
    return found[0]!;
  }

  /** Names → people; the first problem is returned. */
  function peopleOf(M: TrainingModel, keys: string[]): TrainingPerson[] | DraftResult {
    const out: TrainingPerson[] = [];
    for (const k of keys) {
      const p = personOf(M, k);
      if (isResult(p)) return p;
      if (!out.some((x) => x.id === p.id)) out.push(p);
    }
    return out;
  }

  function coursesOf(M: TrainingModel, keys: string[]): TrainingCompetency[] | DraftResult {
    const out: TrainingCompetency[] = [];
    for (const k of keys) {
      const c = courseOf(M, k);
      if (isResult(c)) return c;
      if (!out.some((x) => x.id === c.id)) out.push(c);
    }
    return out;
  }

  function rolesOf(M: TrainingModel, keys: string[]): TrainingRole[] | DraftResult {
    const out: TrainingRole[] = [];
    for (const k of keys) {
      const r = roleOf(M, k);
      if (isResult(r)) return r;
      if (!out.some((x) => x.id === r.id)) out.push(r);
    }
    return out;
  }

  const roleName = (M: TrainingModel, id: string) => findRole(M, id)?.name ?? "(removed role)";
  const courseName = (M: TrainingModel, id: string) => findCompetency(M, id)?.name ?? "(unknown course)";

  async function begin(identity: SecurityIdentity, organizationId: string): Promise<LoadedTraining | DraftResult> {
    const denied = await writable(identity);
    if (denied) return denied;
    return loadTrainingReadOnly(organizationId);
  }

  // ── record a result ──────────────────────────────────────────────────────

  async function trainingRecord(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingRecordArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const p = personOf(M, args.person);
    if (isResult(p)) return p;
    const comp = courseOf(M, args.course);
    if (isResult(comp)) return comp;
    if (comp.evidence === "Acknowledgement") {
      return {
        status: "blocked",
        message:
          `${comp.name} is a policy acknowledgement. ALICE never acknowledges a policy for someone: ${p.name} does it ` +
          "themselves through their self-service link, or in their record in the hub.",
      };
    }
    const missing = [
      ...(!args.date ? ["the date it was completed (YYYY-MM-DD)"] : []),
      ...(!args.result ? ["the result (Pass, Pass with observations or Fail)"] : []),
    ];
    if (missing.length) return ask(missing, `Recording ${comp.name} for ${p.name}.`);
    const date = args.date!;
    const result = args.result!;

    const warnings: string[] = [];
    try {
      validateRecord(M, { personId: p.id, cid: comp.id, date, result, ref: args.ref, fileId: null }, at);
    } catch (e) {
      const code = (e as { details?: { code?: string } }).details?.code ?? (e as { code?: string }).code;
      const msg = e instanceof Error ? e.message : String(e);
      if (code === "evidence_required" || /certificate reference or upload/.test(msg)) {
        warnings.push(
          `${comp.name} needs a certificate reference or the certificate file. No reference was given: attach the certificate in the form, or the hub will refuse to save it.`
        );
      } else if (/future/i.test(msg)) {
        return { status: "invalid", message: `${date} is in the future: a result can only be recorded once the training has happened.` };
      } else {
        return { status: "invalid", message: msg };
      }
    }
    const fields = {
      personId: p.id,
      cid: comp.id,
      date,
      result,
      ...(args.provider ? { provider: args.provider } : {}),
      ...(args.ref ? { ref: args.ref } : {}),
      ...(args.note ? { note: args.note } : {}),
    };
    const parsed = createRecordBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const before = stateLabel(M, p, comp, at);
    const rec: TrainingRecord = {
      id: "draft",
      organizationId,
      personId: p.id,
      cid: comp.id,
      date,
      result,
      provider: args.provider ?? "",
      ref: args.ref ?? "",
      fileId: null,
      verifiedBy: "",
      verifiedById: null,
      verifiedAt: null,
      enteredById: null,
      acknowledged: false,
      note: args.note ?? "",
      toVerify: false,
      t: "",
      createdAt: "",
      updatedAt: "",
    };
    const M2: TrainingModel = { ...M, records: [rec, ...M.records] };
    const after = stateLabel(M2, p, comp, at);

    if (p.status === "Leaver") warnings.push(`${p.name} is a leaver: the record is kept but changes no figures.`);
    if (before === "not required") warnings.push(`${comp.name} is not required of ${p.name} by their roles: the record is kept but does not change their figures.`);
    if (result === "Fail") warnings.push(`A Fail is kept on record but does not count: ${comp.name} stays ${before} for ${p.name}.`);
    else if (before === after && before !== "not required") warnings.push(`A newer result is already on record, so this one does not change ${p.name}'s ${comp.name} (${before}).`);
    warnings.push(
      `Someone else must verify it: pick a verifier in the form (not you, and not ${p.name}). Until then it counts but is listed as awaiting verification. ALICE never verifies results.`
    );
    warnings.push(
      `Saving notifies ${p.userId ? p.name : "the training admins (they have no account)"}, adds a line to ${p.name}'s history, and files any attached evidence in Document Management (Records).`
    );
    if (!args.provider) warnings.push("No provider given: add it in the form if known.");

    const changes: RegisterDraftChange[] = [
      { field: "personId", label: "Person", before: null, after: p.name },
      { field: "cid", label: "Course", before: null, after: comp.name },
      { field: "date", label: "Date", before: null, after: date },
      { field: "result", label: "Result", before: null, after: result },
      ...(args.provider ? [{ field: "provider", label: "Provider", before: null, after: args.provider }] : []),
      ...(args.ref ? [{ field: "ref", label: "Certificate ref", before: null, after: args.ref }] : []),
      ...(args.note ? [{ field: "note", label: "Note", before: null, after: args.note }] : []),
      { field: "state", label: `${comp.name} for ${p.name}`, before, after },
    ];
    return draft("training_record", {
      record: personRecord(p),
      fields: parsed.data,
      labels: { [p.id]: p.name, [comp.id]: comp.name },
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── add a person ─────────────────────────────────────────────────────────

  async function addPerson(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeAddTrainingPersonArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const same = M.people.filter((p) => normalise(p.name) === normalise(args.name));
    if (same.length) {
      const p = same[0]!;
      return {
        status: "blocked",
        message:
          p.status === "Leaver"
            ? `${p.name} is already in the matrix as a leaver. To bring them back, change their status with propose_update_training_person.`
            : `${p.name} is already in the matrix (${p.site}, ${p.status}). Change them with propose_update_training_person instead of adding them again.`,
      };
    }
    const member = await resolvePersonIdsByName(organizationId, args.name, 5).catch(() => ({ ids: [], matches: [] as Array<{ name: string }> }));
    if (member.matches.some((m) => normalise(m.name) === normalise(args.name))) {
      return {
        status: "blocked",
        message:
          `${args.name} has an account in this organisation. The hub adds members to the matrix by itself when it is opened, ` +
          "so adding them here would make a second row. Open the training hub, then set their roles with propose_update_training_person.",
      };
    }
    if (!args.site) {
      const sites = L.ctx.sites.length ? ` (sites set up: ${L.ctx.sites.join(", ")})` : "";
      return ask([`their site${sites}`], `Adding ${args.name} to the matrix needs a site.`);
    }
    const roleIn = (args.roles ?? []).filter((r) => !/^(all|all staff|everyone)$/i.test(r.trim()));
    const roles = rolesOf(M, roleIn);
    if (isResult(roles)) return roles;
    const extra = coursesOf(M, args.extraCourses ?? []);
    if (isResult(extra)) return extra;
    const pre = Boolean(args.start && args.start > isoDate(at));
    const status = pre ? ("Pre-start" as const) : ("Active" as const);
    const fields = {
      name: args.name,
      site: args.site,
      roles: roles.map((r) => r.id),
      status,
      ...(args.manager ? { manager: args.manager } : {}),
      ...(args.start ? { start: args.start } : {}),
      ...(args.email ? { email: args.email } : {}),
      ...(extra.length ? { extra: extra.map((c) => c.id) } : {}),
    };
    const parsed = createPersonBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const pr = validatePerson(M, { name: args.name, status, site: args.site, roles: fields.roles, email: args.email ?? "" });
    if (pr.length) return { status: "invalid", message: pr.join("; ") };

    const p: TrainingPerson = {
      id: "draft",
      organizationId,
      name: args.name,
      roles: fields.roles,
      site: args.site,
      manager: args.manager ?? "",
      start: args.start ?? "",
      email: args.email ?? "",
      status,
      end: "",
      extra: extra.map((c) => c.id),
      exempt: [],
      external: false,
      company: "",
      userId: null,
      hist: [],
      createdAt: "",
      updatedAt: "",
    };
    const M2 = withPerson(M, p);
    const row = matrixRow(M2, p, at).filter((c) => c.req.level === "mandatory");
    const warnings: string[] = [];
    if (row.length) {
      warnings.push(
        `${args.name} will need ${row.length} mandatory course${row.length === 1 ? "" : "s"}: ` +
          row.map((c) => `${c.req.comp.name} (${TRAINING_STATE_LABELS[stateWord(c.st)]})`).join(", ") +
          "."
      );
    }
    if (!args.start) warnings.push("No start date: without one there is no induction window, so every mandatory course shows Missing at once.");
    else if (row.some((c) => c.st === "grace")) {
      warnings.push(`Their induction window runs to ${isoDate(addDays(new Date(args.start), L.ctx.inductionDays))} (${L.ctx.inductionDays} days from the start date).`);
    }
    if (pre) warnings.push(`The start date is in the future, so they are added as Pre-start.`);
    if (!roles.length) warnings.push("No role given: only the All staff courses apply until a role is set.");
    if (!args.email) warnings.push("No email: they cannot be sent session invitations until one is added.");
    if (L.ctx.sites.length && !L.ctx.sites.some((s) => normalise(s) === normalise(args.site!))) {
      warnings.push(`"${args.site}" is not one of the sites set up (${L.ctx.sites.join(", ")}). Check the spelling: site is free text.`);
    }
    warnings.push(gapShift(gapCounts(M, at), gapCounts(M2, at)));

    const changes: RegisterDraftChange[] = [
      { field: "name", label: "Name", before: null, after: args.name },
      { field: "site", label: "Site", before: null, after: args.site },
      { field: "roles", label: "Roles", before: null, after: roles.map((r) => r.name).join(", ") || "(none)" },
      { field: "status", label: "Status", before: null, after: status },
      ...(args.manager ? [{ field: "manager", label: "Manager", before: null, after: args.manager }] : []),
      ...(args.start ? [{ field: "start", label: "Start date", before: null, after: args.start }] : []),
      ...(args.email ? [{ field: "email", label: "Email", before: null, after: args.email }] : []),
      ...(extra.length ? [{ field: "extra", label: "Extra courses", before: null, after: extra.map((c) => c.name).join(", ") }] : []),
    ];
    return draft("add_training_person", {
      fields: parsed.data,
      labels: Object.fromEntries([...roles.map((r) => [r.id, r.name]), ...extra.map((c) => [c.id, c.name])]),
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── edit a person ────────────────────────────────────────────────────────

  async function updatePerson(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    if (raw && typeof raw === "object" && /leaver/i.test(String((raw as { status?: unknown }).status ?? ""))) {
      return { status: "invalid", message: "Leavers are marked with propose_training_leaver (it records their last day)." };
    }
    const args = proposeUpdateTrainingPersonArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const p = personOf(M, args.person);
    if (isResult(p)) return p;
    if (p.userId && (args.name !== undefined || args.email !== undefined)) {
      return {
        status: "blocked",
        message: `${p.name}'s name and email come from their account: the hub copies them over each time it is opened. Change them in the account instead.`,
      };
    }
    const isAll = (k: string) => /^(all|all staff|everyone)$/i.test(k.trim());
    if ([...(args.addRoles ?? []), ...(args.removeRoles ?? []), ...(args.roles ?? [])].some(isAll)) {
      return { status: "invalid", message: "All staff applies to everyone and is not set per person. Leave it out." };
    }
    let roles: string[] | undefined;
    if (args.roles || args.addRoles || args.removeRoles) {
      const base = args.roles ? rolesOf(M, args.roles) : p.roles.map((id) => findRole(M, id)).filter((r): r is TrainingRole => Boolean(r));
      if (isResult(base)) return base;
      const add = rolesOf(M, args.addRoles ?? []);
      if (isResult(add)) return add;
      const drop = rolesOf(M, args.removeRoles ?? []);
      if (isResult(drop)) return drop;
      const notOn = drop.filter((r) => !p.roles.includes(r.id));
      if (notOn.length && !args.roles) {
        return { status: "invalid", message: `${p.name} does not have the role ${notOn.map((r) => r.name).join(", ")}. Their roles: ${p.roles.map((id) => roleName(M, id)).join(", ") || "none"}.` };
      }
      const dropIds = new Set(drop.map((r) => r.id));
      roles = [...new Set([...base.map((r) => r.id), ...add.map((r) => r.id)])].filter((id) => !dropIds.has(id));
    }
    let extra: string[] | undefined;
    if (args.addCourses || args.removeCourses) {
      const add = coursesOf(M, args.addCourses ?? []);
      if (isResult(add)) return add;
      const dropComps: TrainingCompetency[] = [];
      for (const k of args.removeCourses ?? []) {
        const c = courseOf(M, k, { archivedOk: true });
        if (isResult(c)) return c;
        dropComps.push(c);
      }
      const current = p.extra.map((id) => findCompetency(M, id)?.id ?? id);
      const notExtra = dropComps.filter((c) => !current.includes(c.id));
      if (notExtra.length) {
        return {
          status: "invalid",
          message:
            `${notExtra.map((c) => c.name).join(", ")} is not an extra course for ${p.name}: it comes from a role. ` +
            "Change the role, or make it not applicable for them with propose_training_exemption.",
        };
      }
      const dropIds = new Set(dropComps.map((c) => c.id));
      extra = [...new Set([...current, ...add.map((c) => c.id)])].filter((id) => !dropIds.has(id));
    }
    const candidate: Record<string, unknown> = {
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.email !== undefined ? { email: args.email } : {}),
      ...(args.site !== undefined ? { site: args.site } : {}),
      ...(args.manager !== undefined ? { manager: args.manager } : {}),
      ...(args.start !== undefined ? { start: args.start } : {}),
      ...(roles !== undefined ? { roles } : {}),
      ...(extra !== undefined ? { extra } : {}),
      ...(args.status !== undefined ? { status: args.status } : {}),
    };
    const labels: Record<string, string> = {
      name: "Name",
      email: "Email",
      site: "Site",
      manager: "Manager",
      start: "Start date",
      roles: "Roles",
      extra: "Extra courses",
      status: "Status",
    };
    const display = (k: string, v: unknown): string | null =>
      k === "roles" ? shown((v as string[]).map((id) => roleName(M, id))) : k === "extra" ? shown((v as string[]).map((id) => courseName(M, id))) : shown(v);
    const current: Record<string, unknown> = {
      name: p.name,
      email: p.email,
      site: p.site,
      manager: p.manager,
      start: p.start,
      roles: p.roles,
      extra: p.extra.map((id) => findCompetency(M, id)?.id ?? id),
      status: p.status,
    };
    const changes: RegisterDraftChange[] = [];
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate)) {
      const before = display(k, current[k]);
      const after = display(k, v);
      if (before === after) continue;
      fields[k] = v;
      changes.push({ field: k, label: labels[k]!, before, after: after ?? "(cleared)" });
    }
    if (!changes.length) return { status: "invalid", message: `Nothing would change for ${p.name}: those values are already on their record.` };
    const parsed = updatePersonBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const next: TrainingPerson = {
      ...p,
      ...(fields as Partial<TrainingPerson>),
    };
    const pr = validatePerson(M, { name: next.name, status: next.status, site: next.site, roles: next.roles, email: next.email });
    if (pr.length) return { status: "invalid", message: pr.join("; ") };

    const M2 = withPerson(M, next);
    const warnings: string[] = [];
    if (p.status === "Leaver") {
      warnings.push(
        fields.status
          ? `${p.name} is a leaver: saving makes them ${String(fields.status)} again, and their requirements count once more.`
          : `${p.name} is a leaver: editing them does not bring them back. Set the status to Active to do that.`
      );
    }
    if ("roles" in fields || "extra" in fields || "start" in fields || "status" in fields) {
      const moved = stateChanges(M, M2, at, (x) => x.id === p.id);
      if (moved.length) warnings.push(`For ${p.name}: ${moved.map((m) => m.replace(`${p.name}: `, "")).join("; ")}.`);
      if (next.status !== "Leaver" && p.status !== "Leaver") {
        const fb = personFigures(M, p, at);
        const fa = personFigures(M2, next, at);
        if (fb.inDate !== fa.inDate) warnings.push(`Their figure: ${fb.inDate} (${fb.percentCompliant}% compliant) → ${fa.inDate} (${fa.percentCompliant}% compliant).`);
      }
      const dropped = moved.filter((m) => m.endsWith("→ not required"));
      if (dropped.length) warnings.push("Dropped requirements keep their records; they just stop counting for this person.");
      warnings.push(gapShift(gapCounts(M, at), gapCounts(M2, at)));
    }
    if ("email" in fields && !fields.email) warnings.push("Without an email they cannot be sent session invitations.");
    if (typeof fields.site === "string" && L.ctx.sites.length && !L.ctx.sites.some((s) => normalise(s) === normalise(String(fields.site)))) {
      warnings.push(`"${String(fields.site)}" is not one of the sites set up (${L.ctx.sites.join(", ")}). Check the spelling: site is free text.`);
    }
    warnings.push(`Saving adds "Updated: ${Object.keys(fields).join(", ")}" to ${p.name}'s history.`);
    return draft("update_training_person", {
      record: personRecord(p),
      fields: parsed.data,
      labels: Object.fromEntries([
        ...((fields.roles as string[] | undefined) ?? []).map((id) => [id, roleName(M, id)]),
        ...((fields.extra as string[] | undefined) ?? []).map((id) => [id, courseName(M, id)]),
      ]),
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── external attendee ────────────────────────────────────────────────────

  async function externalAttendee(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeExternalAttendeeArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    if (!args.email) return ask(["their email address (the hub needs it for an external attendee)"], `Adding ${args.name} as an external attendee.`);
    const parsed = createExternalBodySchema.safeParse({ name: args.name, email: args.email, ...(args.company ? { company: args.company } : {}) });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const clash = M.people.find((p) => p.email && p.email.trim().toLowerCase() === args.email!.trim().toLowerCase());
    if (clash) {
      return {
        status: "blocked",
        message: clash.external
          ? `${clash.name} is already in the matrix as an external attendee with that email. Book them on sessions as they are.`
          : `That email belongs to ${clash.name}, who is already in the matrix. Use them instead.`,
      };
    }
    const p: TrainingPerson = {
      id: "draft",
      organizationId,
      name: args.name,
      roles: [],
      site: args.company || "External",
      manager: "",
      start: "",
      email: args.email,
      status: "Active",
      end: "",
      extra: [],
      exempt: [],
      external: true,
      company: args.company ?? "",
      userId: null,
      hist: [],
      createdAt: "",
      updatedAt: "",
    };
    const M2 = withPerson(M, p);
    const row = matrixRow(M2, p, at).filter((c) => c.req.level === "mandatory");
    const warnings = [
      `External attendees are Active people in the matrix (site "${p.site}"), so the All staff courses apply to them too${row.length ? `: ${row.map((c) => c.req.comp.name).join(", ")} will show Missing` : ""}. Make a course not applicable for them with propose_training_exemption if it should not count.`,
      gapShift(gapCounts(M, at), gapCounts(M2, at)),
      "They can then be booked on sessions. An invitation emails them a calendar file, accept and decline links and a personal self-service link.",
    ];
    return draft("external_attendee", {
      fields: parsed.data,
      labels: {},
      changes: [
        { field: "name", label: "Name", before: null, after: args.name },
        { field: "email", label: "Email", before: null, after: args.email },
        ...(args.company ? [{ field: "company", label: "Company", before: null, after: args.company }] : []),
      ],
      warnings,
      reason: args.reason,
    });
  }

  // ── leaver ───────────────────────────────────────────────────────────────

  async function leaver(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingLeaverArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const p = personOf(M, args.person);
    if (isResult(p)) return p;
    if (p.status === "Leaver" && p.end) {
      return { status: "blocked", message: `${p.name} is already a leaver (last day ${p.end}).` };
    }
    if (!args.date) {
      return ask(
        [`${p.name}'s last day (YYYY-MM-DD)`],
        p.status === "Leaver" ? `${p.name} is a leaver with no end date; the readiness check wants one.` : `Marking ${p.name} as a leaver records their last day.`
      );
    }
    const parsed = leaverBodySchema.safeParse({ date: args.date });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const next: TrainingPerson = { ...p, status: "Leaver", end: args.date };
    const M2 = withPerson(M, next);
    const theirGaps = appGaps(M, at).filter((g) => g.person.id === p.id);
    const booked = M.sessions.filter((s) => s.status === "Planned" && s.attendees.includes(p.id));
    const warnings: string[] = [];
    if (args.date > isoDate(at)) warnings.push(`${args.date} is in the future, but saving makes ${p.name} a leaver straight away.`);
    if (p.status === "Leaver") warnings.push(`${p.name} is already a leaver: this only adds the end date (the "leavers dated" readiness check).`);
    else warnings.push(
      `${p.name} drops out of the matrix, the figures and the gaps${theirGaps.length ? ` (their ${theirGaps.length} gap${theirGaps.length === 1 ? "" : "s"}: ${list(theirGaps.map((g) => `${g.comp.name} ${TRAINING_STATE_LABELS[stateWord(g.st)]}`))})` : ""}. Their records and history are kept.`
    );
    if (booked.length) {
      warnings.push(
        `They are still booked on ${booked.map((s) => `${courseName(M, s.cid)} on ${s.date}`).join("; ")}. Saving does not take them off: remove them with propose_change_training_session.`
      );
    }
    warnings.push(gapShift(gapCounts(M, at), gapCounts(M2, at)));
    return draft("training_leaver", {
      record: personRecord(p),
      fields: parsed.data,
      labels: {},
      changes: [
        { field: "status", label: "Status", before: p.status, after: "Leaver" },
        { field: "end", label: "Last day", before: p.end || null, after: args.date },
      ],
      warnings,
      reason: args.reason,
    });
  }

  // ── exemption ────────────────────────────────────────────────────────────

  async function exemption(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingExemptionArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const p = personOf(M, args.person);
    if (isResult(p)) return p;
    const comp = courseOf(M, args.course);
    if (isResult(comp)) return comp;
    if (p.status === "Leaver") {
      return { status: "blocked", message: `${p.name} is a leaver: leavers are not on the matrix, so nothing they need counts any more.` };
    }
    const existing = (p.exempt || []).find((e) => e.cid === comp.id || e.cid === comp.key);
    const before = stateLabel(M, p, comp, at);

    if (args.action === "apply_again") {
      if (!existing) return { status: "blocked", message: `${comp.name} is not marked not applicable for ${p.name}, so there is nothing to undo (it is ${before}).` };
      const next: TrainingPerson = { ...p, exempt: p.exempt.filter((e) => e !== existing) };
      const M2 = withPerson(M, next);
      const after = stateLabel(M2, next, comp, at);
      return draft("training_exemption", {
        record: personRecord(p),
        fields: { action: "apply_again", cid: comp.id },
        labels: { [comp.id]: comp.name },
        changes: [{ field: "exempt", label: `${comp.name} for ${p.name}`, before: `Not applicable (${existing.reason})`, after }],
        warnings: [
          `${comp.name} becomes a requirement for ${p.name} again and counts in their figures and the gaps.`,
          gapShift(gapCounts(M, at), gapCounts(M2, at)),
        ],
        reason: args.reason,
      });
    }

    if (existing) return { status: "blocked", message: `${comp.name} is already not applicable for ${p.name} ("${existing.reason}").` };
    if (before === "not required") {
      return { status: "blocked", message: `${comp.name} is not required of ${p.name} by their roles, so there is nothing to make not applicable.` };
    }
    if (!args.why) {
      return ask([`why ${comp.name} does not apply to ${p.name}, in their words (the auditor will ask; ALICE does not write the reason)`], `Making ${comp.name} not applicable for ${p.name}.`);
    }
    const parsed = exemptBodySchema.safeParse({ cid: comp.id, reason: args.why });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const next: TrainingPerson = { ...p, exempt: [...p.exempt, { cid: comp.id, reason: args.why, by: "", date: isoDate(at) }] };
    const M2 = withPerson(M, next);
    const fb = personFigures(M, p, at);
    const fa = personFigures(M2, next, at);
    const warnings = [
      `This removes a requirement: ${comp.name} shows N/A for ${p.name} and stops counting in their figures, the gaps and the plan.`,
      ...(fb.inDate !== fa.inDate ? [`Their figure: ${fb.inDate} → ${fa.inDate}.`] : []),
      gapShift(gapCounts(M, at), gapCounts(M2, at)),
      ...(comp.covers.length
        ? [`${comp.name} covers ${comp.covers.join(", ")} equipment: being exempt does not make ${p.name} competent to use it.`]
        : []),
      "The reason is shown on their record and in the auditor pack.",
    ];
    return draft("training_exemption", {
      record: personRecord(p),
      fields: { action: "exempt", ...parsed.data },
      labels: { [comp.id]: comp.name },
      changes: [
        { field: "exempt", label: `${comp.name} for ${p.name}`, before, after: "Not applicable" },
        { field: "reason", label: "Reason", before: null, after: args.why },
      ],
      warnings,
      reason: args.reason,
    });
  }

  // ── book a session ───────────────────────────────────────────────────────

  async function bookSession(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeBookTrainingSessionArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const comp = courseOf(M, args.course);
    if (isResult(comp)) return comp;
    if (!args.date) return ask(["the session date (YYYY-MM-DD)"], `Booking a ${comp.name} session.`);
    const group = appPlan(M, 3, at).find((g) => g.comp.id === comp.id);
    let attendees: TrainingPerson[];
    let fromPlan = false;
    if (args.attendees?.length) {
      const found = peopleOf(M, args.attendees);
      if (isResult(found)) return found;
      const gone = found.filter((p) => p.status === "Leaver");
      if (gone.length) return { status: "blocked", message: `${gone.map((p) => p.name).join(", ")} ${gone.length === 1 ? "is a leaver" : "are leavers"}: leave them off the session.` };
      attendees = found;
    } else {
      attendees = group?.unbooked ?? [];
      fromPlan = true;
      if (!attendees.length) {
        return ask(
          ["who should attend"],
          `Nobody needs ${comp.name} in the next 3 months without already being booked${group?.people.length ? ` (${group.people.map((p) => p.name).join(", ")} ${group.people.length === 1 ? "is" : "are"} booked)` : ""}.`
        );
      }
    }
    const fields = {
      cid: comp.id,
      date: args.date,
      ...(args.time ? { time: args.time } : {}),
      ...(args.durationMinutes != null ? { duration: args.durationMinutes } : {}),
      ...(args.location ? { location: args.location } : {}),
      ...(args.trainer ? { trainer: args.trainer } : {}),
      ...(args.provider ? { provider: args.provider } : {}),
      ...(args.cost != null ? { cost: args.cost } : {}),
      ...(args.note ? { note: args.note } : {}),
      attendees: attendees.map((p) => p.id),
    };
    const parsed = createSessionBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const warnings: string[] = [];
    if (args.date < isoDate(at)) warnings.push(`${args.date} is in the past. To record training that already happened, record the results instead (propose_training_record).`);
    if (fromPlan) warnings.push(`Attendees are the plan's unbooked people for ${comp.name} (next 3 months). Change the list in the form if needed.`);
    const needs = new Set((group?.people ?? []).map((p) => p.id));
    const notNeeded = attendees.filter((p) => !needs.has(p.id));
    if (notNeeded.length) {
      warnings.push(`Not due for ${comp.name} in the next 3 months: ${notNeeded.map((p) => `${p.name} (${stateLabel(M, p, comp, at)})`).join(", ")}.`);
    }
    const planned = M.sessions.filter((s) => s.status === "Planned" && (findCompetency(M, s.cid)?.id ?? s.cid) === comp.id);
    const twice = attendees.filter((p) => planned.some((s) => s.attendees.includes(p.id) && s.rsvp?.[p.id]?.status !== "declined"));
    if (twice.length) {
      warnings.push(
        `Already booked on another ${comp.name} session: ${twice.map((p) => `${p.name} (${planned.find((s) => s.attendees.includes(p.id))!.date})`).join(", ")}.`
      );
    }
    const sameDay = planned.find((s) => s.date === args.date);
    if (sameDay) warnings.push(`A ${comp.name} session is already planned on ${args.date}: add people to it with propose_change_training_session instead of booking a second one.`);
    const noEmail = attendees.filter((p) => !p.email);
    warnings.push(
      "Booking sends no invitations. Attendees with an account get an in-app notification, and each gets \"Booked\" in their history. Invite them from the session afterwards (ALICE can open Invite with them selected; you press Send)."
    );
    if (noEmail.length) warnings.push(`No email, so no invitation possible: ${noEmail.map((p) => p.name).join(", ")}.`);
    if (!args.provider && comp.provider) warnings.push(`The course's usual provider is ${comp.provider}: add it in the form if they are running it.`);
    if (group) {
      const left = group.unbooked.filter((p) => !attendees.some((a) => a.id === p.id));
      warnings.push(left.length ? `Still unbooked for ${comp.name} after this: ${left.map((p) => p.name).join(", ")}.` : `Everyone who needs ${comp.name} in the next 3 months would be booked.`);
    }
    const changes: RegisterDraftChange[] = [
      { field: "cid", label: "Course", before: null, after: comp.name },
      { field: "date", label: "Date", before: null, after: args.date },
      ...(args.time ? [{ field: "time", label: "Time", before: null, after: args.time }] : []),
      ...(args.durationMinutes != null ? [{ field: "duration", label: "Duration", before: null, after: `${args.durationMinutes} min` }] : []),
      ...(args.location ? [{ field: "location", label: "Location", before: null, after: args.location }] : []),
      ...(args.trainer ? [{ field: "trainer", label: "Trainer", before: null, after: args.trainer }] : []),
      ...(args.provider ? [{ field: "provider", label: "Provider", before: null, after: args.provider }] : []),
      ...(args.cost != null ? [{ field: "cost", label: "Cost", before: null, after: `£${args.cost.toLocaleString("en-GB")}` }] : []),
      ...(args.note ? [{ field: "note", label: "Note", before: null, after: args.note }] : []),
      { field: "attendees", label: "Attendees", before: null, after: attendees.map((p) => p.name).join(", ") },
    ];
    return draft("book_training_session", {
      fields: parsed.data,
      labels: Object.fromEntries([[comp.id, comp.name], ...attendees.map((p) => [p.id, p.name])]),
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── change a session ─────────────────────────────────────────────────────

  async function changeSession(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeChangeTrainingSessionArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const s = sessionOf(M, args.session, args.sessionDate);
    if (isResult(s)) return s;
    const comp = findCompetency(M, s.cid);
    const cname = comp?.name ?? "Training";
    if (s.status === "Cancelled") return { status: "blocked", message: `The ${cname} session on ${s.date} was cancelled. Book a new one instead.` };
    const people = new Map(M.people.map((p) => [p.id, p]));
    const nameOf = (id: string) => people.get(id)?.name ?? "(person not found)";
    const record = sessionRecord(M, s);

    if (args.action === "cancel") {
      if (s.status === "Completed") return { status: "blocked", message: `The ${cname} session on ${s.date} is completed and cannot be cancelled.` };
      if (!args.cancelReason) return ask(["the reason for cancelling"], `Cancelling the ${cname} session on ${s.date}.`);
      const parsed = cancelSessionBodySchema.safeParse({ reason: args.cancelReason });
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      const M2: TrainingModel = { ...M, sessions: M.sessions.map((x) => (x.id === s.id ? { ...x, status: "Cancelled" } : x)) };
      const unbookedBefore = new Set((appPlan(M, 3, at).find((g) => g.comp.id === comp?.id)?.unbooked ?? []).map((p) => p.id));
      const nowUnbooked = (appPlan(M2, 3, at).find((g) => g.comp.id === comp?.id)?.unbooked ?? []).filter((p) => !unbookedBefore.has(p.id));
      const invited = s.invites.filter((i) => i.status === "sent").map((i) => nameOf(i.personId));
      return draft("cancel_training_session", {
        record,
        fields: parsed.data,
        labels: {},
        changes: [
          { field: "status", label: "Status", before: s.status, after: "Cancelled" },
          { field: "reason", label: "Reason", before: null, after: args.cancelReason },
        ],
        warnings: [
          `Attendees (${s.attendees.length}): ${s.attendees.map(nameOf).join(", ") || "none"}. Each gets "Session cancelled" in their history.`,
          `Nobody is emailed about the cancellation${invited.length ? `: ${list([...new Set(invited)])} ${invited.length === 1 ? "was" : "were"} sent an invitation, so tell them yourself` : ""}.`,
          ...(nowUnbooked.length ? [`They show as unbooked in the plan again: ${nowUnbooked.map((p) => p.name).join(", ")}.`] : []),
        ],
        reason: args.reason,
      });
    }

    if (args.action === "complete") {
      if (s.status === "Completed") return { status: "blocked", message: `The ${cname} session on ${s.date} is already completed.` };
      if (s.date > isoDate(at)) {
        return { status: "blocked", message: `The ${cname} session is on ${s.date}, which has not happened yet. It can be completed on or after that day.` };
      }
      if (!s.attendees.length) return { status: "blocked", message: `The ${cname} session on ${s.date} has no attendees, so completing it records nothing. Add attendees or cancel it.` };
      const given = new Map<string, { result: (typeof OUTCOME_RESULTS)[number]; ref?: string; note?: string }>();
      for (const o of args.outcomes ?? []) {
        const p = personOf(M, o.person);
        if (isResult(p)) return p;
        if (!s.attendees.includes(p.id)) return { status: "invalid", message: `${p.name} is not on the ${cname} session on ${s.date}. Attendees: ${s.attendees.map(nameOf).join(", ")}.` };
        given.set(p.id, { result: o.result, ...(o.ref ? { ref: o.ref } : {}), ...(o.note ? { note: o.note } : {}) });
      }
      const missing = s.attendees.filter((id) => !given.has(id));
      if (missing.length && !args.everyoneElsePassed) {
        return ask(
          [`the result for ${missing.map(nameOf).join(", ")} (Pass, Pass with observations, Fail or Absent)`],
          `Completing the ${cname} session on ${s.date} records a result for every attendee.`
        );
      }
      for (const id of missing) given.set(id, { result: "Pass" });
      const outcomes = Object.fromEntries([...given.entries()].map(([id, o]) => [id, o]));
      const parsed = completeSessionBodySchema.safeParse({ outcomes });
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      const made = [...given.entries()].filter(([, o]) => o.result !== "Absent");
      const outputFile = (s.outputs || []).some((o) => o.fileId);
      const newRecords: TrainingRecord[] = made.map(([pid, o], i) => ({
        id: `draft-${i}`,
        organizationId,
        personId: pid,
        cid: comp?.id ?? s.cid,
        date: s.date,
        result: o.result as TrainingRecord["result"],
        provider: s.provider,
        ref: o.ref || `session ${s.id}`,
        fileId: null,
        verifiedBy: "",
        verifiedById: null,
        verifiedAt: null,
        enteredById: null,
        acknowledged: false,
        note: o.note ?? "",
        toVerify: false,
        t: "",
        createdAt: "",
        updatedAt: "",
      }));
      const M2: TrainingModel = { ...M, records: [...newRecords, ...M.records] };
      const changes: RegisterDraftChange[] = [
        { field: "status", label: "Status", before: s.status, after: "Completed" },
        ...[...given.entries()].map(([pid, o]) => {
          const p = people.get(pid);
          const st = p && comp ? `${stateLabel(M, p, comp, at)} → ${o.result === "Absent" ? "no change" : stateLabel(M2, p, comp, at)}` : "";
          return {
            field: `outcome:${pid}`,
            label: nameOf(pid),
            before: null,
            after: [o.result, o.ref ? `ref ${o.ref}` : null, st ? `(${st})` : null].filter(Boolean).join(" "),
          };
        }),
      ];
      const leavers = s.attendees.filter((id) => people.get(id)?.status === "Leaver" && given.get(id)?.result !== "Absent");
      const warnings = [
        `Completing creates ${made.length} training record${made.length === 1 ? "" : "s"} dated ${s.date} (everyone except those marked Absent), with no verifier: they count at once and are listed as awaiting verification until someone else verifies them.`,
        ...(missing.length ? [`Not named, so recorded as Pass (you said everyone else passed): ${missing.map(nameOf).join(", ")}.`] : []),
        ...(made.some(([, o]) => !o.ref)
          ? [`Where no certificate number is given, the reference is "session ${s.id}".${comp?.evidence === "Certificate" ? ` ${cname} needs certificate evidence: give each person's number if they have one.` : ""}`]
          : []),
        outputFile ? "The session's output file is attached to each record as evidence." : "No output file (e.g. the signed register) on the session: attach one before completing, or the records have no evidence file.",
        ...(leavers.length ? [`${leavers.map(nameOf).join(", ")} ${leavers.length === 1 ? "is a leaver" : "are leavers"} but still on the session and will get a record.`] : []),
        gapShift(gapCounts(M, at), gapCounts(M2, at)),
      ];
      return draft("complete_training_session", {
        record,
        fields: parsed.data,
        labels: Object.fromEntries(s.attendees.map((id) => [id, nameOf(id)])),
        changes,
        warnings,
        reason: args.reason,
      });
    }

    // edit: the hub edits planned sessions only.
    if (s.status === "Completed") {
      return { status: "blocked", message: `The ${cname} session on ${s.date} is completed: it cannot be re-dated or edited, and its attendees cannot change.` };
    }
    let attendees: string[] | undefined;
    const added: TrainingPerson[] = [];
    const removed: TrainingPerson[] = [];
    if (args.addAttendees?.length || args.removeAttendees?.length) {
      const add = peopleOf(M, args.addAttendees ?? []);
      if (isResult(add)) return add;
      const drop = peopleOf(M, args.removeAttendees ?? []);
      if (isResult(drop)) return drop;
      const gone = add.filter((p) => p.status === "Leaver");
      if (gone.length) return { status: "blocked", message: `${gone.map((p) => p.name).join(", ")} ${gone.length === 1 ? "is a leaver" : "are leavers"}: leave them off the session.` };
      const notOn = drop.filter((p) => !s.attendees.includes(p.id));
      if (notOn.length) return { status: "invalid", message: `${notOn.map((p) => p.name).join(", ")} ${notOn.length === 1 ? "is" : "are"} not on this session. Attendees: ${s.attendees.map(nameOf).join(", ")}.` };
      for (const p of add) if (!s.attendees.includes(p.id)) added.push(p);
      removed.push(...drop);
      const dropIds = new Set(drop.map((p) => p.id));
      attendees = [...s.attendees.filter((id) => !dropIds.has(id)), ...added.map((p) => p.id)];
    }
    const candidate: Record<string, unknown> = {
      ...(args.newDate !== undefined ? { date: args.newDate } : {}),
      ...(args.time !== undefined ? { time: args.time } : {}),
      ...(args.durationMinutes !== undefined ? { duration: args.durationMinutes } : {}),
      ...(args.location !== undefined ? { location: args.location } : {}),
      ...(args.trainer !== undefined ? { trainer: args.trainer } : {}),
      ...(args.provider !== undefined ? { provider: args.provider } : {}),
      ...(args.cost !== undefined ? { cost: args.cost } : {}),
      ...(args.note !== undefined ? { note: args.note } : {}),
      ...(attendees !== undefined ? { attendees } : {}),
    };
    const labels: Record<string, string> = {
      date: "Date",
      time: "Time",
      duration: "Duration (min)",
      location: "Location",
      trainer: "Trainer",
      provider: "Provider",
      cost: "Cost (£)",
      note: "Note",
      attendees: "Attendees",
    };
    const current: Record<string, unknown> = {
      date: s.date,
      time: s.time,
      duration: s.duration,
      location: s.location,
      trainer: s.trainer,
      provider: s.provider,
      cost: s.cost,
      note: s.note,
      attendees: s.attendees,
    };
    const display = (k: string, v: unknown) => (k === "attendees" ? shown((v as string[]).map(nameOf)) : shown(v));
    const changes: RegisterDraftChange[] = [];
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate)) {
      const before = display(k, current[k]);
      const after = display(k, v);
      if (before === after) continue;
      fields[k] = v;
      changes.push({ field: k, label: labels[k]!, before, after: after ?? "(cleared)" });
    }
    if (!changes.length) return { status: "invalid", message: `Nothing would change on the ${cname} session on ${s.date}.` };
    const parsed = updateSessionBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const warnings: string[] = [];
    if (typeof fields.date === "string" && fields.date < isoDate(at)) warnings.push(`${String(fields.date)} is in the past.`);
    const invited = [...new Set(s.invites.filter((i) => i.status === "sent").map((i) => i.personId))].filter((id) => !removed.some((p) => p.id === id));
    if (invited.length && ("date" in fields || "time" in fields || "location" in fields)) {
      warnings.push(
        `${list(invited.map(nameOf))} ${invited.length === 1 ? "was" : "were"} already invited with the old details. Saving does not email them: re-invite them (propose_training_invite).`
      );
    }
    if (added.length) {
      warnings.push(`Added: ${added.map((p) => p.name).join(", ")}. Each gets "Booked" in their history; no invitation is sent.`);
      const needs = new Set((appPlan(M, 3, at).find((g) => g.comp.id === comp?.id)?.people ?? []).map((p) => p.id));
      const notNeeded = comp ? added.filter((p) => !needs.has(p.id)) : [];
      if (notNeeded.length && comp) warnings.push(`Not due for ${cname} in the next 3 months: ${notNeeded.map((p) => `${p.name} (${stateLabel(M, p, comp, at)})`).join(", ")}.`);
    }
    if (removed.length) {
      warnings.push(`Removed: ${removed.map((p) => p.name).join(", ")}. Nobody is told; anyone who still needs ${cname} shows as unbooked in the plan again.`);
    }
    return draft("update_training_session", {
      record,
      fields: parsed.data,
      labels: Object.fromEntries((attendees ?? []).map((id) => [id, nameOf(id)])),
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── courses ──────────────────────────────────────────────────────────────

  async function course(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    if (raw && typeof raw === "object" && ("archived" in raw || "archive" in raw || "quiz" in raw)) {
      return {
        status: "invalid",
        message: "Archiving a course and editing its quiz are done in the hub (Courses). ALICE drafts names, renewal, evidence, basis, equipment covered, description and provider.",
      };
    }
    const args = proposeTrainingCourseArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    let evidence: TrainingEvidenceType | undefined;
    if (args.evidence) {
      const e = evidenceOf(args.evidence);
      if (!e) {
        return { status: "clarify", message: `Which evidence fits "${args.evidence}"? ${TRAINING_EVIDENCE_TYPES.join(", ")}.`, detail: { options: [...TRAINING_EVIDENCE_TYPES] } };
      }
      evidence = e;
    }
    const categories = (await getInventoryAssetModel()
      .distinct("category", { organizationId, deletedAt: null })
      .catch(() => [])) as string[];
    const coverWarnings = (covers: string[]) => {
      const unknown = covers.filter((c) => !categories.includes(c));
      return unknown.length
        ? [`No equipment in the register has the category ${unknown.map((c) => `"${c}"`).join(", ")}. Covers must match an equipment category exactly${categories.length ? ` (${categories.join(", ")})` : ""}.`]
        : [];
    };
    const competenceShift = (before: TrainingModel, after: TrainingModel, cats: string[]) => {
      const out: string[] = [];
      // isCompetent says ok when no live course covers a category; here that means "Training cannot confirm anyone".
      const covered = (M: TrainingModel, cat: string) => M.competencies.some((c) => !c.archived && (c.covers || []).includes(cat));
      const competent = (M: TrainingModel, cat: string) =>
        covered(M, cat) ? activePeople(M).filter((p) => isCompetent(M, p.id, cat, at).ok).map((p) => p.name) : [];
      for (const cat of cats) {
        const b = competent(before, cat);
        const a = competent(after, cat);
        if (covered(before, cat) && !covered(after, cat)) {
          out.push(`${cat}: no course would cover it, so Training could no longer confirm anyone's competence${b.length ? ` (today: ${list(b)})` : ""}`);
          continue;
        }
        const gained = a.filter((n) => !b.includes(n));
        const lost = b.filter((n) => !a.includes(n));
        if (gained.length) out.push(`${cat}: ${list(gained)} would count as competent`);
        if (lost.length) out.push(`${cat}: ${list(lost)} would no longer count as competent`);
      }
      return out.length
        ? [`Equipment competence (the inventory competence check uses this): ${out.join("; ")}.`]
        : cats.length
          ? ["Covers decides who the inventory competence check counts as competent for that equipment."]
          : [];
    };

    if (!args.course) {
      if (!args.name) return ask(["the course name"], "Adding a course.");
      const same = M.competencies.find((c) => normalise(c.name) === normalise(args.name!));
      if (same) {
        return {
          status: "blocked",
          message: same.archived
            ? `"${same.name}" exists but is archived. Restore it in the hub (Courses) rather than adding a copy.`
            : `"${same.name}" is already a course. Change it with propose_training_course and course "${same.name}".`,
        };
      }
      const missing = [
        ...(args.renewalMonths == null ? ["how often it must be renewed, in months (0 if it never expires)"] : []),
        ...(!evidence ? [`what evidence proves it (${TRAINING_EVIDENCE_TYPES.join(", ")})`] : []),
      ];
      if (missing.length) return ask(missing, `Adding the course ${args.name}.`);
      const covers = args.covers ?? args.addCovers ?? [];
      const fields = {
        name: args.name,
        months: args.renewalMonths!,
        evidence: evidence!,
        ...(args.basis ? { basis: args.basis } : {}),
        ...(covers.length ? { covers } : {}),
        ...(args.description ? { description: args.description } : {}),
        ...(args.provider ? { provider: args.provider } : {}),
      };
      const parsed = createCompetencyBodySchema.safeParse(fields);
      if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
      try {
        validateCompetencyInput(parsed.data);
      } catch (e) {
        return { status: "invalid", message: e instanceof Error ? e.message : String(e) };
      }
      const draftComp: TrainingCompetency = {
        id: "draft",
        organizationId,
        key: "",
        name: args.name,
        months: args.renewalMonths!,
        evidence: evidence!,
        basis: args.basis ?? "",
        covers,
        quiz: [],
        description: args.description ?? "",
        provider: args.provider ?? "",
        archived: false,
        custom: true,
        createdAt: "",
        updatedAt: "",
      };
      const M2: TrainingModel = { ...M, competencies: [...M.competencies, draftComp] };
      const warnings = [
        `A new course is not required of anyone until it is added to a role (propose_training_role) or to a person as an extra course.`,
        ...(evidence === "Certificate" ? ["Certificate evidence: each result needs a certificate reference or file, unless it is a Fail."] : []),
        ...(evidence === "Acknowledgement" ? ["Acknowledgement courses are policies: people acknowledge them themselves; ALICE never records them for anyone."] : []),
        ...(covers.length ? [...coverWarnings(covers), ...competenceShift(M, M2, covers)] : []),
      ];
      return draft("create_training_course", {
        fields: parsed.data,
        labels: {},
        changes: [
          { field: "name", label: "Name", before: null, after: args.name },
          { field: "months", label: "Renewal", before: null, after: args.renewalMonths ? `every ${args.renewalMonths} months` : "never expires" },
          { field: "evidence", label: "Evidence", before: null, after: evidence! },
          ...(args.basis ? [{ field: "basis", label: "Basis", before: null, after: args.basis }] : []),
          ...(covers.length ? [{ field: "covers", label: "Equipment covered", before: null, after: covers.join(", ") }] : []),
          ...(args.description ? [{ field: "description", label: "Description", before: null, after: args.description }] : []),
          ...(args.provider ? [{ field: "provider", label: "Usual provider", before: null, after: args.provider }] : []),
        ],
        warnings,
        reason: args.reason,
      });
    }

    const comp = courseOf(M, args.course, { archivedOk: true });
    if (isResult(comp)) return comp;
    if (comp.archived) return { status: "blocked", message: `${comp.name} is archived. Restore it in the hub (Courses) before changing it.` };
    if (args.name && M.competencies.some((c) => c.id !== comp.id && normalise(c.name) === normalise(args.name!))) {
      return { status: "blocked", message: `Another course is already called "${args.name}".` };
    }
    let covers: string[] | undefined;
    if (args.covers || args.addCovers || args.removeCovers) {
      const base = args.covers ?? comp.covers;
      const drop = new Set((args.removeCovers ?? []).map((x) => x.toLowerCase()));
      covers = [...new Set([...base, ...(args.addCovers ?? [])])].filter((x) => !drop.has(x.toLowerCase()));
    }
    const candidate: Record<string, unknown> = {
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.renewalMonths !== undefined ? { months: args.renewalMonths } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
      ...(args.basis !== undefined ? { basis: args.basis } : {}),
      ...(covers !== undefined ? { covers } : {}),
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(args.provider !== undefined ? { provider: args.provider } : {}),
    };
    const labels: Record<string, string> = {
      name: "Name",
      months: "Renewal (months)",
      evidence: "Evidence",
      basis: "Basis",
      covers: "Equipment covered",
      description: "Description",
      provider: "Usual provider",
    };
    const current: Record<string, unknown> = { name: comp.name, months: comp.months, evidence: comp.evidence, basis: comp.basis, covers: comp.covers, description: comp.description, provider: comp.provider };
    const changes: RegisterDraftChange[] = [];
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate)) {
      const before = shown(current[k]);
      const after = shown(v);
      if (before === after) continue;
      fields[k] = v;
      changes.push({ field: k, label: labels[k]!, before, after: after ?? "(cleared)" });
    }
    if (!changes.length) return { status: "invalid", message: `Nothing would change on ${comp.name}: those values are already set.` };
    const parsed = updateCompetencyBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    try {
      validateCompetencyInput({ name: (fields.name as string) ?? comp.name, months: (fields.months as number) ?? comp.months, evidence: (fields.evidence as TrainingEvidenceType) ?? comp.evidence, quiz: comp.quiz });
    } catch (e) {
      return { status: "invalid", message: e instanceof Error ? e.message : String(e) };
    }
    const next: TrainingCompetency = { ...comp, ...(fields as Partial<TrainingCompetency>) };
    const M2: TrainingModel = { ...M, competencies: M.competencies.map((c) => (c.id === comp.id ? next : c)) };
    const warnings: string[] = [];
    const needing = activePeople(M).filter((p) => matrixRow(M, p, at).some((c) => c.req.comp.id === comp.id)).length;
    if ("months" in fields) {
      const moved = stateChanges(M, M2, at);
      warnings.push(
        `Renewal changes every expiry date for ${comp.name} (${needing} active ${needing === 1 ? "person needs" : "people need"} it).` +
          (moved.length ? ` State changes: ${list(moved)}.` : " Nobody's state changes today.")
      );
      warnings.push(gapShift(gapCounts(M, at), gapCounts(M2, at)));
    }
    if ("evidence" in fields && fields.evidence === "Certificate") warnings.push("Certificate evidence: new results need a certificate reference or file, unless they are a Fail. Existing records are not checked again.");
    if ("evidence" in fields && fields.evidence === "Acknowledgement") warnings.push("Acknowledgement makes this a policy: people acknowledge it themselves.");
    if (covers !== undefined) {
      const touched = [...new Set([...comp.covers, ...covers])];
      warnings.push(...coverWarnings(covers), ...competenceShift(M, M2, touched));
    }
    if ("name" in fields) warnings.push("The new name shows everywhere the course appears, including past records.");
    return draft("update_training_course", {
      record: { id: comp.id, reference: "", title: comp.name, updatedAt: comp.updatedAt || null, href: trainingCourseHref(comp.id) },
      fields: parsed.data,
      labels: {},
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── the courses on a role ────────────────────────────────────────────────

  async function role(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingRoleArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const r = roleOf(M, args.role);
    if (isResult(r)) return r;
    const addM = coursesOf(M, args.addMandatory ?? []);
    if (isResult(addM)) return addM;
    const addD = coursesOf(M, args.addDesirable ?? []);
    if (isResult(addD)) return addD;
    const drop: TrainingCompetency[] = [];
    for (const k of args.remove ?? []) {
      const c = courseOf(M, k, { archivedOk: true });
      if (isResult(c)) return c;
      drop.push(c);
    }
    const id = (x: string) => findCompetency(M, x)?.id ?? x;
    let mandatory = r.mandatory.map(id);
    let desirable = r.desirable.map(id);
    const notOn = drop.filter((c) => !mandatory.includes(c.id) && !desirable.includes(c.id));
    if (notOn.length) {
      return { status: "invalid", message: `${notOn.map((c) => c.name).join(", ")} ${notOn.length === 1 ? "is" : "are"} not on the ${r.name} role.` };
    }
    const dropIds = new Set(drop.map((c) => c.id));
    mandatory = [...new Set([...mandatory.filter((x) => !addD.some((c) => c.id === x)), ...addM.map((c) => c.id)])].filter((x) => !dropIds.has(x));
    desirable = [...new Set([...desirable.filter((x) => !addM.some((c) => c.id === x)), ...addD.map((c) => c.id)])].filter((x) => !dropIds.has(x) && !mandatory.includes(x));
    const names = (ids: string[]) => shown(ids.map((x) => courseName(M, x) + (findCompetency(M, x)?.archived ? " (archived)" : ""))) ?? "(none)";
    const changes: RegisterDraftChange[] = [];
    if (names(mandatory) !== names(r.mandatory.map(id))) changes.push({ field: "mandatory", label: "Mandatory", before: names(r.mandatory.map(id)), after: names(mandatory) });
    if (names(desirable) !== names(r.desirable.map(id))) changes.push({ field: "desirable", label: "Desirable", before: names(r.desirable.map(id)), after: names(desirable) });
    if (!changes.length) return { status: "invalid", message: `Nothing would change on the ${r.name} role: it already has those courses.` };
    const fields = { mandatory, desirable };
    const parsed = updateRoleBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const next: TrainingRole = { ...r, mandatory, desirable };
    const M2: TrainingModel = { ...M, roles: M.roles.map((x) => (x.id === r.id ? next : x)) };
    const inRole = activePeople(M).filter((p) => r.key === "all" || p.roles.includes(r.id) || p.roles.includes(r.key));
    const moved = stateChanges(M, M2, at, (p) => inRole.some((x) => x.id === p.id));
    const warnings = [
      r.key === "all"
        ? `All staff applies to everyone (${inRole.length} active people, externals included).`
        : `This changes the requirements of everyone with the ${r.name} role: ${inRole.length ? list(inRole.map((p) => p.name)) : "nobody active has it yet"}.`,
      ...(moved.length ? [`Requirement changes: ${list(moved, 15)}.`] : []),
      gapShift(gapCounts(M, at), gapCounts(M2, at)),
      ...(drop.length ? ["Removing a course from a role keeps everyone's records; it just stops being required through this role."] : []),
    ];
    return draft("update_training_role", {
      record: { id: r.id, reference: "", title: r.name, updatedAt: r.updatedAt || null, href: "/training?view=roles" },
      fields: parsed.data,
      labels: Object.fromEntries([...mandatory, ...desirable].map((x) => [x, courseName(M, x)])),
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── settings ─────────────────────────────────────────────────────────────

  async function settings(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingSettingsArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const at = today();
    const S = M.settings;
    const candidate: Record<string, unknown> = {
      ...(args.leadDays != null ? { leadDays: args.leadDays } : {}),
      ...(args.inductionDays != null ? { inductionDays: args.inductionDays } : {}),
      ...(args.reminderDays ? { reminderDays: [...new Set(args.reminderDays)].sort((a, b) => b - a) } : {}),
      ...(args.allowSelfUpload != null ? { allowSelfUpload: args.allowSelfUpload } : {}),
      ...(args.requireVerification != null ? { requireVerification: args.requireVerification } : {}),
    };
    const labels: Record<string, string> = {
      leadDays: "Due soon window (days before expiry)",
      inductionDays: "Induction window (days)",
      reminderDays: "Session reminders (days before)",
      allowSelfUpload: "Self-service uploads",
      requireVerification: "Self-uploads wait for verification",
    };
    const fmt = (k: string, v: unknown) => (typeof v === "boolean" ? (v ? "On" : "Off") : shown(v));
    const current = S as unknown as Record<string, unknown>;
    const changes: RegisterDraftChange[] = [];
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate)) {
      const before = fmt(k, current[k]);
      const after = fmt(k, v);
      if (before === after) continue;
      fields[k] = v;
      changes.push({ field: k, label: labels[k]!, before, after: after ?? "(none)" });
    }
    if (!changes.length) return { status: "invalid", message: "Nothing would change: training settings already have those values." };
    const parsed = updateSettingsBodySchema.safeParse(fields);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    let nextSettings: TrainingModel["settings"];
    try {
      nextSettings = validateSettingsInput(S, parsed.data);
    } catch (e) {
      return { status: "invalid", message: e instanceof Error ? e.message : String(e) };
    }
    const M2: TrainingModel = { ...M, settings: nextSettings };
    const warnings = ["Training settings are organisation-wide: this affects everyone in the matrix."];
    if ("leadDays" in fields || "inductionDays" in fields) {
      warnings.push(gapShift(gapCounts(M, at), gapCounts(M2, at)));
      const moved = stateChanges(M, M2, at);
      if (moved.length) warnings.push(`State changes: ${list(moved, 15)}.`);
    }
    if ("leadDays" in fields) warnings.push("The daily chase also uses this: expiry reminders go out this many days before expiry.");
    if (fields.allowSelfUpload === true) warnings.push("People can upload their own evidence through their self-service links (anyone holding a link can upload as that person).");
    if (fields.allowSelfUpload === false) warnings.push("Self-service links stop accepting uploads; policy acknowledgements still work.");
    if (fields.requireVerification === false) warnings.push("Self-uploaded evidence will count at once, without anyone checking it first.");
    if ("reminderDays" in fields) warnings.push("Planned-session reminders are emailed to attendees (except those who declined) on these days before the session.");
    if (!L.ctx.configured) warnings.push("Training settings were never saved: saving creates them, with the app's defaults for everything else.");
    return draft("training_settings", {
      record: { id: "settings", reference: "", title: "Training settings", updatedAt: null, href: "/training?view=settings" },
      fields: parsed.data,
      labels: {},
      changes,
      warnings,
      reason: args.reason,
    });
  }

  // ── invitations ──────────────────────────────────────────────────────────

  async function invite(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const args = proposeTrainingInviteArgsSchema.parse(raw ?? {});
    const L = await begin(identity, organizationId);
    if (isResult(L)) return L;
    const { M } = L;
    const s = sessionOf(M, args.session, args.sessionDate);
    if (isResult(s)) return s;
    const cname = courseName(M, s.cid);
    if (s.status !== "Planned") return { status: "blocked", message: `The ${cname} session on ${s.date} is ${s.status.toLowerCase()}: invitations are only for planned sessions.` };
    const sent = new Map<string, string>();
    for (const i of s.invites) if (i.status === "sent") sent.set(i.personId, i.t.slice(0, 10));
    let chosen: TrainingPerson[];
    let defaulted = false;
    if (args.people?.length) {
      const found = peopleOf(M, args.people);
      if (isResult(found)) return found;
      const notOn = found.filter((p) => !s.attendees.includes(p.id));
      if (notOn.length) {
        return {
          status: "invalid",
          message: `${notOn.map((p) => p.name).join(", ")} ${notOn.length === 1 ? "is" : "are"} not on the ${cname} session on ${s.date}. Add them first (propose_change_training_session).`,
        };
      }
      chosen = found;
    } else {
      const all = s.attendees.map((id) => M.people.find((p) => p.id === id)).filter((p): p is TrainingPerson => Boolean(p));
      chosen = all.filter((p) => !sent.has(p.id));
      defaulted = true;
      if (!chosen.length) {
        return {
          status: "blocked",
          message: `Every attendee of the ${cname} session on ${s.date} has already been sent an invitation. Name the people to send it again.`,
        };
      }
    }
    const leavers = chosen.filter((p) => p.status === "Leaver");
    const noEmail = chosen.filter((p) => p.status !== "Leaver" && !p.email);
    const send = chosen.filter((p) => p.status !== "Leaver" && p.email);
    if (!send.length) {
      return {
        status: "blocked",
        message: `Nobody to invite: ${[...leavers.map((p) => `${p.name} (leaver)`), ...noEmail.map((p) => `${p.name} (no email)`)].join(", ")}.`,
      };
    }
    const parsed = inviteSessionBodySchema.safeParse({ personIds: send.map((p) => p.id) });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    const again = send.filter((p) => sent.has(p.id));
    const warnings = [
      "ALICE does not send it: the session's Invite dialog opens with these people selected, and you press Send.",
      "Each person is emailed a calendar file, accept and decline links, and a personal self-service link (anyone holding it can upload evidence as that person).",
      ...(defaulted ? [`Selected: attendees not yet invited${sent.size ? ` (already invited: ${[...sent.keys()].map((id) => M.people.find((p) => p.id === id)?.name ?? "?").join(", ")})` : ""}.`] : []),
      ...(again.length ? [`Already invited, so they get a second email: ${again.map((p) => `${p.name} (sent ${sent.get(p.id)})`).join(", ")}.`] : []),
      ...(leavers.length ? [`Left out, leaver${leavers.length === 1 ? "" : "s"} still on the session: ${leavers.map((p) => p.name).join(", ")}. Take them off with propose_change_training_session.`] : []),
      ...(noEmail.length ? [`Left out, no email: ${noEmail.map((p) => p.name).join(", ")}.`] : []),
    ];
    return draft("training_invite", {
      record: sessionRecord(M, s),
      fields: parsed.data,
      labels: Object.fromEntries(send.map((p) => [p.id, p.name])),
      changes: send.map((p) => ({ field: `invite:${p.id}`, label: p.name, before: sent.get(p.id) ? `invited ${sent.get(p.id)}` : null, after: "invitation ready to send" })),
      warnings,
      reason: args.reason,
    });
  }

  return {
    trainingRecord,
    addPerson,
    updatePerson,
    externalAttendee,
    leaver,
    exemption,
    bookSession,
    changeSession,
    course,
    role,
    settings,
    invite,
  };
}
