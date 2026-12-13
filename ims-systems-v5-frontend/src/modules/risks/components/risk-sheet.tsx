import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http/errors";
import { loadPublicEnv } from "@/shared/lib/env";
import { formatDate } from "@/shared/lib/format-date";
import {
  ActivityTimeline,
  SheetPanelTabs,
} from "@/modules/activities";
import {
  AliceDraftNotice,
  AnalyticalAssistantSheet,
  buildRiskAssistantContext,
  useAliceDraftStore,
  useRegisterDraft,
} from "@/modules/ai";
import { useCurrentOrganisationQuery } from "@/modules/organisation";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import {
  signalSetupEvent,
  useSetupGuideStore,
  useSetupSignal,
} from "@/modules/setup-guide";
import {
  useCreateRiskMutation,
  useDeleteRiskMutation,
  useEscalateRiskMutation,
  useNudgeRiskMutation,
  useRiskQuery,
  useUpdateRiskMutation,
} from "../hooks/use-risks";
import {
  scoreBandLabel,
  type CreateRiskInput,
  type Risk,
  type UpdateRiskInput,
} from "../types";
import { RiskDetails, RiskDetailsLoading, RiskFormActions } from "./risk-details";
import { RiskForm, type RiskDraftValues } from "./risk-form";
import { RiskLifecyclePanel } from "./risk-lifecycle-panel";
import { RiskLinkedControls } from "./risk-linked-controls";
import { RiskRelatedTasks } from "./risk-related-tasks";
import { useCelebrate } from "@/shared/celebrate";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";

export type RiskSheetMode = "create" | "view" | "edit";

type RiskSheetProps = {
  open: boolean;
  mode: RiskSheetMode;
  riskId?: string | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: RiskSheetMode) => void;
  onCreated?: () => void;
  onDeleted?: () => void;
};

