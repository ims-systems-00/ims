import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/shared/layout";
import { Button } from "@/shared/components/ui/button";
import { SearchInput } from "@/shared/components/search-input";
import { EmptyState } from "@/shared/components/empty-state";
import { IntegrityBanner } from "@/shared/components/integrity-banner";
import { QueryErrorState } from "@/shared/components/query-error-state";
import { PageLoader } from "@/shared/components/ims-loader";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { useLiveStreamStatus } from "@/modules/live-compliance/lib/live-stream";
import {
  useActivityLogQuery,
  useActivitySummaryQuery,
  useActivityVerifyQuery,
  useCanViewActivityLog,
  useExportActivityMutation,
} from "../hooks/use-activity-log";
import { ACTIVITY_MODULES, duplicateSeqs, groupByDay, moduleMeta } from "../lib/format";
import { ActivityLogRow } from "../components/activity-log-row";
import type { ActivityFilter, ActivityRange } from "../types";
import "../components/activity-log.css";

const ENTRY_NOUN = { one: "entry", many: "entries", capitalMany: "Entries" };

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function Tile({ label, value, children }: { label: string; value: number | undefined; children?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-surface px-3.5 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value ?? "—"}</p>
      {children}
    </div>
  );
}

/**
 * Activity Log (N1): every change in the organisation, newest first, in a
 * chain that shows if any entry was altered or removed. Admins only.
 */
