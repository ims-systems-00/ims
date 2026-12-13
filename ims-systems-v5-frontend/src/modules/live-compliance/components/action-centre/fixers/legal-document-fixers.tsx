import { useState } from "react";
import { Check } from "lucide-react";
import {
  useDocumentRepositoryQuery,
  useReviewDocumentMutation,
} from "@/modules/document-management/hooks/use-document-management";
import { defaultNextReview } from "@/modules/document-management/lib/review-state";
import { useLegalRegisterMutations, useLegalRegisterQuery } from "@/modules/legal-register/hooks/use-legal-register";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import { notify } from "@/shared/lib/toast";
import { AliceInlineDraft } from "./alice-inline";
import {
  ChoiceCards,
  DateField,
  FixFooter,
  FixSteps,
  HandoffLink,
  Prefilled,
  Suggestion,
  type FixerProps,
} from "./kit";
import { param, todayValue, day } from "./params";

const REVIEW_CHECKS = [
  "New or changed laws that apply to your sites and activities",
  "New activities, equipment, substances or sites since the last review",
  "Evidence still in date for each duty (permits, transfer notes, inspections)",
];

/**
 * Legal register review (ISO 14001 / 45001 6.1.3): what to check, an
 * optional ALICE scan for duties you are missing, then sign it off.
 */
export function LegalReviewFixer({ issue, onDone, onHandoff }: FixerProps) {
  const register = useLegalRegisterQuery();
  const { markReviewed } = useLegalRegisterMutations();
  const [checked, setChecked] = useState<boolean[]>(REVIEW_CHECKS.map(() => false));
  const [added, setAdded] = useState<string | null>(null);
  const duties = register.data?.duties ?? [];
  const noEvidence = duties.filter((d) => !d.evidence.length).length;

  function signOff() {
    markReviewed.mutate(undefined, {
      onSuccess: () =>
        onDone(`Legal register reviewed${added ? ` (${added.replace(/\.$/, "")})` : ""}.`),
      onError: (error) => notify.fromError(error, "Unable to mark the register reviewed"),
    });
  }

  return (
    <div className="space-y-4">
      <FixSteps steps={["Check", "Sign off"]} current={checked.every(Boolean) ? 1 : 0} />
      <Prefilled
        rows={[
          ["Duties", String(duties.length || param(issue, "dutyCount"))],
          ["Without evidence", noEvidence ? `${noEvidence}` : "None"],
          ["Last reviewed", register.data?.settings.lastReviewedOn ? day(register.data.settings.lastReviewedOn) : "Never"],
        ]}
      />
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium text-foreground">Before you sign it off, check:</legend>
        {REVIEW_CHECKS.map((text, i) => (
          <label key={text} className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={checked[i]}
              onChange={(e) => setChecked((c) => c.map((v, j) => (j === i ? e.target.checked : v)))}
            />
            <span>{text}</span>
          </label>
        ))}
      </fieldset>
      {added ? (
        <p className="flex items-center gap-1.5 text-xs text-success">
          <Check className="size-3.5" aria-hidden /> {added}
        </p>
      ) : (
        <AliceInlineDraft
          task="legal_register_review"
          refId={null}
          intro="Ask ALICE which duties you might be missing"
          onApproved={(message) => setAdded(message)}
        />
      )}
      <FixFooter
        busy={markReviewed.isPending}
        disabled={!checked.every(Boolean)}
        label="Sign off the review"
        onSubmit={signOff}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the register" />}
      />
    </div>
  );
}

/** Evidence examples, so the user knows what "evidence" means for a duty. */
function evidenceExamples(duty: string): string {
  const d = duty.toLowerCase();
  if (d.includes("waste")) return "waste transfer notes, your carrier's licence, or a consignment note";
  if (d.includes("lifting") || d.includes("loler")) return "the thorough examination report from the competent person";
  if (d.includes("fire")) return "the fire risk assessment and alarm test records";
  if (d.includes("asbestos")) return "the asbestos survey and management plan";
  if (d.includes("coshh") || d.includes("substance")) return "COSHH assessments and safety data sheets";
  if (d.includes("electric")) return "fixed wire (EICR) or PAT test certificates";
  if (d.includes("permit") || d.includes("licence")) return "the permit or licence itself, and its latest compliance report";
  return "a certificate, inspection report, permit or record that shows you meet it";
}

