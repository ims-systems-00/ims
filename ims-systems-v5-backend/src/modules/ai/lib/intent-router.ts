/**
 * Deterministic intent router for Alice chat — module + mode + filters.
 * Explicit message words beat page hint; prior turn is weak bias only.
 */

export type AiIntentModule =
  | "tasks"
  | "risks"
  | "incidents"
  | "audits"
  | "documents"
  | "compliance"
  | "ofi"
  | "suppliers"
  | "customers"
  | "inventory"
  | "training"
  | "legal"
  | "reviews"
  | "general";

export type AiIntentMode = "list" | "detail" | "cross_search" | "clarify";

export type AiIntentFilters = {
  priorityHigh?: boolean;
  openOnly?: boolean;
  overdue?: boolean;
  /** involved = vague multi-role person match */
  personRole?: "raisedBy" | "owner" | "assignee" | "unit" | "involved";
  personName?: string;
};

export type AiChatIntent = {
  primaryModule: AiIntentModule;
  mode: AiIntentMode;
  filters: AiIntentFilters;
  /** Soft page bias that was considered but not forced. */
  pageHint?: string;
};

const MODULE_PATTERNS: Array<{ module: AiIntentModule; re: RegExp }> = [
  {
    // First: "actions from the management review" are tasks linked to it,
    // "is the management review ready for the audit" is 9.3, and KPIs /
    // "our objectives" are the KPIs & objectives page. "Review" alone (risk,
    // document, supplier, legal register reviews) and audit or training
    // objectives are not.
    module: "reviews",
    re: /\b(management reviews?|management review meetings?|9\.3(?:\.\d)?|MR-[A-Z0-9][A-Z0-9-]*|(?<!suppliers?\s|vendors?\s)kpis?|key performance indicators?|KPI-[A-Z0-9][A-Z0-9-]*|6\.2|9\.1\.1|(?:our|organisational|business unit|quality|environmental|safety|strategic) objectives?|objectives? (?:are |is )?(?:off|on|behind) (?:track|target)|(?:our|the) (?:(?!audit\b|training\b|course\b|learning\b|lesson\b|session\b)[\w-]+ ){1,3}objectives?\b(?! of\b)|(?:have|got) (?:an?|any) objectives?|(?:add|create|draft|record) (?:an?|a new|new|another) objective\b(?!s? (?:to|for|in) (?:the |this |our |an? )?(?:audit|training|course|session)))\b/i,
  },
  {
    // Before the other modules: "actions from RK-014" and "TSK-…" are tasks.
    module: "tasks",
    re: /\b(tasks?|to-?dos?|action items?|assignees?|due date|asap|TSK-[A-Z0-9][A-Z0-9-]*|on my plate|my (?:work|workload)|assigned to me|actions? (?:(?:are|is|still|open|outstanding|left) ){0,3}(?:from|on|for|raised (?:from|on|against)|linked to) (?:RK|INC|AUD|OFI|SUP)-[A-Z0-9-]+)\b/i,
  },
  {
    module: "incidents",
    // Indirect phrasing too: people describe what happened, not the module.
    re: /\b(incidents?|p1|p2|p3|breach(es)?|outage|accidents?|injur(?:y|ies|ed)|near[- ]?miss(?:es)?|slipp?(?:ed|ing)|tripp?(?:ed|ing)|fell|spill(?:ed|s)?|riddor|first aid(?! (?:training|courses?|certificates?|certs?|trained|qualifications?|refreshers?|at work))|hurt|keeps? (?:going wrong|happening))\b/i,
  },
  {
    module: "risks",
    re: /\b(risks?|likelihood|consequence|mitigation|threat|hazards?|risk matrix|heat ?map|could go wrong|unsafe|dangerous)\b/i,
  },
  {
    // After incidents and risks ("injured during training" is an incident),
    // before audits, documents, suppliers and inventory ("forklift training").
    module: "training",
    re: /\b(training|trained|untrained|courses?|refreshers?|induct(?:ion|ions|ed)|training matrix|competenc(?:y|ies)|qualifications?|first[- ]aiders?|toolbox talks?|face[- ]?fit(?: tests?)?|quiz(?:zes)?|e-?learning|online courses?)\b/i,
  },
  {
    // After incidents, risks and training ("COSHH risk assessment", "COSHH
    // training"); before audits ("is the legal register ready for the audit"),
    // inventory and compliance. Bare law names come further down.
    module: "legal",
    re: /\b(legal registers?|legislation|legislative|legal (?:duty|duties|requirements?|obligations?)|statutory (?:duty|duties|requirements?|obligations?)|compliance obligations?|other requirements|evaluation of compliance|6\.1\.3|9\.1\.2|(?:compliant|comply|complying|compliance) with (?:the )?(?:law|[a-z ]*(?:regulations|regs|act|order)\b|coshh|riddor|mhswr|rrfso|dsear|hswa|hasawa|cdm|gdpr|loler|puwer|pssr|eawr|wahr|dse))\b/i,
  },
  {
    module: "audits",
    // Findings, corrective actions and certification visits live on audits.
    re: /\b(audits?|auditors?|audited|non-?conformit(?:y|ies)|ncs?|findings?|corrective actions?|corrective action requests?|certification|recertification|surveillance(?: visit| audit)?|stage\s*[12]|ukas|certification body)\b/i,
  },
  {
    // "Our contractor management procedure" is a document, "supplier documents" is the supplier list.
    module: "documents",
    re: /\b(polic(?:y|ies)|sops?|procedures?|manual)\b/i,
  },
  {
    module: "suppliers",
    // Before inventory and documents: "supplier insurance documents", "calibration supplier".
    re: /\b(suppliers?|vendors?|sub-?contractors?|contractors?|approved supplier list|asl|supplier evaluations?)\b/i,
  },
  {
    module: "inventory",
    // Equipment, inspections, competent persons and consumable stock.
    re: /\b(calibrat(?:e|ed|ion|ions)|pat[- ]test(?:s|ing|ed)?|loler|thorough examinations?|puwer|pssr|inspections?|inspected|servic(?:e|ing) due|mot|extinguishers?|forklifts?|hoists?|cranes?|equipment|assets? (?:register|tags?)|asset|stock|consumables?|running (?:out|low)|re-?order|competent persons?|quarantined)\b/i,
  },
  {
    module: "documents",
    re: /\b(documents?|polic(?:y|ies)|sops?|procedures?|manual)\b/i,
  },
  {
    // A law's short name on its own, after inventory ("LOLER inspection") and documents.
    module: "legal",
    re: /\b(coshh|mhswr|rrfso|fire safety order|dsear|hswa|hasawa|cdm regulations|environmental protection act|regulations \d{4}|act \d{4})\b/i,
  },
  {
    module: "compliance",
    re: /\b(compliance|controls?|clauses?|toolkit|iso\s?\d+)\b/i,
  },
  {
    module: "ofi",
    re: /\b(ofis?|cips?|continual improvement|opportunit(?:y|ies) for improvement|improvement (?:ideas?|opportunit(?:y|ies)|pipeline))\b/i,
  },
  {
    module: "customers",
    re: /\b(customers?|crm)\b/i,
  },
];

