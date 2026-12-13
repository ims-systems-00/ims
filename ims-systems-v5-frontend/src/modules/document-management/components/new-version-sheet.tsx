import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { Button } from "@/shared/components/ui/button";
import { FormField } from "@/shared/components/form-field";
import { Input } from "@/shared/components/ui/input";
import { Textarea } from "@/shared/components/ui/textarea";
import { useSessionSubjectId } from "@/security";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { listOf } from "../lib/outcomes";
import { newVersionFileProblem, versionRoute } from "../lib/version-upload";
import { uploadFileViaHandler } from "@/modules/files";
import {
  useAddDocumentVersionMutation,
  useRevisePendingDocumentMutation,
} from "../hooks/use-document-management";
import type { DocumentTreeNode } from "../types";

type NewVersionSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repositoryId: string;
  node: DocumentTreeNode | null;
  mode: "version" | "revision";
};

export function NewVersionSheet({
  open,
  onOpenChange,
  repositoryId,
  node,
  mode,
}: NewVersionSheetProps) {
  const sessionSubjectId = useSessionSubjectId();
  const versionMutation = useAddDocumentVersionMutation(repositoryId);
  const revisionMutation = useRevisePendingDocumentMutation(repositoryId);
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const action = useSheetAction();
  const [file, setFile] = useState<File | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const [fileError, setFileError] = useState<string | undefined>();
  const [approverId, setApproverId] = useState("");
  const [approverError, setApproverError] = useState<string | undefined>();
  // R11: a failed save keeps the sheet open and says why, here.
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsNote = mode === "version";
  const currentName = node?.documentData?.storageInfo?.Name || node?.name;
  const version = (node?.documentData?.dvID ?? 0) + 1;

  const route = versionRoute({
    purpose: node?.documentData?.purpose,
    priorAuthoriserIds:
      node?.documentData?.authorisation?.map((entry) => entry.userId) ?? [],
    chosenApproverId: approverId || null,
  });
  const askApprover =
    mode === "version" &&
    (route.kind === "needs-approver" ||
      (route.kind === "approval" && Boolean(approverId)));
  const approverOptions = useMemo(
    () =>
      (usersQuery.data?.items ?? [])
        .map((row) => ({ id: row.user.id, label: row.user.name?.trim() || row.user.email }))
        .filter((u) => u.id !== sessionSubjectId),
    [usersQuery.data, sessionSubjectId]
  );

  function reset() {
    setFile(null);
    setChangeNote("");
    setNoteError(undefined);
    setFileError(undefined);
    setApproverId("");
    setApproverError(undefined);
    setServerError(null);
  }

  async function handleSubmit() {
    if (!node) return;
    const problem = newVersionFileProblem(file, currentName);
    if (problem) {
      setFileError(problem);
      return;
    }
    if (needsNote && changeNote.trim().length < 3) {
      setNoteError("Describe what changed in this version");
      return;
    }
    if (mode === "version" && route.kind === "needs-approver") {
      setApproverError(
        "This document's purpose needs an approval before a version is published. Choose who approves it."
      );
      return;
    }
    setServerError(null);
    setBusy(true);
    const upload = async () => ({
      ...(await uploadFileViaHandler(file!, "general")),
      Size: Math.round(file!.size),
    });
    const close = () => {
      onOpenChange(false);
      reset();
    };
    const result =
      mode === "revision"
        ? await action.run("document.revision", {
            save: async () =>
              revisionMutation.mutateAsync({ nodeId: node.id, storageInfo: await upload() }),
            close,
            errorMessage: "Unable to revise document",
          })
        : await action.run("document.version", {
            // The form is the confirmation: it asked for the file and the note.
            confirmed: true,
            save: async () =>
              versionMutation.mutateAsync({
                nodeId: node.id,
                parentNodeId: node.parentNodeId,
                storageInfo: await upload(),
                changeNote: changeNote.trim(),
                owners: node.documentData?.owners,
                authorisation: route.kind === "approval" ? route.authoriserIds : [],
              }),
            // R11: an approval route leaves the old version live until approved.
            as: (saved) => (saved?.status === "Pending" ? "document.version.approval" : undefined),
            record: {
              title: node.name,
              version: String(version),
              previous: version > 1 ? String(version - 1) : "",
              note: changeNote.trim(),
              approvers:
                route.kind === "approval"
                  ? `${listOf(
                      route.authoriserIds.map((id) => {
                        const row = usersQuery.data?.items.find((r) => r.user.id === id);
                        return row?.user.name?.trim() || row?.user.email || "An approver";
                      })
                    )} ${route.authoriserIds.length === 1 ? "was" : "were"}`
                  : "",
            },
            subtitle: node.reference,
            close,
            errorMessage: "Unable to create new version",
          });
    if (result.status === "error") {
      const error = result.error;
      setServerError(
        error instanceof Error && error.message ? error.message : "Unable to save this version"
      );
    }
    setBusy(false);
  }

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title={mode === "revision" ? "Revise pending file" : "Upload new version"}
      description={
        node
          ? mode === "revision"
            ? `Replace the file for pending “${node.name}”.`
            : `Create the next version of “${node.name}”.`
          : "Select a document first."
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!node || busy}
            onClick={() => void handleSubmit()}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {mode === "revision" ? "Revise" : "Create version"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {serverError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {serverError}
          </p>
        ) : null}
        <FormField
          label="File"
          htmlFor="new-version-file"
          required
          error={fileError}
          description={
            currentName
              ? `Any name, same file type as the current version (${currentName}).`
              : undefined
          }
        >
          <Input
            id="new-version-file"
            type="file"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              setFile(next);
              setServerError(null);
              setFileError(next ? (newVersionFileProblem(next, currentName) ?? undefined) : undefined);
            }}
          />
        </FormField>
        {needsNote ? (
          <FormField
            label="What changed?"
            htmlFor="new-version-note"
            required
            error={noteError}
            description="Kept in the version history with the file's SHA-256, author and approver."
          >
            <Textarea
              id="new-version-note"
              rows={4}
              maxLength={2000}
              value={changeNote}
              onChange={(event) => {
                setChangeNote(event.target.value);
                setNoteError(undefined);
              }}
            />
          </FormField>
        ) : null}
        {mode === "version" ? (
          askApprover ? (
            <FormField
              label="Approver"
              htmlFor="new-version-approver"
              required
              error={approverError}
              description={`Version ${version} is published once they approve it; version ${version - 1} stays live until then.`}
            >
              <select
                id="new-version-approver"
                className="ims-select"
                value={approverId}
                onChange={(event) => {
                  setApproverId(event.target.value);
                  setApproverError(undefined);
                }}
              >
                <option value="">Choose who approves it</option>
                {approverOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </FormField>
          ) : (
            <p className="ims-text-meta" role="note">
              {route.kind === "approval"
                ? `Goes to the previous approvers. Version ${version - 1} stays live until it is approved.`
                : `Publishes as version ${version} straight away (this purpose needs no approval).`}
            </p>
          )
        ) : null}
      </div>
    </AppSheet>
  );
}
