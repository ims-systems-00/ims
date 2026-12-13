import { NAV_SUMMARY_IDS, type NavSummaryId } from "../types";

/** API mount prefix → sidebar items a write there can change. */
const AFFECTED: Record<string, readonly NavSummaryId[]> = {
  training: ["training"],
  users: ["training"],
  assets: ["inventory"],
  inventory: ["inventory", "tasks", "incidents"],
  audits: ["audits", "risks", "ofi", "tasks"],
  risks: ["risks", "tasks"],
  incidents: ["incidents", "tasks"],
  "management-reviews": ["reviews", "tasks"],
  compliance: ["compliance"],
  "document-management": ["documents"],
  "document-trees": ["documents"],
  "document-repositories": ["documents"],
  supplier: ["suppliers", "tasks", "incidents"],
  tender: ["tender"],
  tasks: ["tasks"],
  ofi: ["ofi", "tasks"],
  // A won opportunity becomes a tender.
  growth: ["tender"],
  // Run commands against other modules.
  "live-compliance": NAV_SUMMARY_IDS,
  "data-import": NAV_SUMMARY_IDS,
};

/** Watched for the sidebar only: must not trigger a clause recalculation. */
export const NAV_ONLY_RECORD_MODULES = [
  "tasks",
  "ofi",
  "growth",
  "live-compliance",
  "data-import",
] as const;

export function modulesAffectedBy(prefix: string): readonly NavSummaryId[] {
  return Object.hasOwn(AFFECTED, prefix) ? AFFECTED[prefix]! : [];
}
