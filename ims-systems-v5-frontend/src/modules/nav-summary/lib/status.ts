import type { NavStatus } from "../types";

export type HealthTone = "good" | "warn" | "bad";

export function healthTone(health: number): HealthTone {
  if (health >= 90) return "good";
  return health >= 70 ? "warn" : "bad";
}

/** Badge text; empty for a dot. */
export function badgeText(value: number | undefined): string {
  if (value === undefined) return "";
  return value > 99 ? "99+" : String(value);
}

/** The number a count badge shows; 0 for none or a dot. */
export function badgeValue(status?: NavStatus): number {
  return status?.badge?.kind === "count" ? (status.badge.value ?? 0) : 0;
}

export const STATUS_TEXT = { action: "Needs action", soon: "Due soon", ok: "Up to date" } as const;

/** "Training, Needs action, 2 expired · 5 expiring soon" */
export function accessibleName(label: string, status?: NavStatus): string {
  const { sub } = status ?? {};
  const count = badgeValue(status);
  return [
    label,
    status?.status && status.status !== "ok" ? STATUS_TEXT[status.status] : undefined,
    sub,
    // The status line often already says the number.
    count > 0 && !sub?.startsWith(`${count} `)
      ? `${count} ${count === 1 ? "needs" : "need"} attention`
      : undefined,
  ]
    .filter(Boolean)
    .join(", ");
}

export function sameStatus(a?: NavStatus, b?: NavStatus): boolean {
  return (
    a?.sub === b?.sub &&
    a?.health === b?.health &&
    a?.badge?.kind === b?.badge?.kind &&
    a?.badge?.value === b?.badge?.value &&
    a?.badge?.tone === b?.badge?.tone &&
    sameLines(a?.lines, b?.lines)
  );
}

function sameLines(a: NavStatus["lines"] = [], b: NavStatus["lines"] = []): boolean {
  return (
    a.length === b.length &&
    a.every((l, i) => l.key === b[i]!.key && l.count === b[i]!.count && l.tone === b[i]!.tone)
  );
}
