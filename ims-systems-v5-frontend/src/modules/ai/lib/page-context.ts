import type { AiChatModuleHint, AiChatPageContext } from "../types-chat";

function moduleFromPath(pathname: string): AiChatModuleHint {
  if (pathname.startsWith("/risks")) return "risks";
  if (pathname.startsWith("/incidents")) return "incidents";
  if (pathname.startsWith("/audits")) return "audits";
  if (pathname.startsWith("/documents")) return "documents";
  // Before the rest of Compliance: the legal register has its own tools.
  if (pathname.startsWith("/compliance/legal-register")) return "legal_register";
  if (pathname.startsWith("/compliance")) return "compliance";
  if (pathname.startsWith("/ofi")) return "ofi";
  if (pathname.startsWith("/tasks")) return "tasks";
  if (pathname.startsWith("/suppliers")) return "suppliers";
  if (pathname.startsWith("/customers")) return "customers";
  if (pathname.startsWith("/inventory")) return "inventory";
  if (pathname.startsWith("/training")) return "training";
  if (pathname.startsWith("/management-reviews")) return "management_reviews";
  if (pathname.startsWith("/kpi-objectives")) return "kpi_objectives";
  return "other";
}

/**
 * Derive chat page context from the current route + query string.
 */
export function buildPageContext(
  pathname: string,
  search: string
): AiChatPageContext {
  const params = new URLSearchParams(search);
  const moduleHint = moduleFromPath(pathname);
  const selectedIds: Array<{ module: string; id: string }> = [];

  const risk = params.get("risk");
  if (risk) selectedIds.push({ module: "risks", id: risk });
  const incident = params.get("incident");
  if (incident) selectedIds.push({ module: "incidents", id: incident });
  const audit = params.get("audit");
  if (audit) selectedIds.push({ module: "audits", id: audit });
  const ofi = params.get("ofi");
  if (ofi) selectedIds.push({ module: "ofi", id: ofi });
  const control = params.get("control");
  if (control) selectedIds.push({ module: "compliance", id: control });
  const task = params.get("task");
  if (task) selectedIds.push({ module: "tasks", id: task });
  if (moduleHint === "inventory") {
    const asset = params.get("asset");
    if (asset) selectedIds.push({ module: "inventory", id: asset });
    const stock = params.get("stock");
    if (stock) selectedIds.push({ module: "inventory_stock", id: stock });
  }
  if (moduleHint === "suppliers") {
    // The ASL hub's open supplier; ALICE reads it with get_supplier.
    const supplier = params.get("supplier");
    if (supplier) selectedIds.push({ module: "suppliers", id: supplier });
  }

  if (moduleHint === "training") {
    // The training hub's open person, session or course; ALICE reads each with its get_training_ tool.
    const person = params.get("person");
    if (person) selectedIds.push({ module: "training", id: person });
    const session = params.get("session");
    if (session) selectedIds.push({ module: "training_session", id: session });
    const course = params.get("course");
    if (course) selectedIds.push({ module: "training_course", id: course });
  }

  if (moduleHint === "legal_register") {
    // The register's open duty (?duty=); ALICE reads it with get_legal_duty.
    const duty = params.get("duty");
    if (duty) selectedIds.push({ module: "legal_duty", id: duty });
  }

  if (moduleHint === "management_reviews") {
    // The open review (?review=); ALICE reads it with get_management_review.
    const review = params.get("review");
    if (review) selectedIds.push({ module: "management_review", id: review });
  }

  if (moduleHint === "kpi_objectives") {
    // The linked objective (?objective=); ALICE reads it with query_objectives.
    const objective = params.get("objective");
    if (objective) selectedIds.push({ module: "kpi_objective", id: objective });
  }

  const nodeMatch = pathname.match(
    /\/documents\/repositories\/([^/]+)\/nodes\/([^/]+)/
  );
  if (nodeMatch?.[2]) {
    selectedIds.push({ module: "documents", id: nodeMatch[2] });
  }

  return {
    pathname,
    moduleHint,
    selectedIds,
  };
}

/** Human label for the sidebar context chip. */
export function pageContextLabel(pageContext: AiChatPageContext): string {
  const selected = pageContext.selectedIds?.[0];
  const moduleHint = pageContext.moduleHint ?? "other";
  const moduleLabel = moduleLabelForHint(moduleHint);
  if (selected) {
    return `Viewing ${moduleLabel} record`;
  }
  return `On ${moduleLabel}`;
}

