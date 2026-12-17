/**
 * Server-side forced analytics tool selection for high-confidence factual intents.
 */

import type { AiChatIntent } from "./intent-router";

export type AliceAnalyticsKind =
  | "oldest_risk"
  | "newest_risk"
  | "highest_risk"
  | "risk_counts"
  | "compliance_concerns"
  | "org_health"
  | "person_filter"
  | "register_view"
  | "audit_view"
  | "inventory_view"
  | "supplier_view"
  | "training_view"
  | "legal_view"
  | "review_view"
  | "task_view"
  | null;

export type ForcedAliceTool = {
  name: string;
  args: Record<string, unknown>;
  analyticsKind: Exclude<AliceAnalyticsKind, null>;
};

const OLDEST_RE =
  /\b(oldest|earliest|first\s+raised|raised\s+first|longest\s+standing)\b/i;
const NEWEST_RE =
  /\b(newest|latest|most\s+recent(ly)?\s+raised|last\s+raised)\b/i;
const HIGHEST_RISK_RE =
  /\b(highest|biggest|top)\s+(current\s+)?(risk\s+)?score|highest\s+risk\b/i;
const RISK_COUNTS_RE =
  /\b(how\s+many|count|number\s+of)\b.*\brisks?\b|\brisks?\b.*\b(how\s+many|count)\b/i;
const COMPLIANCE_TOPIC_RE =
  /\b(compliance|controls?|clauses?|toolkit|iso\s?\d+)\b/i;
const COMPLIANCE_GAP_RE =
  /\b(gaps?|not\s+implemented|non[-\s]?implemented|lowest\s+progress)\b/i;
