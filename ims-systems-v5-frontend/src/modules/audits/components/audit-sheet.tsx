import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http/errors";
import { loadPublicEnv } from "@/shared/lib/env";
import { notify } from "@/shared/lib/toast";
import { formatDate } from "@/shared/lib/format-date";
import { SheetPanelTabs } from "@/modules/activities";
import {
  AliceDraftNotice,
  AnalyticalAssistantSheet,
  buildAuditAssistantContext,
  useAliceDraftStore,
  useRegisterDraft,
} from "@/modules/ai";
import { useCurrentOrganisationQuery } from "@/modules/organisation";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { useSessionSubjectId } from "@/security";
import {
  signalSetupEvent,
  useSetupGuideStore,
  useSetupSignal,
} from "@/modules/setup-guide";
import {
  useAddAuditAttachmentsMutation,
  useAuditQuery,
  useCompleteAuditMutation,
  useCreateAuditMutation,
  useDeleteAuditMutation,
  useRemoveAuditAttachmentMutation,
  useUpdateAuditMutation,
} from "../hooks/use-audits";
import type {
  Audit,
  AuditAttachmentInput,
  AuditType,
  CreateAuditInput,
  UpdateAuditInput,
} from "../types";
import { AuditDetails, AuditDetailsLoading } from "./audit-details";
import { AuditForm, AuditFormActions, type AuditDraftValues } from "./audit-form";
import { AuditLifecyclePanel } from "./audit-lifecycle-panel";
import { AuditLinkedControls } from "./audit-linked-controls";
import { AuditRelatedTasks } from "./audit-related-tasks";
import { useCelebrate } from "@/shared/celebrate";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";

export type AuditSheetMode = "create" | "view" | "edit";

type AuditSheetProps = {
  open: boolean;
  mode: AuditSheetMode;
  auditId?: string | null;
  auditType: AuditType;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: AuditSheetMode) => void;
  onCreated?: (count: number, ids: string[]) => void;
  onDeleted?: () => void;
};

/**
 * Reusable create / view / edit sheet for Audits.
 */
function plural(n: number, one: string, many: string): string | undefined {
  if (n <= 0) return undefined;
  return n === 1 ? one : many;
}

/** What completing raised elsewhere, for the outcome popup. */
function completionRecord(audit: Audit) {
  const nc = audit.identifications.length;
  const risks = audit.risks.length;
  const ofis = audit.ofis.length;
  return {
    ref: audit.reference,
    ncCount: nc || undefined,
    ncNoun: plural(nc, "non-conformity was", "non-conformities were"),
    riskCount: risks || undefined,
    riskNoun: plural(risks, "risk was", "risks were"),
    ofiCount: ofis || undefined,
    ofiNoun: plural(ofis, "improvement opportunity was", "improvement opportunities were"),
    noFindings: nc + risks + ofis === 0,
  };
}

