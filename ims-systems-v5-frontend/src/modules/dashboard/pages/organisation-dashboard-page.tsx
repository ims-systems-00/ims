import { Link } from "react-router-dom";
import { RecentActivityCard } from "@/modules/activity-log";
import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { StatusBadge } from "@/shared/components/status-badge";
import { PageHeader } from "@/shared/layout";
import { isApiClientError } from "@/shared/lib/http/errors";
import {
  useAuditStatsQuery,
  useCipStatsQuery,
  useCrmStatsQuery,
  useDigitalMaturityStatsQuery,
  useGlobalStatsQuery,
  useIncidentStatsQuery,
  useInventoryStatsQuery,
  useOrganisationDashboardQuery,
  useRefreshOrganisationDashboard,
  useRiskStatsQuery,
  useSupplierStatsQuery,
} from "../hooks/use-dashboard";
import {
  formatAccurateAs,
  formatCurrency,
  formatHours,
  formatInteger,
} from "../lib/format";
import { DashboardKpiCard } from "../components/dashboard-kpi-card";
import {
  DashboardBarList,
  DashboardCategoryBarChart,
  DashboardPairedColumns,
  DashboardSeriesChart,
} from "../components/dashboard-charts";
import {
  DashboardEmptyState,
  DashboardPanel,
  DashboardUnavailableState,
} from "../components/dashboard-panel";
import { DigitalMaturityPanelContent } from "../components/digital-maturity-panel";
import { DashboardTodoList } from "../components/dashboard-todo-list";
import { RelyableRatingPanel } from "@/modules/relyable";
import { PastBanner, useTimeMachineStore } from "@/modules/time-machine";
import {
  AllClearMilestone,
  useLiveComplianceEnabled,
  liveStreamLabel,
  useLiveStreamStatus,
} from "@/modules/live-compliance";
import { OrgPulseCard } from "../components/org-pulse-card";
import {
  BriefCard,
  EvidenceStreamPanel,
  ExpiryForecastPanel,
  NeedsHumanCard,
} from "../components/live-panels";
import { AuditScheduleList, RiskHeatMapPanel } from "../components/risk-audit-panels";
import { StandardsProgress } from "../components/standards-progress";
import { SegmentBar } from "../components/living-visuals";
import "../components/living-dashboard.css";


/** "just now", "40s ago", "12m ago"; ticks on its own. */
function LivePill({ updatedAt }: { updatedAt: number }) {
  const status = useLiveStreamStatus();
  const connected = status === "live";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((now - updatedAt) / 1000));
  const ago =
    seconds < 5
      ? "just now"
      : seconds < 60
        ? `${seconds}s ago`
        : seconds < 3600
          ? `${Math.floor(seconds / 60)}m ago`
          : `${Math.floor(seconds / 3600)}h ago`;
  return (
    <span className="ld-pill">
      <span className={connected ? "ld-live-dot" : "ld-live-dot is-idle"} aria-hidden />
      {liveStreamLabel(status)}
      {updatedAt ? (
        <span className="text-muted-foreground">
          · figures <b className="font-semibold tabular-nums text-foreground">{ago}</b>
        </span>
      ) : null}
    </span>
  );
}

/**
 * Organisation Live Dashboard Phase 1.
 * Primary: GET /dashboard/organisation
 * Panels: independent GET /stats/* queries
 * Look: living-dashboard.css, scoped to this page.
 */
