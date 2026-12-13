import { useState } from "react";
import { Check, ShieldAlert, X } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useSessionSubjectId } from "@/security";
import { useDecideAuthorisationMutation } from "../hooks/use-document-management";
import { decisionAction } from "../lib/outcomes";
import type { DocumentEvidenceType, DocumentTreeNode } from "../types";
import { PublishEvidenceDialog } from "./publish-evidence-dialog";

/**
 * Shown on the document page when the signed-in user has been asked to
 * approve this version: a pending upload, or a live policy / procedure /
 * process / legal document published without approval. The approval
 * request notification and email link here.
 */
export function DocumentApprovalBanner({
  repositoryId,
  node,
}: {
  repositoryId: string;
  node: DocumentTreeNode;
}) {
  const sessionSubjectId = useSessionSubjectId();
  const decideMutation = useDecideAuthorisationMutation(repositoryId);
  const action = useSheetAction();
  const [publishTarget, setPublishTarget] = useState<DocumentTreeNode | null>(
    null
  );

  const entry =
    sessionSubjectId != null &&
    (node.status === "Pending" || node.status === "Published")
      ? node.documentData?.authorisation.find(
          (item) => item.status === "Pending" && item.userId === sessionSubjectId
        )
      : undefined;
  if (!entry) return null;
  const retrospective = node.status === "Published";
  const authorisationId = entry.id;

  async function decide(
    status: "Approved" | "Rejected",
    evidenceType?: DocumentEvidenceType
  ) {
    // Approving an untyped document: ask what it proves first.
    if (
      status === "Approved" &&
      !evidenceType &&
      !node.documentData?.evidenceType
    ) {
      setPublishTarget(node);
      return;
    }
    const decision = decisionAction(node, status);
    await action.run(decision.type, {
      save: () =>
        decideMutation.mutateAsync({
          nodeId: node.id,
          authorisationId,
          status,
          evidenceType,
        }),
      record: decision.record,
      as: decision.as,
      fromSaved: decision.fromSaved,
      subtitle: node.reference,
      confirmed: Boolean(evidenceType),
      close: () => setPublishTarget(null),
      errorMessage: "Unable to update authorisation",
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3">
      <div className="flex min-w-0 items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0">
          <p className="text-[0.8125rem] font-medium text-foreground">
            Your approval has been requested
          </p>
          <p className="text-[0.75rem] text-muted-foreground">
            {retrospective
              ? "This version is already published without approval. Approving it records your approval; it stays published either way."
              : "This version is published once every approver approves it."}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={decideMutation.isPending}
          onClick={() => void decide("Approved")}
        >
          <Check className="size-3.5" />
          {retrospective ? "Approve this version" : "Approve"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={decideMutation.isPending}
          onClick={() => void decide("Rejected")}
        >
          <X className="size-3.5" />
          Reject
        </Button>
      </div>
      <PublishEvidenceDialog
        node={publishTarget}
        pending={decideMutation.isPending}
        onOpenChange={(open) => {
          if (!open) setPublishTarget(null);
        }}
        onApprove={(evidenceType) => decide("Approved", evidenceType)}
      />
    </div>
  );
}
