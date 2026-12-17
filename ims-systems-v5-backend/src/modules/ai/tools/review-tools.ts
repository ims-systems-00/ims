/**
 * ALICE tools over management reviews (ISO 9.3), the actions linked to them
 * (tasks) and KPIs & objectives (6.2).
 *
 * Same contract as legal-tools.ts and training-tools.ts: the model fills
 * typed arguments; registers/review-service.ts checks the read permissions,
 * applies the organisation, `deletedAt: null` (reviews, tasks) and each
 * module's own visibility rule, and words every figure as the pages do.
 * Nothing here writes.
 */
import type { SecurityIdentity } from "../../../security";
import { REVIEW_INTERVALS } from "../../management-reviews/types";
import { REVIEW_STATES, REVIEW_VIEWS } from "../registers/review-schemas";
import { createReviewProposals, type ReviewProposals } from "../registers/review-proposals";
import { createAliceReviews, type AliceReviews } from "../registers/review-service";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import type { GptToolDefinition } from "../types";

export const REVIEW_QUERY_TOOL_NAMES = new Set([
  "query_management_reviews",
  "get_management_review",
  "query_objectives",
  "analytics_management_reviews",
]);

const HELD_ONLY =
  "Reports only what iMS holds: a review has no decisions or minutes text (only minutes files) and an objective has " +
  "no due date, status or progress.";
const day = (description: string) => ({ type: "string", description: `${description} (YYYY-MM-DD)` });

export const ALICE_REVIEW_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_management_reviews",
      description:
        "Find, list or count management reviews (ISO 9.3). Use for 'which reviews are overdue', 'reviews this year', " +
        "'reviews Dana attends', 'our quarterly reviews'. Each review comes with its reference, date, interval, status " +
        "(Scheduled or Completed) and schedule state as the page shows it (Upcoming, Overdue, Needs a date, " +
        `Completed), attendees, 'N of 9 ready' inputs and how many agenda and minutes files it has. ${HELD_ONLY}`,
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words in the title or the reference (MR-…)." },
          state: { type: "string", enum: [...REVIEW_STATES], description: "scheduled = every review not completed." },
          interval: { type: "string", enum: [...REVIEW_INTERVALS] },
          since: day("Reviews dated on or after"),
          until: day("Reviews dated on or before"),
          attendeeName: { type: "string", description: "An attendee's name." },
          unitName: { type: "string", description: "A business unit's name." },
          sort: { type: "string", enum: ["date_asc", "date_desc"], description: "Default: date_asc." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Rows to return (default 20)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_management_review",
      description:
        "One management review in full: date, time, interval, attendees, the 9 ISO 9.3.2 inputs (ready or not, with " +
        "any note), the agenda and minutes files, who completed it and when, and the actions linked to it (tasks, " +
        "with status, due date and assignees). Use which='next' for 'when is our next review', which='last' for 'the " +
        "last review', which='overdue' for the earliest overdue one, or name it by reference or title. For what was " +
        `decided, read the minutes file with search_documents. ${HELD_ONLY}`,
      parameters: {
        type: "object",
        properties: {
          review: { type: "string", description: "Reference (MR-…) or title words." },
          which: { type: "string", enum: ["next", "last", "overdue"] },
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_objectives",
      description:
        "Find or list KPIs & objectives (ISO 6.2): the statements the organisation has recorded, Organisational or for " +
        "one business unit, with who added each and when. Use for 'list our objectives', 'which objectives does the " +
        "workshop have', 'objectives about waste', and for 'which objectives are off track' (the answer is that " +
        `on / off track is not recorded; list them). ${HELD_ONLY}`,
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words in the statement or the reference (KPI-…)." },
          privacy: { type: "string", enum: ["Organisational", "Business unit"] },
          unitName: { type: "string", description: "A business unit's name." },
          addedSince: day("Objectives added on or after"),
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
          sort: { type: "string", enum: ["newest", "oldest", "reference"], description: "Default: newest, as the page lists them." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Rows to return (default 20)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_management_reviews",
      description:
        "Ready-made views of management reviews and objectives, worded as the pages and the compliance strip show them. " +
        "overview: the page's stat cards (Total, Scheduled, Upcoming, Overdue, Needs a date, Completed), the next and " +
        "last held review and the 9.3 / 6.2 results. next_review: 'when is our next review and is it overdue' (next, " +
        "overdue reviews, last held, when the next one is due). open_actions: 'which actions from the last review are " +
        "still open' (actionsFrom='all' for every held review). inputs: the 9.3.2 inputs checklist of the next review " +
        "(or a named one). readiness: 'are we ready for 9.3' (9.3 and 6.2 results, overdue reviews, inputs not ready, " +
        "minutes, overdue actions). prepare_inputs: 'prepare the inputs for the next review': for each of the 9 inputs, " +
        "what the user's modules hold (actions, incidents, suppliers, audits, objectives, legal register, training, " +
        "risks, OFIs), read-only. objectives: every objective with counts by privacy and unit, and 6.2. No scores or " +
        "percentages.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...REVIEW_VIEWS] },
          actionsFrom: { type: "string", enum: ["last", "all"], description: "open_actions: the last held review (default) or every held review." },
          review: { type: "string", description: "inputs / prepare_inputs: a review other than the next one (reference or title words)." },
        },
        required: ["view"],
      },
    },
  },
];

