/**
 * ALICE tools over the risk and incident registers (query layer).
 *
 * The model fills typed arguments; registers/service.ts checks permission,
 * applies the user's unit scope and runs whitelisted queries. The old
 * list_risks / list_incidents / analytics_risks names still work: they are
 * translated here so there is one code path.
 */
import type { SecurityIdentity } from "../../../security";
import { INCIDENT_PRIORITIES, INCIDENT_TYPES } from "../../incidents/types";
import { RISK_TYPES } from "../../risks/types";
import {
  createRegisterProposals,
  REGISTER_PROPOSAL_NOTE,
  type RegisterProposals,
} from "../registers/proposals";
import type { AliceRegisters } from "../registers/service";
import {
  analyticsRegistersArgsSchema,
  getGuidanceArgsSchema,
  getRegisterRecordArgsSchema,
  INCIDENT_STATUSES,
  INVESTIGATION_STATES,
  REGISTER_VIEWS,
  RISK_STATUSES,
  SCORE_BANDS,
} from "../registers/schemas";
import { getOrganisationModel } from "../../organisation/repositories/organisation.model";
import { getGuidance, GUIDANCE_TOPICS } from "../guidance";
import { toAbsoluteAppHref } from "../lib/rewrite-app-urls";
import type { GptToolDefinition } from "../types";
import type { AiContextCard } from "../types/chat";

/** Draft tools → proposals method. */
const PROPOSAL_TOOLS = new Map<string, keyof RegisterProposals>([
  ["propose_raise_risk", "raiseRisk"],
  ["propose_report_incident", "reportIncident"],
  ["propose_update_risk", "updateRisk"],
  ["propose_update_incident", "updateIncident"],
  ["propose_escalate", "escalate"],
  ["propose_corrective_tasks", "correctiveTasks"],
]);

export const REGISTER_TOOL_NAMES = new Set([
  "query_risks",
  "query_incidents",
  "get_risk",
  "get_incident",
  "analytics_registers",
  "get_guidance",
  ...PROPOSAL_TOOLS.keys(),
]);

/** Legacy tools replaced by the query layer when it is on. */
export const LEGACY_REGISTER_TOOL_NAMES = new Set(["list_risks", "list_incidents", "analytics_risks"]);

const nameProps = {
  unitName: { type: "string", description: "Functional unit name, as the user said it (e.g. 'warehouse')." },
  ownerName: { type: "string", description: "Owner's name." },
  raisedByName: { type: "string", description: "Name of the person who raised it." },
  area: { type: "string", description: "Area / location text (e.g. 'loading bay')." },
  text: { type: "string", description: "Words to find in title, description and other text fields." },
  standard: { type: "string", description: "Linked standard, e.g. 'ISO 45001'." },
  clause: { type: "string", description: "Linked clause, e.g. '8.1.2' or 'A.5.24' (prefix match)." },
} as const;

const daysRange = (what: string) => ({
  type: "object",
  description: `${what} date window.`,
  properties: {
    withinDays: { type: "integer", minimum: 1, maximum: 3650, description: "Only the last N days." },
    olderThanDays: { type: "integer", minimum: 1, maximum: 3650, description: "Only older than N days." },
  },
});

const many = (values: readonly string[], description: string) => ({
  type: "array",
  items: { type: "string", enum: [...values] },
  description,
});