export function AuditSheet({
  open,
  mode,
  auditId,
  auditType,
  onOpenChange,
  onModeChange,
  onCreated,
  onDeleted,
}: AuditSheetProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [removingAttachmentId, setRemovingAttachmentId] = useState<
    string | null
  >(null);
  const [panelTab, setPanelTab] = useState("details");
  const [aliceOpen, setAliceOpen] = useState(false);
  const setLastAuditContext = useSetupGuideStore((s) => s.setLastAuditContext);

  useEffect(() => {
    if (!open || mode !== "view") setPanelTab("details");
  }, [open, mode, auditId]);

  useEffect(() => {
    if (!open) setAliceOpen(false);
  }, [open]);

  useSetupSignal("audits.assist-opened", aliceOpen);

  // A schedule draft ALICE prepared (the user still checks and saves). It
  // belongs to the list of its own type.
  const aliceDraftRaw = useRegisterDraft("audits", "create");
  const aliceDraft =
    aliceDraftRaw && aliceDraftRaw.draft.fields.type === auditType ? aliceDraftRaw : null;
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);

  const auditQuery = useAuditQuery(
    mode === "create" ? undefined : (auditId ?? undefined)
  );
  const orgQuery = useCurrentOrganisationQuery(open && mode === "view");
  const capabilitiesQuery = useSecurityCapabilitiesQuery(open);
  const sessionSubjectId = useSessionSubjectId();
  const createMutation = useCreateAuditMutation();
  const updateMutation = useUpdateAuditMutation(auditId ?? "");
  const deleteMutation = useDeleteAuditMutation();
  const completeMutation = useCompleteAuditMutation();
  const c = useCelebrate();
  const action = useSheetAction();
  const addAttachmentsMutation = useAddAuditAttachmentsMutation(auditId ?? "");
  const removeAttachmentMutation = useRemoveAuditAttachmentMutation(
    auditId ?? ""
  );

  const audit = auditQuery.data;
  const aliceContext = useMemo(
    () =>
      audit
        ? buildAuditAssistantContext(
            audit,
            orgQuery.data?.name ?? "Organisation"
          )
        : null,
    [audit, orgQuery.data?.name]
  );
  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    completeMutation.isPending ||
    addAttachmentsMutation.isPending ||
    removeAttachmentMutation.isPending;

  const completed = Boolean(audit?.completed.status);
  const canComplete =
    Boolean(audit) &&
    !completed &&
    audit != null &&
    new Date(audit.startDate).getTime() <= Date.now();
  // Capabilities API only emits `*:read` keys (nav preflight). BE still
  // authorizes AI create on `/ai`. Also allow auditor/creator participants.
  const hasAuditRead = permissionAllowed(
    "audits:read",
    capabilitiesQuery.data?.permissions,
    loadPublicEnv().VITE_SECURITY_PROVIDER
  );
  const isAuditParticipant = Boolean(
    audit &&
      sessionSubjectId &&
      (audit.auditorId === sessionSubjectId ||
        audit.createdBy === sessionSubjectId)
  );
  const canAssist = hasAuditRead || isAuditParticipant;

  async function handleCreate(values: CreateAuditInput | UpdateAuditInput) {
    const result = await action.run("audit.schedule", {
      save: () => createMutation.mutateAsync(values as CreateAuditInput),
      fromSaved: (saved) => {
        const first = saved.items[0];
        const count = saved.items.length;
        return {
          ref:
            count > 1
              ? `${first?.reference ?? ""} and ${count - 1} more`
              : first?.reference,
          repeats: count > 1,
          interval: first?.interval.toLowerCase(),
          count,
          date: first ? formatDate(first.startDate) : undefined,
        };
      },
      subtitle: (saved) => saved.items[0]?.title,
      close: () => onOpenChange(false),
      // The "Scheduled" stamp on the new row plays once the popup closes.
      afterOutcome: (saved) =>
        onCreated?.(saved.items.length, saved.items.map((item) => item.id)),
      errorMessage: "Unable to schedule audit",
    });
    if (result.status !== "saved") return;
    const created = result.saved.items[0];
    if (aliceDraft && created) {
      const count = result.saved.items.length;
      markDraftSaved(aliceDraft.key, {
        reference: count > 1 ? `${created.reference} and ${count - 1} more` : created.reference,
        href: `/audits/${auditType.toLowerCase()}?audit=${created.id}`,
      });
    }
    if (created) setLastAuditContext({ auditId: created.id });
    signalSetupEvent("audits.scheduled");
  }

  async function handleUpdate(values: CreateAuditInput | UpdateAuditInput) {
    await action.run("audit.update", {
      save: () => updateMutation.mutateAsync(values as UpdateAuditInput),
      record: { ref: audit?.reference },
      close: () => onModeChange("view"),
      errorMessage: "Unable to update audit",
      stay: true,
    });
  }

  async function confirmDelete() {
    if (!auditId) return;
    const result = await action.run("audit.delete", {
      save: () => deleteMutation.mutateAsync(auditId),
      confirmed: true,
      record: { ref: audit?.reference },
      subtitle: audit?.title,
      close: () => {
        setDeleteOpen(false);
        onDeleted?.();
        onOpenChange(false);
      },
      errorMessage: "Unable to delete audit",
      stay: true,
    });
    if (result.status === "error") setDeleteOpen(false);
  }

  async function confirmComplete() {
    if (!auditId) return;
    // The ConfirmDialog has already asked.
    const result = await action.run("audit.complete", {
      save: () => completeMutation.mutateAsync(auditId),
      record: { ref: audit?.reference },
      fromSaved: (done) => completionRecord(done),
      subtitle: (done) => done.title,
      confirmed: true,
      close: () => {
        setCompleteOpen(false);
        onOpenChange(false);
      },
      // After the popup: the list row glows with a "Completed" stamp and the points fly.
      afterOutcome: (done) =>
        c.medium(c.target(done.id), { stamp: "Completed", points: true }),
      errorMessage: "Unable to complete audit",
      stay: true,
    });
    if (result.status === "error") setCompleteOpen(false);
  }

  async function handleUploadAttachments(files: AuditAttachmentInput[]) {
    if (!auditId || files.length === 0) return;
    await addAttachmentsMutation.mutateAsync(files);
  }

  async function handleRemoveAttachment(attachmentId: string) {
    if (!auditId) return;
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
      ? `Schedule ${auditType.toLowerCase()} audit`
      : mode === "edit"
        ? "Edit audit"
        : audit
          ? audit.title
          : "Audit";

  const description =
    mode === "create"
      ? "Schedule one or more audits against a business unit and compliance body."
      : mode === "edit"
        ? completed
          ? "This audit is completed and cannot be edited."
          : "Update schedule details and summary. Auditor and interval stay fixed."
        : audit?.reference;

  const formId = mode === "create" ? "audit-create" : "audit-edit";

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        dataTour="audits.sheet"
        footer={
          mode === "create" ? (
            <AuditFormActions
              formId={formId}
              submitLabel="Schedule audit"
              pending={pending}
              onCancel={() => onOpenChange(false)}
            />
          ) : mode === "edit" ? (
            completed ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onModeChange("view")}
              >
                Back
              </Button>
            ) : (
              <AuditFormActions
                formId={formId}
                submitLabel="Save"
                pending={pending}
                onCancel={() => onModeChange("view")}
              />
            )
          ) : audit ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              {!completed ? (
                <>
                  {canAssist ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      data-tour="audits.assist"
                      onClick={() => setAliceOpen(true)}
                    >
                      <Sparkles className="size-4" />
                      Assist & Verification
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={pending}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || !canComplete}
                    title={
                      !canComplete
                        ? "Cannot complete before the schedule date"
                        : undefined
                    }
                    onClick={() => setCompleteOpen(true)}
                  >
                    Complete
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
            <AuditForm
              key={aliceDraft?.key ?? "blank"}
              mode="create"
              formId={formId}
              pending={pending}
              hideActions
              fixedType={auditType}
              draft={aliceDraft?.draft.fields as AuditDraftValues | undefined}
              submitLabel="Schedule audit"
              onSubmit={handleCreate}
            />
          </>
        ) : null}

        {mode !== "create" && auditQuery.isLoading ? (
          <AuditDetailsLoading />
        ) : null}

        {mode !== "create" && auditQuery.isError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {isApiClientError(auditQuery.error)
              ? auditQuery.error.message
              : "Unable to load audit"}
          </p>
        ) : null}

        {mode === "view" && audit ? (
          <>
            <SheetPanelTabs
              tabs={[
                { id: "details", label: "Details" },
                { id: "lifecycle", label: "Life Cycle" },
                { id: "tasks", label: "Tasks" },
                { id: "controls", label: "Linked controls" },
              ]}
              value={panelTab}
              onChange={setPanelTab}
            />
            {panelTab === "details" ? (
              <AuditDetails
                audit={audit}
                onUploadAttachments={
                  !completed
                    ? (files) => handleUploadAttachments(files)
                    : undefined
                }
                onRemoveAttachment={
                  !completed
                    ? (id) => void handleRemoveAttachment(id)
                    : undefined
                }
                removingAttachmentId={removingAttachmentId}
                uploadingAttachments={addAttachmentsMutation.isPending}
              />
            ) : null}
            {panelTab === "lifecycle" ? (
              <AuditLifecyclePanel audit={audit} />
            ) : null}
            {panelTab === "tasks" ? (
              <AuditRelatedTasks
                auditId={audit.id}
                businessUnitId={audit.businessUnitId}
                canLink={!completed}
              />
            ) : null}
            {panelTab === "controls" ? (
              <AuditLinkedControls audit={audit} canEdit={!completed} />
            ) : null}
          </>
        ) : null}

        {mode === "edit" && audit ? (
          completed ? (
            <p className="ims-alert ims-alert-info" role="status">
              This audit has been completed and cannot be updated.
            </p>
          ) : (
            <AuditForm
              mode="edit"
              formId={formId}
              pending={pending}
              hideActions
              fixedType={audit.type}
              initialAudit={audit}
              submitLabel="Save"
              onSubmit={handleUpdate}
            />
          )
        ) : null}
      </AppSheet>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this audit?"
        description="The audit will be removed from the register. Linked tasks sourced from this audit will also be removed."
        confirmLabel="Delete audit"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="Complete this audit?"
        description="Findings will be promoted to Incidents and Risks. The audit will become read-only."
        confirmLabel="Mark completed"
        tone="default"
        pending={completeMutation.isPending}
        onConfirm={() => void confirmComplete()}
      />

      <AnalyticalAssistantSheet
        open={aliceOpen}
        onOpenChange={setAliceOpen}
        context={aliceContext}
      />
    </>
  );
}

export { AuditSheet as AuditDetailsSheet };