const ORG_HEALTH_RE =
  /\b(major\s+concerns?|what\s+should\s+i\s+worry|what\s+to\s+worry|priorit(?:y|ies)|attention\s+needed|org(?:anisation)?\s+health|what(?:'s| is)\s+wrong)\b/i;

export function detectAnalyticsKind(
  message: string,
  intent: AiChatIntent
): AliceAnalyticsKind {
  const text = message.trim();
  if (intent.primaryModule === "risks" || /\brisks?\b/i.test(text)) {
    if (OLDEST_RE.test(text)) return "oldest_risk";
    if (NEWEST_RE.test(text)) return "newest_risk";
    if (HIGHEST_RISK_RE.test(text)) return "highest_risk";
    if (RISK_COUNTS_RE.test(text)) return "risk_counts";
  }
  if (
    intent.primaryModule === "compliance" ||
    COMPLIANCE_TOPIC_RE.test(text)
  ) {
    if (
      COMPLIANCE_GAP_RE.test(text) ||
      ORG_HEALTH_RE.test(text) ||
      intent.primaryModule === "compliance"
    ) {
      return "compliance_concerns";
    }
  }
  if (ORG_HEALTH_RE.test(text) && !COMPLIANCE_TOPIC_RE.test(text)) {
    return "org_health";
  }
  return null;
}

function resolvePersonForcedTool(
  intent: AiChatIntent
): ForcedAliceTool | null {
  const name = intent.filters.personName?.trim();
  const role = intent.filters.personRole;
  if (!name || !role) return null;

  if (role === "unit") {
    const tool =
      intent.primaryModule === "tasks"
        ? "list_tasks"
        : intent.primaryModule === "incidents"
          ? "list_incidents"
          : intent.primaryModule === "ofi"
            ? "list_ofi"
            : "list_risks";
    return {
      name: tool,
      args: { unitName: name, limit: 8 },
      analyticsKind: "person_filter",
    };
  }

  if (intent.primaryModule === "tasks" || role === "assignee") {
    return {
      name: "list_tasks",
      args: { assigneeName: name, incomplete: true, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  if (intent.primaryModule === "incidents") {
    return {
      name: "list_incidents",
      args: { ownerName: name, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  if (intent.primaryModule === "ofi") {
    return {
      name: "list_ofi",
      args: { ownerName: name, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  if (role === "involved") {
    return {
      name: "list_risks",
      args: { personName: name, includeClosed: true, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  if (role === "raisedBy") {
    // Precise raiser language — execute path still falls back to owner if empty.
    return {
      name: "list_risks",
      args: { raisedByName: name, includeClosed: true, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  return {
    name: "list_risks",
    args: { ownerName: name, includeClosed: true, limit: 8 },
    analyticsKind: "person_filter",
  };
}

export function resolveForcedTool(
  message: string,
  intent: AiChatIntent
): ForcedAliceTool | null {
  const personTool = resolvePersonForcedTool(intent);
  if (personTool) return personTool;

  const kind = detectAnalyticsKind(message, intent);
  if (!kind) return null;

  switch (kind) {
    case "oldest_risk":
      return {
        name: "analytics_risks",
        args: { metric: "oldest_raised", includeClosed: true, limit: 1 },
        analyticsKind: kind,
      };
    case "newest_risk":
      return {
        name: "analytics_risks",
        args: { metric: "newest_raised", includeClosed: true, limit: 1 },
        analyticsKind: kind,
      };
    case "highest_risk":
      return {
        name: "analytics_risks",
        args: { metric: "highest_score", includeClosed: false, limit: 3 },
        analyticsKind: kind,
      };
    case "risk_counts":
      return {
        name: "analytics_risks",
        args: { metric: "counts_by_status", includeClosed: true },
        analyticsKind: kind,
      };
    case "compliance_concerns":
      return {
        name: "analytics_compliance",
        args: { focus: "gaps", limit: 8 },
        analyticsKind: kind,
      };
    case "org_health":
      return {
        name: "analytics_org_health",
        args: { limit: 5 },
        analyticsKind: kind,
      };
    default:
      return null;
  }
}

/** Alternate tool when the first retrieval returns empty. */
export function emptyRetryTool(
  forced: ForcedAliceTool | null,
  intent: AiChatIntent
): ForcedAliceTool | null {
  // An empty inventory or supplier answer is an answer; never fall back to risks.
  if (forced?.analyticsKind === "inventory_view" || forced?.analyticsKind === "supplier_view" || forced?.analyticsKind === "training_view" || forced?.analyticsKind === "legal_view" || forced?.analyticsKind === "task_view") return null;
  if (forced?.analyticsKind === "person_filter") {
    const name =
      (typeof forced.args.raisedByName === "string" &&
        forced.args.raisedByName) ||
      (typeof forced.args.ownerName === "string" && forced.args.ownerName) ||
      (typeof forced.args.personName === "string" && forced.args.personName) ||
      intent.filters.personName;
    if (!name || typeof name !== "string") return null;
    // Precise role already empty (execute also tries sibling once) — broaden
    // to multi-role involvement. Avoid raiser↔owner ping-pong.
    if (forced.args.personName) return null;
    return {
      name: "list_risks",
      args: { personName: name, includeClosed: true, limit: 8 },
      analyticsKind: "person_filter",
    };
  }
  if (forced?.name === "analytics_compliance") {
    return {
      name: "list_compliance",
      args: { selectedOnly: true, notImplementedOnly: true, limit: 10 },
      analyticsKind: "compliance_concerns",
    };
  }
  if (forced?.name === "analytics_risks") {
    return {
      name: "list_risks",
      args: {
        sortBy: "raisedOn",
        sortDir: "asc",
        includeClosed: true,
        limit: 5,
      },
      analyticsKind: forced.analyticsKind,
    };
  }
  if (intent.primaryModule === "compliance") {
    return {
      name: "list_compliance",
      args: { selectedOnly: true, notImplementedOnly: true, limit: 10 },
      analyticsKind: "compliance_concerns",
    };
  }
  if (intent.primaryModule === "risks") {
    return {
      name: "list_risks",
      args: { includeClosed: true, sortBy: "raisedOn", sortDir: "asc", limit: 8 },
      analyticsKind: "oldest_risk",
    };
  }
  return null;
}

/**
 * Clear register asks that always need the same view (query layer on).
 * The model still writes the answer; the numbers are fetched first.
 */
const REGISTER_VIEW_RULES: Array<[RegExp, string, Record<string, unknown>?]> = [
  [/\b(risk\s+matrix|heat\s?map)\b/i, "risk_matrix"],
  [/\b(audit[- ]?read(y|iness)|ready for (the |an |our )?audit|what would an auditor (find|flag|say))\b/i, "audit_readiness"],
  [/\b(keeps? (going wrong|happening)|repeat(ed|ing)? incidents?|same (thing|incident) again|recurring)\b/i, "repeat_incidents"],
  [/\b(incident trends?|trend(s)? (in|of) incidents?|incidents? (over time|by month|per month))\b/i, "incident_trends"],
  [/\b(resolution (time|performance|targets?)|resolved (on|within) (time|target)|mttr)\b/i, "resolution_performance"],
  [/\b(reviews? (due|overdue)|overdue reviews?|(not|n.t) been reviewed|due for review)\b/i, "review_due"],
];

/** "ISO 9001" from "iso9001", "ISO 45001:2018", "27001"…; null when none is named. */
export function standardNamed(text: string): string | null {
  const m = /\b(?:iso\s*\/?\s*(?:iec\s*)?)?(9001|14001|45001|27001|22301|20000|50001|13485|22000)\b/i.exec(text);
  return m ? `ISO ${m[1]}` : null;
}

const NC_WORDS = String.raw`(?:ncs?|non-?conformit(?:y|ies)|findings?|corrective actions?)`;
const AUDIT_FINDINGS_RE = new RegExp(String.raw`\b${NC_WORDS}\b`, "i");

/**
 * Clear audit, finding and OFI asks that always need the same tool first.
 * Checked before the risk / incident views ("recurring findings" is not
 * "recurring incidents").
 */
export function resolveAuditForcedTool(message: string): ForcedAliceTool | null {
  const text = message.trim();
  // A named record ("open NCs on AUD-013") is read with get_audit / get_ofi.
  if (/\b(?:AUD|OFI)-\d+/i.test(text)) return null;
  const standard = standardNamed(text);
  const view = (v: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
    name: "analytics_audits",
    args: { view: v, ...extra },
    analyticsKind: "audit_view",
  });

  // Certification readiness: a certification-type audit, or readiness for a named standard.
  const certWords = /\b(certification|recertification|re-certification|surveillance|stage\s*[12]|ukas|external audit|certification body)\b/i;
  const readyWords = /\b(ready|readiness|prepared?|prep(?:are|aring)?|gaps?|would (?:we )?pass|what would (?:the |an )?auditor (?:find|flag|say|look for))\b/i;
  if (readyWords.test(text) && (certWords.test(text) || (standard && /\baudit|certif/i.test(text)))) {
    return view("certification_readiness", standard ? { standard } : {});
  }

  if (/\b(keeps? coming up|recurring|repeat(?:ed|ing)?|trends?|common|same)\b/i.test(text) && /\b(audits?|ncs?|non-?conformit|findings?)/i.test(text)) {
    return view("finding_trends");
  }
  if (/\b(how (?:quickly|fast|long)|time to close|closure (?:time|rate)|days to close|corrective action performance|close (?:our |them |findings )?on time)\b/i.test(text) && AUDIT_FINDINGS_RE.test(text)) {
    return view("corrective_action_performance");
  }
  if (/\b(unaudited|not (?:been )?audited|never (?:been )?audited|audit (?:programme|program|plan) (?:coverage|gaps?)|programme coverage|coverage of (?:the |our )?audit)/i.test(text)) {
    return view("programme_coverage");
  }
  if (/\bauditors?\b.*\b(load|workload|capacity|busiest|how many audits)\b|\bwho (?:does|carries out|is doing) (?:the )?most audits\b/i.test(text)) {
    return view("auditor_load");
  }
  if (/\b(ofis?|improvements?|opportunit(?:y|ies) for improvement)\b/i.test(text) && /\b(pipeline|stale|stuck|backlog|ageing|aging|how are .* going|progress)\b/i.test(text)) {
    return view("ofi_pipeline");
  }

  const overdue = /\b(overdue|late|past (?:their )?due|missed)\b/i.test(text);
  const open = /\b(open|outstanding|unresolved|still to close|not closed)\b/i.test(text);
  if (AUDIT_FINDINGS_RE.test(text) && (overdue || open)) {
    return {
      name: "query_findings",
      args: { kind: "nc", status: overdue ? ["overdue"] : ["open", "overdue"], sort: "due_asc", limit: 15 },
      analyticsKind: "audit_view",
    };
  }
  if (/\baudits?\b/i.test(text) && !AUDIT_FINDINGS_RE.test(text)) {
    if (overdue) {
      return { name: "query_audits", args: { status: ["Overdue"], sort: "start_asc", limit: 15 }, analyticsKind: "audit_view" };
    }
    if (/\b(upcoming|next|coming up|scheduled|planned|due)\b/i.test(text)) {
      return {
        name: "query_audits",
        args: { status: ["Upcoming"], sort: "start_asc", ...(standard ? { standard } : {}), limit: 15 },
        analyticsKind: "audit_view",
      };
    }
  }
  return null;
}

/**
 * @param pageHint the sidebar's module hint (page surface only): on the legal
 * register page, "which items are overdue for review?" means the register.
 */
export function resolveRegisterForcedTool(message: string, pageHint?: string): ForcedAliceTool | null {
  const text = message.trim();
  // Before the documents check: "which supplier documents have expired" is the supplier list.
  // First: "prepare the inputs for the management review (incidents, suppliers, audits…)"
  // is the inputs pack, and "is the management review ready for the audit" is 9.3. It
  // hands every other ask naming suppliers, legal, training, documents or audits back.
  const review = resolveReviewForcedTool(text, pageHint);
  if (review) return review;
  // "Change KPI-NF-002's wording" is a draft ask, not asset NF-002.
  if (isReviewChangeAsk(text, pageHint)) return null;
  // Before suppliers, audits and the register views: "actions from SUP-010 / RK-014", "overdue tasks".
  const task = resolveTaskForcedTool(text, pageHint);
  if (task) return task;
  const supplier = resolveSupplierForcedTool(text);
  if (supplier) return supplier;
  // Before training, documents, audits and inventory: "is the legal register ready for the audit".
  const legal = resolveLegalForcedTool(text, pageHint === "legal_register");
  if (legal) return legal;
  // Before documents and audits: "training records", "is training ready for the audit".
  const training = resolveTrainingForcedTool(text);
  if (training) return training;
  if (/\b(documents?|polic(y|ies)|procedures?|sops?)\b/i.test(text)) return null;
  const audit = resolveAuditForcedTool(text);
  if (audit) return audit;
  // Before the register views: "recurring faults on the press" is equipment.
  const inventory = resolveInventoryForcedTool(text);
  if (inventory) return inventory;
  for (const [re, view, extra] of REGISTER_VIEW_RULES) {
    if (re.test(text)) {
      return { name: "analytics_registers", args: { view, ...(extra ?? {}) }, analyticsKind: "register_view" };
    }
  }
  return null;
}

// ── Inventory ───────────────────────────────────────────────────────────────

/** Other modules' references and standards share the tag shape (RK-014, AUD-004, ISO-9001). */
export const NON_TAG_PREFIXES = new Set(["RK", "INC", "AUD", "OFI", "DOC", "CIP", "TSK", "TASK", "NCR", "ISO", "BS", "EN", "IEC", "SOP", "SUP", "ASL", "MR", "KPI"]);

/**
 * The first asset-tag-shaped word in the message (upper-cased), skipping
 * other modules' reference prefixes. The caller still checks it exists.
 */
export function assetTagIn(message: string): string | null {
  const re = /\b([A-Za-z]{2,4})-(\d{2,6})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(message)) !== null) {
    const prefix = m[1]!.toUpperCase();
    if (!NON_TAG_PREFIXES.has(prefix)) return `${prefix}-${m[2]}`;
  }
  return null;
}

const INSPECTION_WORDS =
  /\b(inspections?|inspected|calibrat(?:e|ed|ion|ions)|PAT(?:[- ]test(?:s|ing|ed)?)?|pat[- ]test(?:s|ing|ed)?|LOLER|thorough examinations?|PSSR|PUWER|MOT|servicing|statutory (?:checks?|examinations?)|equipment checks?|examinations? (?:of|on) (?:the |our )?(?:equipment|lifting|pressure))\b/;
// "PAT" only in capitals (not the name Pat); every other word in any case.
const INSPECTION_WORDS_I = new RegExp(INSPECTION_WORDS.source.replace("PAT(?:[- ]test(?:s|ing|ed)?)?|", ""), "i");
const inspectionAsk = (text: string) => INSPECTION_WORDS.test(text) || INSPECTION_WORDS_I.test(text);
const DUE_WORDS = /\b(due|overdue|late|lapsed|missed|out of date|coming up|next|upcoming|schedule[ds]?|plan(?:ned)?|this (?:week|month)|behind)\b/i;
const COMPETENCE_WORDS =
  /\b(competent persons?|who (?:can|may|is allowed to|should|is qualified to) (?:sign(?: off)?|do|carry out|examine|calibrate|inspect|test|perform)|who(?:'s| is) (?:qualified|competent)|signs? off (?:the )?(?:inspections?|calibrations?|LOLER|PAT|examinations?))\b/i;
const STOCK_WORDS = /\b(stock|consumables?|supplies|re-?order(?:ing)?|running (?:out|low)|run(?:ning)? out of|out of stock)\b/i;
const USE_RE =
  /\b(?:can|could|may|should) (?:we|i|they|someone|anyone|the team) (?:still )?(?:use|operate|drive) (?:the |our |a |that |this )?([a-z0-9][\w -]{1,40}?)(?:\s+(?:today|now|tomorrow|this week|safely|yet|again))?\s*\??$/i;
const SAFE_TO_USE_RE = /\b(?:is|are) (?:the |our |that |this )?([a-z0-9][\w -]{1,40}?) (?:safe|ok|okay|fit|good) to use\b/i;

const inventoryView = (view: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
  name: "analytics_inventory",
  args: { view, ...extra },
  analyticsKind: "inventory_view",
});

/**
 * Clear equipment, inspection, competence and stock asks that always need
 * the same inventory tool first. A named tag (LE-0201) gives get_asset (or
 * check_competence); the chat service only keeps that when the tag exists.
 */
export function resolveInventoryForcedTool(message: string): ForcedAliceTool | null {
  const text = message.trim();
  const tag = assetTagIn(text);
  if (tag) {
    if (COMPETENCE_WORDS.test(text)) return { name: "check_competence", args: { tag }, analyticsKind: "inventory_view" };
    return { name: "get_asset", args: { tag }, analyticsKind: "inventory_view" };
  }
  if (COMPETENCE_WORDS.test(text) && (inspectionAsk(text) || /\bcompetent persons?\b/i.test(text))) {
    return inventoryView("competence_coverage");
  }
  if (inspectionAsk(text) && DUE_WORDS.test(text)) {
    return inventoryView("inspection_plan");
  }
  if (/\b(quarantined|in quarantine)\b/i.test(text) && /\b(equipment|assets?|tools?|items?|what|which|anything)\b/i.test(text)) {
    return { name: "query_assets", args: { stage: ["Quarantined"], limit: 15 }, analyticsKind: "inventory_view" };
  }
  if (STOCK_WORDS.test(text) && !/\b(stock ?holders?|stock market|shares?)\b/i.test(text)) {
    return inventoryView("stock_health");
  }
  const use = USE_RE.exec(text) ?? SAFE_TO_USE_RE.exec(text);
  if (use?.[1]) {
    const thing = use[1].trim().replace(/^(?:the|our|a|that|this)\s+/i, "");
    if (thing.length >= 3 && !/^(it|this|that|them|alice|the app|the system)$/i.test(thing)) {
      return { name: "query_assets", args: { text: thing, limit: 5 }, analyticsKind: "inventory_view" };
    }
  }
  return null;
}

// ── Suppliers (approved supplier list) ─────────────────────────────────────

/** ASL references: SUP-010 (numbered) or ASL-MB2K8A-7TQD (generated). */
const SUPPLIER_REF_RE = /\b(SUP-\d{2,6}|ASL-[A-Z0-9]{4,10}-[A-Z0-9]{3,8})\b/i;
/** "ASL" only in capitals (not the word "asl"). */
const SUPPLIER_WORDS = /\b(suppliers?|vendors?|sub-?contractors?|contractors?|approved supplier list)\b|\bASL\b/;
const supplierAsk = (text: string) => SUPPLIER_WORDS.test(text) || /\b(suppliers?|vendors?|sub-?contractors?|contractors?)\b/i.test(text);
/** Without "contractor": people use it when describing what happened ("a contractor fell"). */
const STRONG_SUPPLIER_WORDS = /\b(suppliers?|vendors?|approved supplier list)\b|\bASL\b/i;
const SUPPLIER_DOC_WORDS =
  /\b(insurance|certificates?|certs?|documents?|docs|paperwork|RAMS|method statements?|DPA|data processing agreements?|UKAS|cyber essentials|CHAS|SSIP|safecontractor|T&Cs?)\b/i;
const EXPIRY_WORDS = /\b(expired|expir(?:e|es|ing|y)|out of date|lapsed|missing|renew(?:al|als|ed)?|run(?:ning)? out|up to date|in date)\b/i;

const supplierView = (view: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
  name: "analytics_suppliers",
  args: { view, ...extra },
  analyticsKind: "supplier_view",
});

/** The first ASL reference in the message (upper-cased). The caller still checks it exists. */
export function supplierRefIn(message: string): string | null {
  const m = SUPPLIER_REF_RE.exec(message);
  return m ? m[1]!.toUpperCase() : null;
}

/**
 * Clear supplier-list asks that always need the same supplier tool first.
 * A reference (SUP-010) gives get_supplier; the chat service keeps it only
 * when that supplier exists and the user can read the list.
 */
export function resolveSupplierForcedTool(message: string): ForcedAliceTool | null {
  const text = message.trim();
  const ref = supplierRefIn(text);
  if (ref) return { name: "get_supplier", args: { reference: ref }, analyticsKind: "supplier_view" };
  if (!supplierAsk(text)) return null;

  if (/\b(8\.4|audit[- ]?ready|ready for (?:the |an |our )?(?:audit|auditor|certification)|readiness|what would (?:an|the) auditor)\b/i.test(text)) {
    return supplierView("asl_readiness");
  }
  if (SUPPLIER_DOC_WORDS.test(text) && EXPIRY_WORDS.test(text)) return supplierView("document_health");
  if (/\b(chase[ds]?|chasing|reminders?|escalat(?:e|ed|ion|ions)|upload links?|(?:not|haven't|hasn't|never) (?:replied|responded|sent))\b/i.test(text)) {
    return supplierView("chasing");
  }
  if (/\b(?:re-?)?evaluat(?:e|ed|ion|ions)\b|\breviews? (?:due|overdue)\b/i.test(text) && /\b(due|overdue|late|never|next|upcoming|coming up|this (?:month|quarter)|behind)\b/i.test(text)) {
    return supplierView("evaluation_queue");
  }
  if (
    /\b(scores?|scoring|performance|perform(?:ing)?|getting (?:worse|better)|declin(?:e|ing)|trend)\b/i.test(text) &&
    !/\brisks?\b/i.test(text)
  ) {
    return supplierView("score_trends");
  }
  const strong = STRONG_SUPPLIER_WORDS.test(text);
  if (strong && /\b(incidents?|complaints?|NCRs?|non-?conformances?|problems? caused|let us down)\b/i.test(text)) {
    return supplierView("supplier_incidents");
  }
  const status = /\b(suspended|conditional|prospective|removed)\b/i.exec(text)?.[1];
  if (status) {
    const word = status[0]!.toUpperCase() + status.slice(1).toLowerCase();
    return {
      name: "query_suppliers",
      args: { status: [word], ...(word === "Removed" ? { includeRemoved: true } : {}), limit: 25 },
      analyticsKind: "supplier_view",
    };
  }
  if (strong && /\b(attention|worry|worried|problems?|issues?|at risk|on top of|what(?:'s| is) wrong|sort out|fix first)\b/i.test(text)) {
    return supplierView("attention");
  }
  return null;
}

// ── Training & competency ──────────────────────────────────────────────────

/** Words that make an ask about the training matrix (not equipment checks or incidents). */
const TRAINING_WORDS =
  /\b(training|trained|untrained|courses?|refreshers?|induct(?:ion|ions|ed)|training matrix|competenc(?:y|ies)|qualifications?|qualified|first[- ]aiders?|toolbox talks?|face[- ]?fit(?: tests?)?|quiz(?:zes)?|e-?learning)\b/i;
/** Online courses taken in iMS OS: quiz scores and insights. */
const COURSE_RESULTS_WORDS =
  /\b(quiz(?:zes)?|scores?|scored|pass (?:rate|mark)|first[- ]time pass|most[- ]missed|(?:get|got|getting) (?:\w+ )?wrong|wrong answers?|insights?|passed with a score)\b/i;
/** Online courses taken in iMS OS: who has one to do. */
const ASSIGNMENT_WORDS =
  /\b(assign(?:ed|ments?)|online (?:courses?|training)|e-?learning|needs? support|out of attempts|attempts? left|(?:not )?(?:started|finished|completed) (?:their|the|his|her|a|an) (?:online )?course|courses? (?:to do|outstanding|overdue|not (?:started|finished|done))|overdue (?:online )?courses?)\b/i;
/** Asks that belong to audits (findings) or incidents even when training is mentioned. */
const NOT_TRAINING_WORDS =
  /\b(ncs?|non-?conformit(?:y|ies)|findings?|corrective actions?|incidents?|accidents?|injur(?:y|ies|ed)|near[- ]?miss(?:es)?|risks?)\b/i;
const PERSON_TRAINING_RE =
  /\b([A-Z][a-z]+(?: [A-Z][a-z]+)?)(?:'s|’s) (?:training|courses?|records?|certificates?|certs?|qualifications?|competenc(?:y|ies)|induction|first aid|fire (?:warden|marshal)|face[- ]?fit)\b/;
const CAN_PERSON_RE =
  /^(?:[Cc]an|[Cc]ould|[Ii]s) ([A-Z][a-z]+(?: [A-Z][a-z]+)?) (?:allowed to |trained to |qualified to |competent to )?(?:drive|operate|use) (?:the |a |an |our )?[a-z]/;
const LEADING_WORD = /^(?:is|are|was|show|what|whats|has|have|does|did|when|where|check|tell|list|give|can|how|and|so|ok|please|pull|open|see|view) /i;
const NOT_A_NAME = /^(?:we|i|you|they|he|she|someone|anyone|it|this|that|the|our|alice)$/i;

const trainingView = (view: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
  name: "analytics_training",
  args: { view, ...extra },
  analyticsKind: "training_view",
});

/**
 * Clear training asks that always need the same training tool first. The
 * chat service keeps them only for users who can read Training. Equipment
 * sign-off questions ("who can sign off LOLER?") stay with inventory, and
 * audit findings and incidents stay with their modules.
 */
export function resolveTrainingForcedTool(message: string): ForcedAliceTool | null {
  const text = message.trim();
  // "Is Aisha's first aid in date?": the question word is not part of the name.
  const named = (PERSON_TRAINING_RE.exec(text)?.[1] ?? CAN_PERSON_RE.exec(text)?.[1])?.replace(LEADING_WORD, "");
  if (named && !NOT_A_NAME.test(named) && !NOT_A_NAME.test(named.split(" ")[0]!)) {
    return { name: "get_training_person", args: { name: named }, analyticsKind: "training_view" };
  }
  if (!TRAINING_WORDS.test(text) || NOT_TRAINING_WORDS.test(text)) return null;
  if (assetTagIn(text) || COMPETENCE_WORDS.test(text)) return null;

  if (/\b(7\.[23]|audit[- ]?ready|ready for (?:the |an |our )?(?:audit|auditor|certification)|readiness|what would (?:an|the) auditor)\b/i.test(text)) {
    return trainingView("training_readiness");
  }
  if (/\b(verif(?:y|ied|ication|ications)|self[- ]?uploads?|uploaded (?:certificates?|evidence))\b/i.test(text)) {
    return trainingView("verification_queue");
  }
  if (COURSE_RESULTS_WORDS.test(text)) {
    return { name: "get_training_course_results", args: {}, analyticsKind: "training_view" };
  }
  if (ASSIGNMENT_WORDS.test(text)) {
    const args: Record<string, unknown> = {};
    if (/\b(overdue|late|past (?:the )?due|behind)\b/i.test(text)) args.overdue = true;
    else if (/\b(needs? support|out of attempts|no attempts left)\b/i.test(text)) args.status = ["needs-support"];
    return { name: "query_training_assignments", args, analyticsKind: "training_view" };
  }
  if (/\b(induct(?:ion|ions|ed)|new starters?|starters|leavers?)\b/i.test(text)) {
    return trainingView("starters_and_leavers");
  }
  if (/\b(sessions?|rsvps?|declined|(?:not|haven't|hasn't|never) (?:replied|responded)|who(?:'s| is) (?:coming|attending|booked))\b/i.test(text)) {
    return trainingView("sessions_rsvp");
  }
  if (/\b(training plan|need(?:s)? (?:to (?:be )?)?book(?:ed|ing)?|who (?:do|should) (?:i|we) book|book(?:ing)? next|unbooked)\b/i.test(text)) {
    return trainingView("training_plan");
  }
  if (/\b(single points? of failure|who (?:else )?can cover|cover(?:age)?|how many (?:people )?(?:hold|have)|enough (?:people|first[- ]aiders|fire (?:wardens|marshals)))\b/i.test(text)) {
    return trainingView("coverage");
  }
  if (/\b(expired|expir(?:e|es|ing|y)|out of date|lapsed|due|coming up|renew(?:al|als)?|run(?:ning)? out)\b/i.test(text)) {
    const days = Number(/\b(?:next|within|in) (\d{1,3}) days\b/i.exec(text)?.[1] ?? 0);
    return trainingView("expiry_calendar", days >= 1 && days <= 730 ? { days } : {});
  }
  if (/\b(gaps?|behind|missing|matrix|compliant|compliance|how (?:is|are|'s) (?:our |the )?training|on top of|overview|status)\b/i.test(text)) {
    return trainingView("gaps");
  }
  return null;
}

// ── Legal register ──────────────────────────────────────────────────────────

/** Words that make an ask about the legal register wherever it is asked. */
const LEGAL_WORDS =
  /\b(legal registers?|legislation|legislative|legal (?:duty|duties|requirements?|obligations?)|statutory (?:duty|duties|requirements?|obligations?)|compliance obligations?|evaluation of compliance|6\.1\.3|9\.1\.2)\b/i;
/** Asks that belong to other modules even when legal words are used. */
const NOT_LEGAL_WORDS =
  /\b(ncs?|non-?conformit(?:y|ies)|findings?|corrective actions?|incidents?|accidents?|injur(?:y|ies|ed)|near[- ]?miss(?:es)?|risks?|training|courses?|suppliers?|contractors?|inspections?|policy|policies|procedures?|controls|control (?:a\.)?\d|toolkits?)\b/i;
/** "Are we compliant with COSHH?": what follows "compliant with". */
const COMPLIANT_WITH_RE = /\b(?:compliant|comply|complying|compliance) with (?:the )?([A-Za-z0-9 ,&()'./-]{2,80}?)\s*[?.!]*$/i;
/** A law's short name, or words that make a law ("... Regulations 2002", "... Act", "Fire Safety Order"). */
const LAW_RE =
  /^(?:coshh|riddor|mhswr|rrfso|fso|dsear|hswa|hasawa|cdm|gdpr|uk gdpr|loler|puwer|pssr|eawr|wahr|dse|mhor|epa)$|\b(?:regulations?|regs|act|order|directive)\b/i;
/** "Compliant with the law" names no law: the register's overview answers it. */
const ANY_LAW_RE = /^(?:(?:all |our |the )?(?:law|laws|legislation|legal requirements|legal duties|legal obligations|statutory requirements))$/i;
/** A standard or toolkit, not a law: "compliant with ISO 45001", "with clause 8". ("Control of …" starts many UK laws.) */
const STANDARD_RE = /\b(?:iso|bs|en|iec)\b|\b\d{4,5}:\d{4}\b|\b(?:standard|toolkit|clauses?|controls)\b|\bcontrol (?:a\.)?\d/i;

const legalView = (view: string): ForcedAliceTool => ({
  name: "analytics_legal_register",
  args: { view },
  analyticsKind: "legal_view",
});

/**
 * Clear legal register asks that always need the same legal tool first. The
 * chat service keeps them only for users who can read the register
 * (compliance). Off the register page an ask needs a legal word; on it,
 * "which items are overdue for review?" is enough. "COSHH risk assessments",
 * "COSHH training", "LOLER inspections", findings and suppliers stay with
 * their own modules.
 */
export function resolveLegalForcedTool(message: string, onPage = false): ForcedAliceTool | null {
  const text = message.trim();
  if (NOT_LEGAL_WORDS.test(text)) return null;

  // "Are we compliant with COSHH?" → the duties under that law (or "none recorded").
  const law = COMPLIANT_WITH_RE.exec(text)?.[1]?.trim();
  if (law && !STANDARD_RE.test(law)) {
    if (ANY_LAW_RE.test(law)) return legalView("overview");
    if (LAW_RE.test(law)) return { name: "get_legal_duty", args: { duty: law }, analyticsKind: "legal_view" };
  }

  const strong = LEGAL_WORDS.test(text);
  if (!strong && !onPage) return null;

  if (/\b(6\.1\.3|9\.1\.2|ready for (?:the |an |our )?(?:audit|auditor|certification)|audit[- ]?ready|readiness|what would (?:an|the) auditor|(?:overdue|due) for (?:a )?review|reviews? (?:is |are )?(?:overdue|due|late)|last reviewed|next review|review date|when (?:is|was) (?:the |it |our )?(?:register )?(?:last |next )?review)/i.test(text)) {
    return legalView("review_status");
  }
  if (/\bsince (?:the |our |it was )?last (?:review|reviewed)\b/i.test(text)) return legalView("since_last_review");
  // A window other than this year needs dates: the model fills since/until.
  if (/\b(what(?:'s| has| have)? changed|changes|what(?:'s| is| was)? (?:been )?(?:new|added)|added|new (?:duties|legislation|laws?)|recently)\b/i.test(text)) {
    return /\b(last year|since|before|between|in 20\d\d|from 20\d\d|months?|weeks?|days?)\b/i.test(text) ? null : legalView("changes");
  }
  if (/\b(no evidence|without evidence|missing evidence|evidence (?:gaps?|missing|linked)|(?:have|has|got) (?:no |any )?evidence|unevidenced)\b/i.test(text)) {
    return legalView("coverage");
  }
  if (/\b(what (?:legislation|laws?|regulations|legal (?:duties|requirements)) (?:appl(?:y|ies)|do we (?:have|hold|cover|list))|which (?:legislation|laws?|regulations)|list (?:our |the |all )?(?:legal duties|legislation|duties)|what(?:'s| is) (?:in|on) (?:the |our )?(?:legal )?register|group(?:ed)? by (?:law|legislation))\b/i.test(text)) {
    return legalView("by_legislation");
  }
  return strong ? legalView("overview") : null;
}

// ── Management reviews and KPIs & objectives ───────────────────────────────

/** Words that make an ask about management reviews wherever it is asked ("review" alone is too common). */
const REVIEW_WORDS = /\b(management reviews?|management review meetings?|9\.3(?:\.\d)?|MR-[A-Z0-9][A-Z0-9-]*)\b/i;
/** Words that make an ask about objectives ("objectives" alone is also audit or training objectives). */
const OBJECTIVE_WORDS =
  /\b(kpis?|key performance indicators?|6\.2|9\.1\.1|KPI-[A-Z0-9][A-Z0-9-]*|(?:our|the organisation'?s|organisational|business unit|quality|environmental|safety|h&s|strategic) (?:kpis?|objectives?)|objectives? (?:are |is )?(?:off|on|behind) (?:track|target)|(?:list|show|what are) (?:our |the |all )?objectives?|(?:our|the) (?:(?!audit\b|training\b|course\b|learning\b|lesson\b|session\b)[\w-]+ ){1,3}objectives?\b(?! of\b)|(?:have|got) (?:an?|any) objectives?|(?:add|create|draft|record) (?:an?|a new|new|another) objective\b(?!s? (?:to|for|in) (?:the |this |our |an? )?(?:audit|training|course|session)))\b/i;
/**
 * A change ask ("schedule a review", "move the next review", "mark it
 * complete", "add an objective"): the model drafts or refuses, so no read is
 * forced first (it would only cost a round and tokens).
 */
const REVIEW_CHANGE_ASK =
  /^(?:(?:please|ok|okay|now|then|and)[,\s]+)*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:schedule|reschedule|move|add|create|set|change|update|edit|rename|mark|tick|untick|delete|remove|complete|close|record|assign|log|book|invite)\b/i;
/** Objectives that belong to other modules. */
const OTHER_OBJECTIVES = /\b(audit|training|course|learning|lesson|session) objectives?\b/i;
/** Asks that belong to other modules even when a review word is used (the inputs pack is the exception, checked first). */
const NOT_REVIEW_WORDS =
  /\b(incidents?|accidents?|injur(?:y|ies|ed)|near[- ]?miss(?:es)?|risks?|findings?|ncs?|non-?conformit(?:y|ies)|suppliers?|contractors?|training|courses?|legal registers?|legislation|inspections?|documents?|polic(?:y|ies)|procedures?|ofis?)\b/i;

const reviewView = (view: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
  name: "analytics_management_reviews",
  args: { view, ...extra },
  analyticsKind: "review_view",
});

/**
 * Clear management review and objective asks that always need the same tool
 * first. The chat service keeps them only for users who can read that module
 * (objective asks: kpi-objectives; the rest: management-reviews). Off the two
 * pages an ask needs "management review", 9.3, an MR- / KPI- reference, KPIs
 * or "our objectives"; on the reviews page "which reviews are overdue?" is
 * enough, and on the KPIs page "list them" asks about objectives. Asks naming
 * incidents, risks, findings, suppliers, training, documents and the like stay
 * with those modules, except "prepare the inputs" (the inputs pack covers them).
 *
 * @param pageHint the sidebar's module hint (page surface only).
 */
/** A change ask about a review or objective: no read is forced, by this or any later resolver. */
export function isReviewChangeAsk(message: string, pageHint?: string): boolean {
  const text = message.trim();
  if (!REVIEW_CHANGE_ASK.test(text)) return false;
  const onPage = pageHint === "management_reviews" || pageHint === "kpi_objectives";
  return REVIEW_WORDS.test(text) || (!OTHER_OBJECTIVES.test(text) && OBJECTIVE_WORDS.test(text)) || (onPage && /\b(reviews?|inputs?|actions?|objectives?|kpis?|targets?)\b/i.test(text));
}

export function resolveReviewForcedTool(message: string, pageHint?: string): ForcedAliceTool | null {
  const text = message.trim();
  const onReviews = pageHint === "management_reviews";
  const onObjectives = pageHint === "kpi_objectives";
  const reviewAsk = REVIEW_WORDS.test(text) || (onReviews && /\breviews?\b|\binputs?\b|\bactions?\b|\bminutes\b/i.test(text));
  const objectiveAsk =
    !OTHER_OBJECTIVES.test(text) && (OBJECTIVE_WORDS.test(text) || (onObjectives && /\b(objectives?|kpis?|targets?|them|track)\b/i.test(text)));
  if (!reviewAsk && !objectiveAsk) return null;
  if (REVIEW_CHANGE_ASK.test(text)) return null;

  // A named review or objective is read by its reference (within the user's scope; not found says only that).
  const ref = /\b(MR|KPI)-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/i.exec(text);
  if (ref) {
    const reference = ref[0].toUpperCase();
    return ref[1]!.toUpperCase() === "MR"
      ? { name: "get_management_review", args: { review: reference }, analyticsKind: "review_view" }
      : { name: "query_objectives", args: { text: reference }, analyticsKind: "review_view" };
  }

  // "Prepare the inputs for the next review": every module the user can read, in one read-only pack.
  if (reviewAsk && /\b(prepare|prep|build|pull together|gather|compile|draft)\b.*\binputs?\b|\binputs? pack\b|\bwhat (?:should|do) we (?:bring|cover|discuss|present)\b/i.test(text)) {
    return reviewView("prepare_inputs");
  }
  if (NOT_REVIEW_WORDS.test(text)) return null;

  if (reviewAsk) {
    // Before readiness: "which inputs are not ready?" is the checklist.
    if (/\binputs?\b/i.test(text)) return reviewView("inputs");
    if (/\b(ready|readiness|audit[- ]?ready|what would (?:an|the) auditor|gaps?)\b/i.test(text)) return reviewView("readiness");
    if (/\b(actions?|tasks?|follow[- ]?ups?)\b/i.test(text)) {
      return reviewView("open_actions", /\b(all|every|any) (?:the )?(?:held |past |previous )?(?:management )?reviews?\b|\ball (?:the )?(?:review )?actions\b/i.test(text) ? { actionsFrom: "all" } : {});
    }
    if (/\b(decid(?:e|ed)|decisions?|minutes|agreed|outcomes?)\b/i.test(text)) {
      return { name: "get_management_review", args: { which: "last" }, analyticsKind: "review_view" };
    }
    if (/\b(who (?:is|are|was|will be) (?:attending|coming|invited|going)|attendees?|who attends)\b/i.test(text)) {
      return { name: "get_management_review", args: { which: /\blast\b/i.test(text) ? "last" : "next" }, analyticsKind: "review_view" };
    }
    if (/\b(next|upcoming|coming up|when (?:is|are|was|did)|overdue|late|due|last (?:one|held|review)|held|how often|interval)\b/i.test(text)) {
      return reviewView("next_review");
    }
    if (!objectiveAsk) return reviewView("overview");
  }

  // Objectives: "off track" has no stored answer, so the list and its note answer it.
  if (/\b(6\.2|9\.1\.1)\b/.test(text)) return reviewView("objectives");
  // "Objectives for the workshop" needs a unit the model fills in.
  if (/\b(?:objectives?|kpis?)\b.*\b(?:for|in|at|of) (?:the )?(?!us\b|our\b|this\b|track\b|target\b)[a-z]/i.test(text)) return null;
  return { name: "query_objectives", args: {}, analyticsKind: "review_view" };
}

// ── Tasks ───────────────────────────────────────────────────────────────────

const TASK_REF = /\bTSK-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/i;
/** Words that make an ask about tasks wherever it is asked ("actions" alone needs a record reference). */
const TASK_WORDS =
  /\b(tasks?|to-?dos?|action items?|TSK-[A-Z0-9][A-Z0-9-]*|on my plate|my (?:work|workload|actions)|assigned to me|what should i (?:do|chase|work on)|(?:should|do) i chase|chase (?:today|this week))\b/i;
/** Corrective actions are audit findings, not the Tasks page. */
const NOT_TASK_WORDS = /\bcorrective actions?\b/i;
/** On the Tasks page these are enough on their own ("what's overdue?", "who hasn't accepted?"). */
const TASK_PAGE_CUES =
  /\b(overdue|late|due|accept(?:ed|ance)?|declin(?:e|ed)|stale|quiet|plate|my work|priority|urgent|how many|chase|workload|assignees?)\b/i;
/** A draft ask ("create a task…", "complete TSK-…", "nudge Tom"): the model drafts or refuses. */
const TASK_CHANGE_ASK =
  /^(?:(?:hey |hi )?alice,?\s+)?(?:please\s+|can you\s+|could you\s+|would you\s+)?(create|add|raise|make|set up|log|assign|reassign|change|move|update|rename|extend|push back|bring forward|complete|finish|mark|close|nudge|remind|chase up|delete|remove|accept|decline|reopen)\b/i;
/** Records a task can be raised from, by the references people cite. */
const SOURCE_REF = /\b((?:RK|INC|AUD|OFI|SUP)-[A-Z0-9]+(?:-[A-Z0-9]+)*|ASL-[A-Z0-9]{4,10}-[A-Z0-9]{3,8})\b/i;
/** Someone else's tasks: the person filter (list_tasks → query_tasks assigneeName) answers it. */
const OTHER_PERSON = /\b(?:assigned to|given to|for)\s+(?!me\b|us\b|the\b|this\b|today\b|tomorrow\b|next\b)[A-Z][a-z]+\b|\b(?!My\b|Our\b)[A-Z][a-z]+'s (?:tasks|work|workload|actions|to-?dos?)\b/;

const taskView = (view: string, extra: Record<string, unknown> = {}): ForcedAliceTool => ({
  name: "analytics_tasks",
  args: { view, ...extra },
  analyticsKind: "task_view",
});
const taskQuery = (args: Record<string, unknown>): ForcedAliceTool => ({ name: "query_tasks", args, analyticsKind: "task_view" });

/** An ask about tasks (task words, or a cue on the Tasks page), whatever the tool. */
export function isTaskAsk(message: string, pageHint?: string): boolean {
  const text = message.trim();
  if (NOT_TASK_WORDS.test(text)) return false;
  if (TASK_WORDS.test(text)) return true;
  if (/\bactions?\b/i.test(text) && SOURCE_REF.test(text)) return true;
  return pageHint === "tasks" && TASK_PAGE_CUES.test(text);
}

/**
 * "Create a task for Tom…", "nudge Tom", "add a task from RK-014": a change ask
 * with no TSK- reference goes straight to the model, which drafts or refuses.
 * (With a reference the task is read first, so the draft starts from it.)
 */
export function isTaskChangeAsk(message: string, pageHint?: string): boolean {
  const text = message.trim();
  return isTaskAsk(text, pageHint) && TASK_CHANGE_ASK.test(text) && !TASK_REF.test(text);
}

/**
 * Clear task asks that always need the same tool first. The chat service
 * keeps them only for users who can read tasks. A TSK- reference is read with
 * get_task (also before a change, so the draft starts from the task); other
 * change asks go to the model, which drafts or refuses. "Actions from RK-014"
 * are the tasks raised from that record. Someone else's tasks go to the
 * person filter.
 *
 * @param pageHint the sidebar's module hint (page surface only).
 */
export function resolveTaskForcedTool(message: string, pageHint?: string): ForcedAliceTool | null {
  const text = message.trim();
  if (!isTaskAsk(text, pageHint)) return null;

  const ref = TASK_REF.exec(text);
  if (ref) return { name: "get_task", args: { task: ref[0].toUpperCase() }, analyticsKind: "task_view" };
  if (TASK_CHANGE_ASK.test(text)) return null;

  const source = SOURCE_REF.exec(text);
  if (source && /\b(tasks?|actions?|to-?dos?)\b/i.test(text)) {
    return taskQuery({ sourceReference: source[1]!.toUpperCase(), ...(/\b(open|outstanding|still|left|remaining)\b/i.test(text) ? { state: "open" } : {}) });
  }
  if (OTHER_PERSON.test(text)) return null;

  if (/\b(workload|who has the most|by (?:person|assignee|people)|per (?:person|assignee)|each person|everyone'?s)\b/i.test(text)) return taskView("by_assignee");
  if (/\b(by (?:module|source|record)|across (?:the |all )?modules|which modules?|where (?:do|are) (?:our |the )?tasks come from)\b/i.test(text)) return taskView("by_source");
  if (/\b(stale|gone quiet|no (?:activity|updates?|progress)|not (?:been )?(?:touched|updated)|stuck|dormant)\b/i.test(text)) return taskView("stale");
  if (/\b(?:accept|declin)/i.test(text)) {
    if (/\b(?:waiting (?:for|on) me|for me to accept|(?:i|me) (?:need|have) to accept|my acceptance)\b/i.test(text)) return taskQuery({ mine: "awaiting_my_acceptance", sort: "due_asc" });
    return taskView("declined_or_unaccepted");
  }
  if (/\b(on my plate|my (?:tasks|work|workload|to-?dos?|actions)|assigned to me|what should i (?:do|chase|work on)|(?:should|do) i chase|chase (?:today|this week)|i(?:'ve| have) got)\b/i.test(text)) return taskView("my_work");
  if (/\b(i (?:created|raised|set|assigned)|created by me|i(?:'ve| have) (?:created|raised|set|assigned))\b/i.test(text)) return taskQuery({ mine: "created_by_me", state: "open", sort: "due_asc" });
  if (/\b(overdue|late|past (?:their |the )?due|missed (?:the |their )?(?:due date|deadline))\b/i.test(text)) return taskView("overdue");
  const within = /\bdue (?:in the next|within) (\d{1,3}) days?\b/i.exec(text);
  if (within || /\bdue (?:this week|soon|next week|today|tomorrow)\b/i.test(text)) {
    const days = within ? Number(within[1]) : /\bnext week\b/i.test(text) ? 14 : /\btoday\b/i.test(text) ? 1 : 7;
    return taskQuery({ state: "open", dueWithinDays: Math.min(Math.max(days, 1), 365), sort: "due_asc" });
  }
  if (/\b(high[- ]priority|urgent|asap)\b/i.test(text)) return taskQuery({ state: "open", priority: "High", sort: "due_asc" });
  if (/\b(how many|count|overview|summary|summari[sz]e|status of|breakdown)\b/i.test(text)) return taskView("overview");
  return null;
}
