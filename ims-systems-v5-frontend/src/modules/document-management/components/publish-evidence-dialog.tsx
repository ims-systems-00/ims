import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  DOCUMENT_EVIDENCE_LABELS,
  type DocumentEvidenceType,
  type DocumentTreeNode,
} from "../types";
import { EvidenceTypeSelect } from "./evidence-type-select";
import type { EvidenceTypeChoice } from "../lib/evidence";

type PublishEvidenceDialogProps = {
  node: DocumentTreeNode | null;
  pending?: boolean;
  onOpenChange: (open: boolean) => void;
  onApprove: (evidenceType: DocumentEvidenceType) => void | Promise<void>;
};

/**
 * Asked at publish when the document has no evidence type yet, so new
 * documents never land in the "no evidence" pile.
 */
export function PublishEvidenceDialog({
  node,
  pending = false,
  onOpenChange,
  onApprove,
}: PublishEvidenceDialogProps) {
  const [choice, setChoice] = useState<EvidenceTypeChoice>("");
  const [error, setError] = useState<string | undefined>();
  const suggestion = node?.documentData?.evidenceSuggestion ?? null;

  useEffect(() => {
    setChoice(suggestion?.type ?? "");
    setError(undefined);
  }, [node?.id, suggestion?.type]);

  async function handleApprove() {
    if (!choice || choice === "later") {
      setError("Choose what this document proves");
      return;
    }
    await onApprove(choice);
  }

  return (
    <Dialog
      open={Boolean(node)}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent showClose={!pending} className="gap-5">
        <DialogHeader>
          <DialogTitle>Approve and publish</DialogTitle>
          <DialogDescription>
            {node ? `“${node.name}” ` : ""}has no evidence type yet. Choose
            one so it counts towards your Relyable rating, or mark it as not
            evidence.
          </DialogDescription>
        </DialogHeader>
        <FormField
          label="What does this document prove?"
          htmlFor="publish-evidence-type"
          required
          error={error}
          description={
            suggestion
              ? `ALICE suggests: ${DOCUMENT_EVIDENCE_LABELS[suggestion.type]}`
              : undefined
          }
        >
          <EvidenceTypeSelect
            id="publish-evidence-type"
            value={choice}
            disabled={pending}
            onChange={(next) => {
              setChoice(next);
              setError(undefined);
            }}
          />
        </FormField>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() => void handleApprove()}
          >
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
