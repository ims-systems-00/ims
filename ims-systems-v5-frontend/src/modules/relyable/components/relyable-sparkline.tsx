import { useState } from "react";
import { useRelyableHistoryQuery } from "../hooks/use-relyable";

const DAY_MS = 86_400_000;
const W = 200;
const H = 44;

function formatPoint(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Rating over the last 30 days, from recorded history only. */
export function RelyableSparkline() {
  const [range] = useState(() => {
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const now = Date.now();
    return { from: day(now - 30 * DAY_MS), to: day(now) };
  });
  const points = useRelyableHistoryQuery(range.from, range.to).data?.points ?? [];
  const [active, setActive] = useState<number | null>(null);
  if (points.length < 2) return null;

  const start = Date.parse(points[0]!.day);
  const span = Date.parse(points[points.length - 1]!.day) - start || 1;
  const scores = points.map((p) => p.score);
  const min = Math.min(...scores);
  const spread = Math.max(...scores) - min;
  // Place by date: history may skip days. A flat series sits mid-height.
  const coords = points.map((p) => ({
    x: ((Date.parse(p.day) - start) / span) * W,
    y: spread ? H - 5 - ((p.score - min) / spread) * (H - 10) : H / 2,
  }));
  const path = coords
    .map(({ x, y }, i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(" ");
  const shown = active ?? points.length - 1;

  return (
    <div className="mt-5 w-full text-left">
      <p className="flex justify-between gap-2 text-[0.75rem] text-muted-foreground">
        <span className="font-semibold">Last 30 days</span>
        <span className="tabular-nums">
          {formatPoint(points[shown]!.day)} ·{" "}
          <b className="font-semibold text-foreground">{Math.round(points[shown]!.score)}</b>
        </span>
      </p>
      <div
        className="relative mt-1.5"
        role="img"
        aria-label={`Rating over the last 30 days: from ${Math.round(scores[0]!)} to ${Math.round(scores[scores.length - 1]!)}`}
        onPointerLeave={() => setActive(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const x = ((event.clientX - box.left) / box.width) * W;
          let nearest = 0;
          coords.forEach((c, i) => {
            if (Math.abs(c.x - x) < Math.abs(coords[nearest]!.x - x)) nearest = i;
          });
          setActive(nearest);
        }}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block h-11 w-full overflow-visible"
          aria-hidden
        >
          <path d={`${path} L${W} ${H} L0 ${H} Z`} fill="var(--ld-accent, var(--primary))" opacity="0.1" />
          <path
            d={path}
            fill="none"
            stroke="var(--ld-accent, var(--primary))"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
          style={{
            left: `${(coords[shown]!.x / W) * 100}%`,
            top: `${(coords[shown]!.y / H) * 100}%`,
            background: "var(--ld-accent, var(--primary))",
          }}
          aria-hidden
        />
      </div>
    </div>
  );
}
