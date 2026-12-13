import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type ProgressRingProps = {
  /** 0–100 */
  value: number;
  size?: number;
  stroke?: number;
  /** CSS colour for the arc, e.g. "var(--success)". */
  color?: string;
  className?: string;
  children?: ReactNode;
  label?: string;
};

/** SVG progress ring whose arc animates when `value` changes. */
export function ProgressRing({
  value,
  size = 64,
  stroke = 6,
  color = "var(--primary)",
  className,
  children,
  label,
}: ProgressRingProps) {
  const pct = Math.max(0, Math.min(100, value));
  const r = 32 - stroke / 2 - 1;
  return (
    <div
      className={cn("relative inline-grid place-items-center", className)}
      style={{ width: size, height: size }}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden>
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth={stroke}
        />
        <circle
          className="cel-ring-arc"
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${pct} 100`}
          transform="rotate(-90 32 32)"
        />
      </svg>
      {children ? (
        <span className="absolute inset-0 grid place-items-center">
          {children}
        </span>
      ) : null}
    </div>
  );
}
