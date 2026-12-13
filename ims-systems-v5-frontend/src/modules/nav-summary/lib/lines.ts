/**
 * The sidebar badge rule, for items built in the browser (Growth). Mirrors the
 * server's nav-summary rules so every badge in the sidebar means the same:
 * sum of bad lines in red; if none, sum of soon lines in amber; else none.
 * The grey line leads with what the badge counts.
 */
import type { NavBadge, NavItemStatus, NavLine, NavLineTone, NavStatus } from "../types";

/** [key, tone, count, singular label, plural label (defaults to singular)] */
export type LineDef = [key: string, tone: NavLineTone, count: number | undefined, one: string, many?: string];

export function statusFromLines(
  defs: LineDef[],
  { calm, health }: { calm?: string; health?: number } = {}
): NavStatus {
  const lines: NavLine[] = defs
    .map(([key, tone, raw, one, many = one]) => {
      const count = Math.max(0, Math.floor(raw ?? 0) || 0);
      return { key, tone, count, label: count === 1 ? one : many };
    })
    .filter((line) => line.count > 0);
  const sum = (tone: NavLineTone) =>
    lines.filter((l) => l.tone === tone).reduce((n, l) => n + l.count, 0);
  const bad = sum("bad");
  const soon = sum("soon");
  const tone = bad > 0 ? "bad" : soon > 0 ? "soon" : null;
  const badge: NavBadge | undefined = tone
    ? { kind: "count", value: tone === "bad" ? bad : soon, tone: tone === "bad" ? "bad" : "warn" }
    : undefined;
  const text = (l: NavLine) => `${l.count} ${l.label}`;
  const sub = tone
    ? [...lines.filter((l) => l.tone === tone), ...lines.filter((l) => l.tone !== tone)]
        .slice(0, 2)
        .map(text)
        .join(" · ")
    : (calm ?? (lines.slice(0, 2).map(text).join(" · ") || undefined));
  const status: NavItemStatus = tone === "bad" ? "action" : tone ? "soon" : "ok";
  return {
    ...(sub !== undefined ? { sub } : {}),
    ...(health !== undefined ? { health } : {}),
    ...(badge ? { badge } : {}),
    status,
    lines,
  };
}
