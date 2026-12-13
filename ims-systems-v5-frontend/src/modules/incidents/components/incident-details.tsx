import { useState, type ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";
import { UserDetailsSheet } from "@/modules/users";
import { useUserQuery } from "@/modules/users/hooks/use-users";
import { displayUserLabel } from "@/modules/users/lib/display-user";
import { useFunctionalUnitQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { CategoryLabel } from "@/modules/tags-and-categories";
import {
  IncidentPriorityBadge,
  IncidentStatusBadge,
} from "./incident-badges";
import {
  INVESTIGATION_LABELS,
  formatResolutionTime,
  type Incident,
} from "../types";
import { useStartInvestigationMutation } from "../hooks/use-incidents";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { formatDate, formatDateTime } from "@/shared/lib/format-date";

/** Investigation status with one-click start (ISO 10.2). */
function InvestigationStatusValue({
  incident,
  onActionDone,
}: {
  incident: Incident;
  onActionDone?: () => void;
}) {
  const start = useStartInvestigationMutation();
  const action = useSheetAction();
  const { status } = incident.investigation;
  const canStart = status === "not_started" && !incident.resolved.status;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={canStart ? "font-medium text-warning-foreground" : undefined}>
        {incident.resolved.status && status === "not_started"
          ? "Closed with resolution"
          : INVESTIGATION_LABELS[status]}
      </span>
      {canStart ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7"
          disabled={start.isPending || action.pending}
          onClick={() =>
            void action.run("incident.investigate", {
              save: () => start.mutateAsync(incident.id),
              record: { ref: incident.reference },
              subtitle: incident.title,
              close: onActionDone,
              errorMessage: "Unable to start investigation",
              stay: true,
            })
          }
        >
          {start.isPending ? "Starting…" : "Start investigation"}
        </Button>
      ) : null}
    </span>
  );
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <dt className="ims-detail-label">{label}</dt>
      <dd className="ims-detail-value break-words">{value ?? "—"}</dd>
    </>
  );
}

