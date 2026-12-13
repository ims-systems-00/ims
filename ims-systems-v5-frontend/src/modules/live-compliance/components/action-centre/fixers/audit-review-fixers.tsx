import { useMemo, useState } from "react";
import { useAuditQuery, useCreateAuditMutation, useIdentificationMutations } from "@/modules/audits/hooks/use-audits";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { isComplianceAccessType } from "@/modules/functional-units/types";
import {
  useCreateManagementReviewMutation,
  useUpdateManagementReviewMutation,
} from "@/modules/management-reviews/hooks/use-management-reviews";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import { notify } from "@/shared/lib/toast";
import { useSessionSubjectId } from "@/security";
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
import { day, param, todayValue } from "./params";

function Select({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
  placeholder: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="ims-text-label block">
        {label}
      </label>
      <select id={id} className="ims-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const CLOSURE_TEMPLATE = "Corrective action taken: \nEvidence: \nChecked it worked on: ";

/**
 * Close an audit finding (ISO 10.2): what was found, then the corrective
 * action and evidence an auditor will ask for, as the closure note.
 */
export function AuditFindingCloseFixer({ issue, onDone, onHandoff }: FixerProps) {
  const auditId = param(issue, "auditId");
  const findingId = param(issue, "findingId");
  const audit = useAuditQuery(auditId);
  const { close } = useIdentificationMutations(auditId);
  const finding = audit.data?.identifications.find((f) => f.id === findingId);
  const [note, setNote] = useState(CLOSURE_TEMPLATE);
  const filled = note.replace(/Corrective action taken:|Evidence:|Checked it worked on:/g, "").trim().length >= 10;

  return (
    <div className="space-y-4">
      <FixSteps steps={["What was found", "How it was fixed"]} current={1} />
      <Prefilled
        rows={[
          ["Audit", audit.data ? `${audit.data.reference} ${audit.data.title}` : param(issue, "reference")],
          ["Finding", finding?.nonConformity ?? param(issue, "text")],
          ["Root cause", finding?.rootCause || null],
          ["Clause", finding?.clause ?? (param(issue, "findingClause") || null)],
          ["Due", finding?.dueDate ? day(finding.dueDate) : null],
        ]}
      />
      <div className="space-y-1.5">
        <label htmlFor="acx-closure" className="ims-text-label block">
          Closure note
        </label>
        <Textarea id="acx-closure" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        <Suggestion>
          An auditor closes a finding on three things: what you changed, the evidence it is in place, and that you
          checked it worked.
        </Suggestion>
      </div>
      <FixFooter
        busy={close.isPending}
        disabled={!filled}
        label="Close finding"
        onSubmit={() =>
          close.mutate(
            { identificationId: findingId, closureNote: note.trim() },
            {
              onSuccess: () => onDone(`Finding closed on ${param(issue, "reference") || "the audit"}.`),
              onError: (error) => notify.fromError(error, "Unable to close the finding"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Attach evidence files in Audits" />}
      />
    </div>
  );
}

/**
 * Book an internal audit (ISO 9.2): iMS suggests the date and fills in the
 * scope, the auditor (you) and the units when there is only one choice.
 */
export function AuditScheduleFixer({ issue, onDone, onHandoff }: FixerProps) {
  const me = useSessionSubjectId();
  const create = useCreateAuditMutation();
  const users = useUsersQuery({ page: 1, pageSize: 100 });
  const units = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  const standards = issue.standards.map((s) => s.replace("ISO ", "")).join(", ");
  const [date, setDate] = useState(param(issue, "suggestedDate") || todayValue());
  const [title, setTitle] = useState(`Internal audit: ISO ${standards} full system`);
  const [auditorId, setAuditorId] = useState<string | null>(null);
  const [businessUnitId, setBusinessUnitId] = useState<string | null>(null);
  const [complianceBodyId, setComplianceBodyId] = useState<string | null>(null);

  const { businessUnits, bodies } = useMemo(() => {
    const all = units.data?.items ?? [];
    return {
      businessUnits: all.filter((u) => !isComplianceAccessType(u.accessType)).map((u) => ({ id: u.id, label: u.name })),
      bodies: all.filter((u) => isComplianceAccessType(u.accessType)).map((u) => ({ id: u.id, label: u.name })),
    };
  }, [units.data]);
  const people = (users.data?.items ?? []).map((row) => ({ id: row.user.id, label: row.user.name }));
  // Sensible defaults: you audit; a single unit / body is chosen for you.
  const auditor = auditorId ?? (people.some((p) => p.id === me) ? me! : "");
  const unit = businessUnitId ?? (businessUnits.length === 1 ? businessUnits[0]!.id : "");
  const body = complianceBodyId ?? (bodies.length === 1 ? bodies[0]!.id : "");
  const last = param(issue, "lastCompletedOn");
  const today = todayValue();

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Last internal audit", last ? day(last) : "None on record"],
          ["Scope", `All clauses of ISO ${standards}`],
        ]}
      />
      <div className="space-y-1.5">
        <label htmlFor="acx-audit-title" className="ims-text-label block">
          Title
        </label>
        <Input id="acx-audit-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <DateField
        id="acx-audit-date"
        label="Audit date"
        value={date}
        min={today}
        onChange={setDate}
        hint={last ? "Within 12 months of the last audit, with time to close any findings." : "Leaves time to close findings before a certification visit."}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Select id="acx-audit-auditor" label="Auditor" value={auditor} onChange={setAuditorId} options={people} placeholder="Choose" />
        <Select id="acx-audit-unit" label="Business unit" value={unit} onChange={setBusinessUnitId} options={businessUnits} placeholder="Choose" />
        <Select id="acx-audit-body" label="Compliance body" value={body} onChange={setComplianceBodyId} options={bodies} placeholder="Choose" />
      </div>
      <Suggestion>Audit someone else's work where you can: auditors should not audit their own area.</Suggestion>
      <FixFooter
        busy={create.isPending}
        disabled={!title.trim() || !date || date < today || !auditor || !unit || !body}
        label="Book the audit"
        onSubmit={() =>
          create.mutate(
            {
              title: title.trim(),
              focusArea: `All clauses of ISO ${standards}`,
              auditorId: auditor,
              businessUnitId: unit,
              complianceBodyId: body,
              startDate: date,
              interval: "Yearly",
              type: "Internal",
            },
            {
              onSuccess: () => onDone(`Internal audit booked for ${day(date)}.`),
              onError: (error) => notify.fromError(error, "Unable to book the audit"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Plan it in Audits" />}
      />
    </div>
  );
}

/** Schedule a management review (ISO 9.3) on a suggested date. */
export function ReviewScheduleFixer({ issue, onDone, onHandoff }: FixerProps) {
  const create = useCreateManagementReviewMutation();
  const today = todayValue();
  const [date, setDate] = useState(param(issue, "suggestedDate") || today);
  const [title, setTitle] = useState(`Management review ${new Date().getFullYear()}`);
  const last = param(issue, "lastHeld");

  return (
    <div className="space-y-4">
      <Prefilled rows={[["Last review held", last ? day(last) : "None on record"]]} />
      <div className="space-y-1.5">
        <label htmlFor="acx-review-title" className="ims-text-label block">
          Title
        </label>
        <Input id="acx-review-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <DateField
        id="acx-review-date"
        label="Date"
        value={date}
        min={today}
        onChange={setDate}
        hint="Two weeks before it falls due, so the inputs can be gathered."
      />
      <Suggestion>Nearer the date, ALICE can build the input pack (audits, incidents, objectives, risks) for you.</Suggestion>
      <FixFooter
        busy={create.isPending}
        disabled={!title.trim() || !date || date < today}
        label="Schedule review"
        onSubmit={() =>
          create.mutate(
            { title: title.trim(), date, interval: "Yearly" },
            {
              onSuccess: () => onDone(`Management review scheduled for ${day(date)}.`),
              onError: (error) => notify.fromError(error, "Unable to schedule the review"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Add attendees and agenda" />}
      />
    </div>
  );
}

/** An overdue scheduled review: move it to a new date, or record it as held. */
export function ReviewRescheduleFixer({ issue, onDone, onHandoff }: FixerProps) {
  const reviewId = param(issue, "reviewId");
  const update = useUpdateManagementReviewMutation(reviewId);
  const today = todayValue();
  const [answer, setAnswer] = useState<"move" | "held" | null>(null);
  const [date, setDate] = useState(param(issue, "suggestedDate") || today);

  return (
    <div className="space-y-4">
      <Prefilled rows={[["Review", param(issue, "title")], ["Was due", day(param(issue, "date"))]]} />
      <ChoiceCards
        name="What happened?"
        value={answer}
        onChange={setAnswer}
        options={[
          { value: "move", title: "It didn't happen", text: "Set a new date." },
          { value: "held", title: "It was held", text: "Record the minutes and complete it in Management reviews." },
        ]}
      />
      {answer === "move" ? (
        <DateField id="acx-review-new-date" label="New date" value={date} min={today} onChange={setDate} />
      ) : null}
      <FixFooter
        busy={update.isPending}
        disabled={!answer || (answer === "move" && (!date || date < today))}
        label={answer === "held" ? "Record it as held" : "Move the review"}
        onSubmit={() => {
          if (answer === "held") {
            onHandoff();
            return;
          }
          update.mutate(
            { date },
            {
              onSuccess: () => onDone(`Management review moved to ${day(date)}.`),
              onError: (error) => notify.fromError(error, "Unable to move the review"),
            }
          );
        }}
        secondary={<HandoffLink onHandoff={onHandoff} />}
      />
    </div>
  );
}
