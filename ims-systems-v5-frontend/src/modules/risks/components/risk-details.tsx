import { Button } from "@/shared/components/ui/button";
import { AttachmentRow, deleteStoredFile } from "@/modules/files";
import { notify } from "@/shared/lib/toast";
import { UserDetailsSheet } from "@/modules/users";
import { useUserQuery } from "@/modules/users/hooks/use-users";
import { useFunctionalUnitQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { CategoryLabel } from "@/modules/tags-and-categories";
import { useInventoryAssetQuery } from "@/modules/inventory/hooks/use-inventory";
import { useState, type ReactNode } from "react";
import {
  useMarkRiskReviewedMutation,
  useRemoveRiskAttachmentMutation,
} from "../hooks/use-risks";
import { RiskScoreAssessment } from "./risk-score-assessment";
import { RiskScoreBadge, RiskStatusBadge } from "./risk-badges";
import type { Risk } from "../types";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { formatDate } from "@/shared/lib/format-date";

/** Related equipment as "NE-0012 Forklift" (R7); older links name the old register. */
function RelatedEquipment({ assetId }: { assetId?: string | null }) {
  const query = useInventoryAssetQuery(assetId ?? undefined);
  if (!assetId) return <>—</>;
  if (query.isLoading) return <>…</>;
  if (query.data) return <>{`${query.data.tag} ${query.data.name}`}</>;
  return <span className="text-muted-foreground">Old register asset (not in Inventory)</span>;
}

/** Next review date with a one-click "Mark reviewed" (ISO 6.1). */
function ReviewDue({
  risk,
  onActionDone,
}: {
  risk: Risk;
  onActionDone?: () => void;
}) {
  const markReviewed = useMarkRiskReviewedMutation();
  const action = useSheetAction();
  const overdue =
    risk.nextReviewDate !== null &&
    risk.nextReviewDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={overdue ? "font-medium text-destructive" : undefined}>
        {risk.nextReviewDate ? formatDate(risk.nextReviewDate) : "Not scheduled"}
        {overdue ? " (overdue)" : ""}
      </span>
      <span className="text-muted-foreground">
        · every {risk.reviewIntervalMonths} months
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7"
        disabled={markReviewed.isPending || action.pending}
        onClick={() =>
          void action.run("risk.review", {
            save: () => markReviewed.mutateAsync(risk.id),
            record: { ref: risk.reference, wasOverdue: overdue },
            fromSaved: (next) => ({
              next: next.nextReviewDate ? formatDate(next.nextReviewDate) : undefined,
            }),
            subtitle: risk.title,
            close: onActionDone,
            errorMessage: "Unable to mark reviewed",
            stay: true,
          })
        }
      >
        {markReviewed.isPending ? "Saving…" : "Mark reviewed"}
      </Button>
    </span>
  );
}

function Item({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <>
      <dt className="ims-detail-label">{label}</dt>
      <dd className="ims-detail-value break-words">{value ?? "—"}</dd>
    </>
  );
}

function OwnerLabel({
  ownerId,
  onOpen,
}: {
  ownerId?: string;
  onOpen: (id: string) => void;
}) {
  const query = useUserQuery(ownerId, Boolean(ownerId));
  if (!ownerId) return <>—</>;
  const name = query.data?.user.name ?? ownerId;
  return (
    <button
      type="button"
      className="text-left font-medium text-foreground underline-offset-2 hover:underline"
      onClick={() => onOpen(ownerId)}
    >
      {name}
    </button>
  );
}

function BusinessUnitLabel({ id }: { id?: string }) {
  const query = useFunctionalUnitQuery(id);
  if (!id) return <>—</>;
  return <>{query.data?.name ?? id}</>;
}

