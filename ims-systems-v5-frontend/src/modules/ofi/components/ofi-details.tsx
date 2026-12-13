import { useState, type ReactNode } from "react";
import { notify } from "@/shared/lib/toast";
import { UserDetailsSheet } from "@/modules/users";
import { useUserQuery } from "@/modules/users/hooks/use-users";
import { useFunctionalUnitQuery } from "@/modules/functional-units/hooks/use-functional-units";
import {
  useRemoveOfiAttachmentMutation,
  useUpdateOfiMutation,
} from "../hooks/use-ofi";
import {
  AttachmentUploadButton,
  RecordAttachmentList,
  type UploadedAttachment,
} from "@/modules/files";
import type { Ofi } from "../types";
import { OfiStatusBadge } from "./ofi-badges";
import { formatDate } from "@/shared/lib/format-date";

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
  const name = query.data?.user.name ?? userId;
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

type OfiDetailsProps = {
  ofi: Ofi;
};

/**
 * Reusable OFI details for list sheets and embeddings.
 */
export function OfiDetails({ ofi }: OfiDetailsProps) {
  const [userSheetId, setUserSheetId] = useState<string | null>(null);

  const implemented = ofi.implemented.status === "Implemented";
  const updateMutation = useUpdateOfiMutation(ofi.id);
  const removeAttachmentMutation = useRemoveOfiAttachmentMutation(ofi.id);

  async function handleUploaded(files: UploadedAttachment[]) {
    try {
      await updateMutation.mutateAsync({ attachments: files });
      notify.success(
        files.length === 1 ? "Attachment added" : `${files.length} attachments added`
      );
    } catch (error) {
      notify.fromError(error, "Unable to add attachment");
    }
  }

  async function handleRemoveAttachment(attachmentId: string) {
    try {
      await removeAttachmentMutation.mutateAsync(attachmentId);
      notify.success("Attachment removed");
    } catch (error) {
      notify.fromError(error, "Unable to remove attachment");
    }
  }

  return (
    <div className="space-y-6">
      <section
        className="space-y-3 rounded-md"
        data-celebrate-id={`ofi-header:${ofi.id}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span data-celebrate-status className="inline-flex">
            <OfiStatusBadge status={ofi.displayStatus} />
          </span>
          <span className="ims-text-meta font-mono">{ofi.reference}</span>
        </div>
        <h3 className="text-base font-semibold tracking-tight">{ofi.title}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
          {ofi.opportunityForImprovement}
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Overview
        </h3>
        <dl className="ims-detail-grid">
          <Item
            label="Business unit"
            value={<BusinessUnitLabel id={ofi.businessUnitId} />}
          />
          <Item
            label="Owner"
            value={
              <UserLabel
                userId={ofi.ownerId}
                onOpen={(id) => setUserSheetId(id)}
              />
            }
          />
          <Item
            label="Raised by"
            value={
              <UserLabel
                userId={ofi.createdBy}
                onOpen={(id) => setUserSheetId(id)}
              />
            }
          />
          <Item label="Raised" value={formatDate(ofi.createdOn)} />
          <Item
            label="Estimated cost"
            value={ofi.cost != null ? ofi.cost.toLocaleString() : "—"}
          />
          {ofi.source ? (
            <Item
              label="Source"
              value={`${ofi.source.moduleType} · ${ofi.source.moduleId}`}
            />
          ) : null}
          <Item label="Updated" value={formatDate(ofi.updatedOn)} />
        </dl>
      </section>

      <section className="space-y-3">
        <h3 className="ims-text-section border-b border-border-subtle pb-2">
          Attachments
        </h3>
        <RecordAttachmentList
          attachments={ofi.attachments}
          onRemove={
            implemented ? undefined : (file) => handleRemoveAttachment(file.id)
          }
        />
        {!implemented ? (
          <AttachmentUploadButton
            path="ofi"
            disabled={updateMutation.isPending}
            onUploaded={handleUploaded}
          />
        ) : null}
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

export function OfiDetailsLoading() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true">
      <div className="h-4 w-1/3 rounded bg-surface-muted" />
      <div className="h-6 w-2/3 rounded bg-surface-muted" />
      <div className="h-20 rounded bg-surface-muted" />
    </div>
  );
}
