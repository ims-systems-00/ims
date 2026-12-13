import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Settings2, Sparkles } from "lucide-react";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { EmptyState } from "@/shared/components/empty-state";
import { PageLoader } from "@/shared/components/ims-loader";
import { Button } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/layout";
import { loadPublicEnv } from "@/shared/lib/env";
import { notify } from "@/shared/lib/toast";
import { GrowthProfileSheet } from "../components/growth-profile-sheet";
import { QuestionnairesPanel } from "../components/questionnaires-panel";
import { OpportunityCard } from "../components/opportunity-card";
import { getGrowthSettings } from "../api/growth";
import {
  useGrowthOverviewQuery,
  usePassOpportunity,
  useRestoreOpportunity,
  useStartBid,
  useUpdateGrowthSettings,
} from "../hooks/use-growth";
import { formatValue, plural } from "../lib/format";
import type { GrowthOverview, GrowthSuggestion } from "../types";

const VIEWS = [
  ["open", "For you"],
  ["bidding", "Bids started"],
  ["passed", "Not for us"],
] as const;
type View = (typeof VIEWS)[number][0];

const PAGE = 20;

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Says only what was really checked. */
function FeedLine({ data }: { data: GrowthOverview }) {
  if (!data.feedEnabled) {
    return (
      <p className="text-sm text-amber-700 dark:text-amber-400">
        The tender feed is switched off on this server, so no new notices are
        arriving.
      </p>
    );
  }
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
      {data.feeds.map((f) => (
        <li
          key={f.source}
          className={f.stale ? "text-amber-700 dark:text-amber-400" : undefined}
        >
          {f.source}:{" "}
          {f.lastSuccessAt
            ? `last checked ${when(f.lastSuccessAt)}`
            : f.readUpTo
              ? `first import running, read up to ${new Date(f.readUpTo).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
              : "not checked yet"}
          {f.failing
            ? f.lastSuccessAt || !f.readUpTo
              ? " (last attempt failed)"
              : " (paused by the source, resumes shortly)"
            : f.stale && f.lastSuccessAt
              ? " (out of date)"
              : ""}
        </li>
      ))}
    </ul>
  );
}

function Kpi({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-card p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">
        {value}
      </div>
      <div className="mt-1 text-xs text-muted-foreground">{note}</div>
    </div>
  );
}

const TABS = [
  ["opportunities", "Opportunities"],
  ["questionnaires", "Questionnaires"],
] as const;

/**
 * ALICE Growth opportunities. With `only`, renders one section without the
 * tab strip (Growth › Opportunities in the sidebar).
 */
export function GrowthPage({ only }: { only?: "opportunities" } = {}) {
  const [params, setParams] = useSearchParams();
  const tab = only
    ? only
    : TABS.some(([id]) => id === params.get("tab"))
      ? params.get("tab")
      : "opportunities";
  const caps = useSecurityCapabilitiesQuery();
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  const can = (p: string) =>
    permissionAllowed(p, caps.data?.permissions, provider);
  const canRead = can("growth:read");
  const canEdit = can("growth:update");
  const canReadTender = can("tender:read");
  const canEditTender = can("tender:create");

  const query = useGrowthOverviewQuery(canRead);
  const pass = usePassOpportunity();
  const restore = useRestoreOpportunity();
  const start = useStartBid();
  const saveProfile = useUpdateGrowthSettings();
  const [view, setView] = useState<View>("open");
  const [limit, setLimit] = useState(PAGE);
  const [profileOpen, setProfileOpen] = useState(false);

  const run = async (work: Promise<unknown>, done: string, failed: string) => {
    try {
      await work;
      notify.success(done);
    } catch (error) {
      notify.fromError(error, failed);
    }
  };

  async function accept(s: GrowthSuggestion) {
    const { settings } = await getGrowthSettings();
    const {
      enabled,
      cpv,
      keywords,
      regions,
      minValue,
      maxValue,
      minDays,
      excludeKeywords,
      competences,
    } = settings;
    await saveProfile.mutateAsync({
      enabled,
      cpv,
      keywords,
      regions,
      minValue,
      maxValue,
      minDays,
      excludeKeywords,
      competences,
      ...s.patch,
    });
  }

  if (!canRead && caps.isLoading) return <PageLoader label="Loading Growth…" />;
  if (!canRead) {
    return (
      <p className="text-sm text-muted-foreground">
        You do not have permission to view Growth.
      </p>
    );
  }
  if (query.isLoading) return <PageLoader label="Loading Growth…" />;
  if (!query.data) {
    return (
      <EmptyState
        title="Growth could not be loaded"
        description="Check your connection and try again."
        action={
          <Button type="button" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        }
      />
    );
  }

  const data = query.data;
  const { canManage } = data;
  const { kpis } = data;
  const by = (v: View) => data.opportunities.filter((o) => o.status === v);
  const items = by(view);
  const open = by("open");
  const best = open.find((o) => o.fit.score !== null && o.fit.score >= 70);
  const profileButton = canManage ? (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => setProfileOpen(true)}
    >
      <Settings2 className="size-3.5" />
      {data.enabled ? "Profile" : "Set up"}
    </Button>
  ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={only ? "Opportunities" : "ALICE Growth"}
        description={
          only
            ? "Public tenders matched to your Trust Centre documents and profile."
            : "Turns your compliance into won work."
        }
        actions={profileButton}
      />

      {data.enabled &&
      data.feedEnabled &&
      data.feeds.some((f) => f.lastSuccessAt) ? (
        <div className="flex gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            {plural(data.scannedLastDay, "new public notice")} in the last 24
            hours. <b>{plural(open.length, "open tender")}</b>{" "}
            {open.length === 1 ? "matches" : "match"} your profile
            {best ? (
              <>
                , including <b>{best.buyer}</b> at {best.fit.score}% fit
              </>
            ) : null}
            .
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi
          label="Open pipeline"
          value={formatValue(kpis.pipeline)}
          note={
            kpis.withoutValue
              ? `${plural(kpis.withoutValue, "bid")} without a value not counted`
              : "bids without an outcome"
          }
        />
        <Kpi
          label="Bids in progress"
          value={String(kpis.inProgress)}
          note="not yet submitted"
        />
        <Kpi
          label="Win rate, 12 months"
          value={kpis.winRate === null ? "–" : `${kpis.winRate}%`}
          note={
            kpis.winRate === null
              ? "no decided bids yet"
              : `${kpis.won} of ${plural(kpis.won + kpis.lost, "decided bid")}`
          }
        />
      </div>

      {only ? null : (
      <div
        role="tablist"
        aria-label="Growth sections"
        className="inline-flex gap-1 rounded-lg bg-muted p-1"
      >
        {TABS.filter(([id]) => id !== "questionnaires" || canReadTender).map(
          ([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={
                tab === id
                  ? "rounded-md bg-card px-3 py-1.5 text-sm font-medium shadow-sm"
                  : "px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
              }
              onClick={() => setParams({ tab: id })}
            >
              {label}
            </button>
          )
        )}
      </div>
      )}

      {tab === "questionnaires" && canReadTender ? (
        <QuestionnairesPanel canEdit={canEditTender} />
      ) : (
        <>
          <FeedLine data={data} />

          {canManage
            ? data.suggestions.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-card p-4 text-sm"
                >
                  <span>{s.text}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saveProfile.isPending}
                    onClick={() =>
                      void run(
                        accept(s),
                        "Profile updated",
                        "Unable to update profile"
                      )
                    }
                  >
                    Update profile
                  </Button>
                </div>
              ))
            : null}

          {!data.enabled && !data.opportunities.length ? (
            <EmptyState
              title="Find tenders you can win"
              description={
                canManage
                  ? "Tell ALICE what work you do, where, and how big. Matching public tenders then appear here each morning."
                  : "Ask a Super Admin to set up the Growth profile."
              }
              action={
                canManage ? (
                  <Button type="button" onClick={() => setProfileOpen(true)}>
                    Set up Growth
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Opportunities"
                className="flex flex-wrap gap-1 border-b border-border-subtle"
              >
                {VIEWS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={view === id}
                    className={
                      view === id
                        ? "border-b-2 border-primary px-3.5 py-2.5 text-sm font-medium"
                        : "px-3.5 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
                    }
                    onClick={() => {
                      setView(id);
                      setLimit(PAGE);
                    }}
                  >
                    {label} ({by(id).length})
                  </button>
                ))}
              </div>
              {items.length ? (
                <div className="space-y-3">
                  {items.slice(0, limit).map((o) => (
                    <OpportunityCard
                      key={o.id}
                      o={o}
                      canEdit={canEdit}
                      busy={
                        (start.isPending && start.variables === o.id) ||
                        (pass.isPending && pass.variables?.id === o.id) ||
                        (restore.isPending && restore.variables === o.id)
                      }
                      onStart={() =>
                        void run(
                          start
                            .mutateAsync(o.id)
                            .then(() => setView("bidding")),
                          "Bid created in Tender Autopilot",
                          "Unable to start bid"
                        )
                      }
                      onPass={(reason) =>
                        void run(
                          pass.mutateAsync({ id: o.id, reason }),
                          "Moved to Not for us",
                          "Unable to update"
                        )
                      }
                      onRestore={() =>
                        void run(
                          restore.mutateAsync(o.id),
                          "Restored",
                          "Unable to restore"
                        )
                      }
                    />
                  ))}
                  {items.length > limit ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setLimit(limit + PAGE)}
                    >
                      Show more ({items.length - limit})
                    </Button>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  title={
                    view === "open"
                      ? "No matching tenders right now"
                      : "Nothing here yet"
                  }
                  description={
                    view === "open"
                      ? "New notices are checked each morning. Widen your profile to see more."
                      : undefined
                  }
                />
              )}
            </>
          )}
        </>
      )}

      <p className="text-xs text-muted-foreground">
        Contains public sector information licensed under the{" "}
        <a
          href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          Open Government Licence v3.0
        </a>
        .
      </p>

      <GrowthProfileSheet open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}
