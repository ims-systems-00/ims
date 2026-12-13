import { CheckCircle2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  useActionCentreQuery,
  useLiveActivityQuery,
} from "@/modules/live-compliance/hooks/use-live-compliance";
import { ActionCentreList } from "@/modules/live-compliance/components/action-centre-list";
import type { ActionBucket } from "@/modules/live-compliance/types";
import { useAliceDraftsQuery } from "@/modules/live-compliance/hooks/use-alice";
import { useActionCentreStore } from "@/modules/live-compliance/lib/action-centre";
import { useAliceSheetStore } from "@/modules/live-compliance/lib/alice-store";
import { useRelyableDashboardQuery } from "@/modules/relyable";
import { DashboardPanel } from "./dashboard-panel";

const BRIEF_LIMIT = 5;

function greeting(hour = new Date().getHours()): string {
  if (hour < 12) return "Good morning";
  return hour < 18 ? "Good afternoon" : "Good evening";
}

/** Always-on version of the sign-in summary, fed by the Action centre. */
export function BriefCard() {
  const query = useActionCentreQuery("mine");
  const openAll = useActionCentreStore((s) => s.setOpen);
  const data = query.data;
  const urgent = data ? data.counts.now + data.counts.week : 0;
  // One scope for the header, the list and "See all" (L8): the list shows
  // what the header counts (overdue + this week), or what is coming up when
  // nothing is urgent; "See all" opens every item and says how many.
  const buckets: ActionBucket[] = urgent ? ["now", "week"] : ["later"];
  const shown = data ? Math.min(BRIEF_LIMIT, urgent || data.counts.later) : 0;

  return (
    <section
      className="ld-card col-span-12 p-5 sm:p-6 xl:col-span-8"
      aria-label="ALICE brief"
      aria-busy={query.isLoading}
    >
      <p className="ld-eyebrow">ALICE brief</p>
      <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground">
        {greeting()}.{" "}
        {data
          ? urgent
            ? `${urgent} ${urgent === 1 ? "thing needs" : "things need"} you.`
            : "Nothing urgent today."
          : null}
      </h2>
      {data ? (
        <>
          <p className="mb-4 mt-1 text-[0.8125rem] text-muted-foreground">
            {data.counts.now} overdue, {data.counts.week} due this week,{" "}
            {data.counts.later} coming up.
          </p>
          <ActionCentreList items={data.items} buckets={buckets} limit={BRIEF_LIMIT} />
          {data.counts.total > shown ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4 rounded-full px-4"
              onClick={() => openAll(true)}
            >
              See all {data.counts.total}
            </Button>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {query.isError ? "Unable to load your actions." : "Loading your actions…"}
        </p>
      )}
    </section>
  );
}

/** ALICE drafts that wait for a person to approve or discard them. */
export function NeedsHumanCard() {
  const query = useAliceDraftsQuery("pending");
  const open = useAliceSheetStore((s) => s.open);
  const drafts = query.data ?? [];

  return (
    <section
      className="ld-card ld-human col-span-12 flex flex-col p-5 sm:p-6 xl:col-span-4"
      aria-label="Needs a human"
    >
      <p className="ld-eyebrow !text-[var(--ld-warn)]">
        Needs a human{query.data ? ` · ${drafts.length}` : ""}
      </p>
      {query.isSuccess && drafts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center">
          <CheckCircle2 className="size-9 text-[var(--ld-good)]" aria-hidden />
          <p className="text-sm font-semibold text-foreground">Nothing waiting for you</p>
          <p className="text-[0.8125rem] text-muted-foreground">
            ALICE will ask when a decision needs a person.
          </p>
        </div>
      ) : query.isSuccess ? (
        <ul className="ld-rows mt-2 max-h-96 overflow-y-auto">
          {drafts.map((draft) => (
            <li key={draft.id} className="py-3.5">
              <h3 className="text-[0.9375rem] font-semibold text-foreground">
                {draft.applyLabel ?? draft.title}
              </h3>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                {draft.title} · drafted{" "}
                {new Date(draft.createdAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                })}
              </p>
              <Button
                type="button"
                size="sm"
                className="mt-2.5 rounded-full bg-[#f0be62] px-4 text-[#2a1a00] hover:bg-[#e8b04a]"
                onClick={() => open({ kind: "draft", draft })}
              >
                Review draft
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {query.isError ? "Unable to load drafts." : "Loading…"}
        </p>
      )}
    </section>
  );
}

/** Compliance activity as it is recorded; refreshed by the live stream. */
export function EvidenceStreamPanel() {
  const query = useLiveActivityQuery(12);
  return (
    <DashboardPanel
      title="Live evidence stream"
      description="Compliance activity as it is recorded."
      href="/compliance/live"
      hrefLabel="Overview"
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
    >
      {query.data?.length ? (
        <ol className="ld-stream ld-rows" tabIndex={0} aria-label="Recent evidence">
          {query.data.map((event) => {
            const at = new Date(event.at);
            return (
              <li key={event.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2.5 py-2.5">
                <time
                  dateTime={event.at}
                  title={at.toLocaleString("en-GB")}
                  className="pt-0.5 text-[0.75rem] tabular-nums text-muted-foreground"
                >
                  {at.toDateString() === new Date().toDateString()
                    ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
                    : at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                </time>
                <div className="min-w-0 text-[0.8125rem] text-foreground">
                  {event.text}
                  <span className="mt-1 block w-fit rounded-full border border-border px-2 text-[0.6875rem] text-primary">
                    {event.source}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No activity recorded yet.
        </p>
      )}
    </DashboardPanel>
  );
}

const WINDOW_DAYS = 90;

/** Evidence about to lapse. A fuller bar means less time left. */
export function ExpiryForecastPanel() {
  const query = useRelyableDashboardQuery();
  const items = (query.data?.nextRisks ?? [])
    .filter((risk) => risk.what !== "decays" && risk.in <= WINDOW_DAYS)
    .sort((a, b) => a.in - b.in)
    .slice(0, 6);

  return (
    <DashboardPanel
      title="Expiry forecast"
      description={`Evidence that lapses in the next ${WINDOW_DAYS} days. Fuller bars are closer.`}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
    >
      {items.length ? (
        <ul className="space-y-4">
          {items.map((item, index) => {
            const overdue = item.what === "expired" || item.in <= 0;
            const color = overdue || item.in <= 14
              ? "var(--ld-bad)"
              : item.in <= 45
                ? "var(--ld-warn)"
                : "var(--ld-accent)";
            return (
              <li key={`${item.type}-${index}`}>
                <div className="flex items-baseline justify-between gap-3 text-[0.8125rem] font-semibold text-foreground">
                  <span className="min-w-0">{item.label}</span>
                  <span className="shrink-0 tabular-nums">
                    {overdue ? "Expired" : `${item.in} ${item.in === 1 ? "day" : "days"}`}
                  </span>
                </div>
                <div className="ld-track mt-2" aria-hidden>
                  <span
                    style={{
                      width: `${overdue ? 100 : Math.max(4, (1 - item.in / WINDOW_DAYS) * 100)}%`,
                      background: color,
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Nothing expires in the next {WINDOW_DAYS} days.
        </p>
      )}
    </DashboardPanel>
  );
}