export const ALICE_REGISTER_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_risks",
      description:
        "Query the risk register: any filter, count, grouping or ranking. Use for every question about risks, " +
        "including indirect ones (hazards, what could go wrong, exposure, reviews). 'total' is the true count; " +
        "records are the first `limit`. Use groupBy for breakdowns ('by unit', 'per owner', 'by month').",
      parameters: {
        type: "object",
        properties: {
          status: many(RISK_STATUSES, "Display status. Omit for all. For 'open', 'live' or 'outstanding' risks use Unresolved (= Open + Escalated, not mitigated or accepted). 'Open' alone excludes escalated risks."),
          type: many(RISK_TYPES, "Risk type."),
          ...nameProps,
          scoreBand: many(SCORE_BANDS, "Score band: low 1-10, medium 11-15, high 16-25."),
          minScore: { type: "integer", minimum: 1, maximum: 25 },
          maxScore: { type: "integer", minimum: 1, maximum: 25 },
          scoreOf: { type: "string", enum: ["current", "initial"], description: "Which score the score filters use (default current)." },
          raised: daysRange("Raised"),
          review: { type: "string", enum: ["overdue", "due_soon", "not_set"], description: "Review date state." },
          reviewWithinDays: { type: "integer", minimum: 1, maximum: 365, description: "Window for due_soon (default 30)." },
          unscored: { type: "boolean", description: "Still at the 1×1 placeholder score." },
          decisionNotRecorded: { type: "boolean", description: "Mitigated/accepted/escalated with no decision maker or date recorded." },
          sourceModule: { type: "string", description: "Raised from another module, e.g. 'audits'." },
          groupBy: { type: "string", enum: ["status", "type", "unit", "owner", "area", "scoreBand", "month"] },
          metric: { type: "string", enum: ["count", "avg_current_score", "avg_score_reduction"], description: "With or without groupBy." },
          sort: { type: "string", enum: ["score_desc", "score_asc", "raised_desc", "raised_asc", "review_asc", "updated_desc"] },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_incidents",
      description:
        "Query the incident register: any filter, count, grouping or ranking. Use for every question about incidents, " +
        "accidents, injuries, near misses, spills, breaches, 'what went wrong', investigations and resolution times. " +
        "'total' is the true count. Use groupBy for breakdowns and metric for averages / % within target.",
      parameters: {
        type: "object",
        properties: {
          status: many(INCIDENT_STATUSES, "Display status. Omit for all. For 'open', 'live' or 'outstanding' incidents use Unresolved (= Open + Escalated, not resolved). 'Open' alone excludes escalated incidents."),
          priority: many(INCIDENT_PRIORITIES, "P1 highest."),
          incidentType: many(INCIDENT_TYPES, "Kind of event."),
          ...nameProps,
          occurred: daysRange("Occurred"),
          resolved: daysRange("Resolved"),
          investigation: many(INVESTIGATION_STATES, "Investigation state."),
          hasRootCause: { type: "boolean" },
          overTarget: { type: "boolean", description: "Past the organisation's resolution target for its priority (open or resolved late)." },
          riddorCandidate: { type: "boolean", description: "Type or wording suggests a RIDDOR report may be needed (UK)." },
          groupBy: { type: "string", enum: ["status", "priority", "type", "unit", "owner", "area", "month", "investigation"] },
          metric: { type: "string", enum: ["count", "mean_resolution_hours", "pct_within_target"] },
          sort: { type: "string", enum: ["occurred_desc", "occurred_asc", "priority", "updated_desc", "resolution_time_desc"] },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_risk",
      description:
        "One risk in full: description, scores before/after, mitigation, decisions with who/when, review dates, " +
        "linked clauses and tasks, recent activity and data issues. Use before advising on or changing a risk.",
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "e.g. RK-014" },
          id: { type: "string", description: "recordId from an earlier result." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_incident",
      description:
        "One incident in full: description, priority, investigation and root cause, resolution, target state, " +
        "RIDDOR hint, linked clauses and tasks, recent activity. Use before advising on or changing an incident.",
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "e.g. INC-003" },
          id: { type: "string", description: "recordId from an earlier result." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_registers",
      description:
        "Ready-made register views computed by the system: risk_matrix (5×5 of current scores), register_health " +
        "(data gaps an auditor would flag), review_due, incident_trends (by month/type/unit, last 90 vs previous 90 days), " +
        "repeat_incidents (same area and type), resolution_performance (vs targets), audit_readiness (findings list " +
        "plus clause links). Use for 'how are we doing', 'are we audit ready', 'what keeps going wrong'.",
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...REGISTER_VIEWS] },
          unitName: nameProps.unitName,
          days: { type: "integer", minimum: 7, maximum: 1095, description: "Lookback (trends/performance default 365, repeats 90)." },
          withinDays: { type: "integer", minimum: 1, maximum: 365, description: "review_due window (default 30)." },
        },
        required: ["view"],
      },
    },
  },
];

