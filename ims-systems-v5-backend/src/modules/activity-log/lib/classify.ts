/**
 * Turns a write request into a log entry's module and action, and finds
 * the record it touched. One table for every module, so a new endpoint is
 * logged without each service knowing about the Activity Log.
 */

/** Mount prefix -> Activity Log module. */
const MODULE_BY_PREFIX: Record<string, string> = {
  organisations: "organisation",
  "functional-units": "organisation",
  "business-premises": "organisation",
  users: "users",
  invitations: "users",
  "document-management": "documents",
  "document-trees": "documents",
  "document-repositories": "documents",
  "document-signatures": "documents",
  "document-shares": "documents",
  files: "documents",
  compliance: "compliance",
  "kpi-objectives": "compliance",
  "legal-register": "compliance",
  tender: "tender",
  growth: "growth",
  inventory: "inventory",
  assets: "inventory",
  training: "training",
  risks: "risks",
  incidents: "incidents",
  audits: "audits",
  "management-reviews": "reviews",
  ofi: "ofi",
  supplier: "suppliers",
  suppliers: "suppliers",
  tasks: "tasks",
  calendar: "calendar",
  activities: "comments",
  customers: "crm",
  leaves: "leaves",
  forms: "forms",
  "tags-and-categories": "organisation",
  "data-import": "system",
  "live-compliance": "compliance",
};

export const MODULE_LABELS: Record<string, string> = {
  organisation: "Organisation",
  users: "Users",
  documents: "Documents",
  compliance: "Compliance",
  tender: "Tender",
  growth: "Growth",
  inventory: "Inventory",
  training: "Training",
  risks: "Risks",
  incidents: "Incidents",
  audits: "Audits",
  reviews: "Management reviews",
  ofi: "Improvements",
  suppliers: "Suppliers",
  tasks: "Tasks",
  calendar: "Calendar",
  comments: "Comments",
  crm: "CRM",
  leaves: "Leave",
  forms: "Forms",
  system: "System",
  "activity-log": "Activity Log",
};

/** Modules whose create is a "raise". */
const RAISED_ON_CREATE = new Set(["risks", "incidents", "ofi"]);

/** Last path segment (a verb route like /:id/complete) -> action. */
const VERB_ACTIONS: Record<string, string> = {
  complete: "completed",
  accept: "accepted",
  decline: "declined",
  approve: "approved",
  reject: "rejected",
  sign: "signed",
  mitigate: "mitigated",
  escalate: "escalated",
  review: "reviewed",
  verify: "verified",
  export: "exported",
  submit: "submitted",
  submitted: "submitted",
  publish: "published",
  restore: "restored",
  close: "closed",
  resolve: "closed",
  nudge: "nudged",
  investigate: "investigated",
  versions: "versioned",
  "new-version": "versioned",
  check: "recorded",
  checks: "recorded",
  records: "recorded",
  quarantine: "quarantined",
  dispose: "disposed",
  archive: "archived",
  invite: "invited",
  leaver: "updated",
  activate: "activated",
  apply: "implemented",
  implement: "implemented",
  "release-send": "sent",
  send: "sent",
  draft: "drafted",
  assess: "assessed",
  gate: "checked",
  "compliance-links": "linked",
  attachments: "attached",
};

/** Writes that are not record changes: reads in disguise, presigns, session plumbing. */
const SKIPPED: RegExp[] = [
  /^\/notifications(\/|$)/,
  /^\/activity-log(\/|$)/,
  /^\/auth(\/|$)/,
  /^\/security(\/|$)/,
  /^\/ai(\/|$)/,
  /^\/nav-summary(\/|$)/,
  /^\/files\/(signed-url|upload-url|presign)/,
  /\/upload-url$/,
  /\/preview$/,
  /^\/live-compliance\/(?!alice\/)/,
];

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export type Classified = { module: string; action: string; source?: "alice" } | null;

export function classify(method: string, path: string): Classified {
  if (SKIPPED.some((re) => re.test(path))) return null;
  const segments = path.split("/").filter(Boolean);
  const prefix = segments[0] ?? "";
  if (prefix === "live-compliance") {
    return { module: "compliance", action: "alice_ran", source: "alice" };
  }
  const module = MODULE_BY_PREFIX[prefix] ?? "system";
  if (method === "DELETE") return { module, action: "deleted" };

  const last = segments[segments.length - 1] ?? "";
  const verb = !OBJECT_ID.test(last) ? VERB_ACTIONS[last] : undefined;
  if (verb && segments.length > 1) return { module, action: verb };

  if (method === "POST") {
    const created = segments.length === 1 || !OBJECT_ID.test(last);
    if (created) {
      if (module === "comments") return { module, action: "commented" };
      return { module, action: RAISED_ON_CREATE.has(module) ? "raised" : "created" };
    }
  }
  return { module, action: "updated" };
}

/** The 24-hex id in a path, preferring the last one (the deepest record). */
export function idFromPath(path: string): string | null {
  const ids = path.split("/").filter((s) => OBJECT_ID.test(s));
  return ids[ids.length - 1] ?? null;
}

function str(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  if (typeof value === "number") return String(value);
  return null;
}

/** id, reference and title of a saved record (response body or document). */
export function recordFrom(
  data: unknown,
  path: string
): { id: string | null; ref: string | null; title: string | null } | null {
  const obj = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const id = str(obj?.id) ?? (obj?._id ? String(obj._id) : null) ?? idFromPath(path);
  const ref = str(obj?.reference) ?? str(obj?.tag) ?? str(obj?.ref);
  const title = str(obj?.title) ?? str(obj?.name) ?? str(obj?.subject);
  if (!id && !ref && !title) return null;
  return { id, ref, title };
}
