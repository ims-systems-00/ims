/**
 * ALICE tools over Training & competency: people, the requirement matrix,
 * records, sessions, courses, and ready-made views.
 *
 * Same contract as supplier-tools.ts and inventory-tools.ts: the model fills
 * typed arguments; registers/training-service.ts checks the training
 * permission, applies the organisation and computes every state with the
 * training module's own rules. Nothing here writes.
 */
import type { SecurityIdentity } from "../../../security";
import {
  TRAINING_ASSIGNMENT_REASONS,
  TRAINING_ASSIGNMENT_STATUSES,
  TRAINING_PERSON_STATUSES,
  TRAINING_SESSION_STATUSES,
} from "../../training/types";
import {
  TRAINING_LEVELS,
  TRAINING_RECORD_RESULTS,
  TRAINING_RSVP_WORDS,
  TRAINING_STATES,
  TRAINING_VIEWS,
} from "../registers/training-schemas";
import { createAliceTraining, type AliceTraining } from "../registers/training-service";
import { createAliceTrainingCourses } from "../registers/training-course-results";
import {
  createTrainingProposals,
  EXEMPTION_ACTIONS,
  SESSION_ACTIONS,
  type TrainingProposals,
} from "../registers/training-proposals";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import type { GptToolDefinition } from "../types";

export const TRAINING_QUERY_TOOL_NAMES = new Set([
  "query_training_people",
  "query_training_matrix",
  "query_training_records",
  "query_training_sessions",
  "get_training_person",
  "get_training_course",
  "get_training_session",
  "analytics_training",
  "query_training_assignments",
  "get_training_course_results",
]);

const many = (values: readonly string[], description: string) => ({
  type: "array",
  items: { type: "string", enum: [...values] },
  description,
});

const STATE_HELP =
  "States as the hub labels them: in_date, due_soon (expires within the lead days), expired, missing (never " +
  "recorded), induction_window (never recorded, started less than the induction days ago), not_applicable (exempt).";

const common = {
  course: { type: "string", description: "Course name or key words, e.g. 'first aid', 'fire', 'forklift', 'H&S policy'." },
  person: { type: "string", description: "Person's name words." },
  site: { type: "string", description: "Site words." },
  role: { type: "string", description: "Role words, e.g. 'welder', 'first aider', 'all staff'." },
  manager: { type: "string", description: "Manager's name words." },
  limit: { type: "integer", minimum: 1, maximum: 25, description: "Rows to return (default 10)." },
} as const;

