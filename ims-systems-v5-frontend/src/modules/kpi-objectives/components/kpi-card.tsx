import { useEffect, useRef, useState, type FormEvent } from "react";
import { Gauge, Loader2, Pencil, Trash2 } from "lucide-react";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { Textarea } from "@/shared/components/ui/textarea";
import { StatusBadge } from "@/shared/components/status-badge";
import { useUserQuery } from "@/modules/users/hooks/use-users";
import { cn } from "@/shared/lib/utils";
import {
  ALICE_DRAFT_RING,
  AliceDraftNotice,
  useAliceDraftPrefill,
  type useKpiDraft,
} from "@/modules/ai";
import { updateKpiObjectiveFormSchema } from "../schemas";
import { kpiMeasureText, type KpiObjective, type UpdateKpiObjectiveInput } from "../types";
import { numberOrUndefined } from "./kpi-create-form";
import { formatDate } from "@/shared/lib/format-date";

type KpiCardProps = {
  kpi: KpiObjective;
  canManage: boolean;
  unitName?: string;
  pendingUpdate?: boolean;
  pendingDelete?: boolean;
  /** Only the fields that changed. Resolves true once saved. */
  onUpdate: (body: UpdateKpiObjectiveInput) => Promise<boolean>;
  onDelete: () => void;
  /** Opened from a link (`?objective=<id>`): ring the card and bring it into view. */
  highlighted?: boolean;
  /** Open the edit form on mount (`&edit=1`). */
  startEditing?: boolean;
  /** An ALICE wording or measures draft for this objective. */
  draft?: ReturnType<typeof useKpiDraft>;
};

const numberText = (n: number) => (Number.isFinite(n) ? String(n) : "");

