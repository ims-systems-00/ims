import { useMemo, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { Textarea } from "@/shared/components/ui/textarea";
import { cn } from "@/shared/lib/utils";
import {
  ALICE_DRAFT_RING,
  AliceDraftNotice,
  useAliceDraftPrefill,
  type useKpiDraft,
} from "@/modules/ai";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { createKpiObjectiveFormSchema } from "../schemas";
import type { CreateKpiObjectiveInput, KpiPrivacy } from "../types";
import { KPI_PRIVACY } from "../types";

type FieldErrors = Record<string, string>;

type KpiCreateFormProps = {
  pending?: boolean;
  /** When false, Organisational privacy is not offered (non–global-access users). */
  allowOrganisational?: boolean;
  /** Resolve false when nothing was saved: the form keeps what was typed. */
  onSubmit: (values: CreateKpiObjectiveInput) => Promise<boolean | void> | boolean | void;
  onSuccessNavigate?: () => void;
  /** An ALICE add-objective draft: prefills the form once; the user still presses Add KPI. */
  draft?: ReturnType<typeof useKpiDraft>;
};

/** "" → undefined; otherwise the number typed (NaN is caught by the schema). */
export function numberOrUndefined(text: string): number | undefined {
  const t = text.trim();
  return t === "" ? undefined : Number(t);
}

export function KpiCreateForm({
  pending = false,
  allowOrganisational = true,
  onSubmit,
  onSuccessNavigate,
  draft = null,
}: KpiCreateFormProps) {
  const defaultPrivacy: KpiPrivacy = allowOrganisational
    ? "Business unit"
    : "Business unit";
  const [value, setValue] = useState("");
  const [privacy, setPrivacy] = useState<KpiPrivacy>(defaultPrivacy);
  const [businessUnitId, setBusinessUnitId] = useState("");
  const [target, setTarget] = useState("");
  const [unit, setUnit] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const anchor = useAliceDraftPrefill<HTMLFormElement>(draft, (f) => {
    if (typeof f.value === "string") setValue(f.value);
    if (f.privacy === "Organisational" || f.privacy === "Business unit") setPrivacy(f.privacy);
    if (typeof f.businessUnitId === "string") setBusinessUnitId(f.businessUnitId);
    else if (f.privacy === "Organisational") setBusinessUnitId("");
  });

  const unitsQuery = useFunctionalUnitsQuery({ page: 1, pageSize: 100 });
  const unitOptions = useMemo(
    () =>
      (unitsQuery.data?.items ?? []).map((unit) => ({
        id: unit.id,
        label: unit.name,
      })),
    [unitsQuery.data]
  );

  const privacyOptions = allowOrganisational
    ? KPI_PRIVACY
    : (["Business unit"] as const);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createKpiObjectiveFormSchema.safeParse({
      value,
      privacy,
      businessUnitId:
        privacy === "Business unit" ? businessUnitId : undefined,
      targetValue: numberOrUndefined(target),
      unit: unit.trim() || undefined,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "value");
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});

    const payload: CreateKpiObjectiveInput = {
      value: parsed.data.value,
      privacy: parsed.data.privacy,
      businessUnitId:
        parsed.data.privacy === "Business unit"
          ? parsed.data.businessUnitId
          : null,
      ...(parsed.data.targetValue !== undefined ? { targetValue: parsed.data.targetValue } : {}),
      ...(parsed.data.unit ? { unit: parsed.data.unit } : {}),
    };
    const ok = await onSubmit(payload);
    if (ok === false) return;
    setValue("");
    setBusinessUnitId("");
    setTarget("");
    setUnit("");
    setPrivacy(defaultPrivacy);
    onSuccessNavigate?.();
  }

  return (
    <form
      ref={anchor}
      className="max-w-2xl space-y-5 rounded-lg border border-border bg-surface p-5 shadow-xs"
      onSubmit={(event) => void handleSubmit(event)}
    >
      {draft ? <AliceDraftNotice draft={draft.draft} /> : null}
      <FormSection
        title="Add KPI/Objective"
        description="Record a strategic statement for the organisation or a business unit. A target is optional: record the current value on its card as you measure it."
      >
        <FormField
          label="Privacy"
          htmlFor="kpi-privacy"
          required
          error={fieldErrors.privacy}
        >
          <select
            id="kpi-privacy"
            className="ims-select"
            value={privacy}
            disabled={pending}
            onChange={(event) => {
              const next = event.target.value as KpiPrivacy;
              setPrivacy(next);
              if (next === "Organisational") setBusinessUnitId("");
            }}
          >
            {privacyOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </FormField>

        {privacy === "Business unit" ? (
          <FormField
            label="Business unit"
            htmlFor="kpi-business-unit"
            required
            error={fieldErrors.businessUnitId}
          >
            <select
              id="kpi-business-unit"
              className="ims-select"
              value={businessUnitId}
              disabled={pending || unitsQuery.isLoading}
              onChange={(event) => setBusinessUnitId(event.target.value)}
            >
              <option value="">Select business unit</option>
              {unitOptions.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.label}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}

        <FormField
          label="KPI/Objective"
          htmlFor="kpi-value"
          required
          error={fieldErrors.value}
        >
          <Textarea
            id="kpi-value"
            value={value}
            rows={5}
            disabled={pending}
            placeholder="Describe the objective…"
            onChange={(event) => setValue(event.target.value)}
          />
        </FormField>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Target"
            htmlFor="kpi-target"
            error={fieldErrors.targetValue}
            description="Optional. The number you are aiming for."
          >
            <input
              id="kpi-target"
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              className="ims-field"
              value={target}
              disabled={pending}
              onChange={(event) => setTarget(event.target.value)}
            />
          </FormField>
          <FormField
            label="Unit"
            htmlFor="kpi-unit"
            error={fieldErrors.unit}
            description="Optional, e.g. audits, days, %."
          >
            <input
              id="kpi-unit"
              className="ims-field"
              value={unit}
              disabled={pending}
              onChange={(event) => setUnit(event.target.value)}
            />
          </FormField>
        </div>
      </FormSection>

      <Button type="submit" disabled={pending} className={cn(draft && ALICE_DRAFT_RING)}>
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Adding…
          </>
        ) : (
          "Add KPI"
        )}
      </Button>
    </form>
  );
}
