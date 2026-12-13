import { Link } from "react-router-dom";
import { useAuditsQuery } from "@/modules/audits/hooks/use-audits";
import { formatDate } from "@/shared/lib/format-date";
import { useOpenRisksQuery } from "../hooks/use-open-risks";
import { formatInteger } from "../lib/format";
import { DashboardPanel } from "./dashboard-panel";

const SCALE = [1, 2, 3, 4, 5] as const;
const BANDS = [
  { id: "low", label: "Low (1–10)", color: "#3fb27f" },
  { id: "medium", label: "Medium (11–15)", color: "#f0b03a" },
  { id: "high", label: "High (16–25)", color: "#f0736c" },
] as const;

/** Same cut-offs as the backend's riskScoreBand. */
function bandFor(score: number): "low" | "medium" | "high" {
  return score <= 10 ? "low" : score <= 15 ? "medium" : "high";
}

export function RiskHeatMapPanel() {
  const query = useOpenRisksQuery();
  const risks = query.data?.risks ?? [];
  const counts = new Map<string, number>();
  for (const { currentScore } of risks) {
    const key = `${currentScore.consequence}-${currentScore.likelihood}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return (
    <DashboardPanel
      title="Risk heat map"
      description={
        query.data?.truncated
          ? `${formatInteger(risks.length)} open or escalated risks among the highest scores.`
          : `${formatInteger(risks.length)} open or escalated, by current score.`
      }
      href="/risks"
      hrefLabel="Risks"
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
    >
      <table className="ld-heat">
        <caption className="sr-only">
          Open and escalated risks by consequence (rows) and likelihood (columns)
        </caption>
        <colgroup>
          <col />
          <col span={5} />
        </colgroup>
        <tbody>
          {[...SCALE].reverse().map((consequence) => (
            <tr key={consequence}>
              <th scope="row">
                <span className="sr-only">Consequence </span>
                {consequence}
              </th>
              {SCALE.map((likelihood) => {
                const count = counts.get(`${consequence}-${likelihood}`) ?? 0;
                const score = consequence * likelihood;
                return (
                  <td
                    key={likelihood}
                    data-band={bandFor(score)}
                    data-empty={count ? undefined : ""}
                    title={`Consequence ${consequence} × likelihood ${likelihood} = ${score}: ${count} open`}
                  >
                    {count || <span className="sr-only">0</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="!h-auto" />
            {SCALE.map((likelihood) => (
              <th key={likelihood} scope="col">
                <span className="sr-only">Likelihood </span>
                {likelihood}
              </th>
            ))}
          </tr>
        </tfoot>
      </table>
      <div className="mt-1 flex justify-between px-1 text-[0.75rem] text-muted-foreground">
        <span>Consequence ↑</span>
        <span>Likelihood →</span>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.75rem] text-muted-foreground">
        {BANDS.map((band) => (
          <li key={band.id} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: band.color }} aria-hidden />
            {band.label}
          </li>
        ))}
      </ul>
    </DashboardPanel>
  );
}

/** Scheduled audits, earliest first, so overdue ones lead. */
export function AuditScheduleList() {
  const query = useAuditsQuery({
    status: "Scheduled",
    pageSize: 4,
    sort: "startDate",
    sortDir: "asc",
  });
  if (query.isLoading) {
    return <p className="py-4 text-sm text-muted-foreground">Loading schedule…</p>;
  }
  if (query.isError) {
    return (
      <p className="ims-alert ims-alert-error" role="alert">
        Unable to load the audit schedule.
      </p>
    );
  }
  const audits = query.data?.items ?? [];
  if (!audits.length) {
    return <p className="py-4 text-sm text-muted-foreground">No audits scheduled.</p>;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return (
    <ul className="ld-rows" aria-label="Scheduled audits">
      {audits.map((audit) => {
        const overdue = new Date(audit.startDate) < today;
        return (
          <li key={audit.id}>
            <Link
              to={`/audits/${audit.type.toLowerCase()}`}
              className="block rounded-md py-2.5 hover:text-primary"
            >
              <span
                className={
                  overdue
                    ? "block truncate text-[0.8125rem] font-semibold text-destructive"
                    : "block truncate text-[0.8125rem] font-semibold"
                }
              >
                {audit.title}
              </span>
              <span className="text-[0.75rem] text-muted-foreground">
                {audit.type} · {overdue ? "Overdue since " : ""}
                {formatDate(audit.startDate)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