ALICE_REGISTER_TOOLS.push({
  type: "function",
  function: {
    name: "get_guidance",
    description:
      "Curated UK guidance for this organisation's industry: hazards and controls, laws and regulators, " +
      "reporting duties and deadlines (RIDDOR, ICO, CQC, EA...), what auditors look for, investigation method, " +
      "hierarchy of controls, the app's scoring and priority definitions, and ISO clause guides. Cite it as " +
      "'iMS guidance', never as the organisation's data. Combine with query tools for 'how do we compare' questions.",
    parameters: {
      type: "object",
      properties: {
        topic: { type: "string", enum: [...GUIDANCE_TOPICS] },
        standard: { type: "string", description: "For topic standard or audit, e.g. 'ISO 45001'." },
        focus: { type: "string", description: "Narrow to words, e.g. 'forklift', 'dermatitis', 'data breach'." },
      },
      required: ["topic"],
    },
  },
});

const draftNote =
  "Drafts only: nothing is saved. Call one of these when the user asks to raise, report, change, resolve, " +
  "mitigate, accept, escalate or follow up a record, or after you recommend such a change and the user agrees. " +
  "Use get_risk / get_incident first for changes. Never claim the change was made.";

ALICE_REGISTER_TOOLS.push(
  {
    type: "function",
    function: {
      name: "propose_raise_risk",
      description: `Draft a new risk for the user to check and save in the risk form. ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string", description: "Hazard, who could be harmed and how; existing controls." },
          type: { type: "string", enum: [...RISK_TYPES] },
          unitName: nameProps.unitName,
          ownerName: nameProps.ownerName,
          likelihood: { type: "integer", minimum: 1, maximum: 5 },
          consequence: { type: "integer", minimum: 1, maximum: 5 },
          area: nameProps.area,
          reviewIntervalMonths: { type: "integer", minimum: 1, maximum: 60 },
          reason: { type: "string", description: "One line on why these scores." },
        },
        required: ["title", "description", "type"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_report_incident",
      description: `Draft a new incident report for the user to check and save in the incident form. ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string", description: "What happened, injuries or damage, immediate action taken." },
          incidentType: { type: "string", enum: [...INCIDENT_TYPES] },
          priority: { type: "string", enum: [...INCIDENT_PRIORITIES], description: "P1 only for serious injury or dangerous occurrence." },
          occurredOn: { type: "string", description: "YYYY-MM-DD" },
          area: nameProps.area,
          unitName: nameProps.unitName,
          ownerName: nameProps.ownerName,
          reason: { type: "string", description: "One line on the priority and type." },
        },
        required: ["title", "description"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_risk",
      description: `Draft changes to an existing risk (owner, scores, review date, mitigation, acceptance). ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "e.g. RK-014" },
          ownerName: nameProps.ownerName,
          likelihood: { type: "integer", minimum: 1, maximum: 5 },
          consequence: { type: "integer", minimum: 1, maximum: 5 },
          nextReviewDate: { type: "string", description: "YYYY-MM-DD" },
          reviewIntervalMonths: { type: "integer", minimum: 1, maximum: 60 },
          area: nameProps.area,
          mitigationText: { type: "string", description: "Controls in place or planned." },
          markMitigated: { type: "boolean" },
          acceptanceRationale: { type: "string" },
          decisionMaker: { type: "string" },
          markAccepted: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["reference"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_update_incident",
      description: `Draft changes to an open incident (owner, priority, investigation, root cause, lessons learned, resolution). ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "e.g. INC-003" },
          ownerName: nameProps.ownerName,
          priority: { type: "string", enum: [...INCIDENT_PRIORITIES] },
          incidentType: { type: "string", enum: [...INCIDENT_TYPES] },
          area: nameProps.area,
          investigationStatus: { type: "string", enum: [...INVESTIGATION_STATES] },
          rootCause: { type: "string" },
          lessonsLearned: { type: "string" },
          resolution: { type: "string" },
          markResolved: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["reference"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_escalate",
      description: `Draft escalating a risk or incident to management. ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "RK- or INC- reference" },
          reason: { type: "string" },
        },
        required: ["reference", "reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_corrective_tasks",
      description: `Draft up to 5 corrective-action tasks linked to a risk or incident. ${draftNote}`,
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string", description: "RK- or INC- reference" },
          tasks: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                assigneeName: { type: "string" },
                dueInDays: { type: "integer", minimum: 1, maximum: 365 },
              },
              required: ["name"],
            },
          },
          reason: { type: "string" },
        },
        required: ["reference", "tasks"],
      },
    },
  }
);

// ── Legacy translation ─────────────────────────────────────────────────────

type Args = Record<string, unknown>;

/** Old tool call → query layer call (same intent). */
export function translateLegacyRegisterCall(name: string, args: Args): { name: string; args: Args } {
  if (name === "list_risks") {
    const sortBy = args.sortBy as string | undefined;
    const asc = args.sortDir === "asc";
    return {
      name: "query_risks",
      args: {
        ...(typeof args.status === "string"
          ? { status: [args.status] }
          : args.includeClosed
            ? {}
            : { status: ["Open", "Escalated", "Accepted"] }),
        ...(sortBy === "score"
          ? { sort: asc ? "score_asc" : "score_desc" }
          : sortBy === "raisedOn"
            ? { sort: asc ? "raised_asc" : "raised_desc" }
            : sortBy === "updatedAt"
              ? { sort: "updated_desc" }
              : {}),
        ...(args.unitName ? { unitName: args.unitName } : {}),
        ...(args.ownerName || args.personName ? { ownerName: args.ownerName ?? args.personName } : {}),
        ...(args.raisedByName ? { raisedByName: args.raisedByName } : {}),
        ...(args.limit ? { limit: args.limit } : {}),
      },
    };
  }
  if (name === "list_incidents") {
    return {
      name: "query_incidents",
      args: {
        status: ["Open", "Escalated"],
        ...(args.priorityHigh ? { priority: ["P1", "P2"] } : {}),
        ...(args.ownerName ? { ownerName: args.ownerName } : {}),
        ...(args.unitName ? { unitName: args.unitName } : {}),
        ...(args.limit ? { limit: args.limit } : {}),
      },
    };
  }
  if (name === "analytics_risks") {
    const limit = args.limit ? { limit: args.limit } : {};
    const open = args.includeClosed ? {} : { status: ["Open", "Escalated", "Accepted"] };
    switch (args.metric) {
      case "oldest_raised":
        return { name: "query_risks", args: { sort: "raised_asc", ...open, ...limit } };
      case "newest_raised":
        return { name: "query_risks", args: { sort: "raised_desc", ...open, ...limit } };
      case "highest_score":
        return { name: "query_risks", args: { sort: "score_desc", ...open, ...limit } };
      default:
        return { name: "query_risks", args: { groupBy: "status" } };
    }
  }
  return { name, args };
}

// ── Execution ──────────────────────────────────────────────────────────────

export type RegisterToolContext = {
  organizationId: string;
  identity: SecurityIdentity;
  registers: AliceRegisters;
  clientAppOrigin?: string;
};

export type RegisterToolResult = {
  ok: boolean;
  tool: string;
  cards: AiContextCard[];
  content: string;
  meta?: Record<string, unknown>;
};

/** Absolute links in rows so the model can link records. */
function absolutise(value: unknown, origin?: string): unknown {
  if (!origin) return value;
  if (Array.isArray(value)) return value.map((v) => absolutise(v, origin));
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = k === "href" && typeof v === "string" ? toAbsoluteAppHref(v, origin) : absolutise(v, origin);
  }
  return out;
}

export async function executeRegisterTool(
  rawName: string,
  rawArgs: unknown,
  ctx: RegisterToolContext
): Promise<RegisterToolResult> {
  const { name, args } = LEGACY_REGISTER_TOOL_NAMES.has(rawName)
    ? translateLegacyRegisterCall(rawName, (rawArgs ?? {}) as Args)
    : { name: rawName, args: rawArgs };
  const { identity, organizationId, registers } = ctx;
  const proposalMethod = PROPOSAL_TOOLS.get(name);
  if (proposalMethod) {
    const proposals = createRegisterProposals({ authorizer: registers.authorizer, registers });
    const result = await proposals[proposalMethod](identity, organizationId, args);
    if (result.status !== "ok") {
      return {
        ok: result.status !== "forbidden",
        tool: rawName,
        cards: [],
        content: JSON.stringify({
          tool: name,
          status: result.status,
          message: result.message,
          ...(result.detail ? { detail: result.detail } : {}),
          note:
            result.status === "clarify"
              ? "Ask the user this question, then call the tool again."
              : "No draft was made. Tell the user why in one line; fix the arguments if you can.",
        }),
        meta: { status: result.status },
      };
    }
    const d = result.draft;
    return {
      ok: true,
      tool: rawName,
      cards: [],
      content: JSON.stringify(
        absolutise(
          {
            tool: name,
            status: "draft_ready",
            kind: d.kind,
            record: d.record ?? null,
            changes: d.changes,
            warnings: d.warnings,
            ...(d.tasks ? { tasks: d.tasks.map((t) => ({ name: t.name, assignee: t.assigneeName ?? null, dueDate: t.dueDate })) } : {}),
            note: REGISTER_PROPOSAL_NOTE,
          },
          ctx.clientAppOrigin
        )
      ),
      meta: { status: "ok", action: "register_draft", requiresUiConfirmation: true, payload: d },
    };
  }
  if (name === "get_guidance") {
    const g = getGuidanceArgsSchema.parse(args ?? {});
    const org = (await getOrganisationModel()
      .findById(organizationId, { industry: 1 })
      .lean()
      .catch(() => null)) as { industry?: string } | null;
    return {
      ok: true,
      tool: rawName,
      cards: [],
      content: JSON.stringify({ tool: name, status: "ok", ...getGuidance({ industry: org?.industry, ...g }) }),
      meta: { status: "ok" },
    };
  }
  const result =
    name === "query_risks"
      ? await registers.queryRisks(identity, organizationId, args)
      : name === "query_incidents"
        ? await registers.queryIncidents(identity, organizationId, args)
        : name === "get_risk"
          ? await registers.getRisk(identity, organizationId, getRegisterRecordArgsSchema.parse(args ?? {}))
          : name === "get_incident"
            ? await registers.getIncident(identity, organizationId, getRegisterRecordArgsSchema.parse(args ?? {}))
            : await registers.analytics(identity, organizationId, analyticsRegistersArgsSchema.parse(args ?? {}));
  const payload = absolutise(
    {
      tool: name,
      ...(name !== rawName ? { via: rawName } : {}),
      ...result.payload,
      ...(result.cards.length || result.status === "ok"
        ? {
            note2:
              "Cite records by reference (RK-/INC-) and link them. Counts and groups are computed by the system: " +
              "use them as given, never recount or estimate. recordId values are internal; never show them.",
          }
        : {}),
    },
    ctx.clientAppOrigin
  );
  return {
    ok: result.status !== "forbidden",
    tool: rawName,
    cards: result.cards,
    content: JSON.stringify(payload),
    meta: { status: result.status, ...(name !== rawName ? { translatedTo: name } : {}) },
  };
}
