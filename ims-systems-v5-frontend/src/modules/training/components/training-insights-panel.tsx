import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/shared/components/empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { PageLoader } from "@/shared/components/ims-loader";
import { StatusBadge } from "@/shared/components/status-badge";
import { cn } from "@/shared/lib/utils";
import {
  useAssessmentCheckQuery,
  useCompetenciesQuery,
  useCourseInsightsQuery,
  useCourseSummariesQuery,
} from "../hooks/use-training";
import { plural } from "../lib/course-editor";
import type { TrainingAssessmentCheck, TrainingAssessmentGapReason } from "../types";

const WHY: Record<TrainingAssessmentGapReason, string> = {
  "not-done": "Not done",
  expired: "Expired",
  "no-score": "No score on record",
  "below-pass-mark": "Below the pass mark",
};

const CHECK_TONE = {
  pass: "success",
  partial: "warning",
  fail: "destructive",
  "not-applicable": "neutral",
} as const;

const CHECK_LABEL = {
  pass: "Pass",
  partial: "Partial",
  fail: "Gap",
  "not-applicable": "Not applicable",
} as const;

type TrainingInsightsPanelProps = {
  onOpenPerson: (id: string) => void;
};

/**
 * Training Courses: how people do on each scored course (current version),
 * and the ISO 7.2 check "Mandatory assessments passed with a score".
 */
export function TrainingInsightsPanel({ onOpenPerson }: TrainingInsightsPanelProps) {
  const summariesQuery = useCourseSummariesQuery();
  const compsQuery = useCompetenciesQuery();
  const checkQuery = useAssessmentCheckQuery();

  const scored = useMemo(() => {
    const comps = compsQuery.data ?? [];
    return (summariesQuery.data ?? [])
      .filter((s) => s.published && s.published.questions > 0)
      .map((s) => ({ cid: s.cid, name: comps.find((c) => c.id === s.cid)?.name ?? "Course" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [summariesQuery.data, compsQuery.data]);

  const [cid, setCid] = useState<string>("");
  useEffect(() => {
    if (!scored.length) return;
    if (!cid || !scored.some((c) => c.cid === cid)) setCid(scored[0]!.cid);
  }, [scored, cid]);

  if (summariesQuery.isLoading || compsQuery.isLoading) {
    return <PageLoader label="Loading insights…" />;
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Insights</h2>
        <p className="text-sm text-muted-foreground">
          How people do on your scored courses, and whether mandatory training was passed with a score.
        </p>
      </div>

      {scored.length === 0 ? (
        <EmptyState
          title="No scored courses yet"
          description="Publish a course with an assessment from the Courses tab. Results show here once people take it."
        />
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h3 className="ims-text-section">Course results</h3>
            <select
              className="ims-select ims-field h-9 w-auto min-w-[14rem] text-sm"
              aria-label="Course"
              value={cid}
              onChange={(e) => setCid(e.target.value)}
            >
              {scored.map((c) => (
                <option key={c.cid} value={c.cid}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <CourseResults cid={cid} />
        </section>
      )}

      <section className="space-y-4">
        <h3 className="ims-text-section">ISO 7.2 · Mandatory assessments passed with a score</h3>
        {checkQuery.isLoading ? (
          <PageLoader label="Checking…" />
        ) : checkQuery.data ? (
          <AssessmentCheckView check={checkQuery.data} onOpenPerson={onOpenPerson} />
        ) : null}
      </section>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {hint ? <div className="ims-text-meta mt-0.5">{hint}</div> : null}
    </div>
  );
}

function CourseResults({ cid }: { cid: string }) {
  const query = useCourseInsightsQuery(cid || null);
  if (!cid || query.isLoading) return <PageLoader label="Loading results…" />;
  const data = query.data;
  const i = data?.insights;
  if (!data || !i || i.attempts === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border-subtle px-4 py-6 text-center text-sm text-muted-foreground">
        Nobody has taken the current version of this course yet.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card sm:grid-cols-4 sm:divide-x [&>*:nth-child(-n+2)]:border-b [&>*:nth-child(-n+2)]:border-border-subtle sm:[&>*:nth-child(-n+2)]:border-b-0">
        <Stat label="Attempts" value={String(i.attempts)} hint={`Version ${i.version}`} />
        <Stat
          label="First-time pass rate"
          value={i.firstTimePassRate == null ? "—" : `${i.firstTimePassRate}%`}
          hint={plural(i.firstAttempts, "first attempt")}
        />
        <Stat
          label="Average score"
          value={i.avgScore == null ? "—" : `${i.avgScore}%`}
          hint={data.passMark != null ? `Pass mark ${data.passMark}%` : undefined}
        />
        <Stat label="Passed" value={String(i.passed)} hint={`of ${plural(i.attempts, "attempt")}`} />
      </div>

      <div className="space-y-2">
        <h4 className="ims-text-label">Most missed questions</h4>
        {i.mostMissed.length === 0 ? (
          <p className="text-sm text-muted-foreground">No question has been missed yet.</p>
        ) : (
          <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card">
            {i.mostMissed.map((m) => (
              <li key={m.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{m.q}</div>
                  {m.commonWrong ? (
                    <div className="ims-text-meta mt-0.5">
                      Most common wrong answer: <span className="text-foreground">{m.commonWrong}</span>
                    </div>
                  ) : null}
                </div>
                <div className="w-36 shrink-0 text-right">
                  <div className="text-sm font-semibold tabular-nums">{m.missRate}% missed</div>
                  <div className="ims-text-meta">
                    {m.missed} of {m.seen}
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div
                      className={cn("h-full rounded-full", m.missRate >= 50 ? "bg-destructive" : "bg-warning")}
                      style={{ width: `${m.missRate}%` }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AssessmentCheckView({
  check,
  onOpenPerson,
}: {
  check: TrainingAssessmentCheck;
  onOpenPerson: (id: string) => void;
}) {
  if (check.need === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border-subtle px-4 py-6 text-center text-sm text-muted-foreground">
        This check applies once a course that is mandatory for someone has a published assessment.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border-subtle bg-card px-4 py-3">
        <StatusBadge tone={CHECK_TONE[check.status]}>{CHECK_LABEL[check.status]}</StatusBadge>
        <span className="text-sm">
          <span className="font-semibold tabular-nums">
            {check.met} of {check.need}
          </span>{" "}
          mandatory assessments passed with a score
          {check.value != null ? <span className="text-muted-foreground"> ({check.value}%)</span> : null}
        </span>
        <span className="ims-text-meta ml-auto">
          The in-date record must carry a score at or above the pass mark it was taken against.
        </span>
      </div>
      {check.gaps.length ? (
        <div className="overflow-x-auto rounded-xl border border-border-subtle">
          <table className="ims-table w-full">
            <thead>
              <tr>
                <th>Person</th>
                <th>Course</th>
                <th>Why</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {check.gaps.map((g) => (
                <EntityTableRow key={`${g.personId}:${g.cid}`} onOpen={() => onOpenPerson(g.personId)}>
                  <td className="font-medium">{g.person}</td>
                  <td>{g.course}</td>
                  <td>{WHY[g.why]}</td>
                  <td className="tabular-nums">
                    {g.score != null ? (
                      <>
                        {g.score}%<span className="ims-text-meta"> · pass {g.passMark}%</span>
                      </>
                    ) : (
                      <span className="ims-text-meta">—</span>
                    )}
                  </td>
                </EntityTableRow>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Every mandatory assessment is passed with a score.</p>
      )}
    </div>
  );
}
