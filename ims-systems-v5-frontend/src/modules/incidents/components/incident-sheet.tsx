import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http/errors";
import { loadPublicEnv } from "@/shared/lib/env";
import { notify } from "@/shared/lib/toast";
import {
  ActivityTimeline,
  SheetPanelTabs,
} from "@/modules/activities";
import {
  AliceDraftNotice,
  AnalyticalAssistantSheet,
  buildIncidentAssistantContext,
  useAliceDraftStore,
  useRegisterDraft,
} from "@/modules/ai";
import { useCurrentOrganisationQuery } from "@/modules/organisation";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import {
  useCreateIncidentMutation,
  useDeleteIncidentMutation,
  useEscalateIncidentMutation,
  useIncidentQuery,
  useNudgeIncidentMutation,
  useRemoveIncidentAttachmentMutation,
  useUpdateIncidentMutation,
} from "../hooks/use-incidents";
import {
  formatResolutionTime,
  INCIDENT_PRIORITY_LABELS,
  type CreateIncidentInput,
  type Incident,
  type IncidentSource,
  type UpdateIncidentInput,
} from "../types";
import {
  IncidentDetails,
  IncidentDetailsLoading,
} from "./incident-details";
import {
  IncidentForm,
  IncidentFormActions,
  type IncidentDraftValues,
} from "./incident-form";
import { IncidentLifecyclePanel } from "./incident-lifecycle-panel";
import { IncidentLinkedControls } from "./incident-linked-controls";
import { IncidentRelatedTasks } from "./incident-related-tasks";
import { useCelebrate } from "@/shared/celebrate";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";

export type IncidentSheetMode = "create" | "view" | "edit";

type IncidentSheetProps = {
  open: boolean;
  mode: IncidentSheetMode;
  incidentId?: string | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: IncidentSheetMode) => void;
  onCreated?: () => void;
  onDeleted?: () => void;
  /** Optional source link when creating an incident from another module. */
  createSource?: IncidentSource;
  /** Optional default business unit when creating from another module. */
  createBusinessUnitId?: string;
};

/**
 * Reusable create / view / edit sheet for Incidents.
 */
