import { useMemo, useState, type FormEvent } from "react";
import { FormField, FormSection } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { useFunctionalUnitsQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { CategorySelectField } from "@/modules/tags-and-categories";
import {
  createIncidentFormSchema,
  updateIncidentFormSchema,
} from "../schemas";
import type {
  CreateIncidentInput,
  Incident,
  IncidentPriority,
  IncidentPrivacy,
  UpdateIncidentInput,
} from "../types";
import {
  DEFAULT_INCIDENT_PRIORITY,
  INCIDENT_PRIORITIES,
  INCIDENT_PRIORITY_LABELS,
  INCIDENT_PRIVACY,
  INCIDENT_TYPES,
  INVESTIGATION_LABELS,
  INVESTIGATION_STATUSES,
  type IncidentType,
  type InvestigationStatus,
} from "../types";

type FieldErrors = Record<string, string>;

/** Values ALICE suggested; they win over the record's own values. */
export type IncidentDraftValues = Partial<{
  title: string;
  description: string;
  businessUnitId: string;
  priority: IncidentPriority;
  ownerId: string;
  incidentType: IncidentType;
  occurredOn: string;
  area: string;
  investigationStatus: InvestigationStatus;
  rootCause: string;
  lessonsLearned: string;
  resolution: string;
  resolved: boolean;
}>;

type IncidentFormProps = {
  mode: "create" | "edit";
  formId: string;
  pending?: boolean;
  hideActions?: boolean;
  initialIncident?: Incident;
  /** ALICE's suggested values (prefill only; the user saves). */
  draft?: IncidentDraftValues;
  lockedFromSource?: boolean;
  onSubmit: (
    values: CreateIncidentInput | UpdateIncidentInput
  ) => Promise<void> | void;
  onCancel?: () => void;
  submitLabel: string;
};

export function IncidentForm({
  mode,
  formId,
  pending = false,
  hideActions = false,
  initialIncident,
  draft,
  lockedFromSource = false,
  onSubmit,
  onCancel,
  submitLabel,
}: IncidentFormProps) {
  const [title, setTitle] = useState(draft?.title ?? initialIncident?.title ?? "");
  const [description, setDescription] = useState(
    draft?.description ?? initialIncident?.description ?? ""
  );
  const [businessUnitId, setBusinessUnitId] = useState(
    draft?.businessUnitId ?? initialIncident?.businessUnitId ?? ""
  );
  const [priority, setPriority] = useState<IncidentPriority>(
    draft?.priority ?? initialIncident?.priority ?? DEFAULT_INCIDENT_PRIORITY
  );
  const [ownerId, setOwnerId] = useState(draft?.ownerId ?? initialIncident?.ownerId ?? "");
  const [methodOfNotification, setMethodOfNotification] = useState(
    initialIncident?.methodOfNotification ?? ""
  );
  const [affectedService, setAffectedService] = useState(
    initialIncident?.affectedService ?? ""
  );
  const [privacy, setPrivacy] = useState<IncidentPrivacy>(
    initialIncident?.privacy ?? "Business unit"
  );
  const [categoryId, setCategoryId] = useState(
    initialIncident?.categoryId ?? ""
  );
  const [resolution, setResolution] = useState(
    draft?.resolution ?? initialIncident?.resolution ?? ""
  );
  const [resolved, setResolved] = useState(
    draft?.resolved ?? Boolean(initialIncident?.resolved.status)
  );
  const [incidentType, setIncidentType] = useState<IncidentType | "">(
    draft?.incidentType ?? initialIncident?.incidentType ?? ""
  );
  const [occurredOn, setOccurredOn] = useState(
    (draft?.occurredOn ?? initialIncident?.occurredOn ?? initialIncident?.raisedOn ?? "").slice(0, 10)
  );
  const [area, setArea] = useState(draft?.area ?? initialIncident?.area ?? "");
  const [investigationStatus, setInvestigationStatus] =
    useState<InvestigationStatus>(
      draft?.investigationStatus ?? initialIncident?.investigation.status ?? "not_started"
    );
  const [rootCause, setRootCause] = useState(
    draft?.rootCause ?? initialIncident?.investigation.rootCause ?? ""
  );
  const [lessonsLearned, setLessonsLearned] = useState(
    draft?.lessonsLearned ?? initialIncident?.investigation.lessonsLearned ?? ""
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  // Only units whose records this user can see: an incident filed elsewhere
  // would vanish from their list as soon as it was saved.
  const unitsQuery = useFunctionalUnitsQuery({
    page: 1,
    pageSize: 100,
    scope: "mine",
  });
  const noUnits =
    mode === "create" &&
    unitsQuery.isSuccess &&
    (unitsQuery.data?.items.length ?? 0) === 0;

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

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFieldErrors({});

    if (mode === "create") {
      const parsed = createIncidentFormSchema.safeParse({
        title,
        description,
        businessUnitId,
        priority,
        ownerId,
        methodOfNotification: methodOfNotification || undefined,
        affectedService: affectedService || undefined,
        privacy,
        categoryId: categoryId || undefined,
      });
      if (!parsed.success) {
        const next: FieldErrors = {};
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? "form");
          if (!next[key]) next[key] = issue.message;
        }
        setFieldErrors(next);
        return;
      }
      try {
        await onSubmit({
          title: parsed.data.title,
          description: parsed.data.description,
          businessUnitId: parsed.data.businessUnitId,
          priority: parsed.data.priority,
          ownerId: parsed.data.ownerId,
          methodOfNotification: parsed.data.methodOfNotification,
          affectedService: parsed.data.affectedService,
          privacy: parsed.data.privacy,
          categoryId: parsed.data.categoryId,
          incidentType: incidentType || undefined,
          occurredOn: occurredOn || undefined,
          area: area.trim() || undefined,
        });
      } catch (error) {
        notify.fromError(error, "Unable to raise incident");
      }
      return;
    }

    const parsed = updateIncidentFormSchema.safeParse({
      title,
      description,
      ownerId,
      priority,
      methodOfNotification: methodOfNotification || undefined,
      affectedService: affectedService || undefined,
      privacy,
      categoryId: categoryId || undefined,
      resolution: resolution || undefined,
      resolved,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }

    try {
      await onSubmit({
        // Locked titles (e.g. audit-sourced) are owned by the source record.
        title: lockedFromSource ? undefined : parsed.data.title,
        description: parsed.data.description,
        ownerId: parsed.data.ownerId,
        priority: parsed.data.priority,
        methodOfNotification: parsed.data.methodOfNotification ?? null,
        affectedService: parsed.data.affectedService ?? null,
        privacy: parsed.data.privacy,
        categoryId: parsed.data.categoryId ?? null,
        incidentType: incidentType || null,
        occurredOn: occurredOn || null,
        area: area.trim() || null,
        investigationStatus,
        rootCause: rootCause.trim() || null,
        lessonsLearned: lessonsLearned.trim() || null,
        resolution: parsed.data.resolution ?? null,
        resolved: parsed.data.resolved,
      });
    } catch (error) {
      notify.fromError(error, "Unable to update incident");
    }
  }

  const titleLocked = lockedFromSource;

  return (
    <form
      id={formId}
      className="space-y-6"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
    >
      <FormSection title="Incident details">
        <FormField label="Title" required error={fieldErrors.title}>
          <input
            className="ims-field"
            value={title}
            disabled={pending || titleLocked}
            onChange={(event) => setTitle(event.target.value)}
          />
        </FormField>
        <FormField
          label="Description"
          required
          error={fieldErrors.description}
        >
          <textarea
            className="ims-field min-h-[5.5rem] py-2 leading-relaxed"
            value={description}
            disabled={pending}
            onChange={(event) => setDescription(event.target.value)}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Priority"
            required
            error={fieldErrors.priority}
            description="New reports start at P3. Pick P1 only for RIDDOR-reportable events."
          >
            <select
              className="ims-select"
              value={priority}
              disabled={pending}
              onChange={(event) =>
                setPriority(event.target.value as IncidentPriority)
              }
            >
              {INCIDENT_PRIORITIES.map((option) => (
                <option key={option} value={option}>
                  {INCIDENT_PRIORITY_LABELS[option]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Privacy" error={fieldErrors.privacy}>
            <select
              className="ims-select"
              value={privacy}
              disabled={pending}
              onChange={(event) =>
                setPrivacy(event.target.value as IncidentPrivacy)
              }
            >
              {INCIDENT_PRIVACY.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <FormField
          label="Method of notification"
          error={fieldErrors.methodOfNotification}
        >
          <input
            className="ims-field"
            value={methodOfNotification}
            disabled={pending}
            onChange={(event) => setMethodOfNotification(event.target.value)}
          />
        </FormField>
        <FormField
          label="Affected service"
          error={fieldErrors.affectedService}
        >
          <input
            className="ims-field"
            value={affectedService}
            disabled={pending}
            onChange={(event) => setAffectedService(event.target.value)}
          />
        </FormField>
      </FormSection>

      <FormSection title="What happened">
        <FormField
          label="Type"
          description="Near misses at the same place are tracked as patterns (ISO 6.1.2)."
        >
          <select
            className="ims-select"
            value={incidentType}
            disabled={pending}
            onChange={(event) => setIncidentType(event.target.value as IncidentType | "")}
          >
            <option value="">Not set</option>
            {INCIDENT_TYPES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Date it happened">
          <input
            type="date"
            className="ims-field"
            value={occurredOn}
            max={new Date().toISOString().slice(0, 10)}
            disabled={pending}
            onChange={(event) => setOccurredOn(event.target.value)}
          />
        </FormField>
        <FormField label="Area or location">
          <input
            className="ims-field"
            value={area}
            maxLength={120}
            disabled={pending}
            onChange={(event) => setArea(event.target.value)}
          />
        </FormField>
      </FormSection>

      {mode === "edit" ? (
        <FormSection title="Investigation">
          <FormField label="Status" description="ISO 10.2: investigate, find the cause, fix it.">
            <select
              className="ims-select"
              value={investigationStatus}
              disabled={pending}
              onChange={(event) =>
                setInvestigationStatus(event.target.value as InvestigationStatus)
              }
            >
              {INVESTIGATION_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {INVESTIGATION_LABELS[option]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Root cause">
            <textarea
              className="ims-field min-h-[4.5rem] py-2 leading-relaxed"
              value={rootCause}
              maxLength={4000}
              disabled={pending}
              onChange={(event) => setRootCause(event.target.value)}
            />
          </FormField>
          <FormField
            label="Lessons learned"
            description="What changes so it does not happen again, and who needs to know."
          >
            <textarea
              className="ims-field min-h-[4.5rem] py-2 leading-relaxed"
              value={lessonsLearned}
              maxLength={4000}
              disabled={pending}
              onChange={(event) => setLessonsLearned(event.target.value)}
            />
          </FormField>
        </FormSection>
      ) : null}

      <FormSection title="Classification">
        <CategorySelectField
          applicableModule="incidents"
          value={categoryId || undefined}
          disabled={pending}
          error={fieldErrors.categoryId}
          onChange={(next) => setCategoryId(next ?? "")}
        />
      </FormSection>

      <FormSection title="Ownership">
        <FormField
          label="Incident owner"
          required={mode === "create"}
          error={fieldErrors.ownerId}
        >
          <select
            className="ims-select"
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
            required
            description="Only units you're a member of are listed. Cannot be changed after the incident is raised."
            // Shown as the field's message so it stays visible after a submit.
            error={
              noUnits
                ? "You aren't a member of any business unit yet, so you can't raise an incident. Ask a Super Admin to add you to the unit it belongs to."
                : fieldErrors.businessUnitId
            }
          >
            <select
              className="ims-select"
              value={businessUnitId}
              disabled={pending || unitsQuery.isLoading || noUnits}
              onChange={(event) => setBusinessUnitId(event.target.value)}
            >
              <option value="">Select a unit</option>
              {unitOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>
        ) : initialIncident?.businessUnitId ? (
          <p className="ims-text-meta">Business unit is fixed after create.</p>
        ) : null}
      </FormSection>

      {mode === "edit" ? (
        <FormSection title="Resolution">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={resolved}
              disabled={pending || Boolean(initialIncident?.resolved.status)}
              onChange={(event) => setResolved(event.target.checked)}
            />
            <span>
              Mark as resolved
              <span className="mt-0.5 block ims-text-meta">
                Resolved incidents cannot be edited further.
              </span>
            </span>
          </label>
          <FormField
            label="Resolution"
            required={resolved}
            error={fieldErrors.resolution}
          >
            <textarea
              className="ims-field min-h-[4.5rem] py-2 leading-relaxed"
              value={resolution}
              disabled={pending || Boolean(initialIncident?.resolved.status)}
              onChange={(event) => setResolution(event.target.value)}
            />
          </FormField>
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

export function IncidentFormActions({
  formId,
  submitLabel,
  pending,
  onCancel,
}: {
  formId: string;
  submitLabel: string;
  pending?: boolean;
  onCancel?: () => void;
}) {
  return (
    <>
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
      <Button type="submit" form={formId} disabled={pending}>
        {pending ? "Saving…" : submitLabel}
      </Button>
    </>
  );
}