const cache = new WeakMap<AliceRegisters, AliceReviews>();

/** The review layer shares the registers' authorizer, scope port and clock. */
export function reviewsFor(registers: AliceRegisters): AliceReviews {
  let reviews = cache.get(registers);
  if (!reviews) {
    reviews = createAliceReviews({ registers });
    cache.set(registers, reviews);
  }
  return reviews;
}

export async function runReviewQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const reviews = reviewsFor(ctx.registers);
  switch (name) {
    case "query_management_reviews":
      return reviews.queryReviews(ctx.identity, ctx.organizationId, args);
    case "get_management_review":
      return reviews.getReview(ctx.identity, ctx.organizationId, args);
    case "query_objectives":
      return reviews.queryObjectives(ctx.identity, ctx.organizationId, args);
    default:
      return reviews.analytics(ctx.identity, ctx.organizationId, args);
  }
}

// ── Drafts ─────────────────────────────────────────────────────────────────

export const REVIEW_PROPOSAL_TOOLS = new Map<string, keyof ReviewProposals>([
  ["propose_schedule_management_review", "scheduleReview"],
  ["propose_update_management_review", "updateReview"],
  ["propose_review_inputs_ready", "reviewInputs"],
  ["propose_review_action", "reviewAction"],
  ["propose_add_objective", "addObjective"],
  ["propose_update_objective", "updateObjective"],
  ["propose_objective_measures", "objectiveMeasures"],
]);

const reviewDraftNote =
  "Drafts only: nothing is saved. The user checks the draft in the page's own form and saves it. Use the user's own " +
  "words and figures: never choose a title, date, attendee, note, target or result for them; ask instead. ALICE never " +
  "completes or deletes a review, never adds or removes agenda or minutes files, never removes an attendee, never " +
  "deletes an objective and never records decisions or minutes: the user does those on the page. Never claim the " +
  "change was made.";

const s = (description: string) => ({ type: "string", description });
const why = s("One line on why, shown on the draft.");
const reviewKeyProps = {
  review: s("The review: its MR- reference, or title words (a series shares its title, so give the date too)."),
  which: { type: "string", enum: ["next", "last", "overdue"], description: "Instead of review: the next scheduled, the last held or the earliest overdue review." },
  id: s("Internal id, only when the page context gives one. Never show it."),
};
const objectiveKeyProps = {
  objective: s("The objective: its KPI- reference or words of it."),
  id: s("Internal id, only when the page context gives one. Never show it."),
};
const dayProp = (description: string) => ({ type: "string", description: `${description} (YYYY-MM-DD)` });
const draft = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): GptToolDefinition => ({
  type: "function",
  function: { name, description: `${description} ${reviewDraftNote}`, parameters: { type: "object", properties, ...(required.length ? { required } : {}) } },
});

