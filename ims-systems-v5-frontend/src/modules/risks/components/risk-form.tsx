import { useMemo, useState, type FormEvent } from "react";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { useInventoryAssetsQuery } from "@/modules/inventory/hooks/use-inventory";
import { CategorySelectField } from "@/modules/tags-and-categories";
import { FileDropZone, type FileMetaInfo } from "@/modules/files";
import {
  createRiskFormSchema,
  updateRiskFormSchema,
  type CreateRiskFormValues,
  type UpdateRiskFormValues,
} from "../schemas";
import {
  RISK_TYPES,
  type CreateRiskInput,
  type Risk,
  type RiskAttachmentInput,
  type RiskType,
  type UpdateRiskInput,
} from "../types";
import { ScoreInputs } from "./risk-score-assessment";

type FieldErrors = Record<string, string>;

/** Values ALICE suggested; they win over the record's own values. */
export type RiskDraftValues = Partial<{
  title: string;
  description: string;
  type: RiskType;
  businessUnitId: string;
  ownerId: string;
  likelihood: number;
  consequence: number;
  area: string;
  reviewIntervalMonths: number;
  nextReviewDate: string;
  mitigationText: string;
  acceptanceRationale: string;
  decisionMaker: string;
  mitigated: boolean;
  accepted: boolean;
}>;

type RiskFormProps = {
  mode: "create" | "edit";
  formId: string;
  pending?: boolean;
  hideActions?: boolean;
  initialRisk?: Risk;
  /** ALICE's suggested values (prefill only; the user saves). */
  draft?: RiskDraftValues;
  lockedFromSource?: boolean;
  onSubmit: (values: CreateRiskInput | UpdateRiskInput) => Promise<void> | void;
  onCancel?: () => void;
  submitLabel: string;
};