function UserLabel({
  userId,
  onOpen,
}: {
  userId?: string | null;
  onOpen: (id: string) => void;
}) {
  const query = useUserQuery(userId ?? undefined, Boolean(userId));
  if (!userId) return <>—</>;
  const name = displayUserLabel({
    userId,
    name: query.data?.user.name,
    loading: query.isLoading,
    missing: query.isError,
  });
  const canOpen = /^[a-fA-F0-9]{24}$/.test(userId);
  if (!canOpen) return <span>{name}</span>;
  return (
    <button
      type="button"
      className="text-left font-medium text-foreground underline-offset-2 hover:underline"
      onClick={() => onOpen(userId)}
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

type IncidentDetailsProps = {
  /** Closes the panel after a one-click action (e.g. Start investigation). */
  onActionDone?: () => void;
  incident: Incident;
  onRemoveAttachment?: (attachmentId: string) => void;
  removingAttachmentId?: string | null;
};

/**
 * Reusable incident details presentation for list sheets and embeddings.
 */
export function IncidentDetails({
  incident,
  onRemoveAttachment,
  removingAttachmentId,
  onActionDone,
}: IncidentDetailsProps) {
  const [userSheetId, setUserSheetId] = useState<string | null>(null);
  const isResolved = incident.resolved.status;

  return (
    <div className="space-y-6">
      <section
        className="space-y-3 rounded-md"
        data-celebrate-id={`incident-header:${incident.id}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span data-celebrate-status className="inline-flex">
            <IncidentStatusBadge status={incident.displayStatus} />
          </span>
          <IncidentPriorityBadge priority={incident.priority} />
          <span className="ims-text-meta font-mono">{incident.reference}</span>
        </div>
        <h3 className="text-base font-semibold tracking-tight">
          {incident.title}
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
          {incident.description}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Overview
        </h3>
        <dl className="ims-detail-grid">
          <Item
            label="Business unit"
            value={<BusinessUnitLabel id={incident.businessUnitId} />}
          />
          <Item
            label="Owner"
            value={
              <UserLabel
                userId={incident.ownerId}
                onOpen={(id) => setUserSheetId(id)}
              />
            }
          />
          <Item
            label="Raised by"
            value={
              <UserLabel
                userId={incident.raisedBy}
                onOpen={(id) => setUserSheetId(id)}
              />
            }
          />
          <Item label="Type" value={incident.incidentType ?? "—"} />
          <Item
            label="Occurred"
            value={formatDate(incident.occurredOn ?? incident.raisedOn)}
          />
          <Item label="Area" value={incident.area || "—"} />
          <Item
            label="Investigation"
            value={
              <InvestigationStatusValue
                incident={incident}
                onActionDone={onActionDone}
              />
            }
          />
          {incident.investigation.rootCause ? (
            <Item label="Root cause" value={incident.investigation.rootCause} />
          ) : null}
          {incident.investigation.lessonsLearned ? (
            <Item label="Lessons learned" value={incident.investigation.lessonsLearned} />
          ) : null}
          <Item label="Raised" value={formatDate(incident.raisedOn)} />
          <Item label="Updated" value={formatDate(incident.updatedOn)} />
          <Item label="Privacy" value={incident.privacy} />
          <Item
            label="Notification method"
            value={incident.methodOfNotification?.trim() || "—"}
          />
          <Item
            label="Affected service"
            value={incident.affectedService?.trim() || "—"}
          />
          <Item
            label="Category"
            value={
              <CategoryLabel
                categoryId={incident.categoryId}
                showPrefix={false}
              />
            }
          />
          {incident.source ? (
            <Item
              label="Source"
              value={`${incident.source.moduleType} · ${incident.source.moduleId}`}
            />
          ) : null}
          {isResolved ? (
            <Item
              label="Resolution time"
              value={formatResolutionTime(incident.resolutionTimeMs)}
            />
          ) : null}
        </dl>
      </section>

      {(incident.resolution || isResolved) && (
        <section className="space-y-2">
          <h3 className="ims-text-section border-b border-border-subtle pb-2">
            Resolution
          </h3>
          <p className="text-sm leading-relaxed whitespace-pre-wrap">
            {incident.resolution?.trim() || "—"}
          </p>
          <dl className="ims-detail-grid">
            <Item
              label="Resolved by"
              value={
                <UserLabel
                  userId={incident.resolved.by}
                  onOpen={(id) => setUserSheetId(id)}
                />
              }
            />
            <Item
              label="Resolved on"
              value={formatDateTime(incident.resolved.on)}
            />
          </dl>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Attachments
        </h3>
        {incident.attachments.length === 0 ? (
          <p className="ims-text-meta">No attachments.</p>
        ) : (
          <ul className="space-y-2">
            {incident.attachments.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border-subtle px-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  {file.url ? (
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {file.fileName}
                    </a>
                  ) : (
                    <span className="font-medium">{file.fileName}</span>
                  )}
                  <p className="ims-text-meta">
                    Added {formatDate(file.uploadedAt)}
                  </p>
                </div>
                {!isResolved && onRemoveAttachment ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={removingAttachmentId === file.id}
                    onClick={() => onRemoveAttachment(file.id)}
                  >
                    {removingAttachmentId === file.id ? "Removing…" : "Remove"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <UserDetailsSheet
        userId={userSheetId}
        open={Boolean(userSheetId)}
        onOpenChange={(open) => {
          if (!open) setUserSheetId(null);
        }}
      />
    </div>
  );
}

export function IncidentDetailsLoading() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true">
      <div className="h-4 w-1/3 rounded bg-surface-muted" />
      <div className="h-6 w-2/3 rounded bg-surface-muted" />
      <div className="h-20 rounded bg-surface-muted" />
    </div>
  );
}
