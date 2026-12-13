import type React from "react";
import { useAnimatedValue } from "../hooks/use-animated-value";

type AnimatedNumberProps = {
  value: number;
  format?: (value: number) => string;
  duration?: number;
  animateOnMount?: boolean;
  className?: string;
};

/** A number that counts to its new value when it changes (KPI cards, scores). */
export function AnimatedNumber({
  value,
  format = (v) => String(Math.round(v)),
  duration,
  animateOnMount,
  className,
}: AnimatedNumberProps) {
  const shown = useAnimatedValue(value, { duration, animateOnMount });
  return (
    <span className={className} style={{ fontVariantNumeric: "tabular-nums" }}>
      {format(shown)}
    </span>
  );
}

/**
 * Drop-in for a stat value: numbers count to their new value when data
 * refetches; strings (e.g. "73%", "—") render unchanged.
 */
export function AnimatedValue({ value }: { value: React.ReactNode }) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const decimals = Number.isInteger(value) ? 0 : 1;
    return <AnimatedNumber value={value} format={(v) => v.toFixed(decimals)} />;
  }
  return <>{value}</>;
}
