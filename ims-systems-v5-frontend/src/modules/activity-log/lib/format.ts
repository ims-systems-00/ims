import type { ActivityEntry, ActivityFilter } from "../types";

/** Module labels and dot colours, matching the server's module keys. */
export const ACTIVITY_MODULES: Record<string, { label: string; color: string }> = {
  risks: { label: "Risks", color: "#c2410c" },
  incidents: { label: "Incidents", color: "#be123c" },
  tasks: { label: "Tasks", color: "#2563eb" },
  documents: { label: "Documents", color: "#7c3aed" },
  compliance: { label: "Compliance", color: "#0f766e" },
  training: { label: "Training", color: "#0891b2" },
  inventory: { label: "Inventory", color: "#4d7c0f" },
  audits: { label: "Audits", color: "#9333ea" },
  reviews: { label: "Management reviews", color: "#a16207" },
  ofi: { label: "Improvements", color: "#059669" },
  suppliers: { label: "Suppliers", color: "#b45309" },
  tender: { label: "Tender", color: "#1d4ed8" },
  growth: { label: "Growth", color: "#15803d" },
  calendar: { label: "Calendar", color: "#0369a1" },
  comments: { label: "Comments", color: "#64748b" },
  users: { label: "Users", color: "#475569" },
  organisation: { label: "Organisation", color: "#334155" },
  crm: { label: "CRM", color: "#be185d" },
  leaves: { label: "Leave", color: "#6d28d9" },
  forms: { label: "Forms", color: "#0e7490" },
  system: { label: "System", color: "#6b7280" },
  "activity-log": { label: "Activity Log", color: "#111827" },
};

export function moduleMeta(module: string): { label: string; color: string } {
  return ACTIVITY_MODULES[module] ?? { label: module, color: "#6b7280" };
}

export const SOURCE_LABELS: Record<string, string> = {
  web: "In the app",
  alice: "ALICE",
  system: "Automatic",
  api: "API",
};

export function isAutomatic(entry: Pick<ActivityEntry, "source">): boolean {
  return entry.source === "alice" || entry.source === "system";
}

export function initials(entry: ActivityEntry): string {
  if (entry.source === "alice") return "A";
  if (!entry.actor?.name) return "⚙";
  const parts = entry.actor.name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] : "")).toUpperCase() || "?";
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** "Today", "Yesterday", or "Monday 1 December 2026". */
export function dayLabel(at: string | Date, now: Date = new Date()): string {
  const day = startOfDay(new Date(at)).getTime();
  const today = startOfDay(now).getTime();
  if (day === today) return "Today";
  if (day === today - 86_400_000) return "Yesterday";
  return new Date(at).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function timeLabel(at: string): string {
  return new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function groupByDay(entries: ActivityEntry[], now: Date = new Date()) {
  const groups: { label: string; entries: ActivityEntry[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.at, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

/**
 * Seqs of entries that repeat the same action on the same record by the
 * same person within 30 s of the one before ("Saved twice within 30 s").
 */
export function duplicateSeqs(entries: ActivityEntry[]): Set<number> {
  const out = new Set<number>();
  const byKey = new Map<string, ActivityEntry>();
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (!e.record?.id) continue;
    const key = `${e.actor?.id ?? e.source}|${e.module}|${e.action}|${e.record.id}`;
    const prev = byKey.get(key);
    if (prev && new Date(e.at).getTime() - new Date(prev.at).getTime() <= 30_000) out.add(e.seq);
    byKey.set(key, e);
  }
  return out;
}

/** Query string for the list and export endpoints. */
export function filterQuery(filter: ActivityFilter, now: Date = new Date()): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.q?.trim()) params.set("q", filter.q.trim());
  if (filter.module) params.set("module", filter.module);
  if (filter.actor) params.set("actor", filter.actor);
  if (filter.range === "today") params.set("from", startOfDay(now).toISOString());
  if (filter.range === "week") params.set("from", new Date(now.getTime() - 7 * 86_400_000).toISOString());
  return params;
}

/** A link to the record the entry is about, when the module has a page. */
export function recordHref(entry: ActivityEntry): string | null {
  const id = entry.record?.id;
  if (!id) return null;
  switch (entry.module) {
    case "risks":
      return `/risks?risk=${id}`;
    case "incidents":
      return `/incidents?incident=${id}`;
    case "tasks":
      return `/tasks?task=${id}`;
    case "audits":
      return `/audits/internal?audit=${id}`;
    case "ofi":
      return `/ofi?ofi=${id}`;
    default:
      return null;
  }
}