export function KpiCard({
  kpi,
  canManage,
  unitName,
  pendingUpdate,
  pendingDelete,
  onUpdate,
  onDelete,
  highlighted = false,
  startEditing = false,
  draft = null,
}: KpiCardProps) {
  const [editing, setEditing] = useState(startEditing && canManage);
  const [value, setValue] = useState(kpi.value);
  const [target, setTarget] = useState(numberText(kpi.targetValue));
  const [current, setCurrent] = useState(numberText(kpi.currentValue));
  const [unit, setUnit] = useState(kpi.unit ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const cardRef = useRef<HTMLElement>(null);
  const creatorQuery = useUserQuery(kpi.createdBy, Boolean(kpi.createdBy));
  const creatorName =
    creatorQuery.data?.user.name ?? kpi.createdBy.slice(0, 10);
  const measure = kpiMeasureText(kpi);

  function resetFields() {
    setValue(kpi.value);
    setTarget(numberText(kpi.targetValue));
    setCurrent(numberText(kpi.currentValue));
    setUnit(kpi.unit ?? "");
    setErrors({});
  }

  // ALICE's draft opens the form with her values on top of the saved ones.
  const draftAnchor = useAliceDraftPrefill<HTMLFormElement>(canManage ? draft : null, (f) => {
    resetFields();
    if (typeof f.value === "string") setValue(f.value);
    if (typeof f.targetValue === "number") setTarget(String(f.targetValue));
    if (typeof f.currentValue === "number") setCurrent(String(f.currentValue));
    if (typeof f.unit === "string") setUnit(f.unit);
    setEditing(true);
  });

  useEffect(() => {
    if (!highlighted) return;
    window.requestAnimationFrame(() =>
      cardRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" })
    );
  }, [highlighted]);

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    const parsed = updateKpiObjectiveFormSchema.safeParse({
      value,
      targetValue: numberOrUndefined(target),
      currentValue: numberOrUndefined(current),
      unit: unit.trim(),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "value");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    const body: UpdateKpiObjectiveInput = {};
    const d = parsed.data;
    if (d.value !== kpi.value) body.value = d.value;
    if (d.targetValue !== undefined && d.targetValue !== kpi.targetValue) body.targetValue = d.targetValue;
    if (d.currentValue !== undefined && d.currentValue !== kpi.currentValue) body.currentValue = d.currentValue;
    if ((d.unit ?? "") !== (kpi.unit ?? "")) body.unit = d.unit ?? "";
    if (!Object.keys(body).length) {
      setEditing(false);
      return;
    }
    if (await onUpdate(body)) setEditing(false);
  }

  return (
    <article
      ref={cardRef}
      data-objective-id={kpi.id}
      data-highlighted={highlighted ? "true" : undefined}
      className={cn(
        "rounded-lg border border-border bg-surface px-4 py-3.5 shadow-xs transition-shadow",
        highlighted && "ring-2 ring-primary/40 ring-offset-2 ring-offset-background"
      )}
    >
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[0.75rem] font-medium tracking-tight text-foreground">
              {kpi.reference}
            </span>
            <StatusBadge
              tone={kpi.privacy === "Organisational" ? "info" : "neutral"}
            >
              {kpi.privacy}
            </StatusBadge>
            {unitName ? (
              <span className="text-[0.75rem] text-muted-foreground">
                {unitName}
              </span>
            ) : null}
          </div>
          <p className="text-[0.75rem] text-muted-foreground">
            {creatorName} · {formatDate(kpi.createdOn)}
          </p>
        </div>
        {canManage && !editing ? (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Edit ${kpi.reference}`}
              onClick={() => {
                resetFields();
                setEditing(true);
              }}
            >
              <Pencil className="size-3.5" aria-hidden />
              Edit
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              aria-label={`Delete ${kpi.reference}`}
              disabled={pendingDelete}
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" aria-hidden />
              Delete
            </Button>
          </div>
        ) : null}
      </header>

      {editing ? (
        <form
          ref={draftAnchor}
          className="space-y-3"
          aria-label={`Edit ${kpi.reference}`}
          onSubmit={(event) => void handleUpdate(event)}
        >
          {draft ? (
            <AliceDraftNotice draft={draft.draft} currentUpdatedAt={kpi.updatedAt} />
          ) : null}
          <FormField
            label="KPI/Objective"
            htmlFor={`edit-kpi-${kpi.id}`}
            required
            error={errors.value}
          >
            <Textarea
              id={`edit-kpi-${kpi.id}`}
              value={value}
              rows={4}
              disabled={pendingUpdate}
              onChange={(event) => setValue(event.target.value)}
            />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="Target" htmlFor={`edit-kpi-target-${kpi.id}`} error={errors.targetValue}>
              <input
                id={`edit-kpi-target-${kpi.id}`}
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                className="ims-field"
                value={target}
                disabled={pendingUpdate}
                onChange={(event) => setTarget(event.target.value)}
              />
            </FormField>
            <FormField label="Current" htmlFor={`edit-kpi-current-${kpi.id}`} error={errors.currentValue}>
              <input
                id={`edit-kpi-current-${kpi.id}`}
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                className="ims-field"
                value={current}
                disabled={pendingUpdate}
                onChange={(event) => setCurrent(event.target.value)}
              />
            </FormField>
            <FormField label="Unit" htmlFor={`edit-kpi-unit-${kpi.id}`} error={errors.unit}>
              <input
                id={`edit-kpi-unit-${kpi.id}`}
                className="ims-field"
                value={unit}
                disabled={pendingUpdate}
                onChange={(event) => setUnit(event.target.value)}
              />
            </FormField>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={pendingUpdate}
              className={cn(draft && ALICE_DRAFT_RING)}
            >
              {pendingUpdate ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Updating…
                </>
              ) : (
                "Update"
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pendingUpdate}
              onClick={() => {
                setEditing(false);
                resetFields();
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {kpi.value}
          </p>
          {measure ? (
            <p
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-[0.75rem] text-muted-foreground"
              data-testid="kpi-measure"
            >
              <Gauge className="size-3.5" aria-hidden />
              <span>
                Current <span className="font-medium tabular-nums text-foreground">{measure}</span>
              </span>
            </p>
          ) : null}
        </>
      )}
    </article>
  );
}
