import { badgeText, healthTone, useChangedItems, type NavBadge } from "@/modules/nav-summary";
import { cn } from "@/shared/lib/utils";

/** 48px health ring around a collapsed icon. Draws in when mounted. */
export function SidebarHealthRing({ health }: { health: number }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={cn("ims-sb-ring", `is-${healthTone(health)}`)}
      aria-hidden
    >
      <circle className="ims-sb-ring-track" cx="24" cy="24" r="22" />
      <circle
        className="ims-sb-ring-arc"
        cx="24"
        cy="24"
        r="22"
        pathLength={100}
        strokeDasharray={`${health} 100`}
      />
    </svg>
  );
}

export function SidebarBadge({
  id,
  badge,
  collapsed,
}: {
  id: string;
  badge: NavBadge;
  collapsed: boolean;
}) {
  const changed = useChangedItems((s) => s.changed[id]);
  return (
    <span
      key={changed ?? "idle"}
      className={cn(
        "ims-sb-badge",
        badge.tone === "bad" && "is-bad",
        badge.kind === "dot" && "is-dot",
        collapsed && "is-corner",
        changed && "is-popping"
      )}
      data-badge={badge.kind}
      aria-hidden
    >
      {badge.kind === "count" ? badgeText(badge.value) : null}
    </span>
  );
}

/**
 * One sweep across a row whose value just changed: mint when the number went
 * down, red when it went up. A "3 → 2" chip says what moved.
 */
export function SidebarFlash({ id, collapsed }: { id: string; collapsed?: boolean }) {
  const changed = useChangedItems((s) => s.changed[id]);
  const move = useChangedItems((s) => s.moves[id]);
  const direction = move ? (move.to < move.from ? "is-better" : "is-worse") : undefined;
  return (
    <>
      {changed ? (
        <span key={changed} className={cn("ims-sb-flash", direction)} aria-hidden />
      ) : null}
      {move && !collapsed ? (
        <span key={`m${move.mark}`} className={cn("ims-sb-move", direction)} aria-hidden>
          {move.from} → {move.to}
        </span>
      ) : null}
    </>
  );
}