export function RiskDetails({
  risk,
  onActionDone,
}: {
  risk: Risk;
  /** Closes the panel after a one-click action (e.g. Mark reviewed). */
  onActionDone?: () => void;
}) {
  const [ownerSheetId, setOwnerSheetId] = useState<string | null>(null);
  const removeAttachment = useRemoveRiskAttachmentMutation(risk.id);

  async function handleDeleteAttachment(attachmentId: string) {
    const attachment = risk.attachments.find((file) => file.id === attachmentId);
    // Parent record first (source of truth), then best-effort storage cleanup.
    await removeAttachment.mutateAsync(attachmentId);
    if (attachment?.storageKey && attachment.bucket) {
      try {
        await deleteStoredFile({
          key: attachment.storageKey,
          bucket: attachment.bucket,
        });
      } catch {
        notify.error(
          "Attachment removed, but stored file cleanup failed"
        );
      }
    }
    notify.success("Attachment removed");
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <RiskStatusBadge status={risk.displayStatus} />
          <RiskScoreBadge
            total={risk.currentScore.total}
            band={risk.scoreBand}
          />
          <span className="ims-text-meta font-mono">{risk.reference}</span>
        </div>
        <h3 className="text-base font-semibold tracking-tight">{risk.title}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
          {risk.description}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Overview
        </h3>
        <dl className="ims-detail-grid">
          <Item label="Type" value={risk.type} />
          <Item
            label="Business unit"
            value={<BusinessUnitLabel id={risk.businessUnitId} />}
          />
          <Item
            label="Owner"
            value={
              <OwnerLabel
                ownerId={risk.ownerId}
                onOpen={(id) => setOwnerSheetId(id)}
              />
            }
          />
          <Item label="Related equipment" value={<RelatedEquipment assetId={risk.assetId} />} />
          <Item
            label="Category"
            value={<CategoryLabel categoryId={risk.categoryId} showPrefix={false} />}
          />
          <Item label="Area" value={risk.area || "—"} />
          <Item
            label="Next review"
            value={<ReviewDue risk={risk} onActionDone={onActionDone} />}
          />
          <Item label="Last reviewed" value={formatDate(risk.lastReviewedOn)} />
          <Item label="Raised" value={formatDate(risk.raisedOn)} />
          <Item label="Updated" value={formatDate(risk.updatedOn)} />
          {risk.source ? (
            <Item
              label="Source"
              value={`${risk.source.moduleType} · ${risk.source.moduleId}`}
            />
          ) : null}
        </dl>
      </section>

      <section
        className="space-y-3 rounded-md"
        data-celebrate-id={`risk-assessment:${risk.id}`}
      >
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Assessment
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <RiskScoreAssessment
            score={risk.currentScore}
            band={risk.scoreBand}
            label="Current"
          />
          <div className="rounded-sm border border-border-subtle bg-surface-muted/40 p-3">
            <p className="ims-text-label">Initial (when raised)</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {risk.initialScore.total}
            </p>
            <p className="ims-text-meta mt-1 tabular-nums">
              L {risk.initialScore.likelihood} × C{" "}
              {risk.initialScore.consequence}
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Treatment
        </h3>
        <dl className="ims-detail-grid">
          <Item
            label="Mitigation"
            value={risk.mitigationText?.trim() || "—"}
          />
          <Item
            label="Mitigated"
            value={
              risk.mitigated.status
                ? `Yes · ${formatDate(risk.mitigated.on)}`
                : "No"
            }
          />
          <Item
            label="Acceptance"
            value={risk.acceptanceRationale?.trim() || "—"}
          />
          <Item label="Decision maker" value={risk.decisionMaker ?? "—"} />
          <Item
            label="Accepted"
            value={
              risk.accepted.status
                ? `Yes · ${formatDate(risk.accepted.on)}`
                : "No"
            }
          />
          <Item
            label="Escalated"
            value={
              risk.escalated.status
                ? `Yes · ${formatDate(risk.escalated.on)}`
                : "No"
            }
          />
        </dl>
      </section>

      {risk.attachments.length > 0 ? (
        <section className="space-y-2">
          <h3 className="ims-text-section border-b border-border-subtle pb-2">
            Attachments
          </h3>
          <div className="space-y-2">
            {risk.attachments.map((file) =>
              file.storageKey && file.bucket ? (
                <AttachmentRow
                  key={file.id}
                  file={{
                    Name: file.fileName,
                    Key: file.storageKey,
                    key: file.storageKey,
                    Bucket: file.bucket,
                  }}
                  sizeBytes={file.sizeBytes}
                  metaLine={
                    file.uploadedAt
                      ? `Uploaded on ${formatDate(file.uploadedAt)}`
                      : undefined
                  }
                  onDelete={() => handleDeleteAttachment(file.id)}
                />
              ) : (
                <p key={file.id} className="text-sm">
                  {file.fileName}
                </p>
              )
            )}
          </div>
        </section>
      ) : null}

      <UserDetailsSheet
        userId={ownerSheetId}
        open={Boolean(ownerSheetId)}
        onOpenChange={(open) => {
          if (!open) setOwnerSheetId(null);
        }}
      />
    </div>
  );
}

export function RiskDetailsLoading() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-4 w-1/3 rounded bg-surface-muted" />
      <div className="h-6 w-2/3 rounded bg-surface-muted" />
      <div className="h-20 rounded bg-surface-muted" />
    </div>
  );
}

export function RiskFormActions({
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
      <Button
        type="submit"
        form={formId}
        disabled={pending}
        data-tour="risks.submit"
      >
        {pending ? "Saving…" : submitLabel}
      </Button>
    </>
  );
}
