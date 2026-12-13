import { useState } from "react";
import {
  useInventorySettingsQuery,
  useMoveInventoryStageMutation,
  useRecordInventoryCheckMutation,
} from "@/modules/inventory/hooks/use-inventory";
import type { InventoryCheckResultValue } from "@/modules/inventory/types";
import {
  useCreateRecordMutation,
  useCreateSessionMutation,
} from "@/modules/training/hooks/use-training";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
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
import { param, flag, todayValue, day } from "./params";

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
  list,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  list?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="ims-text-label block">
        {label}
      </label>
      <Input id={id} value={value} list={list} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/**
 * Book a refresher (ISO 7.2): course and attendee are known; iMS suggests
 * a weekday that leaves time to record the result before it lapses.
 */
export function TrainingBookFixer({ issue, onDone, onHandoff }: FixerProps) {
  const book = useCreateSessionMutation();
  const person = param(issue, "personName");
  const course = param(issue, "competencyName");
  const expires = param(issue, "expires");
  const suggested = param(issue, "suggestedDate") || todayValue();
  const [date, setDate] = useState(suggested);
  const [trainer, setTrainer] = useState("");
  const [location, setLocation] = useState("");
  const today = todayValue();
  const expired = Boolean(expires) && expires < today;

  return (
    <div className="space-y-4">
      <FixSteps steps={["Pick a date", "Book"]} current={0} />
      <Prefilled
        rows={[
          ["Who", person],
          ["Course", course],
          [expired ? "Expired" : "Expires", expires ? day(expires) : "Expired (no date on file)"],
        ]}
      />
      <DateField
        id="acx-session-date"
        label="Session date"
        value={date}
        min={today}
        onChange={setDate}
        hint={
          expires && !expired
            ? `A weekday a week before ${day(expires)}, so the result is in before it lapses.`
            : "The soonest weekday that leaves time to book a trainer."
        }
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="acx-session-trainer" label="Trainer or provider (optional)" value={trainer} onChange={setTrainer} />
        <TextField id="acx-session-location" label="Location (optional)" value={location} onChange={setLocation} />
      </div>
      <FixFooter
        busy={book.isPending}
        disabled={!date || date < today}
        label="Book refresher"
        onSubmit={() =>
          book.mutate(
            {
              cid: param(issue, "competencyId"),
              date,
              attendees: [param(issue, "personId")],
              trainer: trainer.trim() || undefined,
              location: location.trim() || undefined,
            },
            {
              onSuccess: () =>
                onDone(`${course} refresher booked for ${person} on ${day(date)}. Record the result after the session.`),
              onError: (error) => notify.fromError(error, "Unable to book the session"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Book with more attendees" />}
      />
    </div>
  );
}

type TrainingOutcome = "Pass" | "Pass with observations" | "Fail";

/** Record the result of a booked session, so the new expiry is set. */
export function TrainingResultFixer({ issue, onDone, onHandoff }: FixerProps) {
  const record = useCreateRecordMutation();
  const person = param(issue, "personName");
  const course = param(issue, "competencyName");
  const bookedFor = param(issue, "bookedFor");
  const today = todayValue();
  const [result, setResult] = useState<TrainingOutcome | null>(null);
  const [date, setDate] = useState(bookedFor && bookedFor <= today ? bookedFor : today);
  const [provider, setProvider] = useState("");
  const [ref, setRef] = useState("");

  return (
    <div className="space-y-4">
      <FixSteps steps={["Result", "Save"]} current={result ? 1 : 0} />
      <Prefilled rows={[["Who", person], ["Course", course], ["Booked for", bookedFor ? day(bookedFor) : null]]} />
      <ChoiceCards
        name="Result"
        value={result}
        onChange={setResult}
        options={[
          { value: "Pass", title: "Passed", text: "Competent. iMS sets the new expiry date." },
          { value: "Fail", title: "Did not pass", text: "Still not competent. Book another session." },
        ]}
      />
      <DateField id="acx-result-date" label="Date completed" value={date} max={today} onChange={setDate} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="acx-result-provider" label="Provider (optional)" value={provider} onChange={setProvider} />
        <TextField id="acx-result-ref" label="Certificate number (optional)" value={ref} onChange={setRef} />
      </div>
      <Suggestion>Someone else confirms the evidence afterwards. The result counts straight away.</Suggestion>
      <FixFooter
        busy={record.isPending}
        disabled={!result || !date}
        label="Save result"
        onSubmit={() =>
          record.mutate(
            {
              personId: param(issue, "personId"),
              cid: param(issue, "competencyId"),
              date,
              result: result!,
              provider: provider.trim() || undefined,
              ref: ref.trim() || undefined,
            },
            {
              onSuccess: () =>
                onDone(
                  result === "Fail"
                    ? `${person}'s ${course} result recorded as not passed.`
                    : `${person} is competent in ${course} again.`
                ),
              onError: (error) => notify.fromError(error, "Unable to save the result"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Attach the certificate in Training" />}
      />
    </div>
  );
}

/**
 * Record an equipment check or calibration (ISO 7.1.5 / 8.1). A fail keeps
 * the item listed and the asset should be quarantined next.
 */
export function InventoryCheckFixer({ issue, onDone, onHandoff }: FixerProps) {
  const assetId = param(issue, "assetId");
  const asset = param(issue, "assetName");
  const check = param(issue, "checkName");
  const measuring = flag(issue, "measuring");
  const settings = useInventorySettingsQuery();
  const save = useRecordInventoryCheckMutation(assetId);
  const today = todayValue();
  const [result, setResult] = useState<InventoryCheckResultValue | null>(null);
  const [date, setDate] = useState(today);
  const [by, setBy] = useState("");
  const [ref, setRef] = useState("");
  const people = settings.data?.competentPersons ?? [];

  return (
    <div className="space-y-4">
      <FixSteps steps={["Result", "Save"]} current={result ? 1 : 0} />
      <Prefilled
        rows={[
          ["Equipment", asset],
          ["Check", check],
          ["Was due", param(issue, "nextDue") ? day(param(issue, "nextDue")) : flag(issue, "quarantined") ? "Quarantined" : "Never done"],
        ]}
      />
      <ChoiceCards
        name="Result"
        value={result}
        onChange={setResult}
        options={[
          { value: "Pass", title: "Passed", text: "Safe to use. iMS sets the next due date." },
          { value: "Fail", title: "Failed", text: "Take it out of use. iMS offers to quarantine it." },
        ]}
      />
      <DateField id="acx-check-date" label="Date of the check" value={date} max={today} onChange={setDate} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id="acx-check-by"
          label={measuring ? "Calibrated by (lab)" : "Checked by"}
          value={by}
          onChange={setBy}
          list="acx-competent-people"
          placeholder={people[0] ?? (measuring ? "e.g. UKAS lab name" : "Competent person")}
        />
        <TextField id="acx-check-ref" label="Certificate number (optional)" value={ref} onChange={setRef} />
      </div>
      <datalist id="acx-competent-people">
        {people.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      {measuring ? (
        <Suggestion>Use the calibration certificate's number so an auditor can trace it.</Suggestion>
      ) : null}
      <FixFooter
        busy={save.isPending}
        disabled={!result || !date || !by.trim()}
        label="Record check"
        onSubmit={() =>
          save.mutate(
            { checkName: check, date, result: result!, by: by.trim(), ref: ref.trim() || undefined },
            {
              onSuccess: () =>
                onDone(
                  result === "Fail"
                    ? `${asset} failed its ${check.toLowerCase()}. Take it out of use until it is repaired.`
                    : `${asset}: ${check.toLowerCase()} recorded as passed.`
                ),
              onError: (error) => notify.fromError(error, "Unable to record the check"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Attach the certificate in Inventory" />}
      />
    </div>
  );
}

/** Failed equipment still in service: take it out of use in one step. */
export function InventoryQuarantineFixer({ issue, onDone, onHandoff }: FixerProps) {
  const assetId = param(issue, "assetId");
  const asset = param(issue, "assetName");
  const check = param(issue, "checkName");
  const move = useMoveInventoryStageMutation(assetId);
  const [reason, setReason] = useState(`Failed ${check.toLowerCase()}`);

  return (
    <div className="space-y-4">
      <Prefilled rows={[["Equipment", asset], ["Failed", check], ["Status now", "In service"]]} />
      <p className="text-sm text-foreground">
        Quarantine stops anyone booking or using it and is logged on its record. Repair and re-examine it before it goes
        back into service.
      </p>
      <TextField id="acx-quarantine-reason" label="Reason" value={reason} onChange={setReason} />
      <FixFooter
        busy={move.isPending}
        disabled={reason.trim().length < 3}
        label="Quarantine it now"
        onSubmit={() =>
          move.mutate(
            { stage: "Quarantined", reason: reason.trim() },
            {
              onSuccess: () => onDone(`${asset} is quarantined and out of use.`),
              onError: (error) => notify.fromError(error, "Unable to quarantine it"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Repair it instead" />}
      />
    </div>
  );
}