/**
 * Draft tools: each returns a register_draft that the chat card opens in the
 * page's own form. Not offered to the model until Phase 3 adds the card kinds.
 */
export const ALICE_REVIEW_DRAFT_TOOLS: GptToolDefinition[] = [
  draft(
    "propose_schedule_management_review",
    "Draft scheduling a management review (ISO 9.3): title, first date, time, how often it repeats, attendees and " +
      "privacy, all from the user. An interval schedules a whole series at once (Monthly 12, Quarterly 4, Half yearly 2, " +
      "Yearly 1); the draft lists the dates.",
    {
      title: s("The review's title."),
      date: dayProp("Date of the (first) review"),
      time: s("Start time, HH:MM (24-hour)."),
      interval: { type: "string", enum: [...REVIEW_INTERVALS] },
      attendeeNames: { type: "array", items: { type: "string" }, description: "Attendees' names." },
      privacy: { type: "string", enum: ["Organisational", "Business unit"] },
      unitName: s("Business unit, for a Business unit review."),
      reason: why,
    }
  ),
  draft(
    "propose_update_management_review",
    "Draft a change to one open (not completed) management review: move its date or time, change its title, or add " +
      "attendees. Moving one review does not move the rest of its series.",
    {
      ...reviewKeyProps,
      title: s("New title."),
      date: dayProp("New date"),
      time: s("New time, HH:MM."),
      clearTime: { type: "boolean" },
      addAttendeeNames: { type: "array", items: { type: "string" }, description: "People to add as attendees." },
      reason: why,
    }
  ),
  draft(
    "propose_review_inputs_ready",
    "Draft ticking ISO 9.3.2 inputs on a review (default: the next one) as ready or not ready, with a note in the " +
      "user's words. Only the inputs the user names; never all of them by itself, never a note ALICE wrote.",
    {
      ...reviewKeyProps,
      inputs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            input: s("The input as the user named it, e.g. 'audit results', 'risks and opportunities'."),
            ready: { type: "boolean", description: "Default true." },
            note: s("A note in the user's own words."),
          },
          required: ["input"],
        },
      },
      reason: why,
    },
    ["inputs"]
  ),
  draft(
    "propose_review_action",
    "Draft a follow-up action from a review: a task linked to it (shown under the review's Linked tasks), with the " +
      "name, due date and assignee the user gives.",
    {
      ...reviewKeyProps,
      name: s("What the action is."),
      description: s("More detail, if the user gave it."),
      dueDate: dayProp("Due date"),
      assigneeName: s("Who it is for."),
      priority: { type: "string", enum: ["High", "Medium", "Low"] },
      reason: why,
    }
  ),
  draft(
    "propose_add_objective",
    "Draft a new KPI / objective (ISO 6.2): the statement in the user's words, Organisational or for one business unit.",
    { statement: s("The objective, as the user said it."), privacy: { type: "string", enum: ["Organisational", "Business unit"] }, unitName: s("Business unit, for a Business unit objective."), reason: why }
  ),
  draft(
    "propose_update_objective",
    "Draft new wording for one of the user's own objectives (only the person who added an objective can change it).",
    { ...objectiveKeyProps, statement: s("The new wording."), reason: why }
  ),
  draft(
    "propose_objective_measures",
    "Draft the target, current value and unit of one of the user's own objectives, as the user gives them. It does not " +
      "make the objective on or off track: the app records no status.",
    {
      ...objectiveKeyProps,
      target: { type: "number", minimum: 0 },
      current: { type: "number", minimum: 0, description: "Must not exceed the target." },
      unit: s("Unit, e.g. 'incidents', 'tonnes'."),
      reason: why,
    }
  ),
];

export function runReviewProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = REVIEW_PROPOSAL_TOOLS.get(name)!;
  return createReviewProposals({ registers: ctx.registers })[method](ctx.identity, ctx.organizationId, args);
}
