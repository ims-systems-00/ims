import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useIncidentQuery, useStartInvestigationMutation } from "@/modules/incidents/hooks/use-incidents";
import { useMarkRiskReviewedMutation, useRiskQuery } from "@/modules/risks/hooks/use-risks";
import { notify } from "@/shared/lib/toast";
import { AliceInlineDraft } from "./alice-inline";
import {
  ChoiceCards,
  FixFooter,
  FixSteps,
  HandoffLink,
  Prefilled,
  Suggestion,
  type FixerProps,
} from "./kit";
import { param, day } from "./params";

function band(total: number): string {
  if (total <= 10) return "low";
  if (total <= 15) return "medium";
  return "high";
}

function Loading() {
  return (
    <p className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" aria-hidden /> Loading the record…
    </p>
  );
}

/**
 * Risk review (ISO 6.1): show what an auditor would look at, ask whether the
 * controls still hold, then mark it reviewed, or let ALICE redraft it with
 * the incidents since.
 */
export function RiskReviewFixer({ issue, onDone, onHandoff }: FixerProps) {
  const riskId = param(issue, "riskId");
  const risk = useRiskQuery(riskId);
  const review = useMarkRiskReviewedMutation();
  const [answer, setAnswer] = useState<"holds" | "changed" | null>(null);

  if (risk.isLoading) return <Loading />;
  const r = risk.data;
  const months = r?.reviewIntervalMonths ?? 12;

  return (
    <div className="space-y-4">
      <FixSteps steps={["Check the risk", answer === "changed" ? "Redraft with ALICE" : "Confirm"]} current={answer ? 1 : 0} />
      <Prefilled
        rows={[
          ["Risk", r ? `${r.reference} ${r.title}` : param(issue, "reference")],
          [
            "Score now",
            r ? `${r.currentScore.likelihood} × ${r.currentScore.consequence} = ${r.currentScore.total} (${band(r.currentScore.total)})` : null,
          ],
          ["Controls", r?.mitigationText ? <span className="line-clamp-3 font-normal">{r.mitigationText}</span> : "None recorded"],
          ["Last reviewed", r?.lastReviewedOn ? day(r.lastReviewedOn) : "Never"],
        ]}
      />
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">Do the score and controls still hold?</p>
        <ChoiceCards
          name="Do the score and controls still hold?"
          value={answer}
          onChange={setAnswer}
          options={[
            { value: "holds", title: "Yes, still accurate", text: `Mark it reviewed. Next review in ${months} months.` },
            { value: "changed", title: "Something has changed", text: "ALICE redrafts it using recent incidents. You approve." },
          ]}
        />
      </div>
      {answer === "changed" ? (
        <AliceInlineDraft
          task="draft_risk_assessment"
          refId={riskId}
          intro={`Redraft ${r?.reference ?? "this risk"} with ALICE`}
          autoStart
          onApproved={async (message) => {
            // A redraft is a review: record it so the date moves on.
            try {
              await review.mutateAsync(riskId);
            } catch {
              // The update itself was applied; the review date follows next time.
            }
            onDone(message);
          }}
          footerSecondary={<HandoffLink onHandoff={onHandoff} label="Edit it myself" />}
        />
      ) : (
        <FixFooter
          busy={review.isPending}
          disabled={answer !== "holds"}
          label="Mark reviewed"
          onSubmit={() =>
            review.mutate(riskId, {
              onSuccess: (saved) =>
                onDone(
                  `${saved.reference} reviewed.${saved.nextReviewDate ? ` Next review ${day(saved.nextReviewDate)}.` : ""}`
                ),
              onError: (error) => notify.fromError(error, "Unable to mark the risk reviewed"),
            })
          }
          secondary={<HandoffLink onHandoff={onHandoff} />}
        />
      )}
    </div>
  );
}

/**
 * Incident investigation (ISO 10.2): start it, and let ALICE run the 5 whys
 * so the root cause and actions are recorded in the same step.
 */
export function IncidentInvestigateFixer({ issue, onDone, onHandoff }: FixerProps) {
  const incidentId = param(issue, "incidentId");
  const incident = useIncidentQuery(incidentId);
  const start = useStartInvestigationMutation();
  const [mode, setMode] = useState<"alice" | "start" | null>(null);

  if (incident.isLoading) return <Loading />;
  const i = incident.data;

  return (
    <div className="space-y-4">
      <FixSteps steps={["Check the incident", mode === "alice" ? "Root cause with ALICE" : "Start"]} current={mode ? 1 : 0} />
      <Prefilled
        rows={[
          ["Incident", i ? `${i.reference} ${i.title}` : param(issue, "reference")],
          ["Priority", i?.priority ?? param(issue, "priority")],
          ["Happened", i?.occurredOn ? day(i.occurredOn) : null],
          ["Where", i?.area ?? null],
          ["What was logged", i?.description ? <span className="line-clamp-3 font-normal">{i.description}</span> : null],
        ]}
      />
      <ChoiceCards
        name="How do you want to investigate?"
        value={mode}
        onChange={setMode}
        options={[
          { value: "alice", title: "Find the root cause now", text: "ALICE runs a 5 whys from this and similar incidents. You approve." },
          { value: "start", title: "Just start it", text: "Mark it under investigation and add the findings later." },
        ]}
      />
      {mode === "alice" ? (
        <AliceInlineDraft
          task="incident_root_cause"
          refId={incidentId}
          intro="Run a 5 whys with ALICE"
          autoStart
          onApproved={onDone}
          footerSecondary={<HandoffLink onHandoff={onHandoff} label="Investigate in Incidents" />}
        />
      ) : (
        <>
          {mode === "start" ? (
            <Suggestion>Investigations still open after 30 days come back here, so you won't lose track of it.</Suggestion>
          ) : null}
          <FixFooter
            busy={start.isPending}
            disabled={mode !== "start"}
            label="Start investigation"
            onSubmit={() =>
              start.mutate(incidentId, {
                onSuccess: (saved) => onDone(`${saved.reference} is under investigation.`),
                onError: (error) => notify.fromError(error, "Unable to start the investigation"),
              })
            }
            secondary={<HandoffLink onHandoff={onHandoff} />}
          />
        </>
      )}
    </div>
  );
}