export function IncidentSheet({
  open,
  mode,
  incidentId,
  onOpenChange,
  onModeChange,
  onCreated,
  onDeleted,
  createSource,
  createBusinessUnitId,
}: IncidentSheetProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removingAttachmentId, setRemovingAttachmentId] = useState<
    string | null
  >(null);
  const [panelTab, setPanelTab] = useState("details");
  const [aliceOpen, setAliceOpen] = useState(false);

  useEffect(() => {
    if (!open || mode !== "view") setPanelTab("details");
  }, [open, mode, incidentId]);

  useEffect(() => {
    if (!open) setAliceOpen(false);
  }, [open]);

  const incidentQuery = useIncidentQuery(
    mode === "create" ? undefined : (incidentId ?? undefined)
  );
  const orgQuery = useCurrentOrganisationQuery(open && mode === "view");
  const capabilitiesQuery = useSecurityCapabilitiesQuery(open);
  const action = useSheetAction();
  const createMutation = useCreateIncidentMutation();
  const updateMutation = useUpdateIncidentMutation(incidentId ?? "");
  const deleteMutation = useDeleteIncidentMutation();
  const escalateMutation = useEscalateIncidentMutation();
  const nudgeMutation = useNudgeIncidentMutation();
  const c = useCelebrate();
  const removeAttachmentMutation = useRemoveIncidentAttachmentMutation(
    incidentId ?? ""
  );

  const incident = incidentQuery.data;
  // A draft ALICE prepared for this form (the user still checks and saves).
  const aliceDraft = useRegisterDraft("incidents", mode, incidentId);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const draftValues = aliceDraft?.draft.fields as IncidentDraftValues | undefined;
  const aliceContext = useMemo(
    () =>
      incident
        ? buildIncidentAssistantContext(
            incident,
            orgQuery.data?.name ?? "Organisation"
          )
        : null,
    [incident, orgQuery.data?.name]
  );
  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    escalateMutation.isPending ||
    nudgeMutation.isPending ||
    removeAttachmentMutation.isPending;

  // Capabilities API only emits `*:read` keys (nav preflight). BE still
  // authorizes AI create on `/ai`.
  const canAnalyse = permissionAllowed(
    "incidents:read",
    capabilitiesQuery.data?.permissions,
    loadPublicEnv().VITE_SECURITY_PROVIDER
  );
  const resolved = Boolean(incident?.resolved.status);
  const escalated = Boolean(incident?.escalated.status);
  const nudgeCooling =
    incident?.nextNudgeAt != null &&
    new Date(incident.nextNudgeAt).getTime() > Date.now();
  const lockedFromSource = Boolean(
    incident?.source?.moduleType?.toLowerCase().includes("audit")
  );

  async function handleCreate(values: CreateIncidentInput | UpdateIncidentInput) {
    const payload: CreateIncidentInput = {
      ...(values as CreateIncidentInput),
      ...(createSource ? { source: createSource } : {}),
      ...(createBusinessUnitId &&
      !(values as CreateIncidentInput).businessUnitId
        ? { businessUnitId: createBusinessUnitId }
        : {}),
    };
    const result = await action.run("incident.raise", {
      save: () => createMutation.mutateAsync(payload),
      fromSaved: (saved: Incident) => ({
        ref: saved.reference,
        priority: INCIDENT_PRIORITY_LABELS[saved.priority] ?? saved.priority,
        owner: Boolean(saved.ownerId),
      }),
      subtitle: (saved) => saved.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to report incident",
    });
    if (result.status === "saved") {
      if (aliceDraft) {
        markDraftSaved(aliceDraft.key, {
          reference: result.saved.reference,
          href: `/incidents?incident=${result.saved.id}`,
        });
      }
      onCreated?.();
    }
  }

  async function handleUpdate(values: CreateIncidentInput | UpdateIncidentInput) {
    const input = values as UpdateIncidentInput;
    const closing = Boolean(incident && !incident.resolved.status && input.resolved);
    const investigating = Boolean(
      incident &&
        incident.investigation.status === "not_started" &&
        input.investigationStatus === "in_progress"
    );
    const major = closing || investigating;
    const type = closing ? "incident.close" : investigating ? "incident.investigate" : "incident.update";
    const result = await action.run(type, {
      save: () => updateMutation.mutateAsync(input),
      record: { ref: incident?.reference },
      fromSaved: (updated) => ({
        ref: updated.reference,
        ...(updated.resolutionTimeMs != null
          ? { duration: formatResolutionTime(updated.resolutionTimeMs) }
          : {}),
      }),
      subtitle: (updated) => updated.title,
      // Major moments close the panel and the popup says what happened;
      // a plain edit goes back to the details.
      close: () => (major ? onOpenChange(false) : onModeChange("view")),
      // After the popup: the list row glows and the Relyable points fly.
      afterOutcome: closing
        ? (updated) => c.medium(c.target(updated.id), { points: true, silent: true })
        : undefined,
      errorMessage: "Unable to update incident",
      stay: true,
    });
    if (result.status === "saved" && aliceDraft) {
      markDraftSaved(aliceDraft.key, {
        reference: result.saved.reference,
        href: `/incidents?incident=${result.saved.id}`,
      });
    }
  }

  async function confirmDelete() {
    if (!incidentId) return;
    const result = await action.run("incident.delete", {
      save: () => deleteMutation.mutateAsync(incidentId),
      confirmed: true,
      record: { ref: incident?.reference },
      subtitle: incident?.title,
      close: () => {
        setDeleteOpen(false);
        onDeleted?.();
        onOpenChange(false);
      },
      errorMessage: "Unable to delete incident",
      stay: true,
    });
    if (result.status === "error") setDeleteOpen(false);
  }

  async function handleEscalate() {
    if (!incidentId) return;
    await action.run("incident.escalate", {
      save: () => escalateMutation.mutateAsync(incidentId),
      record: { ref: incident?.reference },
      subtitle: incident?.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to escalate incident",
      stay: true,
    });
  }

  async function handleNudge() {
    if (!incidentId) return;
    await action.run("incident.nudge", {
      save: () => nudgeMutation.mutateAsync(incidentId),
      record: { ref: incident?.reference },
      subtitle: incident?.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to nudge owner",
    });
  }

  async function handleRemoveAttachment(attachmentId: string) {
    if (!incidentId) return;
    setRemovingAttachmentId(attachmentId);
    try {
      await removeAttachmentMutation.mutateAsync(attachmentId);
      notify.success("Attachment removed");
    } catch (error) {
      notify.fromError(error, "Unable to remove attachment");
    } finally {
      setRemovingAttachmentId(null);
    }
  }

  const title =
    mode === "create"
      ? "Raise incident"
      : mode === "edit"
        ? "Edit incident"
        : incident
          ? incident.title
          : "Incident";

  const description =
    mode === "create"
      ? "Log a new organisational incident with priority and ownership."
      : mode === "edit"
        ? resolved
          ? "This incident is resolved and cannot be edited."
          : "Update details and optionally mark as resolved. Business unit stays fixed."
        : incident?.reference;

  const formId = mode === "create" ? "incident-create" : "incident-edit";

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        footer={
          mode === "create" ? (
            <IncidentFormActions
              formId={formId}
              submitLabel="Raise incident"
              pending={pending}
              onCancel={() => onOpenChange(false)}
            />
          ) : mode === "edit" ? (
            resolved ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onModeChange("view")}
              >
                Back
              </Button>
            ) : (
              <IncidentFormActions
                formId={formId}
                submitLabel="Save"
                pending={pending}
                onCancel={() => onModeChange("view")}
              />
            )
          ) : incident ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              {!resolved ? (
                <>
                  {canAnalyse ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      onClick={() => setAliceOpen(true)}
                    >
                      <Sparkles className="size-4" />
                      Analyse
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || !incident.ownerId || nudgeCooling}
                    onClick={() => void handleNudge()}
                  >
                    Nudge
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || escalated}
                    onClick={() => void handleEscalate()}
                  >
                    Escalate
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={pending}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete
                  </Button>
                  <Button type="button" onClick={() => onModeChange("edit")}>
                    Edit
                  </Button>
                </>
              ) : null}
            </>
          ) : null
        }
      >
        {mode === "create" ? (
          <>
            {aliceDraft ? <AliceDraftNotice draft={aliceDraft.draft} /> : null}
            <IncidentForm
              key={aliceDraft?.key ?? "plain"}
              mode="create"
              formId={formId}
              pending={pending}
              hideActions
              draft={draftValues}
              submitLabel="Raise incident"
              onSubmit={handleCreate}
            />
          </>
        ) : null}

        {mode !== "create" && incidentQuery.isLoading ? (
          <IncidentDetailsLoading />
        ) : null}

        {mode !== "create" && incidentQuery.isError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {isApiClientError(incidentQuery.error)
              ? incidentQuery.error.message
              : "Unable to load incident"}
          </p>
        ) : null}

        {mode === "view" && incident ? (
          <>
            <SheetPanelTabs
              tabs={[
                { id: "details", label: "Details" },
                { id: "activity", label: "Activity" },
                { id: "lifecycle", label: "Life Cycle" },
                { id: "tasks", label: "Tasks" },
                { id: "controls", label: "Linked controls" },
              ]}
              value={panelTab}
              onChange={setPanelTab}
            />
            {panelTab === "details" ? (
              <IncidentDetails
                incident={incident}
                onActionDone={() => onOpenChange(false)}
                onRemoveAttachment={
                  !resolved
                    ? (id) => void handleRemoveAttachment(id)
                    : undefined
                }
                removingAttachmentId={removingAttachmentId}
              />
            ) : null}
            {panelTab === "activity" ? (
              <ActivityTimeline
                moduleType="incidents"
                moduleId={incident.id}
                readOnly={resolved}
                title="Activity"
              />
            ) : null}
            {panelTab === "lifecycle" ? (
              <IncidentLifecyclePanel incident={incident} />
            ) : null}
            {panelTab === "tasks" ? (
              <IncidentRelatedTasks
                incidentId={incident.id}
                businessUnitId={incident.businessUnitId}
                canLink={!resolved}
              />
            ) : null}
            {panelTab === "controls" ? (
              <IncidentLinkedControls
                incident={incident}
                canEdit={!resolved}
              />
            ) : null}
          </>
        ) : null}

        {mode === "edit" && incident ? (
          resolved ? (
            <p className="ims-alert ims-alert-info" role="status">
              This incident has been resolved and cannot be updated.
            </p>
          ) : (
            <>
              {aliceDraft ? (
                <AliceDraftNotice draft={aliceDraft.draft} currentUpdatedAt={incident.updatedAt} />
              ) : null}
              <IncidentForm
                key={aliceDraft?.key ?? "plain"}
                mode="edit"
                formId={formId}
                pending={pending}
                hideActions
                initialIncident={incident}
                draft={draftValues}
                lockedFromSource={lockedFromSource}
                submitLabel="Save"
                onSubmit={handleUpdate}
              />
            </>
          )
        ) : null}
      </AppSheet>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this incident?"
        description="The incident will be removed from the register. Linked tasks sourced from this incident will also be removed."
        confirmLabel="Delete incident"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />

      <AnalyticalAssistantSheet
        open={aliceOpen}
        onOpenChange={setAliceOpen}
        context={aliceContext}
      />
    </>
  );
}

export { IncidentSheet as IncidentDetailsSheet };