export const ALICE_TRAINING_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_training_people",
      description:
        "Find, count or group people in the training matrix. Use for 'who is fully compliant', 'who works at Site B', " +
        "'who are the first aiders', 'people with no role', 'who has expired training', 'external attendees'. Each " +
        "person comes with the hub's figures (\"x of y in date\", \"N% compliant\", mandatory courses only) and their " +
        `gaps. Leavers are left out unless asked. ${STATE_HELP}`,
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words in name, email, company or manager." },
          site: common.site,
          role: common.role,
          manager: common.manager,
          status: many(TRAINING_PERSON_STATUSES, "Person status (default Active and Pre-start)."),
          external: { type: "boolean" },
          compliant: { type: "boolean", description: "The hub's 'fully compliant': every mandatory course in date or due soon." },
          state: many(TRAINING_STATES, "Has at least one mandatory course in any of these states."),
          course: { type: "string", description: "People who must hold this course." },
          noRole: { type: "boolean", description: "Only people with no role (only 'All staff' applies)." },
          groupBy: { type: "string", enum: ["site", "role", "manager", "status", "compliance"] },
          sort: { type: "string", enum: ["name_asc", "gaps_desc", "compliance_asc", "start_desc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_training_matrix",
      description:
        "The training matrix, one row per person and required course. Use for 'whose first aid has expired', " +
        "'what's due in the next 60 days', 'who has never done fire training', 'who hasn't acknowledged the H&S " +
        "policy', 'who is exempt from face-fit and why', 'gaps by site'. Default: mandatory courses only (what the hub " +
        `counts as a gap). dueWithinDays covers courses with an expiry date, already expired included. ${STATE_HELP}`,
      parameters: {
        type: "object",
        properties: {
          course: common.course,
          state: many(TRAINING_STATES, "Cell state; several = any of them."),
          level: many(TRAINING_LEVELS, "Requirement level (default mandatory; exempt rows are not_applicable)."),
          dueWithinDays: { type: "integer", minimum: 1, maximum: 1095, description: "Expires within N days (expired included)." },
          person: common.person,
          site: common.site,
          role: common.role,
          manager: common.manager,
          groupBy: { type: "string", enum: ["course", "state", "site", "role", "manager", "person", "month"] },
          sort: { type: "string", enum: ["severity", "expiry_asc", "person_asc", "course_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_training_records",
      description:
        "Training records (results): date, result, provider, certificate reference, file, and verification. Use for " +
        "'who failed an assessment', 'which results are awaiting verification', 'self-uploads to check', 'certificates " +
        "with no reference or upload', 'what did St John Ambulance deliver this year', 'Kev's records'. A Fail, and a " +
        "self-upload not yet verified, do not count in the matrix.",
      parameters: {
        type: "object",
        properties: {
          person: common.person,
          course: common.course,
          result: many(TRAINING_RECORD_RESULTS, "Result."),
          withinDays: { type: "integer", minimum: 1, maximum: 3650, description: "Only records dated in the last N days." },
          awaitingVerification: { type: "boolean" },
          selfUploaded: { type: "boolean", description: "Uploaded through the public self-service link, not yet verified." },
          missingEvidence: { type: "boolean", description: "Certificate courses with no reference and no file." },
          provider: { type: "string", description: "Provider words." },
          groupBy: { type: "string", enum: ["course", "result", "month", "provider", "person"] },
          sort: { type: "string", enum: ["date_desc", "date_asc", "person_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_training_sessions",
      description:
        "Training sessions: course, date, location, trainer, provider, cost (GBP), attendees and their RSVP. Use for " +
        "'what sessions are coming up', 'who declined the fire training', 'who hasn't replied', 'what did we spend on " +
        "courses this year', 'sessions with St John'. Cancelled sessions are left out unless asked.",
      parameters: {
        type: "object",
        properties: {
          course: common.course,
          status: many(TRAINING_SESSION_STATUSES, "Session status (default Planned and Completed)."),
          upcomingWithinDays: { type: "integer", minimum: 1, maximum: 730, description: "Sessions in the next N days." },
          pastWithinDays: { type: "integer", minimum: 1, maximum: 3650, description: "Sessions in the last N days." },
          attendee: { type: "string", description: "Attendee name words." },
          rsvp: many(TRAINING_RSVP_WORDS, "Sessions with an attendee in this RSVP state."),
          provider: { type: "string", description: "Provider or trainer words." },
          groupBy: { type: "string", enum: ["course", "month", "status", "provider"] },
          sort: { type: "string", enum: ["date_asc", "date_desc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_training_person",
      description:
        "One person's training in full, by name: roles, every requirement with its state and expiry, exemptions " +
        "and why, records and verification, sessions booked or attended, the equipment categories they are " +
        "competent for, and history. Use for 'show Sam's training', 'can Tom drive the forklift', 'is Aisha's first aid " +
        "in date'. If several people match, it asks which.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "The person's name." },
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_training_course",
      description:
        "One course in full: renewal, evidence, legal basis, the equipment it counts for, which roles require it, " +
        "the hub's \"x of y hold it\", who is expired / missing / due soon / exempt, who still needs booking, and " +
        "planned sessions. Use for 'who needs fire training', 'how many hold first aid', 'which roles need face-fit'.",
      parameters: {
        type: "object",
        properties: { course: common.course, id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." } },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_training_session",
      description:
        "One training session: course, date, place, trainer, cost, each attendee's RSVP and invite, results if " +
        "completed, files. Give the course, and the date when there are several. Use for 'what happened at last " +
        "Tuesday's fire training', 'who's coming to the first aid course'.",
      parameters: {
        type: "object",
        properties: {
          course: common.course,
          date: { type: "string", description: "YYYY-MM-DD." },
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_training",
      description:
        "Ready-made training views. gaps: the hub's overview cards (active people, fully compliant, missing, expired, " +
        "due soon, sessions planned, readiness N/M) with gaps per course and the people with most gaps. " +
        "expiry_calendar: already expired, and expiring within N days (days, default the lead days) by month. " +
        "training_plan: the hub's plan for the next N months (months, default 3): who needs each course, who is booked, " +
        "who is not. verification_queue: self-uploads and results awaiting verification. starters_and_leavers: induction " +
        "window, starters not inducted, pre-start, leavers with no end date or still booked. training_readiness: the " +
        "hub's audit-readiness checks (10, or 11 once a mandatory course has a scored assessment; ISO 9001 / 45001 7.2–7.3, 27001) as Pass / Gap with who is behind each gap. " +
        "coverage: \"x of y hold it\" per course, and who is competent for each equipment category (single points of " +
        "failure). sessions_rsvp: planned sessions in the next N days (default 90) with RSVPs. Use for 'how is training " +
        "looking', 'who do I need to book', 'are we ready for 7.2 at the audit', 'who can cover first aid'.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...TRAINING_VIEWS] },
          days: { type: "integer", minimum: 1, maximum: 730 },
          months: { type: "integer", minimum: 1, maximum: 24 },
          course: common.course,
          site: common.site,
        },
        required: ["view"],
      },
    },
  },
];

ALICE_TRAINING_TOOLS.push(
  {
    type: "function",
    function: {
      name: "query_training_assignments",
      description:
        "Online course assignments (Training Courses): who has been asked to complete which course, by when, its status " +
        "(Assigned, In progress, Not passed yet, Needs support, Passed, Cancelled), attempts used, best score and pass mark. " +
        "Use for 'who hasn't done their assigned courses', 'what's overdue', 'who needs support after failing', 'who " +
        "passed the fire course', 'Sam's assigned courses'. Default: open assignments plus Needs support.",
      parameters: {
        type: "object",
        properties: {
          person: common.person,
          course: common.course,
          status: many(TRAINING_ASSIGNMENT_STATUSES, "Assignment status."),
          overdue: { type: "boolean", description: "Open and past the due date." },
          dueWithinDays: { type: "integer", minimum: 1, maximum: 365, description: "Open and due within N days (overdue included)." },
          reason: many(TRAINING_ASSIGNMENT_REASONS, "Why it was assigned."),
          groupBy: { type: "string", enum: ["course", "status", "person", "reason"] },
          sort: { type: "string", enum: ["due_asc", "person_asc", "score_asc"] },
          limit: common.limit,
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_training_course_results",
      description:
        "Results of courses with a scored online assessment, as the hub's Scores and Insights show them: questions, pass " +
        "mark, people scored and average score, first-time pass rate, the most-missed questions with the common wrong " +
        "answer, whose latest score is below the pass mark, and who is behind the ISO 7.2 check \"mandatory assessments " +
        "passed with a score\" for this course. Without a course: every scored course with its average and check gaps. " +
        "Use for 'how did people do on the fire quiz', 'which questions do people get wrong', 'are our assessments ready " +
        "for 7.2'. Never reveals correct answers or anyone's chosen answers.",
      parameters: {
        type: "object",
        properties: { course: common.course, id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." } },
      },
    },
  }
);

const cache = new WeakMap<AliceRegisters, AliceTraining>();
const coursesCache = new WeakMap<AliceRegisters, ReturnType<typeof createAliceTrainingCourses>>();

function coursesFor(registers: AliceRegisters) {
  let c = coursesCache.get(registers);
  if (!c) {
    c = createAliceTrainingCourses({ authorizer: registers.authorizer, ...(registers.now ? { now: registers.now } : {}) });
    coursesCache.set(registers, c);
  }
  return c;
}

/** The training layer shares the registers' authorizer and clock. */
export function trainingFor(registers: AliceRegisters): AliceTraining {
  let training = cache.get(registers);
  if (!training) {
    training = createAliceTraining({
      authorizer: registers.authorizer,
      ...(registers.now ? { now: registers.now } : {}),
    });
    cache.set(registers, training);
  }
  return training;
}

export async function runTrainingQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const training = trainingFor(ctx.registers);
  const { identity, organizationId } = ctx;
  switch (name) {
    case "query_training_assignments":
      return coursesFor(ctx.registers).queryAssignments(identity, organizationId, args);
    case "get_training_course_results":
      return coursesFor(ctx.registers).courseResults(identity, organizationId, args);
    case "query_training_people":
      return training.queryPeople(identity, organizationId, args);
    case "query_training_matrix":
      return training.queryMatrix(identity, organizationId, args);
    case "query_training_records":
      return training.queryRecords(identity, organizationId, args);
    case "query_training_sessions":
      return training.querySessions(identity, organizationId, args);
    case "get_training_person":
      return training.getPerson(identity, organizationId, args);
    case "get_training_course":
      return training.getCourse(identity, organizationId, args);
    case "get_training_session":
      return training.getSession(identity, organizationId, args);
    default:
      return training.analytics(identity, organizationId, args);
  }
}

// ── Drafts ─────────────────────────────────────────────────────────────────

export const TRAINING_PROPOSAL_TOOLS = new Map<string, keyof TrainingProposals>([
  ["propose_training_record", "trainingRecord"],
  ["propose_add_training_person", "addPerson"],
  ["propose_update_training_person", "updatePerson"],
  ["propose_external_attendee", "externalAttendee"],
  ["propose_training_leaver", "leaver"],
  ["propose_training_exemption", "exemption"],
  ["propose_book_training_session", "bookSession"],
  ["propose_change_training_session", "changeSession"],
  ["propose_training_course", "course"],
  ["propose_training_role", "role"],
  ["propose_training_settings", "settings"],
  ["propose_training_invite", "invite"],
]);

const trainingDraftNote =
  "Drafts only: nothing is saved or sent. The user checks the draft in the hub's own form, confirm or Invite dialog " +
  "and saves or sends it. Never invent dates, certificate references, results, providers, verifiers or reasons: ask. " +
  "ALICE never verifies a result, acknowledges a policy for someone, answers an RSVP or sends an invitation. Never " +
  "claim the change was made or an email was sent.";

const str = (description: string) => ({ type: "string", description });
const strList = (description: string) => ({ type: "array", items: { type: "string" }, description });
const day = (description: string) => ({ type: "string", description: `${description} (YYYY-MM-DD)` });
const why = str("One line on why, shown on the draft.");
const sessionFields = {
  time: str("Start time, HH:MM."),
  durationMinutes: { type: "integer", minimum: 0, maximum: 1440, description: "Length in minutes." },
  location: str("Where."),
  trainer: str("Trainer's name."),
  provider: str("Training provider."),
  cost: { type: "number", minimum: 0, description: "Cost in GBP." },
  note: str("Note for the session."),
};
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): GptToolDefinition => ({
  type: "function",
  function: { name, description: `${description} ${trainingDraftNote}`, parameters: { type: "object", properties, ...(required.length ? { required } : {}) } },
});

/**
 * Draft tools, offered with the register tools. Each card opens the training
 * hub's own sheet, matrix cell, dialog or Actions tab, prefilled
 * (frontend alice-register-proposal-card.tsx).
 */
export const ALICE_TRAINING_DRAFT_TOOLS: GptToolDefinition[] = [
  fn(
    "propose_training_record",
    "Record a training result for one person and course (opens the hub's Record result form). Ask for the date and the " +
      "result if not given, and for the certificate number on certificate courses. The user attaches the evidence file and " +
      "picks the verifier. Not for policy acknowledgements.",
    {
      person: str("Person's name."),
      course: str("Course name words."),
      date: day("When it was completed"),
      result: { type: "string", enum: ["Pass", "Pass with observations", "Fail"] },
      provider: str("Who delivered it."),
      ref: str("Certificate or card number, exactly as the user gives it."),
      note: str("Note."),
      reason: why,
    },
    ["person", "course"]
  ),
  fn(
    "propose_add_training_person",
    "Add someone without an account to the training matrix (organisation members are added by the hub itself). Site is required.",
    {
      name: str("Full name."),
      site: str("Site."),
      roles: strList("Role names, e.g. 'welder'. All staff applies to everyone and is not listed."),
      manager: str("Manager's name."),
      start: day("Start date"),
      email: str("Email, if given."),
      extraCourses: strList("Courses required of them beyond their roles."),
      reason: why,
    },
    ["name"]
  ),
  fn(
    "propose_update_training_person",
    "Change a person in the matrix: roles (add / remove / replace), site, manager, start date, extra courses, status " +
      "(Active or Pre-start). Name and email only for people without an account. Use get_training_person first.",
    {
      person: str("Person's name."),
      addRoles: strList("Roles to add."),
      removeRoles: strList("Roles to remove."),
      roles: strList("The full list of roles, replacing the current one."),
      addCourses: strList("Extra courses to require of them."),
      removeCourses: strList("Extra courses to stop requiring."),
      site: str("New site."),
      manager: str("New manager."),
      start: day("Start date"),
      status: { type: "string", enum: ["Active", "Pre-start"] },
      name: str("New name (people without an account only)."),
      email: str("New email (people without an account only)."),
      reason: why,
    },
    ["person"]
  ),
  fn(
    "propose_external_attendee",
    "Add an external attendee (a contractor or visitor) so they can be booked on sessions. Email is required.",
    { name: str("Full name."), email: str("Email."), company: str("Their company."), reason: why },
    ["name"]
  ),
  fn(
    "propose_training_leaver",
    "Mark someone as a leaver with their last day, or add the missing last day for a leaver. Ask for the date.",
    { person: str("Person's name."), date: day("Last day"), reason: why },
    ["person"]
  ),
  fn(
    "propose_training_exemption",
    "Make a course not applicable for one person (exempt; needs the user's reason) or make it apply again. Removes a requirement.",
    {
      person: str("Person's name."),
      course: str("Course name words."),
      action: { type: "string", enum: [...EXEMPTION_ACTIONS] },
      why: str("Why it does not apply, in the user's words. Ask; never write it."),
      reason: why,
    },
    ["person", "course"]
  ),
  fn(
    "propose_book_training_session",
    "Book a training session (opens the hub's New session form). Ask for the date. Without attendees, the plan's unbooked " +
      "people for the course are used. Booking sends no invitations.",
    { course: str("Course name words."), date: day("Session date"), ...sessionFields, attendees: strList("People's names."), reason: why },
    ["course"]
  ),
  fn(
    "propose_change_training_session",
    "Change a session: edit (re-date, details, add or remove attendees), cancel (ask the reason) or complete (ask each " +
      "attendee's result: Pass, Pass with observations, Fail or Absent; everyoneElsePassed only when the user says so). " +
      "Completing creates a record for every attendee who was not absent.",
    {
      session: str("Course name words, or the session id."),
      sessionDate: day("The session's current date, when there are several"),
      action: { type: "string", enum: [...SESSION_ACTIONS] },
      newDate: day("New date"),
      ...sessionFields,
      addAttendees: strList("People to add."),
      removeAttendees: strList("People to remove."),
      cancelReason: str("Why it is cancelled."),
      outcomes: {
        type: "array",
        description: "Per attendee results, for complete.",
        items: {
          type: "object",
          properties: {
            person: str("Name."),
            result: { type: "string", enum: ["Pass", "Pass with observations", "Fail", "Absent"] },
            ref: str("Certificate number, if given."),
            note: str("Note."),
          },
          required: ["person", "result"],
        },
      },
      everyoneElsePassed: { type: "boolean", description: "Only when the user says everyone not named passed." },
      reason: why,
    },
    ["session", "action"]
  ),
  fn(
    "propose_training_course",
    "Add a course (name, renewal months, evidence) or change one (give course). Covers lists the inventory equipment " +
      "categories it makes someone competent for. Archiving and quizzes stay in the hub.",
    {
      course: str("Existing course to change; leave out to add one."),
      name: str("Name."),
      renewalMonths: { type: "integer", minimum: 0, maximum: 240, description: "Months before it must be renewed; 0 = never expires." },
      evidence: str("Evidence words: certificate, attendance record, assessment, acknowledgement, licence / card, observation."),
      basis: str("Legal or standard basis, e.g. 'PUWER reg 9'."),
      covers: strList("Equipment categories (full list)."),
      addCovers: strList("Equipment categories to add."),
      removeCovers: strList("Equipment categories to remove."),
      description: str("Description."),
      provider: str("Usual provider."),
      reason: why,
    }
  ),
  fn(
    "propose_training_role",
    "Add courses to a role as mandatory or desirable, or remove them. Changes everyone with that role.",
    {
      role: str("Role name, e.g. 'welder' or 'all staff'."),
      addMandatory: strList("Courses to make mandatory."),
      addDesirable: strList("Courses to make desirable."),
      remove: strList("Courses to take off the role."),
      reason: why,
    },
    ["role"]
  ),
  fn(
    "propose_training_settings",
    "Change organisation-wide training settings: due soon window (lead days), induction window, session reminder days, " +
      "self-service uploads, and whether self-uploads wait for verification.",
    {
      leadDays: { type: "integer", minimum: 0, maximum: 365 },
      inductionDays: { type: "integer", minimum: 0, maximum: 90 },
      reminderDays: { type: "array", items: { type: "integer", minimum: 0, maximum: 90 } },
      allowSelfUpload: { type: "boolean" },
      requireVerification: { type: "boolean" },
      reason: why,
    }
  ),
  fn(
    "propose_training_invite",
    "Prepare session invitations: opens the session's Invite dialog with the people selected; the user presses Send. " +
      "Default: attendees not yet invited. Leavers and people without an email are left out.",
    { session: str("Course name words, or the session id."), sessionDate: day("The session's date, when there are several"), people: strList("Attendees to invite."), reason: why },
    ["session"]
  ),
];

export function runTrainingProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = TRAINING_PROPOSAL_TOOLS.get(name)!;
  const proposals = createTrainingProposals({
    authorizer: ctx.registers.authorizer,
    ...(ctx.registers.now ? { now: ctx.registers.now } : {}),
  });
  return proposals[method](ctx.identity, ctx.organizationId, args);
}
