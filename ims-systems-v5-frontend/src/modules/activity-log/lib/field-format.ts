/**
 * Turns the raw field changes the server records ("resolved.by",
 * "6ad82eb2…", "13755498344") into words people can read.
 */

/** Fields whose raw name says nothing on its own. */
const FIELD_LABELS: Record<string, string> = {
  resolutionTimeMs: "Time to resolve",
  resolution: "Resolution notes",
  mitigationText: "Mitigation notes",
  acceptanceRationale: "Reason for accepting",
  ownerId: "Owner",
  businessUnitId: "Business unit",
  nextReviewDate: "Next review",
  reviewIntervalMonths: "Review every (months)",
  nextNudgeAt: "Next nudge allowed",
  dueDate: "Due date",
  raisedOn: "Raised on",
  completedBy: "Completed by",
  completedOn: "Completed on",
  createdBy: "Created by",
  assigneeIds: "Assignees",
  "currentScore.total": "Risk score",
  "initialScore.total": "Initial risk score",
  "investigation.status": "Investigation",
  "source.moduleType": "Raised from",
  "source.moduleId": "Raised from record",
};

/** "nextReviewDate" → "Next review date"; drops trailing Id/Ids/Ms. */
function words(key: string): string {
  const text = key
    .replace(/(Ids|Id|Ms)$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function fieldLabel(field: string): string {
  const known = FIELD_LABELS[field];
  if (known) return known;
  const [parent, sub] = field.split(".", 2);
  if (!sub) return words(parent!);
  if (sub === "status") return words(parent!);
  if (sub === "by") return `${words(parent!)} by`;
  if (sub === "on" || sub === "at") return `${words(parent!)} on`;
  return `${words(parent!)} ${words(sub).toLowerCase()}`;
}

export type ValueKind =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "user"; id: string }
  | { kind: "unit"; id: string };

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const SNAKE = /^[a-z]+(_[a-z]+)+$/;

/** Fields that hold a person's id. */
const USER_FIELD = /(^|\.)(by)$|By$|^owner|assignee|^user|creator|approver|reviewer|actor/i;

/** "13755498344" → "159 days, 4 hours". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Less than a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (days > 0) return hours ? `${part(days, "day")}, ${part(hours, "hour")}` : part(days, "day");
  if (hours > 0) return mins ? `${part(hours, "hour")}, ${part(mins, "minute")}` : part(hours, "hour");
  return part(mins, "minute");
}

export function formatDay(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDayTime(value: string | Date): string {
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "Tuesday, 8 December 2026 at 19:57". */
export function formatWhen(value: string | Date): string {
  const d = new Date(value);
  const day = d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${day} at ${time}`;
}

/** "5 minutes ago", "3 days ago". */
export function timeAgo(value: string | Date, now: Date = new Date()): string {
  const seconds = Math.round((now.getTime() - new Date(value).getTime()) / 1000);
  if (seconds < 45) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [30, "day"],
    [12, "month"],
    [Number.POSITIVE_INFINITY, "year"],
  ];
  let amount = seconds;
  for (const [size, unit] of steps) {
    if (Math.abs(amount) < size) return rtf.format(-Math.round(amount), unit);
    amount /= size;
  }
  return "";
}

function humanObject(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const parts = Object.entries(parsed as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${words(k)}: ${typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}`);
    return parts.length ? parts.join(", ") : null;
  } catch {
    return null;
  }
}

/** What a stored value means, given the field it belongs to. */
export function describeValue(field: string, value: string | null): ValueKind {
  if (value === null || value === "") return { kind: "empty" };
  const v = value.trim();
  if (v === "true") return { kind: "text", text: "Yes" };
  if (v === "false") return { kind: "text", text: "No" };
  if (/Ms$/.test(field) && /^\d+$/.test(v)) return { kind: "text", text: formatDuration(Number(v)) };
  if (OBJECT_ID.test(v)) {
    if (/businessUnit|functionalUnit/i.test(field)) return { kind: "unit", id: v };
    if (USER_FIELD.test(field)) return { kind: "user", id: v };
    return { kind: "text", text: "Linked record" };
  }
  if (ISO_DATE.test(v)) return { kind: "text", text: formatDay(v) };
  if (ISO_DATE_TIME.test(v) && !Number.isNaN(Date.parse(v))) return { kind: "text", text: formatDayTime(v) };
  if (SNAKE.test(v)) {
    const text = v.replace(/_/g, " ");
    return { kind: "text", text: text.charAt(0).toUpperCase() + text.slice(1) };
  }
  if (v.startsWith("{")) {
    const obj = humanObject(v);
    if (obj) return { kind: "text", text: obj };
  }
  return { kind: "text", text: v };
}
