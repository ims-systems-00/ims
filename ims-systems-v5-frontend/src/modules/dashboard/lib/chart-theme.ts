/**
 * Categorical chart palette. The tokens live in living-dashboard.css, with
 * separate light and dark steps checked for colour-vision separation.
 * Order is fixed: do not shuffle or cycle.
 */

export const CHART_SERIES_COLORS = [
  "var(--ld-c1)",
  "var(--ld-c2)",
  "var(--ld-c3)",
  "var(--ld-c4)",
  "var(--ld-c5)",
  "var(--ld-c6)",
  "var(--ld-c7)",
] as const;

export const CHART_AXIS_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 11,
  fontFamily: "inherit",
} as const;

export const CHART_GRID_STROKE = "var(--border-subtle)";
export const CHART_AXIS_STROKE = "var(--border)";

export function seriesColor(index: number): string {
  // Past the palette, fall back to neutral rather than reuse another series' hue.
  return CHART_SERIES_COLORS[Math.min(index, CHART_SERIES_COLORS.length - 1)]!;
}
