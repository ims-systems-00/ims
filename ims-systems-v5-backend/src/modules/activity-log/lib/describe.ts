import { MODULE_LABELS } from "./classify";
import type { ActivityEntry } from "../types";

/** Past-tense verb for the sentence. */
const VERB: Record<string, string> = {
  created: "created",
  raised: "raised",
  updated: "updated",
  deleted: "deleted",
  approved: "approved",
  rejected: "rejected",
  signed: "signed",
  completed: "completed",
  accepted: "accepted",
  declined: "declined",
  mitigated: "mitigated",
  escalated: "escalated",
  reviewed: "reviewed",
  verified: "verified",
  exported: "exported",
  submitted: "submitted",
  published: "published",
  restored: "restored",
  closed: "closed",
  nudged: "nudged",
  investigated: "started an investigation on",
  versioned: "uploaded a new version of",
  recorded: "recorded a result on",
  quarantined: "quarantined",
  disposed: "disposed of",
  archived: "archived",
  invited: "invited",
  activated: "activated",
  implemented: "implemented",
  sent: "sent",
  drafted: "drafted",
  assessed: "assessed",
  checked: "checked",
  linked: "linked evidence to",
  attached: "attached a file to",
  commented: "commented on",
  signed_in: "signed in",
  alice_ran: "ran an ALICE task",
  recalculated: "recalculated",
};

function recordText(entry: ActivityEntry): string {
  const r = entry.record;
  if (!r) return "";
  const parts = [r.ref, r.title].filter(Boolean);
  return parts.length ? parts.join(" ") : "a record";
}

function who(entry: ActivityEntry): string {
  if (entry.actor?.name) return entry.actor.name;
  if (entry.source === "alice") return "ALICE";
  return "The system";
}

/** "Nuraz Zamal raised RK-0042 Forklift tip-over" */
export function describe(entry: ActivityEntry): string {
  const verb = VERB[entry.action] ?? entry.action.replace(/_/g, " ");
  const target = recordText(entry);
  const module = MODULE_LABELS[entry.module] ?? entry.module;
  const object = target || (entry.action === "signed_in" || entry.action === "alice_ran" ? "" : `a ${module.toLowerCase()} record`);
  const base = [who(entry), verb, object].filter(Boolean).join(" ");
  return entry.detail ? `${base}: ${entry.detail}` : base;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_COLUMNS = [
  "Time (UTC)",
  "Who",
  "Source",
  "Module",
  "Action",
  "Record",
  "What happened",
  "Changes",
  "Sequence",
  "Hash",
] as const;

export function toCsv(entries: ActivityEntry[]): string {
  const rows = [...entries]
    .sort((a, b) => a.seq - b.seq)
    .map((e) =>
      [
        new Date(e.at).toISOString(),
        e.actor?.name ?? (e.source === "alice" ? "ALICE" : "System"),
        e.source,
        MODULE_LABELS[e.module] ?? e.module,
        e.action,
        recordText(e),
        describe(e),
        e.changes.map((c) => `${c.field}: ${c.from ?? "—"} → ${c.to ?? "—"}`).join("; "),
        e.seq,
        e.hash,
      ]
        .map(csvCell)
        .join(",")
    );
  return [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