export function ActivityLogPage() {
  const access = useCanViewActivityLog();
  const [search, setSearch] = useState("");
  const [module, setModule] = useState("");
  const [actor, setActor] = useState("");
  const [range, setRange] = useState<ActivityRange>("all");
  const q = useDebounced(search, 300);
  const filter: ActivityFilter = useMemo(
    () => ({
      ...(q.trim() ? { q: q.trim() } : {}),
      ...(module ? { module } : {}),
      ...(actor ? { actor } : {}),
      ...(range !== "all" ? { range } : {}),
    }),
    [q, module, actor, range]
  );

  const enabled = access.allowed && !access.isLoading;
  const listQuery = useActivityLogQuery(filter, enabled);
  const summaryQuery = useActivitySummaryQuery(enabled);
  const verifyQuery = useActivityVerifyQuery(enabled);
  const exportMutation = useExportActivityMutation();
  const liveStatus = useLiveStreamStatus();

  const entries = useMemo(() => listQuery.data?.pages.flatMap((p) => p.items) ?? [], [listQuery.data]);
  const duplicates = useMemo(() => duplicateSeqs(entries), [entries]);
  const groups = useMemo(() => groupByDay(entries), [entries]);

  // Rows that arrive after the first load slide in.
  const baseline = useRef<number | null>(null);
  const topSeq = entries[0]?.seq ?? 0;
  if (baseline.current === null && listQuery.isSuccess) baseline.current = topSeq;

  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of entries) if (e.actor?.id && e.source === "web") seen.set(e.actor.id, e.actor.name);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [entries]);

  const summary = summaryQuery.data;
  const busiest = summary
    ? Object.entries(summary.byModule)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
    : [];

  if (access.isLoading) return <PageLoader label="Loading Activity Log…" />;
  if (!access.allowed) {
    return (
      <div className="space-y-5">
        <PageHeader title="Activity Log" />
        <p className="ims-alert ims-alert-error" role="alert">
          Only Super Admins and Auditors can view the Activity Log.
        </p>
      </div>
    );
  }

  async function handleExport() {
    try {
      await exportMutation.mutateAsync(filter);
      notify.success("Activity Log exported");
    } catch (error) {
      notify.fromError(error, "Could not export the Activity Log");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Activity Log"
        description="Every change in your organisation, who made it and when. Entries can't be edited or deleted."
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              <span
                aria-hidden
                className={cn(
                  "size-2 rounded-full",
                  liveStatus === "live" ? "ims-al-live-dot bg-success" : "bg-muted-foreground/50"
                )}
              />
              {liveStatus === "live" ? "Live" : "Updates paused"}
            </span>
            {access.canExport ? (
              <Button type="button" variant="outline" disabled={exportMutation.isPending} onClick={() => void handleExport()}>
                <Download />
                {exportMutation.isPending ? "Exporting…" : "Export CSV"}
              </Button>
            ) : null}
          </>
        }
      />

      {verifyQuery.data ? (
        <IntegrityBanner
          integrity={verifyQuery.data}
          noun={ENTRY_NOUN}
          onRecheck={() => verifyQuery.refetch()}
          rechecking={verifyQuery.isFetching}
        />
      ) : verifyQuery.isError ? (
        <QueryErrorState what="the chain check" error={verifyQuery.error} onRetry={() => verifyQuery.refetch()} compact />
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Last 24 hours">
        <Tile label="Actions in the last 24 h" value={summary?.today}>
          {busiest.length ? (
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full" aria-hidden>
              {busiest.map(([m, n]) => (
                <span key={m} style={{ flexGrow: n, backgroundColor: moduleMeta(m).color }} title={`${moduleMeta(m).label}: ${n}`} />
              ))}
            </div>
          ) : null}
        </Tile>
        <Tile label="People active" value={summary?.people} />
        <Tile label="Records changed" value={summary?.records} />
        <Tile label="Automatic (ALICE, system)" value={summary?.automated} />
      </div>

      <div className="ims-toolbar sticky top-0 z-10 flex-wrap bg-background/95 py-2 backdrop-blur">
        <SearchInput
          placeholder="Search what happened, references, fields"
          aria-label="Search the Activity Log"
          containerClassName="min-w-[16rem] flex-1"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          className="ims-select ims-field-sm w-auto min-w-[10rem]"
          aria-label="Person"
          value={actor}
          onChange={(event) => setActor(event.target.value)}
        >
          <option value="">Everyone</option>
          <option value="automatic">Automatic only</option>
          {people.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          className="ims-select ims-field-sm w-auto"
          aria-label="Time range"
          value={range}
          onChange={(event) => setRange(event.target.value as ActivityRange)}
        >
          <option value="all">All time</option>
          <option value="today">Today</option>
          <option value="week">Last 7 days</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Module">
        {[["", { label: "All modules", color: "transparent" }] as const, ...Object.entries(ACTIVITY_MODULES)].map(
          ([key, meta]) => (
            <button
              key={key || "all"}
              type="button"
              aria-pressed={module === key}
              onClick={() => setModule(key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                module === key ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-foreground"
              )}
            >
              {key ? <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: meta.color }} /> : null}
              {meta.label}
            </button>
          )
        )}
      </div>

      {listQuery.isLoading ? <PageLoader label="Loading entries…" /> : null}
      {listQuery.isError ? (
        <QueryErrorState
          what="the Activity Log"
          error={listQuery.error}
          onRetry={() => listQuery.refetch()}
          retrying={listQuery.isFetching}
        />
      ) : null}
      {listQuery.isSuccess && entries.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck aria-hidden />}
          title={Object.keys(filter).length ? "No entries match these filters" : "Nothing logged yet"}
          description="Every change made in the app is recorded here as it happens."
        />
      ) : null}

      {groups.map((group) => (
        <section key={group.label} aria-label={group.label} className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h2>
          <ul className="overflow-hidden rounded-xl border border-border-subtle bg-card">
            {group.entries.map((entry) => (
              <ActivityLogRow
                key={entry.seq}
                entry={entry}
                duplicate={duplicates.has(entry.seq)}
                fresh={baseline.current !== null && entry.seq > baseline.current}
              />
            ))}
          </ul>
        </section>
      ))}

      {listQuery.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            disabled={listQuery.isFetchingNextPage}
            onClick={() => void listQuery.fetchNextPage()}
          >
            {listQuery.isFetchingNextPage ? "Loading…" : "Show older entries"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
