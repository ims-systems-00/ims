import { useState } from "react";
import { useCreateControlEvidenceMutation } from "@/modules/compliance/hooks/use-compliance";
import { useCreateKpiObjectiveMutation } from "@/modules/kpi-objectives/hooks/use-kpi-objectives";
import { useCompleteTaskMutation, useTaskQuery, useUpdateTaskMutation } from "@/modules/tasks/hooks/use-tasks";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import { notify } from "@/shared/lib/toast";
import { ChoiceCards, DateField, FixFooter, HandoffLink, Prefilled, Suggestion, type FixerProps } from "./kit";
import { day, param, todayValue } from "./params";

const EVIDENCE_TEMPLATE = "How we do it: \nWho is responsible: \nWhere the record is kept: ";

/**
 * An Implemented clause with no evidence (ISO 7.5): a short statement of how
 * it is done and where the records live, which is what an auditor asks first.
 */
export function EvidenceAddFixer({ issue, onDone, onHandoff }: FixerProps) {
  const controlId = param(issue, "controlId");
  const create = useCreateControlEvidenceMutation(controlId);
  const [text, setText] = useState(EVIDENCE_TEMPLATE);
  const clause = `${param(issue, "clause")} ${param(issue, "title")}`.trim();
  const count = Number(param(issue, "count")) || 1;
  const filled = text.replace(/How we do it:|Who is responsible:|Where the record is kept:/g, "").trim().length >= 15;

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Clause", `${param(issue, "standard")} ${clause}`],
          ["Without evidence", count > 1 ? `${count} implemented clauses, starting with this one` : null],
        ]}
      />
      <div className="space-y-1.5">
        <label htmlFor="acx-evidence" className="ims-text-label block">
          Evidence statement
        </label>
        <Textarea id="acx-evidence" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        <Suggestion>
          Name the procedure, the owner and where the records are kept. An auditor follows that trail to a real record.
        </Suggestion>
      </div>
      <FixFooter
        busy={create.isPending}
        disabled={!filled}
        label="Add evidence"
        onSubmit={() =>
          create.mutate(
            { evidenceType: "text-content", textContent: text.trim() },
            {
              onSuccess: () => onDone(`Evidence added to clause ${param(issue, "clause")}.`),
              onError: (error) => notify.fromError(error, "Unable to add the evidence"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Link a document or record instead" />}
      />
    </div>
  );
}

const OBJECTIVE_EXAMPLES = [
  "Reduce customer complaints by 20% by December",
  "Deliver 98% of orders on time each quarter",
  "Zero lost-time injuries this year",
  "Cut waste to landfill by 15% this year",
];

/** No quality objectives at all (ISO 6.2): set the first measurable one. */
export function ObjectiveCreateFixer({ onDone, onHandoff }: FixerProps) {
  const create = useCreateKpiObjectiveMutation();
  const [value, setValue] = useState("");

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="acx-objective" className="ims-text-label block">
          Objective
        </label>
        <Input
          id="acx-objective"
          value={value}
          placeholder="What will improve, by how much, by when"
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">Start from an example:</p>
        <div className="flex flex-wrap gap-1.5">
          {OBJECTIVE_EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => setValue(example)}
              className="rounded-full border border-border-subtle px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted/50"
            >
              {example}
            </button>
          ))}
        </div>
      </div>
      <Suggestion>Auditors look for objectives that are measurable and tied to your policy. Add targets and owners later.</Suggestion>
      <FixFooter
        busy={create.isPending}
        disabled={value.trim().length < 5}
        label="Set objective"
        onSubmit={() =>
          create.mutate(
            { value: value.trim() },
            {
              onSuccess: () => onDone(`Objective set: ${value.trim()}.`),
              onError: (error) => notify.fromError(error, "Unable to save the objective"),
            }
          )
        }
        secondary={<HandoffLink onHandoff={onHandoff} label="Open objectives" />}
      />
    </div>
  );
}

/** An overdue task: mark it done, or give it an honest new date. */
export function TaskCompleteFixer({ issue, onDone, onHandoff }: FixerProps) {
  const taskId = param(issue, "taskId");
  const task = useTaskQuery(taskId);
  const complete = useCompleteTaskMutation();
  const update = useUpdateTaskMutation(taskId);
  const today = todayValue();
  const [answer, setAnswer] = useState<"done" | "later" | null>(null);
  const [date, setDate] = useState("");
  const name = task.data?.name ?? param(issue, "name");
  const busy = complete.isPending || update.isPending;

  function submit() {
    if (answer === "done") {
      complete.mutate(taskId, {
        onSuccess: () => onDone(`${name} marked complete.`),
        onError: (error) => notify.fromError(error, "Unable to complete the task"),
      });
      return;
    }
    update.mutate(
      { dueDate: date },
      {
        onSuccess: () => onDone(`${name} moved to ${day(date)}.`),
        onError: (error) => notify.fromError(error, "Unable to move the task"),
      }
    );
  }

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Task", task.data ? `${task.data.reference} ${name}` : name],
          ["Details", task.data?.description ? <span className="line-clamp-3 font-normal">{task.data.description}</span> : null],
          ["Was due", day(task.data?.dueDate ?? param(issue, "due"))],
        ]}
      />
      <ChoiceCards
        name="Where is it?"
        value={answer}
        onChange={setAnswer}
        options={[
          { value: "done", title: "It's done", text: "Mark it complete." },
          { value: "later", title: "Needs more time", text: "Set a realistic new date." },
        ]}
      />
      {answer === "later" ? (
        <DateField
          id="acx-task-date"
          label="New due date"
          value={date}
          min={today}
          onChange={setDate}
          hint="Auditors accept a moved date with a reason. Add one on the task if it slipped more than once."
        />
      ) : null}
      <FixFooter
        busy={busy}
        disabled={!answer || (answer === "later" && (!date || date < today))}
        label={answer === "later" ? "Move the task" : "Mark complete"}
        onSubmit={submit}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the task" />}
      />
    </div>
  );
}