export function moduleLabelForHint(moduleHint: string): string {
  switch (moduleHint) {
    case "risks":
      return "Risks";
    case "incidents":
      return "Incidents";
    case "audits":
      return "Audits";
    case "documents":
      return "Documents";
    case "compliance":
      return "Compliance";
    case "ofi":
      return "Continual improvement";
    case "tasks":
      return "Tasks";
    case "suppliers":
      return "Suppliers";
    case "customers":
      return "Customers";
    case "inventory":
      return "Inventory";
    case "training":
      return "Training";
    case "legal_register":
      return "Legal register";
    case "management_reviews":
      return "Management reviews";
    case "kpi_objectives":
      return "KPIs & objectives";
    default:
      return "IMS";
  }
}

/** Org-wide suggestions for the floating general chat. */
export function suggestedPromptsGeneral(): string[] {
  return [
    "What needs attention this week?",
    "What open risks and incidents need attention across the organisation?",
    "Show high priority tasks that need attention ASAP",
    "Where are we weakest in compliance right now?",
    "Summarise outstanding work across risks, incidents, and OFIs",
  ];
}

/** Page-tailored suggestions for the navbar sidebar sheet. */
export function suggestedPromptsForModule(
  moduleHint: string | undefined
): string[] {
  switch (moduleHint) {
    case "risks":
      return [
        "Summarise open high risks relevant to this page",
        "What should I prioritise next for risk treatment?",
        "Create a treatment task for the open risk on this page",
        "Which risks are linked to compliance gaps?",
      ];
    case "incidents":
      return [
        "What open P1/P2 incidents do we have?",
        "Suggest next steps for the incident on this page",
        "Draft follow-up actions for this incident",
        "Summarise recent unresolved incidents",
      ];
    case "audits":
      return [
        "Which audits are upcoming or overdue?",
        "Help me prepare for the audit on this page",
        "What findings themes should I watch for?",
        "Create a follow-up task from this audit",
      ];
    case "documents":
      return [
        "What is this document used for in compliance?",
        "Which published policies relate to information security?",
        "Summarise linked compliance controls for this document",
      ];
    case "compliance":
      return [
        "Which selected controls are not yet implemented?",
        "Explain the control on this page and what evidence is missing",
        "Where are we weakest in this toolkit?",
        "Suggest an OFI for the weakest control area",
      ];
    case "ofi":
      return [
        "List open OFIs that need attention",
        "Suggest improvements based on recent OFIs",
        "Create a task to track this OFI",
      ];
    case "tasks":
      return [
        "What's on my plate this week?",
        "Which tasks are overdue?",
        "Who hasn't accepted their tasks yet?",
        "Which tasks have gone quiet?",
        "What should I chase today?",
      ];
    case "suppliers":
      return [
        "Which suppliers need attention first?",
        "Which supplier documents have expired or expire soon?",
        "Which supplier evaluations are overdue or due soon?",
        "Is our approved supplier list ready for the audit?",
        "Can we still use this supplier?",
      ];
    case "inventory":
      return [
        "What inspections are overdue or due soon?",
        "Is this asset OK to use?",
        "Who can sign off LOLER and calibration checks?",
        "Which consumables are low or expiring?",
      ];
    case "training":
      return [
        "Where are our training gaps?",
        "What training expires in the next 60 days?",
        "Who do I need to book on courses?",
        "Is our training ready for the audit (7.2)?",
        "Which training results are waiting to be verified?",
        "Which online courses are overdue or need support?",
      ];
    case "legal_register":
      return [
        "What legislation applies to us?",
        "Which items are overdue for review?",
        "Which legal duties have no evidence linked?",
        "What changed in the register this year?",
        "Is the legal register ready for the audit (6.1.3 / 9.1.2)?",
      ];
    case "management_reviews":
      return [
        "When is our next management review, and is it overdue?",
        "Which actions from the last management review are still open?",
        "Which inputs are not ready for the next review?",
        "Prepare the inputs for the next management review",
        "Are we ready for 9.3?",
      ];
    case "kpi_objectives":
      return [
        "List our objectives",
        "Which objectives are off track?",
        "Are we ready for 6.2?",
      ];
    case "customers":
      return [
        "Summarise customer-related work that needs attention",
        "What open tasks relate to customers?",
      ];
    default:
      return [
        "Ask about this page — what should I focus on?",
        "Show high priority tasks that need attention ASAP",
        "What open risks and incidents need attention?",
      ];
  }
}
