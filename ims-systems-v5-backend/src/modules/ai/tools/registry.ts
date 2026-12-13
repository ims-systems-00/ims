/**
 * OpenAI-compatible tool schemas for Alice chat agent (read-only v1).
 */

import type { GptToolDefinition } from "../types";
import { ALICE_REGISTER_TOOLS, LEGACY_REGISTER_TOOL_NAMES } from "./register-tools";

const limitProp = {
  type: "integer",
  minimum: 1,
  maximum: 8,
  description: "Max rows to return (default 6, max 8).",
} as const;

const PURPOSES = [
  "Process",
  "Standard operating procedure",
  "Policy",
  "Document",
  "Legal",
  "Miscellaneous",
];
const docId = {
  documentId: {
    type: "string",
    description: "documentId from a previous document tool result (internal; never show it).",
  },
  reference: {
    type: "string",
    description: "Human document reference, e.g. DOC-012.",
  },
};

/**
 * Document tools: ALICE reads the organisation's document content
 * (Document Management files and files attached to records).
 */
export const ALICE_DOCUMENT_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_documents",
      description:
        "Search INSIDE the organisation's documents and record attachments (policies, procedures, manuals, contracts, evidence) and return the matching passages with section and page. " +
        "Use for any question about what the organisation's documents say, require, define or state (e.g. retention periods, password rules, responsibilities, frequencies). " +
        "Write `query` as the key words of the fact sought (e.g. 'CCTV footage retention period'), not the whole sentence. " +
        "Returns only current published versions unless includeSuperseded/includeDrafts is set. Also lists matching files ALICE cannot read (scans).",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2, description: "Key words for the fact or topic." },
          purpose: { type: "string", enum: PURPOSES, description: "Prefer documents of this type (ranking hint only; omit when unsure)." },
          standard: { type: "string", description: "Only documents tagged with this standard, e.g. 'ISO 27001'." },
          sourceModules: {
            type: "array",
            items: {
              type: "string",
              enum: ["documents", "risks", "incidents", "audits", "ofi", "tasks", "suppliers", "customers", "management-reviews", "compliance", "training"],
            },
            description: "Limit to Document Management ('documents') and/or attachments of these modules.",
          },
          includeAttachments: { type: "boolean", description: "Include files attached to records (default true)." },
          includeDrafts: { type: "boolean", description: "Include versions awaiting approval." },
          includeSuperseded: { type: "boolean", description: "Include older, superseded versions (history questions)." },
          documentIds: {
            type: "array",
            items: { type: "string" },
            description: "Search only inside these documents (follow-ups about documents already discussed).",
          },
          limit: { type: "integer", minimum: 1, maximum: 8 },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_document",
      description:
        "Full record for one Document Management document: version, status, owners, approvers, review date and whether it is overdue, signatures, standards and clauses linked, version history, a short summary of its content, and whether ALICE can read it. " +
        "Use for 'who owns', 'when is it reviewed', 'is it approved', 'which version', 'what is this document about'.",
      parameters: {
        type: "object",
        properties: {
          ...docId,
          title: { type: "string", description: "Document title when no reference is known." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_document",
      description:
        "Read the text of one document or attachment: a section, a page, or the passages around a search hit. Use when search passages are not enough to answer fully or to quote exactly.",
      parameters: {
        type: "object",
        properties: {
          ...docId,
          sourceId: { type: "string", description: "sourceId from a search_documents passage (attachments)." },
          section: { type: "string", description: "Section heading or number, e.g. '4.2' or 'Access control'." },
          page: { type: "integer", minimum: 1 },
          aroundPassage: { type: "integer", minimum: 0, description: "passage number from search results." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_documents",
      description:
        "List Document Management documents by metadata: type, status, standard, owner, review state (overdue / due soon), awaiting approval, recently updated. Does not search content (use search_documents for that).",
      parameters: {
        type: "object",
        properties: {
          purpose: { type: "string", enum: PURPOSES },
          status: { type: "string", enum: ["Published", "Pending", "Archived", "Rejected"] },
          standard: { type: "string" },
          ownerName: { type: "string", description: "Person's name; resolved in the directory." },
          reviewState: { type: "string", enum: ["overdue", "due-soon"] },
          pendingApproval: { type: "boolean" },
          updatedSinceDays: { type: "integer", minimum: 1, maximum: 730 },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_documents",
      description:
        "Counts and health of the document library, computed by the system: overview (by type/status), review_health (overdue and due reviews), approval_backlog, standard_coverage, signature_conformance, unreadable_files (scans and files ALICE cannot read).",
      parameters: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["overview", "review_health", "approval_backlog", "standard_coverage", "signature_conformance", "unreadable_files"],
          },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compare_document_versions",
      description:
        "What changed between two versions of a document (defaults: previous version → current). Returns changed, added and removed sentences computed by the system.",
      parameters: {
        type: "object",
        properties: {
          ...docId,
          fromVersion: { type: "integer", minimum: 0 },
          toVersion: { type: "integer", minimum: 0 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_document_gaps",
      description:
        "For a standard the organisation uses (e.g. 'ISO 27001 (2022)'), list selected clauses that no published document is linked to. Use for audit-readiness questions about documentation.",
      parameters: {
        type: "object",
        properties: {
          standard: { type: "string", minLength: 2 },
          limit: { type: "integer", minimum: 1, maximum: 30 },
        },
        required: ["standard"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_document_review_task",
      description:
        "Propose a task to review or fix specific documents. Does NOT write: the user confirms in the UI. Use documentIds from tool results.",
      parameters: {
        type: "object",
        properties: {
          documentIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10 },
          name: { type: "string", minLength: 1 },
          priority: { type: "string", enum: ["High", "Medium", "Low"] },
          dueDate: { type: "string", description: "YYYY-MM-DD" },
          notes: { type: "string" },
        },
        required: ["documentIds", "name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_mark_reviewed",
      description:
        "Propose marking specific published documents as 'reviewed, no change' with a next review date. Does NOT write: the user confirms exactly these documents in the UI. Only when the user asks for it.",
      parameters: {
        type: "object",
        properties: {
          documentIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20 },
          nextReviewDate: { type: "string", description: "YYYY-MM-DD; default one year from today." },
          note: { type: "string" },
        },
        required: ["documentIds"],
        additionalProperties: false,
      },
    },
  },
];

/** Legacy metadata-only document tools (when document knowledge is not wired). */
export const ALICE_LEGACY_DOCUMENT_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_documents",
      description: "List recently updated published documents.",
      parameters: {
        type: "object",
        properties: { limit: limitProp },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_documents",
      description:
        "Search published policies/SOPs/documents by name, reference, or purpose.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2 },
          limit: limitProp,
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
];

const ALICE_CORE_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_risks",
      description:
        "List organisation risk records with structured filters. Use for escalated/open/recent risks — never invent refs. For oldest/newest/highest use analytics_risks instead. For 'recently' default updatedSinceDays to 30.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["Open", "Escalated", "Accepted", "Mitigated"],
            description: "Risk display status filter.",
          },
          updatedSinceDays: {
            type: "integer",
            minimum: 1,
            maximum: 365,
            description:
              "Only risks updated within this many days. Use 30 for 'recently'.",
          },
          sortBy: {
            type: "string",
            enum: ["raisedOn", "updatedAt", "score"],
            description: "Sort field. Use raisedOn for oldest/newest raised.",
          },
          sortDir: {
            type: "string",
            enum: ["asc", "desc"],
          },
          includeClosed: {
            type: "boolean",
            description:
              "When true, include mitigated/accepted risks (needed for oldest ever raised).",
          },
          raisedByName: {
            type: "string",
            description:
              "Person who raised/created the risk (exact role). Prefer after resolve_directory.",
          },
          ownerName: {
            type: "string",
            description: "Risk owner display name filter (exact role).",
          },
          personName: {
            type: "string",
            description:
              "Person involved in any role (raiser OR owner). Use for vague asks like 'risks by X' / 'X's risks'.",
          },
          unitName: {
            type: "string",
            description: "Functional unit name filter.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 25,
            description: "Max rows (default 6, max 25).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "resolve_directory",
      description:
        "Look up organisation people and/or functional units by name. Use before list_* when the user names a person or unit (e.g. 'raised by Zain').",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Name fragment to search (e.g. Zain, Operations).",
          },
          kind: {
            type: "string",
            enum: ["people", "units", "both"],
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_compliance",
      description:
        "List selected compliance controls, typically gaps (not Implemented). Prefer analytics_compliance for major concerns / summaries.",
      parameters: {
        type: "object",
        properties: {
          selectedOnly: { type: "boolean" },
          notImplementedOnly: { type: "boolean" },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 25,
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_risks",
      description:
        "Deterministic risk analytics: oldest_raised, newest_raised, highest_score, or counts_by_status. Prefer this over list_risks for min/max/count questions.",
      parameters: {
        type: "object",
        properties: {
          metric: {
            type: "string",
            enum: [
              "oldest_raised",
              "newest_raised",
              "highest_score",
              "counts_by_status",
            ],
          },
          includeClosed: {
            type: "boolean",
            description: "Include mitigated risks (default false except oldest/newest).",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 25,
          },
        },
        required: ["metric"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_compliance",
      description:
        "Deterministic compliance gap summary: selected controls not implemented, progress, counts. Use for major compliance concerns.",
      parameters: {
        type: "object",
        properties: {
          focus: {
            type: "string",
            enum: ["gaps", "lowest_progress", "summary"],
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 25,
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_org_health",
      description:
        "Cross-module attention summary: escalated risks, overdue tasks, high-priority incidents, compliance gaps. Use for 'what should I worry about' / major concerns without a module.",
      parameters: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 8,
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_tasks",
      description:
        "List organisation tasks. Use for high priority, incomplete, overdue, ASAP asks.",
      parameters: {
        type: "object",
        properties: {
          priority: {
            type: "string",
            enum: ["High", "Medium", "Low"],
          },
          incomplete: {
            type: "boolean",
            description: "When true (default), exclude Complete tasks.",
          },
          overdue: {
            type: "boolean",
            description: "When true, only tasks past dueDate and incomplete.",
          },
          updatedSinceDays: {
            type: "integer",
            minimum: 1,
            maximum: 365,
          },
          assigneeName: {
            type: "string",
            description: "Assignee display name filter.",
          },
          unitName: {
            type: "string",
            description: "Functional unit name filter.",
          },
          limit: limitProp,
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_incidents",
      description: "List open incidents, optionally high priority.",
      parameters: {
        type: "object",
        properties: {
          priorityHigh: { type: "boolean" },
          ownerName: {
            type: "string",
            description: "Incident owner display name filter.",
          },
          unitName: {
            type: "string",
            description: "Functional unit name filter.",
          },
          limit: limitProp,
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_ofi",
      description: "List open OFIs / continual improvement items.",
      parameters: {
        type: "object",
        properties: {
          ownerName: {
            type: "string",
            description: "OFI owner display name filter.",
          },
          unitName: {
            type: "string",
            description: "Functional unit name filter.",
          },
          limit: limitProp,
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_audits",
      description: "List open / in-progress audits.",
      parameters: {
        type: "object",
        properties: { limit: limitProp },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_record",
      description:
        "Fetch one record by module and id (or when user asks about a cited reference id).",
      parameters: {
        type: "object",
        properties: {
          module: {
            type: "string",
            enum: [
              "risks",
              "tasks",
              "incidents",
              "audits",
              "documents",
              "ofi",
              "compliance",
            ],
          },
          id: { type: "string", minLength: 1 },
        },
        required: ["module", "id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_records",
      description:
        "Free-text search across modules when structured list filters are not enough. Prefer list_* tools for status/priority/escalated asks.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2 },
          modules: {
            type: "array",
            items: {
              type: "string",
              enum: [
                "risks",
                "tasks",
                "incidents",
                "audits",
                "documents",
                "ofi",
                "compliance",
              ],
            },
          },
          limit: limitProp,
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_activities",
      description: "Recent activity timeline snippets for one record.",
      parameters: {
        type: "object",
        properties: {
          module: { type: "string" },
          id: { type: "string", minLength: 1 },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 5,
          },
        },
        required: ["module", "id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_create_task",
      description:
        "Propose creating a task. Does NOT write to the database. Returns a confirmation payload the UI must confirm before any write.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1 },
          priority: {
            type: "string",
            enum: ["High", "Medium", "Low"],
          },
          dueDate: {
            type: "string",
            description: "ISO date YYYY-MM-DD if known",
          },
          notes: { type: "string" },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_create_ofi",
      description:
        "Propose creating an OFI. Does NOT write. Returns a confirmation payload for the UI.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", minLength: 1 },
          description: { type: "string" },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
];

/** Tool set for a chat turn: full document tools when knowledge is wired. */
export function aliceChatTools(
  withDocumentKnowledge: boolean,
  withRegisters = false
): GptToolDefinition[] {
  return relaxToolBounds([
    ...(withRegisters
      ? ALICE_CORE_TOOLS.filter((t) => !LEGACY_REGISTER_TOOL_NAMES.has(t.function.name))
      : ALICE_CORE_TOOLS),
    ...(withRegisters ? ALICE_REGISTER_TOOLS : []),
    ...(withDocumentKnowledge ? ALICE_DOCUMENT_TOOLS : ALICE_LEGACY_DOCUMENT_TOOLS),
  ]);
}

/**
 * Numeric minimum/maximum move from the JSON schema into the description.
 * Some providers (Groq) validate tool arguments against the schema and fail
 * the whole answer when the model asks for 10 where 8 is the most; the zod
 * schemas clamp instead (clampedInt in schemas.ts).
 */
export function relaxToolBounds(tools: GptToolDefinition[]): GptToolDefinition[] {
  const relax = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(relax);
    if (!node || typeof node !== "object") return node;
    const obj = { ...(node as Record<string, unknown>) };
    if ((obj.type === "integer" || obj.type === "number") && ("minimum" in obj || "maximum" in obj)) {
      const { minimum, maximum } = obj;
      delete obj.minimum;
      delete obj.maximum;
      const range =
        minimum !== undefined && maximum !== undefined
          ? `${minimum} to ${maximum}`
          : maximum !== undefined
            ? `at most ${maximum}`
            : `at least ${minimum}`;
      obj.description = [obj.description, `(${range})`].filter(Boolean).join(" ");
    }
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object") obj[k] = relax(v);
    }
    return obj;
  };
  return tools.map((t) => relax(t) as GptToolDefinition);
}

/** Back-compatible export: the legacy tool set. */
export const ALICE_CHAT_TOOLS: GptToolDefinition[] = aliceChatTools(false);