export function RiskForm({
  mode,
  formId,
  pending = false,
  hideActions = false,
  initialRisk,
  draft,
  lockedFromSource = false,
  onSubmit,
  onCancel,
  submitLabel,
}: RiskFormProps) {
  const [title, setTitle] = useState(draft?.title ?? initialRisk?.title ?? "");
  const [description, setDescription] = useState(
    draft?.description ?? initialRisk?.description ?? ""
  );
  const [type, setType] = useState<RiskType>(draft?.type ?? initialRisk?.type ?? "Hardware");
  const [ownerId, setOwnerId] = useState(draft?.ownerId ?? initialRisk?.ownerId ?? "");
  const [businessUnitId, setBusinessUnitId] = useState(
    draft?.businessUnitId ?? initialRisk?.businessUnitId ?? ""
  );
  const [assetId, setAssetId] = useState(initialRisk?.assetId ?? "");
  const [categoryId, setCategoryId] = useState(initialRisk?.categoryId ?? "");
  const [likelihood, setLikelihood] = useState(
    draft?.likelihood ?? initialRisk?.currentScore.likelihood ?? 1
  );
  const [consequence, setConsequence] = useState(
    draft?.consequence ?? initialRisk?.currentScore.consequence ?? 1
  );
  const [mitigationText, setMitigationText] = useState(
    draft?.mitigationText ?? initialRisk?.mitigationText ?? ""
  );
  const [acceptanceRationale, setAcceptanceRationale] = useState(
    draft?.acceptanceRationale ?? initialRisk?.acceptanceRationale ?? ""
  );
  const [decisionMaker, setDecisionMaker] = useState(
    draft?.decisionMaker ?? initialRisk?.decisionMaker ?? ""
  );
  const [mitigated, setMitigated] = useState(
    draft?.mitigated ?? Boolean(initialRisk?.mitigated.status)
  );
  const [accepted, setAccepted] = useState(
    draft?.accepted ?? Boolean(initialRisk?.accepted.status)
  );
  const [area, setArea] = useState(draft?.area ?? initialRisk?.area ?? "");
  const [reviewIntervalMonths, setReviewIntervalMonths] = useState(
    draft?.reviewIntervalMonths ?? initialRisk?.reviewIntervalMonths ?? 12
  );
  const [nextReviewDate, setNextReviewDate] = useState(
    (draft?.nextReviewDate ?? initialRisk?.nextReviewDate ?? "").slice(0, 10)
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [stagedAttachments, setStagedAttachments] = useState<
    RiskAttachmentInput[]
  >([]);

  function handleAttachmentUploaded(meta: FileMetaInfo, file: File) {
    setStagedAttachments((current) => [
      ...current,
      {
        fileName: meta.Name,
        mimeType: file.type || undefined,
        sizeBytes: file.size,
        storageKey: meta.Key || meta.key,
        bucket: meta.Bucket,
      },
    ]);
  }

  function handleAttachmentRemoved(meta: FileMetaInfo) {
    setStagedAttachments((current) =>
      current.filter((item) => item.storageKey !== (meta.Key || meta.key))
    );
  }

  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  // Only units whose records this user can see: a risk filed elsewhere would
  // vanish from their list as soon as it was saved.
  const unitsQuery = useFunctionalUnitsQuery({
    page: 1,
    pageSize: 100,
    scope: "mine",
  });
  // R7: "Related equipment" comes from the Inventory register (NE- tags),
  // for any risk type, not the old HD- hardware register.
  const equipmentQuery = useInventoryAssetsQuery({ page: 1, pageSize: 100 });

  const ownerOptions = useMemo(
    () =>
      (usersQuery.data?.items ?? []).map((row) => ({
        id: row.user.id,
        label: `${row.user.name} (${row.user.email})`,
      })),
    [usersQuery.data]
  );

  const unitOptions = useMemo(
    () =>
      (unitsQuery.data?.items ?? []).map((unit) => ({
        id: unit.id,
        label: unit.name,
      })),
    [unitsQuery.data]
  );

  const assetOptions = useMemo(() => {
    const options = (equipmentQuery.data?.items ?? []).map((asset) => ({
      id: asset.id,
      label: `${asset.tag} ${asset.name}`,
    }));
    // A risk linked before R7 may point at the old register: keep it visible
    // so saving the form does not silently drop the link.
    if (
      assetId &&
      equipmentQuery.data &&
      !options.some((o) => o.id === assetId)
    ) {
      options.unshift({
        id: assetId,
        label: "Old register asset (not in Inventory)",
      });
    }
    return options;
  }, [equipmentQuery.data, assetId]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    if (mode === "create") {
      const parsed = createRiskFormSchema.safeParse({
        title,
        description,
        type,
        ownerId,
        businessUnitId,
        assetId: assetId || undefined,
        categoryId: categoryId || undefined,
        likelihood,
        consequence,
      });
      if (!parsed.success) {
        const next: FieldErrors = {};
        for (const issue of parsed.error.issues) {
          const key = issue.path[0];
          if (typeof key === "string" && !next[key]) next[key] = issue.message;
        }
        setFieldErrors(next);
        return;
      }
      setFieldErrors({});
      const data = parsed.data as CreateRiskFormValues;
      try {
        await onSubmit({
          title: data.title,
          description: data.description,
          type: data.type,
          ownerId: data.ownerId,
          businessUnitId: data.businessUnitId,
          assetId: data.assetId,
          categoryId: data.categoryId,
          likelihood: data.likelihood,
          consequence: data.consequence,
          area: area.trim() || undefined,
          reviewIntervalMonths,
          // Blank → server schedules raised date + interval.
          nextReviewDate: nextReviewDate || undefined,
          attachments:
            stagedAttachments.length > 0 ? stagedAttachments : undefined,
        });
      } catch (error) {
        notify.fromError(error, "Unable to raise risk");
      }
      return;
    }

    if (mitigated && !mitigationText.trim()) {
      setFieldErrors({
        mitigationText: "Mitigation text is required when marking mitigated",
      });
      return;
    }
    if (accepted && !acceptanceRationale.trim()) {
      setFieldErrors({
        acceptanceRationale:
          "Acceptance rationale is required when accepting a risk",
      });
      return;
    }

    const parsed = updateRiskFormSchema.safeParse({
      title,
      description,
      type,
      ownerId,
      assetId,
      categoryId: categoryId || "",
      likelihood,
      consequence,
      mitigationText,
      acceptanceRationale,
      decisionMaker,
      mitigated,
      accepted,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && !next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});
    const data = parsed.data as UpdateRiskFormValues;
    try {
      await onSubmit({
        title: data.title,
        description: data.description,
        type: data.type,
        ownerId: data.ownerId,
        assetId: data.assetId,
        categoryId: data.categoryId,
        likelihood: data.likelihood,
        consequence: data.consequence,
        area: area.trim() || null,
        reviewIntervalMonths,
        nextReviewDate: nextReviewDate || null,
        mitigationText: data.mitigationText || null,
        acceptanceRationale: data.acceptanceRationale || null,
        decisionMaker: data.decisionMaker || null,
        mitigated: data.mitigated,
        accepted: data.accepted,
        attachments:
          stagedAttachments.length > 0 ? stagedAttachments : undefined,
      });
    } catch (error) {
      notify.fromError(error, "Unable to update risk");
    }
  }

  const identityLocked = lockedFromSource;

  return (
    <form id={formId} className="space-y-6" onSubmit={handleSubmit} noValidate>
      <FormSection title="Risk identity">
        <FormField label="Title" required error={fieldErrors.title}>
          <input
            className="ims-field"
            data-tour="risks.field.title"
            value={title}
            disabled={pending || identityLocked}
            onChange={(event) => setTitle(event.target.value)}
          />
        </FormField>
        <FormField label="Description" required error={fieldErrors.description}>
          <textarea
            className="ims-field min-h-[5.5rem] py-2 leading-relaxed"
            value={description}
            disabled={pending || identityLocked}
            onChange={(event) => setDescription(event.target.value)}
          />
        </FormField>
        <FormField label="Type" required error={fieldErrors.type}>
          <select
            className="ims-select"
            value={type}
            disabled={pending}
            onChange={(event) => {
              const next = event.target.value as RiskType;
              setType(next);
            }}
          >
            {RISK_TYPES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </FormField>
      </FormSection>

      <FormSection title="Classification">
        <CategorySelectField
          applicableModule="risks"
          value={categoryId || undefined}
          disabled={pending}
          error={fieldErrors.categoryId}
          onChange={(next) => setCategoryId(next ?? "")}
        />
      </FormSection>

      <FormSection title="Review">
        <FormField
          label="Area or location"
          description="Where the risk or hazard applies, e.g. Press Line 2. Used to spot incident patterns."
          error={fieldErrors.area}
        >
          <input
            className="ims-field"
            value={area}
            maxLength={120}
            disabled={pending}
            onChange={(event) => setArea(event.target.value)}
          />
        </FormField>
        <FormField
          label="Review every"
          error={fieldErrors.reviewIntervalMonths}
        >
          <select
            className="ims-select"
            value={reviewIntervalMonths}
            disabled={pending}
            onChange={(event) =>
              setReviewIntervalMonths(Number(event.target.value))
            }
          >
            {[1, 3, 6, 12, 24].map((months) => (
              <option key={months} value={months}>
                {months === 1 ? "Month" : `${months} months`}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="Next review date"
          description={
            mode === "create"
              ? "Leave blank to schedule one review interval from today."
              : "ISO 6.1: reviews keep controls effective."
          }
          error={fieldErrors.nextReviewDate}
        >
          <input
            type="date"
            className="ims-field"
            value={nextReviewDate}
            disabled={pending}
            onChange={(event) => setNextReviewDate(event.target.value)}
          />
        </FormField>
      </FormSection>

      <FormSection title="Ownership">
        <FormField
          label="Risk owner"
          required={mode === "create"}
          error={fieldErrors.ownerId}
        >
          <select
            className="ims-select"
            data-tour="risks.field.owner"
            value={ownerId}
            disabled={pending}
            onChange={(event) => setOwnerId(event.target.value)}
          >
            <option value="">Select owner</option>
            {ownerOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </FormField>
        {mode === "create" ? (
          <FormField
            label="Business unit"
            description="Optional. Only units you're a member of are listed. Cannot be changed after the risk is raised."
            error={fieldErrors.businessUnitId}
          >
            <select
              className="ims-select"
              value={businessUnitId}
              disabled={pending}
              onChange={(event) => setBusinessUnitId(event.target.value)}
            >
              <option value="">No business unit</option>
              {unitOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>
        ) : initialRisk?.businessUnitId ? (
          <p className="ims-text-meta">Business unit is fixed after create.</p>
        ) : null}
        <FormField
          label="Related equipment"
          htmlFor={`${formId}-equipment`}
          description="From the Inventory register (NE- assets)"
          error={fieldErrors.assetId}
        >
          <select
            id={`${formId}-equipment`}
            className="ims-select"
            value={assetId}
            disabled={pending || equipmentQuery.isLoading}
            onChange={(event) => setAssetId(event.target.value)}
          >
            <option value="">None</option>
            {assetOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </FormField>
      </FormSection>

      <FormSection
        title="Assessment"
        description="Likelihood and consequence are scored from 1 to 5."
      >
        <ScoreInputs
          likelihood={likelihood}
          consequence={consequence}
          disabled={pending}
          likelihoodError={fieldErrors.likelihood}
          consequenceError={fieldErrors.consequence}
          onLikelihoodChange={setLikelihood}
          onConsequenceChange={setConsequence}
        />
      </FormSection>

      <FormSection
        title="Attachments"
        description={
          mode === "edit"
            ? "New files are added to the existing attachments on save. Existing attachments are managed from the risk details."
            : "Files upload immediately; they are linked to the risk when you save."
        }
      >
        <FileDropZone
          path="risks"
          disabled={pending}
          onUploaded={handleAttachmentUploaded}
          onRemoved={handleAttachmentRemoved}
        />
      </FormSection>

      {mode === "edit" ? (
        <FormSection title="Treatment">
          <FormField
            label="Controls and mitigation"
            error={fieldErrors.mitigationText}
          >
            <textarea
              className="ims-field min-h-[4.5rem] py-2 leading-relaxed"
              value={mitigationText}
              disabled={pending}
              onChange={(event) => setMitigationText(event.target.value)}
            />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={mitigated}
              disabled={pending || Boolean(initialRisk?.mitigated.status)}
              onChange={(event) => setMitigated(event.target.checked)}
            />
            <span>
              Mark as mitigated
              <span className="mt-0.5 block ims-text-meta">
                Mitigated risks cannot be edited further.
              </span>
            </span>
          </label>
          <FormField
            label="Acceptance rationale"
            error={fieldErrors.acceptanceRationale}
          >
            <textarea
              className="ims-field min-h-[4.5rem] py-2 leading-relaxed"
              value={acceptanceRationale}
              disabled={pending}
              onChange={(event) => setAcceptanceRationale(event.target.value)}
            />
          </FormField>
          <FormField label="Decision maker" error={fieldErrors.decisionMaker}>
            <input
              className="ims-field"
              value={decisionMaker}
              disabled={pending}
              onChange={(event) => setDecisionMaker(event.target.value)}
            />
          </FormField>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={accepted}
              disabled={pending || Boolean(initialRisk?.accepted.status)}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>Mark as accepted</span>
          </label>
        </FormSection>
      ) : null}

      {!hideActions ? (
        <div className="flex justify-end gap-2">
          {onCancel ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onCancel}
            >
              Cancel
            </Button>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : submitLabel}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