export function OrganisationDashboardPage() {
  const dashboardQuery = useOrganisationDashboardQuery();
  const globalStatsQuery = useGlobalStatsQuery();
  const maturityQuery = useDigitalMaturityStatsQuery();
  const auditStatsQuery = useAuditStatsQuery();
  const riskStatsQuery = useRiskStatsQuery(12);
  const incidentStatsQuery = useIncidentStatsQuery();
  const inventoryStatsQuery = useInventoryStatsQuery();
  const supplierStatsQuery = useSupplierStatsQuery();
  const cipStatsQuery = useCipStatsQuery();
  const crmStatsQuery = useCrmStatsQuery();
  const refresh = useRefreshOrganisationDashboard();
  const pastDay = useTimeMachineStore((s) => s.day);
  const futureDay = useTimeMachineStore((s) => s.future);
  const otherDay = pastDay ?? futureDay;
  // Unit tests render this page without the live compliance API.
  const inApp = import.meta.env.MODE !== "test";
  const liveEnabled = useLiveComplianceEnabled() && inApp;
  // The brief is today's, so a past date's rating comes before it.
  const brief = liveEnabled ? (
    <div className="grid grid-cols-12 gap-4">
      <BriefCard />
      <NeedsHumanCard />
    </div>
  ) : null;

  const accurateAs =
    dashboardQuery.data?.accurateAs ?? globalStatsQuery.data?.accurateAs;
  const organisationalState =
    globalStatsQuery.data?.organizationalState ??
    dashboardQuery.data?.headline.organisationalState;
  const confidence =
    globalStatsQuery.data?.organizationalConfidence ??
    dashboardQuery.data?.headline.organisationalConfidence;
  const criticalArea = globalStatsQuery.data?.criticalArea;
  const isRefreshing =
    dashboardQuery.isFetching ||
    globalStatsQuery.isFetching ||
    maturityQuery.isFetching ||
    auditStatsQuery.isFetching ||
    riskStatsQuery.isFetching ||
    incidentStatsQuery.isFetching ||
    inventoryStatsQuery.isFetching ||
    supplierStatsQuery.isFetching ||
    cipStatsQuery.isFetching ||
    crmStatsQuery.isFetching;

  return (
    <div className="live-dash space-y-4">
      <PageHeader
        className="border-0 pb-1 [&_h1]:text-[1.875rem] [&_h1]:font-bold [&_h1]:leading-tight [&_h1]:tracking-tight"
        title="Organisation Live Dashboard"
        description="Operational command view for the current organisation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {inApp ? (
              <LivePill updatedAt={dashboardQuery.dataUpdatedAt} />
            ) : null}
            {accurateAs ? (
              <span className="ld-pill text-muted-foreground">
                <Activity className="size-3.5" aria-hidden />
                Accurate as {formatAccurateAs(accurateAs)}
              </span>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="h-[2.2rem] rounded-full px-4"
              disabled={isRefreshing}
              onClick={() => {
                void refresh();
              }}
            >
              <RefreshCw
                className={isRefreshing ? "animate-spin" : undefined}
                aria-hidden
              />
              Refresh
            </Button>
          </div>
        }
      />

      <PastBanner />

      {otherDay ? null : brief}

      {dashboardQuery.isError ? (
        <p className="ims-alert ims-alert-error" role="alert">
          {isApiClientError(dashboardQuery.error)
            ? dashboardQuery.error.message
            : "Unable to load the organisation dashboard summary."}
        </p>
      ) : null}

      {dashboardQuery.isLoading ? (
        <div
          className="grid grid-cols-12 gap-4"
          aria-busy="true"
          aria-label="Loading summary cards"
        >
          <div className="col-span-12 h-44 animate-pulse rounded-xl border border-border bg-surface-muted lg:col-span-5" />
          <div className="col-span-12 h-44 animate-pulse rounded-xl border border-border bg-surface-muted lg:col-span-7" />
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="col-span-6 h-[5.5rem] animate-pulse rounded-xl border border-border bg-surface-muted sm:col-span-4 lg:col-span-2"
            />
          ))}
        </div>
      ) : null}

      {dashboardQuery.isSuccess ? (
        <>
          <div className="grid grid-cols-12 gap-4">
            <RelyableRatingPanel asOf={pastDay} forecastFor={futureDay} />
            {otherDay ? (
              <p className="col-span-12 flex items-center gap-4 text-[0.75rem] font-medium text-muted-foreground after:h-px after:flex-1 after:bg-border">
                Live figures, as of today
              </p>
            ) : null}
            <AllClearMilestone />
            {otherDay && brief ? <div className="col-span-12">{brief}</div> : null}

            <OrgPulseCard
              dashboard={dashboardQuery.data}
              state={organisationalState}
              confidence={confidence}
              criticalArea={criticalArea}
              isCriticalLoading={
                globalStatsQuery.isLoading && !globalStatsQuery.isSuccess
              }
            />

            <div
              className="col-span-12 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:col-span-6"
              role="group"
              aria-label="Organisation summary"
            >
              <DashboardKpiCard
                label="Open tasks"
                value={formatInteger(dashboardQuery.data.counts.openTasks)}
                hint="Action queue"
                href="/tasks"
              />
              <DashboardKpiCard
                label="Risks"
                value={formatInteger(
                  dashboardQuery.data.modules.risks?.total ?? 0
                )}
                hint={
                  dashboardQuery.data.unavailable.includes("risks")
                    ? "Unavailable"
                    : `${formatInteger(dashboardQuery.data.modules.risks?.open ?? 0)} open`
                }
                href="/risks"
              />
              <DashboardKpiCard
                label="Staff"
                value={formatInteger(dashboardQuery.data.counts.staff)}
                hint={`${formatInteger(dashboardQuery.data.counts.remoteStaff)} remote`}
                href="/users"
              />
              <DashboardKpiCard
                label="Business units"
                value={formatInteger(dashboardQuery.data.counts.businessUnits)}
                href="/functional-units"
              />
              <DashboardKpiCard
                label="Compliance bodies"
                value={formatInteger(
                  dashboardQuery.data.counts.complianceBodies
                )}
                href="/functional-units"
              />
              <DashboardKpiCard
                label="Premises"
                value={formatInteger(dashboardQuery.data.counts.premises)}
                href="/business-premises"
              />
            </div>
          </div>

          {(criticalArea || !globalStatsQuery.isSuccess) && (
            <p className="sr-only">
              {criticalArea
                ? `Critical area: ${criticalArea}`
                : "Critical area: loading…"}
            </p>
          )}

          {dashboardQuery.data.unavailable.length > 0 ? (
            <p className="text-[0.75rem] text-muted-foreground">
              Some module summaries were unavailable during aggregation:{" "}
              {dashboardQuery.data.unavailable.join(", ")}.
            </p>
          ) : null}
        </>
      ) : null}

      <StandardsProgress liveEnabled={liveEnabled} />

      {inApp ? <RecentActivityCard /> : null}

      {/* Risks, incidents, audits */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 xl:col-span-4">
          {inApp ? <RiskHeatMapPanel /> : null}
        </div>

        <div className="col-span-12 md:col-span-6 xl:col-span-4">
          <DashboardPanel
            title="Incidents by business function"
            href="/incidents"
            hrefLabel="Incidents"
            isLoading={incidentStatsQuery.isLoading}
            isError={incidentStatsQuery.isError}
            error={incidentStatsQuery.error}
          >
            {incidentStatsQuery.data ? (
              incidentStatsQuery.data.byBusinessFunction.length === 0 ? (
                <DashboardEmptyState
                  title="No incident data"
                  description="No business unit incident data available."
                />
              ) : (
                <DashboardPairedColumns
                  ariaLabel="Incidents raised and resolved by business unit"
                  firstLabel="Raised"
                  secondLabel="Resolved"
                  items={incidentStatsQuery.data.byBusinessFunction.map(
                    (row) => ({
                      label: row.name,
                      first: row.total,
                      second: row.resolved,
                    })
                  )}
                />
              )
            ) : null}
          </DashboardPanel>
        </div>

        <div className="col-span-12 md:col-span-6 xl:col-span-4">
          <DashboardPanel
            title="Audits"
            description={
              auditStatsQuery.data
                ? `${formatInteger(auditStatsQuery.data.total)} in total, earliest first.`
                : undefined
            }
            href="/audits/internal"
            hrefLabel="Audits"
            isLoading={auditStatsQuery.isLoading}
            isError={auditStatsQuery.isError}
            error={auditStatsQuery.error}
          >
            {auditStatsQuery.data ? (
              <div className="space-y-3">
                <SegmentBar
                  ariaLabel="Audit schedule mix"
                  segments={[
                    {
                      label: "Completed",
                      value: auditStatsQuery.data.completed,
                      color: "var(--ld-c2)",
                    },
                    {
                      label: "Scheduled",
                      value: auditStatsQuery.data.scheduled,
                      color: "var(--ld-c1)",
                    },
                  ]}
                />
                {inApp ? <AuditScheduleList /> : null}
                <div className="border-t border-border-subtle pt-3">
                  <p className="mb-2 text-[0.75rem] font-medium text-muted-foreground">
                    Non-conformities by unit
                  </p>
                  <DashboardBarList
                    ariaLabel="Non-conformities by business unit"
                    emptyTitle="No non-conformity data available."
                    items={auditStatsQuery.data.nonConformitiesByBusinessUnit.map(
                      (row) => ({
                        label: row.name,
                        value: row.count,
                      })
                    )}
                  />
                </div>
              </div>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {/* Todo list — actionable queue */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-8">
          <DashboardPanel
            title="To-Do List"
            description="Incomplete tasks across the organisation. Complete them here or within the full Tasks module."
            href="/tasks"
            hrefLabel="Open Tasks"
          >
            <DashboardTodoList />
          </DashboardPanel>
        </div>
        <div className="col-span-12 lg:col-span-4">
          <DashboardPanel
            title="Incident resolution"
            description="Average resolution time by priority."
            href="/incidents"
            hrefLabel="Incidents"
            isLoading={globalStatsQuery.isLoading}
            isError={globalStatsQuery.isError}
            error={globalStatsQuery.error}
          >
            {globalStatsQuery.data ? (
              <ul
                className="space-y-2"
                aria-label="Resolution times by priority"
              >
                {globalStatsQuery.data.incidentResolutionTimes.map((row) => (
                  <li
                    key={row.priority}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-muted/30 px-3 py-2.5 text-sm"
                  >
                    <span className="font-medium">{row.priority}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatHours(row.averageHours)} ·{" "}
                      {formatInteger(row.count)} resolved
                    </span>
                    {row.alert ? (
                      <StatusBadge tone="warning">Above target</StatusBadge>
                    ) : row.targetHours == null ? (
                      <StatusBadge tone="neutral">No target set</StatusBadge>
                    ) : (
                      <StatusBadge tone="success">Within target</StatusBadge>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {/* Bento — primary analytics (risk) */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-7">
          <DashboardPanel
            title="Risk trends"
            description="Volume by risk type across the last 12 months."
            href="/risks" 
            hrefLabel="Risks"
            isLoading={riskStatsQuery.isLoading}
            isError={riskStatsQuery.isError}
            error={riskStatsQuery.error}
          >
            {riskStatsQuery.data ? (
              <DashboardSeriesChart
                months={riskStatsQuery.data.byType.months}
                series={riskStatsQuery.data.byType.series}
                ariaLabel="Risk counts by type per month"
                height={390}
              />
            ) : null}
          </DashboardPanel>
        </div>

        <div className="col-span-12 lg:col-span-5">
          <DashboardPanel
            title="Risk status"
            description="Open, mitigated, accepted, and escalated over time."
            href="/risks"
            hrefLabel="Risks"
            isLoading={riskStatsQuery.isLoading}
            isError={riskStatsQuery.isError}
            error={riskStatsQuery.error}
          >
            {riskStatsQuery.data ? (
              <div className="space-y-4">
                <DashboardSeriesChart
                  months={riskStatsQuery.data.byStatus.months}
                  series={riskStatsQuery.data.byStatus.series}
                  ariaLabel="Risk counts by status per month"
                  height={168}
                />
                <div className="border-t border-border-subtle pt-3">
                  <p className="mb-2 text-[0.75rem] font-medium text-muted-foreground">
                    Top business functions by risk
                  </p>
                  <DashboardBarList
                    ariaLabel="Top business units by risk count"
                    emptyTitle="No business unit risk data available"
                    items={riskStatsQuery.data.topBusinessFunctions.map(
                      (row) => ({
                        label: row.name,
                        value: row.total,
                      })
                    )}
                  />
                </div>
              </div>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {inApp ? (
        <div className={liveEnabled ? "grid gap-4 lg:grid-cols-2" : "grid"}>
          <ExpiryForecastPanel />
          {liveEnabled ? <EvidenceStreamPanel /> : null}
        </div>
      ) : null}

      {/* Bento — module snapshot strip + CIP / suppliers */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-4">
          <DashboardPanel
            title="Module snapshot"
            description="Headline counts from Dashboard aggregation."
            isLoading={dashboardQuery.isLoading}
            isError={dashboardQuery.isError}
            error={dashboardQuery.error}
            emphasis="compact"
          >
            {dashboardQuery.data ? (
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {(
                  [
                    [
                      "Incidents",
                      dashboardQuery.data.modules.incidents?.total,
                      "/incidents",
                    ],
                    [
                      "Audits",
                      dashboardQuery.data.modules.audits?.total,
                      "/audits/internal",
                    ],
                    ["OFI", dashboardQuery.data.modules.ofi?.total, "/ofi"],
                    [
                      "Inventory",
                      dashboardQuery.data.modules.inventory?.totalCount,
                      "/assets/hardware",
                    ],
                    [
                      "Suppliers",
                      dashboardQuery.data.modules.suppliers
                        ? dashboardQuery.data.modules.suppliers
                            .supplierCompliance.compliant +
                          dashboardQuery.data.modules.suppliers
                            .supplierCompliance.inCompliant
                        : null,
                      "/suppliers",
                    ],
                    [
                      "Reviews",
                      dashboardQuery.data.modules.managementReviews?.total,
                      "/management-reviews",
                    ],
                  ] as const
                ).map(([label, value, href]) => (
                  <li key={label}>
                    <Link
                      to={href}
                      className="flex items-baseline justify-between gap-2 rounded-md border border-border-subtle px-3 py-2.5 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-semibold tabular-nums">
                        {value == null ? "—" : formatInteger(value)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </DashboardPanel>
        </div>

        <div className="col-span-12 md:col-span-6 lg:col-span-4">
          <DashboardPanel
            title="Continual improvement (OFI)"
            href="/ofi"
            hrefLabel="OFI"
            isLoading={cipStatsQuery.isLoading}
            isError={cipStatsQuery.isError}
            error={cipStatsQuery.error}
            emphasis="compact"
          >
            {cipStatsQuery.data ? (
              cipStatsQuery.data.byBusinessUnit.length === 0 ? (
                <DashboardEmptyState title="No OFI business unit data available." />
              ) : (
                <DashboardCategoryBarChart
                  ariaLabel="OFI opportunities by business unit"
                  height={200}
                  items={cipStatsQuery.data.byBusinessUnit.map((row) => ({
                    label: row.name,
                    value: row.opportunities,
                    hint: `${formatInteger(row.improvements)} implemented`,
                  }))}
                />
              )
            ) : null}
          </DashboardPanel>
        </div>

        <div className="col-span-12 md:col-span-6 lg:col-span-4">
          <DashboardPanel
            title="Suppliers"
            href="/suppliers"
            hrefLabel="Suppliers"
            isLoading={supplierStatsQuery.isLoading}
            isError={supplierStatsQuery.isError}
            error={supplierStatsQuery.error}
            emphasis="compact"
          >
            {supplierStatsQuery.data ? (
              <div className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border-subtle bg-surface-muted/60 p-4">
                    <p className="text-[0.75rem] text-muted-foreground">
                      Procurement value
                    </p>
                    <p className="ld-value mt-1 !text-2xl">
                      {formatCurrency(supplierStatsQuery.data.procurementValue)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-muted/60 p-4">
                    <p className="text-[0.75rem] text-muted-foreground">
                      Compliance
                    </p>
                    <p className="ld-value mt-1 !text-2xl">
                      {formatInteger(
                        supplierStatsQuery.data.supplierCompliance.percentage
                      )}
                      %
                    </p>
                    <p className="text-[0.75rem] text-muted-foreground">
                      Risk level:{" "}
                      {supplierStatsQuery.data.supplierCompliance.riskLevel}
                    </p>
                  </div>
                </div>
                <p className="text-muted-foreground">
                  Supplier incidents:{" "}
                  <span className="font-medium text-foreground tabular-nums">
                    {formatInteger(
                      supplierStatsQuery.data.supplierIncidents.totalIncidents
                    )}
                  </span>{" "}
                  (
                  {formatInteger(
                    supplierStatsQuery.data.supplierIncidents.openIncidents
                  )}{" "}
                  open ·{" "}
                  {formatInteger(
                    supplierStatsQuery.data.supplierIncidents.resolvedIncidents
                  )}{" "}
                  resolved)
                </p>
              </div>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {/* Assets, commercial */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 flex flex-col gap-4 lg:col-span-5">
          <DashboardPanel
            title="Inventory"
            href="/assets/hardware"
            hrefLabel="Inventory"
            isLoading={inventoryStatsQuery.isLoading}
            isError={inventoryStatsQuery.isError}
            error={inventoryStatsQuery.error}
            emphasis="compact"
          >
            {inventoryStatsQuery.data ? (
              <DashboardBarList
                ariaLabel="Asset counts by area"
                items={inventoryStatsQuery.data.areas.map((area, index) => ({
                  label: area,
                  value: inventoryStatsQuery.data.amounts[index] ?? 0,
                  hint: formatCurrency(
                    inventoryStatsQuery.data.costs[index] ?? 0
                  ),
                }))}
              />
            ) : null}
          </DashboardPanel>
        </div>

        <div className="col-span-12 lg:col-span-7">
          <DashboardPanel
            title="CRM"
            href="/customers"
            hrefLabel="Customers"
            isLoading={crmStatsQuery.isLoading}
            isError={crmStatsQuery.isError}
            error={crmStatsQuery.error}
          >
            {crmStatsQuery.data ? (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border-subtle bg-surface-muted/60 p-4">
                    <p className="text-[0.75rem] text-muted-foreground">
                      Total contract value
                    </p>
                    <p className="ld-value mt-1 !text-2xl">
                      {formatCurrency(crmStatsQuery.data.totalContractValue)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-surface-muted/60 p-4">
                    <p className="text-[0.75rem] text-muted-foreground">
                      Average
                    </p>
                    <p className="ld-value mt-1 !text-2xl">
                      {formatCurrency(crmStatsQuery.data.averageContractValue)}
                    </p>
                  </div>
                </div>
                <DashboardCategoryBarChart
                  ariaLabel="Contract value by stage"
                  emptyTitle="No customer data available."
                  height={180}
                  valueFormat="currency"
                  items={crmStatsQuery.data.byStage.map((row) => ({
                    label: row.stage,
                    value: row.contractValue,
                    hint: `${formatInteger(row.count)} customers`,
                  }))}
                />
                <div className="border-t border-border-subtle pt-3">
                  <p className="mb-2 text-[0.75rem] font-medium text-muted-foreground">
                    Invoices (last 12 months)
                  </p>
                  {crmStatsQuery.data.invoicesUnavailable ? (
                    <DashboardUnavailableState
                      title="Invoice statistics unavailable"
                      description="The Invoice capability is currently in progress."
                    />
                  ) : (
                    <DashboardSeriesChart
                      ariaLabel="Invoice amounts by month"
                      valueFormat="currency"
                      height={160}
                      months={crmStatsQuery.data.invoicesByMonth.map(
                        (row) => row.label
                      )}
                      series={{
                        Amount: crmStatsQuery.data.invoicesByMonth.map(
                          (row) => row.amount
                        ),
                      }}
                    />
                  )}
                </div>
              </div>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {/* Digital maturity */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12">
          <DashboardPanel
            title="Digital maturity"
            description="Organisation score across seven core modules, with utilisation by internal business unit."
            href="/functional-units"
            hrefLabel="Functional units"
            isLoading={maturityQuery.isLoading}
            isError={maturityQuery.isError}
            error={maturityQuery.error}
          >
            {maturityQuery.data ? (
              <DigitalMaturityPanelContent data={maturityQuery.data} />
            ) : null}
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
