import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

/** Progress ring. `value` is 0–100. */
export function ScoreRing({
  value,
  label,
  size = 86,
  color = "var(--ld-accent, var(--primary))",
  children,
  className,
}: {
  value: number;
  label: string;
  size?: number;
  color?: string;
  children?: ReactNode;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn("relative shrink-0", className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 60 60" className="size-full -rotate-90" aria-hidden>
        <circle
          cx="30"
          cy="30"
          r="25.5"
          fill="none"
          stroke="var(--ld-track, var(--surface-muted))"
          strokeWidth="5.5"
        />
        {pct > 0 ? (
          <circle
            className="ld-ring-arc"
            cx="30"
            cy="30"
            r="25.5"
            fill="none"
            stroke={color}
            strokeWidth="5.5"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 - pct}
          />
        ) : null}
      </svg>
      <div
        className="absolute inset-0 grid place-content-center text-center font-bold tracking-tight text-foreground"
        aria-hidden
      >
        {children}
      </div>
    </div>
  );
}

export type Segment = { label: string; value: number; color: string };

/** One whole split into parts, with a legend that carries the numbers. */
export function SegmentBar({
  segments,
  ariaLabel,
}: {
  segments: Segment[];
  ariaLabel: string;
}) {
  const total = segments.reduce((sum, part) => sum + part.value, 0);
  return (
    <div role="group" aria-label={ariaLabel}>
      <div
        className={cn(
          "flex h-2 gap-0.5 overflow-hidden rounded-full",
          total === 0 && "bg-surface-muted"
        )}
        aria-hidden
      >
        {segments
          .filter((part) => part.value > 0)
          .map((part) => (
            <span
              key={part.label}
              title={`${part.label}: ${part.value}`}
              style={{ flexGrow: part.value, flexBasis: 0, background: part.color }}
            />
          ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[0.75rem] text-muted-foreground">
        {segments.map((part) => (
          <li key={part.label} className="inline-flex items-center gap-1.5">
            <span
              className="size-2 rounded-sm"
              style={{ background: part.color }}
              aria-hidden
            />
            {part.label}
            <span className="font-semibold tabular-nums text-foreground">
              {part.value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Six identical beats: sliding by half the width (three beats) loops seamlessly.
const BEATS = Array.from({ length: 6 }, (_, beat) => {
  const x = beat * 100;
  return `${beat ? "L" : "M"}${x} 35 L${x + 40} 35 L${x + 44} 11 L${x + 48} 59 L${x + 52} 35 L${x + 60} 35 Q${x + 65} 23 ${x + 70} 35 L${x + 100} 35`;
}).join(" ");

/** Decorative heartbeat; the state is always written beside it. */
export function EcgLine({ className }: { className?: string }) {
  return (
    <div className={cn("ld-ecg", className)} aria-hidden>
      <svg viewBox="0 0 600 70" preserveAspectRatio="none" height="70">
        <path
          d={BEATS}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
