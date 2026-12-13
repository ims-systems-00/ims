import { DashboardPanel } from "@/modules/dashboard/components/dashboard-panel";
import { useCanViewActivityLog, useRecentActivityQuery } from "../hooks/use-activity-log";
import { timeLabel, dayLabel } from "../lib/format";

/** Dashboard card: the last five Activity Log entries (admins only). */
export function RecentActivityCard() {
  const access = useCanViewActivityLog();
  const query = useRecentActivityQuery(5, access.allowed && !access.isLoading);
  if (!access.allowed) return null;
  const items = query.data?.items ?? [];
  return (
    <DashboardPanel
      title="Recent activity"
      href="/activity-log"
      hrefLabel="Activity Log"
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((e) => (
            <li key={e.seq} className="flex gap-3 text-sm">
              <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">
                {dayLabel(e.at) === "Today" ? timeLabel(e.at) : dayLabel(e.at).split(" ").slice(0, 3).join(" ")}
              </span>
              <span className="min-w-0 flex-1">{e.text}</span>
            </li>
          ))}
        </ul>
      )}
    </DashboardPanel>
  );
}