export function RiskSheet({
  open,
  mode,
  riskId,
  onOpenChange,
  onModeChange,
  onCreated,
  onDeleted,
}: RiskSheetProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("details");
  const [aliceOpen, setAliceOpen] = useState(false);
  const setLastRiskContext = useSetupGuideStore((s) => s.setLastRiskContext);

  useEffect(() => {
    if (!open || mode !== "view") setPanelTab("details");
  }, [open, mode, riskId]);

  useEffect(() => {
    if (!open) setAliceOpen(false);
  }, [open]);

  useSetupSignal("risks.analyse-opened", aliceOpen);

  const riskQuery = useRiskQuery(mode === "create" ? undefined : (riskId ?? undefined));
  const orgQuery = useCurrentOrganisationQuery(open && mode === "view");
  const capabilitiesQuery = useSecurityCapabilitiesQuery(open);
  const action = useSheetAction();
  const createMutation = useCreateRiskMutation();
  const updateMutation = useUpdateRiskMutation(riskId ?? "");
  const deleteMutation = useDeleteRiskMutation();
  const escalateMutation = useEscalateRiskMutation();
  const nudgeMutation = useNudgeRiskMutation();
  const c = useCelebrate();

  const risk = riskQuery.data;
  // A draft ALICE prepared for this form (the user still checks and saves).
  const aliceDraft = useRegisterDraft("risks", mode, riskId);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);
  const draftValues = aliceDraft?.draft.fields as RiskDraftValues | undefined;
  const aliceContext = useMemo(
    () =>
      risk
        ? buildRiskAssistantContext(
            risk,
            orgQuery.data?.name ?? "Organisation"
          )
        : null,
    [risk, orgQuery.data?.name]
  );
  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    escalateMutation.isPending ||
    nudgeMutation.isPending;

  // Capabilities API only emits `*:read` keys (nav preflight). BE still
  // authorizes AI create on `/ai`. Hide Analyse only when the user cannot
  // access Risks at all.
  const canAnalyse = permissionAllowed(
    "risks:read",
    capabilitiesQuery.data?.permissions,
    loadPublicEnv().VITE_SECURITY_PROVIDER
  );
  const mitigated = Boolean(risk?.mitigated.status);
  const escalated = Boolean(risk?.escalated.status);
  const nudgeCooling =
    risk?.nextNudgeAt != null &&
    new Date(risk.nextNudgeAt).getTime() > Date.now();
  const lockedFromSource = Boolean(
    risk?.source?.moduleType?.toLowerCase().includes("audit")
  );

  /** Values the outcome popup can say about a saved risk. */
  function describeRisk(saved: Risk) {
    return {
      ref: saved.reference,
      score: saved.currentScore.total,
      band: scoreBandLabel(saved.scoreBand).toLowerCase(),
      owner: Boolean(saved.ownerId),
      next: saved.nextReviewDate ? formatDate(saved.nextReviewDate) : undefined,
    };
  }

  async function handleCreate(values: CreateRiskInput | UpdateRiskInput) {
    const result = await action.run("risk.raise", {
      save: () => createMutation.mutateAsync(values as CreateRiskInput),
      fromSaved: describeRisk,
      subtitle: (saved) => saved.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to raise risk",
    });
    if (result.status !== "saved") return;
    const created = result.saved;
    if (aliceDraft) {
      markDraftSaved(aliceDraft.key, { reference: created.reference, href: `/risks?risk=${created.id}` });
    }
    setLastRiskContext({ riskId: created.id });
    signalSetupEvent("risks.created");
    onCreated?.();
  }

  async function handleUpdate(values: CreateRiskInput | UpdateRiskInput) {
    const before = risk;
    const input = values as UpdateRiskInput;
    const mitigating = Boolean(before && !before.mitigated.status && input.mitigated);
    const accepting = Boolean(
      before && !mitigating && !before.accepted.status && input.accepted
    );
    const major = mitigating || accepting;
    const result = await action.run(mitigating ? "risk.close" : accepting ? "risk.accept" : "risk.update", {
      save: () => updateMutation.mutateAsync(input),
      record: { ref: before?.reference },
      fromSaved: (updated) => ({ ref: updated.reference }),
      subtitle: (updated) => updated.title,
      // Major moments close the panel and the popup says what happened;
      // a plain edit goes back to the details.
      close: () => (major ? onOpenChange(false) : onModeChange("view")),
      facts: (updated) =>
        before && before.currentScore.total !== updated.currentScore.total
          ? [
              {
                label: "Risk score",
                from: before.currentScore.total,
                to: updated.currentScore.total,
                tone:
                  updated.currentScore.total < before.currentScore.total ? "good" : "bad",
              },
            ]
          : [],
      afterOutcome: major ? celebrateOnRow : undefined,
      errorMessage: "Unable to update risk",
      stay: true,
    });
    if (result.status === "saved" && aliceDraft) {
      markDraftSaved(aliceDraft.key, {
        reference: result.saved.reference,
        href: `/risks?risk=${result.saved.id}`,
      });
    }
  }

  /** After the popup: the list row glows and the Relyable points fly. */
  function celebrateOnRow(saved: Risk) {
    c.medium(c.target(saved.id), { points: true, silent: true });
  }

  async function confirmDelete() {
    if (!riskId) return;
    const result = await action.run("risk.delete", {
      save: () => deleteMutation.mutateAsync(riskId),
      confirmed: true,
      record: { ref: risk?.reference },
      subtitle: risk?.title,
      close: () => {
        setConfirmOpen(false);
        onDeleted?.();
        onOpenChange(false);
      },
      errorMessage: "Unable to delete risk",
      stay: true,
    });
    if (result.status === "error") setConfirmOpen(false);
  }

  async function handleEscalate() {
    if (!riskId) return;
    await action.run("risk.escalate", {
      save: () => escalateMutation.mutateAsync(riskId),
      record: { ref: risk?.reference },
      subtitle: risk?.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to escalate risk",
      stay: true,
    });
  }

  async function handleNudge() {
    if (!riskId) return;
    await action.run("risk.nudge", {
      save: () => nudgeMutation.mutateAsync(riskId),
      record: { ref: risk?.reference },
      subtitle: risk?.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to nudge owner",
    });
  }

  const title =
    mode === "create"
      ? "Raise risk"
      : mode === "edit"
        ? "Edit risk"
        : risk
          ? risk.title
          : "Risk";

  const description =
    mode === "create"
      ? "Record a new organisational risk with score and ownership."
      : mode === "edit"
        ? mitigated
          ? "This risk is mitigated and cannot be edited."
          : "Update details, scoring, and treatment. Business unit stays fixed."
        : risk?.reference;

  const formId = mode === "create" ? "risk-create" : "risk-edit";

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        dataTour="risks.sheet"
        footer={
          mode === "create" ? (
            <RiskFormActions
              formId={formId}
              submitLabel="Raise risk"
              pending={pending}
              onCancel={() => onOpenChange(false)}
            />
          ) : mode === "edit" ? (
            mitigated ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onModeChange("view")}
              >
                Back
              </Button>
            ) : (
              <RiskFormActions
                formId={formId}
                submitLabel="Save"
                pending={pending}
                onCancel={() => onModeChange("view")}
              />
            )
          ) : risk ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              {!mitigated ? (
                <>
                  {canAnalyse ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      data-tour="risks.analyse"
                      onClick={() => setAliceOpen(true)}
                    >
                      <Sparkles className="size-4" />
                      Analyse
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || !risk.ownerId || nudgeCooling}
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
                    onClick={() => setConfirmOpen(true)}
                  >
                    Delete
                  </Button>
                  <Button type="button" onClick={() => onModeChange("edit")}>
                    Edit
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={pending}
                  onClick={() => setConfirmOpen(true)}
                >
                  Delete
                </Button>
              )}
            </>
          ) : null
        }
      >
        {mode === "create" ? (
          <>
            {aliceDraft ? <AliceDraftNotice draft={aliceDraft.draft} /> : null}
            <RiskForm
              key={aliceDraft?.key ?? "plain"}
              mode="create"
              formId={formId}
              pending={pending}
              hideActions
              draft={draftValues}
              submitLabel="Raise risk"
              onSubmit={handleCreate}
            />
          </>
        ) : null}

        {mode !== "create" && riskQuery.isLoading ? (
          <RiskDetailsLoading />
        ) : null}

        {mode !== "create" && riskQuery.isError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {isApiClientError(riskQuery.error)
              ? riskQuery.error.message
              : "Unable to load risk"}
          </p>
        ) : null}

        {mode === "view" && risk ? (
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
              <RiskDetails
                risk={risk}
                onActionDone={() => onOpenChange(false)}
              />
            ) : null}
            {panelTab === "activity" ? (
              <ActivityTimeline
                moduleType="risks"
                moduleId={risk.id}
                title="Activity"
              />
            ) : null}
            {panelTab === "lifecycle" ? (
              <RiskLifecyclePanel risk={risk} />
            ) : null}
            {panelTab === "tasks" ? (
              <RiskRelatedTasks
                riskId={risk.id}
                businessUnitId={risk.businessUnitId}
                canLink={!mitigated}
              />
            ) : null}
            {panelTab === "controls" ? (
              <RiskLinkedControls risk={risk} canEdit={!mitigated} />
            ) : null}
          </>
        ) : null}

        {mode === "edit" && risk ? (
          mitigated ? (
            <p className="ims-alert ims-alert-info" role="status">
              This risk has been mitigated and cannot be updated.
            </p>
          ) : (
            <>
              {aliceDraft ? (
                <AliceDraftNotice draft={aliceDraft.draft} currentUpdatedAt={risk.updatedAt} />
              ) : null}
              <RiskForm
                key={aliceDraft?.key ?? "plain"}
                mode="edit"
                formId={formId}
                pending={pending}
                hideActions
                initialRisk={risk}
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
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Delete this risk?"
        description="The risk will be removed from the register. Linked tasks sourced from this risk will also be removed when Task Management is available."
        confirmLabel="Delete risk"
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