/** Link evidence to a legal duty (ISO 9.1.2 evaluation of compliance). */
export function LegalEvidenceFixer({ issue, onDone, onHandoff }: FixerProps) {
  const dutyId = param(issue, "dutyId");
  const dutyName = param(issue, "dutyName");
  const { addEvidence } = useLegalRegisterMutations();
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");

  return (
    <div className="space-y-4">
      <Prefilled rows={[["Duty", dutyName]]} />
      <Suggestion>Good evidence here is {evidenceExamples(dutyName)}.</Suggestion>
      <div className="space-y-1.5">
        <label htmlFor="acx-evidence-label" className="ims-text-label block">
          What is the evidence?
        </label>
        <Input
          id="acx-evidence-label"
          value={label}
          placeholder="e.g. Waste transfer notes Q4 2026"
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="acx-evidence-url" className="ims-text-label block">
          Link (optional)
        </label>
        <Input
          id="acx-evidence-url"
          type="url"
          value={url}
          placeholder="https://"
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <FixFooter
        busy={addEvidence.isPending}
        disabled={label.trim().length < 3}
        label="Add evidence"
        onSubmit={() =>
          addEvidence.mutate(
            { id: dutyId, label: label.trim(), url: url.trim() || undefined },
            {
              onSuccess: () => onDone(`Evidence added for ${dutyName}.`),
              onError: (error) => notify.fromError(error, "Unable to add the evidence"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Upload a file in the register" />}
      />
    </div>
  );
}

/**
 * Document review (ISO 7.5): still right → set the next review date (from
 * the repository's interval); needs changes → open it for a new version.
 */
export function DocumentReviewFixer({ issue, onDone, onHandoff }: FixerProps) {
  const repositoryId = param(issue, "repositoryId");
  const nodeId = param(issue, "nodeId");
  const name = param(issue, "name");
  const purpose = param(issue, "purpose") || "Document";
  const repo = useDocumentRepositoryQuery(repositoryId);
  const review = useReviewDocumentMutation(repositoryId);
  const [answer, setAnswer] = useState<"valid" | "changes" | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const suggested = defaultNextReview(repo.data?.reviewInterval);
  const nextValue = next ?? suggested;
  const today = todayValue();

  return (
    <div className="space-y-4">
      <FixSteps steps={["Read it through", "Record the review"]} current={answer ? 1 : 0} />
      <Prefilled
        rows={[
          [purpose, name],
          ["Review was due", day(param(issue, "reviewDate"))],
        ]}
      />
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">Is it still accurate and in use as written?</p>
        <ChoiceCards
          name="Is it still accurate?"
          value={answer}
          onChange={setAnswer}
          options={[
            { value: "valid", title: "Yes, no changes", text: "Record the review and set the next date." },
            { value: "changes", title: "It needs changes", text: "Open it to upload a new version for approval." },
          ]}
        />
      </div>
      {answer === "valid" ? (
        <>
          <DateField
            id="acx-doc-next"
            label="Next review"
            value={nextValue}
            min={today}
            onChange={setNext}
            hint={`Set from this repository's ${repo.data?.reviewInterval ?? "yearly"} review interval.`}
          />
          <div className="space-y-1.5">
            <label htmlFor="acx-doc-note" className="ims-text-label block">
              Note for the audit trail (optional)
            </label>
            <Textarea
              id="acx-doc-note"
              rows={2}
              value={note}
              placeholder="e.g. Checked against the 2026 process changes; still current."
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </>
      ) : null}
      <FixFooter
        busy={review.isPending}
        disabled={!answer || (answer === "valid" && (!nextValue || nextValue <= today))}
        label={answer === "changes" ? "Open for a new version" : "Record review"}
        onSubmit={() => {
          if (answer === "changes") {
            onHandoff();
            return;
          }
          review.mutate(
            { nodeId, nextReviewDate: nextValue, note: note.trim() || undefined },
            {
              onSuccess: () => onDone(`"${name}" reviewed. Next review ${day(nextValue)}.`),
              onError: (error) => notify.fromError(error, "Unable to record the review"),
            }
          );
        }}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the document" />}
      />
    </div>
  );
}
