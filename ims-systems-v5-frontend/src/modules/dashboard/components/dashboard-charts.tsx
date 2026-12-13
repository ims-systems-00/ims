import { useId, useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/shared/lib/utils";
import { formatCurrency, formatInteger } from "../lib/format";
import {
  CHART_AXIS_STROKE,
  CHART_AXIS_TICK,
  CHART_GRID_STROKE,
  seriesColor,
} from "../lib/chart-theme";

/** Axis ticks stay short; tooltips carry the exact value. */
function axisFormatter(valueFormat: "integer" | "currency") {
  const format = new Intl.NumberFormat("en-GB", {
    notation: "compact",
    maximumFractionDigits: 1,
    ...(valueFormat === "currency"
      ? { style: "currency" as const, currency: "GBP" }
      : {}),
  });
  return (value: number) => format.format(value);
}

type BarItem = {
  label: string;
  value: number;
  hint?: string;
};

type DashboardBarListProps = {
  items: BarItem[];
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
  ariaLabel: string;
  /** Currency formatting for values (CRM / inventory). */
  valueFormat?: "integer" | "currency";
  /** Full-scale value. Defaults to the largest item. */
  max?: number;
  unit?: string;
};

type TooltipEntry = {
  name?: string | number;
  value?: number | string;
  color?: string;
};

function ChartTooltipContent({
  active,
  label,
  payload,
  valueFormat = "integer",
}: {
  active?: boolean;
  label?: string | number;
  payload?: TooltipEntry[];
  valueFormat?: "integer" | "currency";
}) {
  if (!active || !payload?.length) return null;

  const formatValue = (value: number | string | undefined) => {
    if (typeof value !== "number") return String(value ?? "—");
    return valueFormat === "currency"
      ? formatCurrency(value)
      : formatInteger(value);
  };

  return (
    <div className="rounded-xl border border-border bg-surface-elevated px-3.5 py-2.5 shadow-lg">
      {label != null ? (
        <p className="mb-1.5 text-[0.6875rem] font-medium text-foreground">
          {label}
        </p>
      ) : null}
      <ul className="space-y-1">
        {payload.map((entry) => (
          <li
            key={String(entry.name)}
            className="flex items-center gap-2 text-[0.6875rem] text-muted-foreground"
          >
            <span
              className="size-1.5 shrink-0 rounded-sm"
              style={{ background: entry.color }}
              aria-hidden
            />
            <span className="truncate">{entry.name}</span>
            <span className="ml-auto tabular-nums font-medium text-foreground">
              {formatValue(entry.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Ranked horizontal bars — compact, readable for top-N lists.
 */
export function DashboardBarList({
  items,
  emptyTitle = "No data",
  emptyDescription,
  className,
  ariaLabel,
  valueFormat = "integer",
  max: fullScale,
  unit = "",
}: DashboardBarListProps) {
  const max = fullScale ?? Math.max(0, ...items.map((item) => item.value));

  if (items.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {emptyTitle}
        {emptyDescription ? (
          <span className="mt-1 block text-xs">{emptyDescription}</span>
        ) : null}
      </p>
    );
  }

  return (
    <ul className={cn("space-y-3", className)} aria-label={ariaLabel}>
      {items.map((item) => {
        const pct =
          max > 0 ? Math.min(100, Math.round((item.value / max) * 100)) : 0;
        const display =
          valueFormat === "currency"
            ? formatCurrency(item.value)
            : formatInteger(item.value);
        return (
          <li key={item.label} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
              <span className="flex min-w-0 items-baseline gap-1.5 font-medium text-foreground">
                <span className="truncate">{item.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {display}
                {unit}
                {item.hint ? ` · ${item.hint}` : ""}
              </span>
            </div>
            <div className="ld-track" role="presentation">
              <span
                style={{ width: `${pct}%`, background: "var(--ld-accent)" }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type SeriesChartProps = {
  months: string[];
  series: Record<string, number[]>;
  ariaLabel: string;
  className?: string;
  height?: number;
  valueFormat?: "integer" | "currency";
};

/**
 * Multi-series monthly trend — Recharts AreaChart, frontend-agnostic data in.
 */
export function DashboardSeriesChart({
  months,
  series,
  ariaLabel,
  className,
  height = 240,
  valueFormat = "integer",
}: SeriesChartProps) {
  const gradientId = useId().replace(/:/g, "");
  const keys = useMemo(() => Object.keys(series), [series]);

  const data = useMemo(
    () =>
      months.map((month, index) => {
        const row: Record<string, string | number> = { month };
        for (const key of keys) {
          row[key] = series[key]?.[index] ?? 0;
        }
        return row;
      }),
    [months, series, keys]
  );

  if (months.length === 0 || keys.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No series data for this period.
      </p>
    );
  }

  return (
    <div
      className={cn("w-full", className)}
      style={{ height }}
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
        >
          <defs>
            {keys.map((key, index) => (
              <linearGradient
                key={key}
                id={`${gradientId}-${index}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor={seriesColor(index)}
                  stopOpacity={0.16}
                />
                <stop
                  offset="100%"
                  stopColor={seriesColor(index)}
                  stopOpacity={0.02}
                />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid
            stroke={CHART_GRID_STROKE}
            vertical={false}
          />
          <XAxis
            dataKey="month"
            tick={CHART_AXIS_TICK}
            axisLine={{ stroke: CHART_AXIS_STROKE }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            tick={CHART_AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={valueFormat === "currency" ? 52 : 36}
            allowDecimals={false}
            tickFormatter={axisFormatter(valueFormat)}
          />
          <Tooltip
            content={<ChartTooltipContent valueFormat={valueFormat} />}
            cursor={{
              stroke: "var(--border)",
              strokeWidth: 1,
              strokeDasharray: "4 4",
            }}
          />
          {keys.length > 1 ? (
          <Legend
            verticalAlign="bottom"
            height={28}
            iconType="circle"
            iconSize={8}
            formatter={(name: string) => (
              <span className="text-muted-foreground">{name}</span>
            )}
            wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
          />
          ) : null}
          {keys.map((key, index) => (
            <Area
              key={key}
              type="monotone"
              dataKey={key}
              name={key}
              stroke={seriesColor(index)}
              strokeWidth={2}
              fill={`url(#${gradientId}-${index})`}
              dot={false}
              activeDot={{ r: 4.5, strokeWidth: 2, stroke: "var(--surface)" }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

type CategoryBarChartProps = {
  items: BarItem[];
  ariaLabel: string;
  className?: string;
  height?: number;
  emptyTitle?: string;
  valueFormat?: "integer" | "currency";
};

/**
 * Category comparison bar chart for distribution panels.
 */
export function DashboardCategoryBarChart({
  items,
  ariaLabel,
  className,
  height = 220,
  emptyTitle = "No data",
  valueFormat = "integer",
}: CategoryBarChartProps) {
  const data = useMemo(
    () =>
      items.map((item) => ({
        name: item.label,
        value: item.value,
      })),
    [items]
  );

  if (items.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        {emptyTitle}
      </p>
    );
  }

  return (
    <div
      className={cn("w-full", className)}
      style={{ height: Math.max(height, data.length * 30 + 30) }}
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 12, left: 4, bottom: 4 }}
        >
          <CartesianGrid
            stroke={CHART_GRID_STROKE}
            horizontal={false}
          />
          <XAxis
            type="number"
            tickFormatter={axisFormatter(valueFormat)}
            tick={CHART_AXIS_TICK}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={96}
            tick={CHART_AXIS_TICK}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)" }}
            content={<ChartTooltipContent valueFormat={valueFormat} />}
          />
          <Bar dataKey="value" name="Value" radius={[0, 4, 4, 0]}
            barSize={14}
            fill="var(--ld-accent)"
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type PairedColumnsProps = {
  items: Array<{ label: string; first: number; second: number }>;
  firstLabel: string;
  secondLabel: string;
  ariaLabel: string;
  height?: number;
};

const MAX_COLUMNS = 6;

/**
 * Two measures side by side per category. Past the column limit, the smallest
 * categories fold into one "Other" column so totals stay complete.
 */
export function DashboardPairedColumns({
  items,
  firstLabel,
  secondLabel,
  ariaLabel,
  height = 250,
}: PairedColumnsProps) {
  const data = useMemo(() => {
    const sorted = [...items].sort((a, b) => b.first - a.first);
    if (sorted.length <= MAX_COLUMNS) return sorted;
    const rest = sorted.slice(MAX_COLUMNS - 1);
    return [
      ...sorted.slice(0, MAX_COLUMNS - 1),
      {
        label: `Other (${rest.length})`,
        first: rest.reduce((sum, row) => sum + row.first, 0),
        second: rest.reduce((sum, row) => sum + row.second, 0),
      },
    ];
  }, [items]);

  return (
    <div
      className="w-full flex-1"
      style={{ minHeight: height, height }}
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          barGap={2}
          margin={{ top: 8, right: 4, left: 0, bottom: 0 }}
        >
          <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            tick={CHART_AXIS_TICK}
            tickFormatter={(label: string) =>
              label.length > 12 ? `${label.slice(0, 11)}…` : label
            }
            interval={0}
            angle={-32}
            textAnchor="end"
            height={62}
            axisLine={{ stroke: CHART_AXIS_STROKE }}
            tickLine={false}
          />
          <YAxis
            tick={CHART_AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={30}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)" }}
            content={<ChartTooltipContent />}
          />
          <Legend
            iconType="circle"
            iconSize={8}
            itemSorter={null}
            formatter={(name: string) => (
              <span className="text-muted-foreground">{name}</span>
            )}
            wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
          />
          <Bar
            dataKey="first"
            name={firstLabel}
            fill="var(--ld-c4)"
            radius={[4, 4, 0, 0]}
            maxBarSize={18}
          />
          <Bar
            dataKey="second"
            name={secondLabel}
            fill="var(--ld-c1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={18}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