const LIST_RE =
  /\b(list|show|give me|what(?:'s| is| are)|which|open|outstanding|overdue|pending|asap|priority|high|need(?:s|ed)? attention|to (?:do|complete|finish))\b/i;

const DETAIL_RE =
  /\b(tell me (?:more )?about|explain|details?(?: of| for)?|summarise|summarize|what about)\b/i;

const HIGH_PRIORITY_RE =
  /\b(high[\s-]?priority|priority\s*=?\s*high|critical|asap|urgent)\b/i;

const OPEN_RE =
  /\b(open|outstanding|incomplete|pending|unresolved|active|not (?:yet )?complete[d]?)\b/i;

const OVERDUE_RE = /\b(overdue|past due|late)\b/i;

const PERSON_PATTERNS: Array<{
  role: NonNullable<AiIntentFilters["personRole"]>;
  re: RegExp;
}> = [
  {
    role: "raisedBy",
    re: /\b(?:raised|created|logged|reported)\s+by\s+([A-Za-z][A-Za-z0-9.' -]{1,60})/i,
  },
  {
    role: "owner",
    re: /\b(?:owned|owner)\s+by\s+([A-Za-z][A-Za-z0-9.' -]{1,60})/i,
  },
  {
    role: "assignee",
    re: /\b(?:assigned\s+to|assignee)\s+([A-Za-z][A-Za-z0-9.' -]{1,60})/i,
  },
  {
    role: "unit",
    re: /\b(?:for|in|from)\s+(?:the\s+)?(?:functional\s+)?unit\s+([A-Za-z][A-Za-z0-9.' -]{1,60})/i,
  },
  // Vague involvement — after precise patterns.
  {
    role: "involved",
    re: /\b(?:risks?|incidents?|tasks?|ofis?)\s+(?:by|from|for)\s+([A-Za-z][A-Za-z0-9.' -]{1,60})/i,
  },
  {
    role: "involved",
    // Single-token possessive — avoid capturing leading verbs ("Show Sam's risks").
    re: /\b([A-Za-z][A-Za-z0-9.']{0,39})(?:'s|’s)\s+(?:risks?|incidents?|tasks?|ofis?)\b/i,
  },
];

function detectPersonFilter(message: string): {
  personRole: NonNullable<AiIntentFilters["personRole"]>;
  personName: string;
} | null {
  for (const row of PERSON_PATTERNS) {
    const match = message.match(row.re);
    if (!match?.[1]) continue;
    const personName = match[1].replace(/[?.!,;:]+$/g, "").trim();
    if (personName.length < 2) continue;
    // Avoid capturing module words as names.
    if (
      /^(risks?|incidents?|tasks?|ofis?|audits?|compliance|any|all|open|my)$/i.test(
        personName
      )
    ) {
      continue;
    }
    return { personRole: row.role, personName };
  }
  return null;
}

const PAGE_HINT_MAP: Record<string, AiIntentModule> = {
  tasks: "tasks",
  risks: "risks",
  incidents: "incidents",
  audits: "audits",
  documents: "documents",
  compliance: "compliance",
  ofi: "ofi",
  suppliers: "suppliers",
  customers: "customers",
  inventory: "inventory",
  training: "training",
  legal_register: "legal",
  management_reviews: "reviews",
  kpi_objectives: "reviews",
};

function detectExplicitModule(message: string): AiIntentModule | null {
  for (const row of MODULE_PATTERNS) {
    if (row.re.test(message)) return row.module;
  }
  return null;
}

/**
 * Route a user message to a retrieval intent.
 */
export function routeChatIntent(input: {
  message: string;
  pageHint?: string | null;
  priorModule?: string | null;
}): AiChatIntent {
  const message = input.message.trim();
  const pageHint = input.pageHint?.trim() || undefined;
  const pageModule = pageHint ? PAGE_HINT_MAP[pageHint] : undefined;
  const priorModule = input.priorModule
    ? PAGE_HINT_MAP[input.priorModule] ??
      (MODULE_PATTERNS.some((p) => p.module === input.priorModule)
        ? (input.priorModule as AiIntentModule)
        : undefined)
    : undefined;

  const explicit = detectExplicitModule(message);
  // Explicit module words always win over page / prior bias.
  const primaryModule: AiIntentModule =
    explicit ?? pageModule ?? priorModule ?? "general";

  const person = detectPersonFilter(message);
  const filters: AiIntentFilters = {
    priorityHigh: HIGH_PRIORITY_RE.test(message),
    openOnly: OPEN_RE.test(message) || HIGH_PRIORITY_RE.test(message),
    overdue: OVERDUE_RE.test(message),
    ...(person ?? {}),
  };

  let mode: AiIntentMode = "cross_search";
  if (DETAIL_RE.test(message) && !LIST_RE.test(message) && !person) {
    mode = "detail";
  } else if (
    LIST_RE.test(message) ||
    filters.priorityHigh ||
    filters.openOnly ||
    filters.overdue ||
    Boolean(person)
  ) {
    mode = primaryModule === "general" && !person ? "cross_search" : "list";
  } else if (explicit || pageModule) {
    mode = "cross_search";
  } else if (message.length < 12) {
    mode = "clarify";
  }

  if (person && primaryModule === "general") {
    // Person-qualified asks without a module word default to risks (common).
    return {
      primaryModule: "risks",
      mode: "list",
      filters,
      pageHint,
    };
  }

  // "high priority tasks" style: force tasks list even if page is risks.
  if (
    explicit !== "reviews" &&
    /\btasks?\b/i.test(message) &&
    (filters.priorityHigh || filters.openOnly || LIST_RE.test(message))
  ) {
    return {
      primaryModule: "tasks",
      mode: "list",
      filters: { ...filters, openOnly: true },
      pageHint,
    };
  }

  return {
    primaryModule,
    mode,
    filters,
    pageHint,
  };
}
