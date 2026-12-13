import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Upload, X } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { cn } from "@/shared/lib/utils";
import { loadPublicEnv } from "@/shared/lib/env";
import { useSessionProfileUserId } from "@/security";
import { uploadFileViaHandler } from "@/modules/files";
import {
  COMPLIANCE_TOOLKIT_NAMES,
  isComplianceToolkitName,
  toolkitDisplayLabel,
} from "@/modules/compliance";
import { useCurrentOrganisationQuery } from "@/modules/organisation/hooks/use-organisations";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { signalSetupEvent } from "@/modules/setup-guide";
import { useCreateFileNodesMutation } from "../hooks/use-document-management";
import { formatDocumentDateLong, fromDateInputValue } from "../lib/format";
import { listOf, plural } from "../lib/outcomes";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { uploadDocumentFormSchema } from "../schemas";
import {
  COMPLIANCE_TOOLKIT_TO_DOCUMENT_TOOL,
  DOCUMENT_APPLICABLE_MODULE_LABELS,
  DOCUMENT_APPLICABLE_MODULES,
  DOCUMENT_COMPLIANCE_TOOL_LABELS,
  DOCUMENT_PURPOSE_LABELS,
  DOCUMENT_PURPOSES,
  purposeRequiresApproval,
  type DocumentApplicableModule,
  type DocumentComplianceTool,
  type DocumentPurpose,
} from "../types";
import { EvidenceTypeSelect } from "./evidence-type-select";
import {
  evidenceChoiceToValue,
  type EvidenceTypeChoice,
} from "../lib/evidence";
import { FileTypeIcon } from "./file-type-icon";
import { OwnerMultiSelect } from "./owner-multi-select";

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

type UploadDocumentSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repositoryId: string;
  parentNodeId: string | null;
};

export function UploadDocumentSheet({
  open,
  onOpenChange,
  repositoryId,
  parentNodeId,
}: UploadDocumentSheetProps) {
  const defaultOwnerId = useSessionProfileUserId() ?? "";
  const createMutation = useCreateFileNodesMutation(repositoryId);
  const usersQuery = useUsersQuery({ page: 1, pageSize: 100 });
  const action = useSheetAction();
  const isAuth0Mode =
    loadPublicEnv().VITE_SECURITY_PROVIDER === "auth0-openfga";
  const orgQuery = useCurrentOrganisationQuery(isAuth0Mode);

  const [files, setFiles] = useState<File[]>([]);
  const [purpose, setPurpose] = useState<DocumentPurpose>("Document");
  const [modules, setModules] = useState<DocumentApplicableModule[]>([]);
  const [complianceTools, setComplianceTools] = useState<
    DocumentComplianceTool[]
  >([]);
  const [owners, setOwners] = useState<string[]>([]);
  const [reviewDate, setReviewDate] = useState("");
  const [evidenceChoice, setEvidenceChoice] = useState<EvidenceTypeChoice>("");
  const [requireAuthorisation, setRequireAuthorisation] = useState(false);
  const [authoriserId, setAuthoriserId] = useState("");
  // Policies, procedures, processes and legal documents always need one.
  const approvalRequired = purposeRequiresApproval(purpose);
  const authorisationOn = requireAuthorisation || approvalRequired;
  const [uploading, setUploading] = useState(false);
  const [formError, setFormError] = useState<string | undefined>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const complianceSelected = modules.includes("compliancecontrols");

  const complianceStandardOptions = useMemo(() => {
    const toolkitNames = isAuth0Mode
      ? (orgQuery.data?.licences.complianceTools ?? []).filter(
          (name): name is string => isComplianceToolkitName(name)
        )
      : [...COMPLIANCE_TOOLKIT_NAMES];

    const fromToolkits = toolkitNames
      .map((name) => COMPLIANCE_TOOLKIT_TO_DOCUMENT_TOOL[name])
      .filter((code): code is DocumentComplianceTool => Boolean(code));

    // Always include any already-selected codes so the UI stays consistent.
    const merged = [...new Set([...fromToolkits, ...complianceTools])];
    return merged.length > 0
      ? merged
      : (Object.keys(DOCUMENT_COMPLIANCE_TOOL_LABELS) as DocumentComplianceTool[]);
  }, [
    isAuth0Mode,
    orgQuery.data?.licences.complianceTools,
    complianceTools,
  ]);

  const userOptions = useMemo(
    () =>
      (usersQuery.data?.items ?? []).map((row) => ({
        id: row.user.id,
        label: row.user.name?.trim() || row.user.email,
        email: row.user.email,
      })),
    [usersQuery.data]
  );

  useEffect(() => {
    if (!open || !defaultOwnerId) return;
    setOwners((current) =>
      current.length === 0 || (current.length === 1 && !current[0])
        ? [defaultOwnerId]
        : current
    );
  }, [open, defaultOwnerId]);

  function reset() {
    setFiles([]);
    setPurpose("Document");
    setModules([]);
    setComplianceTools([]);
    setOwners(defaultOwnerId ? [defaultOwnerId] : []);
    setReviewDate("");
    setEvidenceChoice("");
    setRequireAuthorisation(false);
    setAuthoriserId("");
    setFormError(undefined);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setFiles((current) => {
      const seen = new Set(current.map(fileKey));
      const next = [...current];
      for (const file of Array.from(list)) {
        const key = fileKey(file);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(file);
      }
      return next;
    });
    setFormError(undefined);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, i) => i !== index));
    setFormError(undefined);
  }

  function toggleModule(module: DocumentApplicableModule) {
    setModules((current) => {
      const next = current.includes(module)
        ? current.filter((item) => item !== module)
        : [...current, module];
      if (!next.includes("compliancecontrols")) {
        setComplianceTools([]);
      }
      return next;
    });
  }

  function toggleComplianceTool(tool: DocumentComplianceTool) {
    setComplianceTools((current) =>
      current.includes(tool)
        ? current.filter((item) => item !== tool)
        : [...current, tool]
    );
  }

  async function handleSubmit() {
    const parsed = uploadDocumentFormSchema.safeParse({
      purpose,
      applicableModules: modules,
      complianceTools: complianceSelected ? complianceTools : [],
      owners: owners.length > 0 ? owners : [defaultOwnerId],
      reviewDate: reviewDate.trim() ? reviewDate : null,
      requireAuthorisation: authorisationOn,
      authoriserId,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message);
      return;
    }
    if (files.length === 0) {
      setFormError("Select at least one file");
      return;
    }
    if (!evidenceChoice) {
      setFormError("Choose what this document proves");
      return;
    }
    const evidenceType = evidenceChoiceToValue(evidenceChoice);

    const reviewIso =
      parsed.data.reviewDate && parsed.data.reviewDate.trim()
        ? fromDateInputValue(parsed.data.reviewDate)
        : null;
    if (parsed.data.reviewDate?.trim() && !reviewIso) {
      setFormError("Select a valid review date");
      return;
    }

    setUploading(true);
    const approverId = parsed.data.requireAuthorisation ? parsed.data.authoriserId : "";
    await action.run("document.upload", {
      save: async () => {
        const payloads = [];
        for (const file of files) {
          const storageInfo = await uploadFileViaHandler(file, "general");
          payloads.push({
            storageInfo: { ...storageInfo, Size: file.size },
            purpose: parsed.data.purpose,
            applicableModules: parsed.data.applicableModules,
            complianceTools: parsed.data.complianceTools,
            owners: parsed.data.owners,
            reviewDate: reviewIso,
            evidenceType,
            authorisation: approverId ? [approverId] : [],
          });
        }
        return createMutation.mutateAsync({ parentNodeId, data: payloads });
      },
      // Nothing new, or every file waiting for its approver: say so.
      as: (saved) =>
        saved.created.length === 0
          ? "document.upload.none"
          : saved.created.every((node) => node.status === "Pending")
            ? "document.upload.approval"
            : undefined,
      record: {
        approver: approverId
          ? (userOptions.find((u) => u.id === approverId)?.label ?? "")
          : "",
        review: reviewIso ? formatDocumentDateLong(reviewIso) : "",
      },
      fromSaved: (saved) => ({
        what:
          saved.created.length === 1
            ? saved.created[0]!.name
            : plural(saved.created.length, "document"),
        skipped: listOf(saved.skipped),
      }),
      subtitle: (saved) =>
        saved.created.length === 1 ? saved.created[0]!.reference : undefined,
      close: () => {
        reset();
        onOpenChange(false);
      },
      afterOutcome: (saved) => {
        if (saved.created.length > 0) signalSetupEvent("docs.document.created");
      },
      errorMessage: "Unable to upload document",
    });
    setUploading(false);
  }

  const pending = uploading || createMutation.isPending;
  const fileCount = files.length;

  return (
    <AppSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title="Upload documents"
      description="Files go through File Handler, then register as managed documents in this folder."
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={pending}
          >
            {pending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            Upload
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormField
          label="Files"
          htmlFor="doc-files"
          required
          error={
            formError &&
            !formError.toLowerCase().includes("authoris") &&
            !formError.toLowerCase().includes("compliance standard") &&
            !formError.toLowerCase().includes("proves")
              ? formError
              : undefined
          }
          description={
            fileCount > 0
              ? `${fileCount} file${fileCount === 1 ? "" : "s"} ready to upload. Click × to remove.`
              : "You can upload multiple files in one go."
          }
        >
          <Input
            ref={fileInputRef}
            id="doc-files"
            type="file"
            multiple
            disabled={pending}
            onChange={(event) => addFiles(event.target.files)}
          />
        </FormField>

        {fileCount > 0 ? (
          <ul
            className="grid grid-cols-2 gap-2 sm:grid-cols-3"
            aria-label="Selected files"
          >
            {files.map((file, index) => (
              <li
                key={fileKey(file)}
                className="relative flex flex-col items-center gap-2 rounded-md border border-border-subtle bg-muted/20 px-2 pb-3 pt-4 text-center"
              >
                <button
                  type="button"
                  className="absolute right-1 top-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  aria-label={`Remove ${file.name}`}
                  title="Remove"
                  disabled={pending}
                  onClick={() => removeFile(index)}
                >
                  <X className="size-3.5" />
                </button>
                <FileTypeIcon
                  type="document"
                  fileName={file.name}
                  size="md"
                  className="drop-shadow-sm"
                />
                <div className="min-w-0 w-full space-y-0.5 px-1">
                  <p
                    className="truncate text-[0.75rem] font-medium text-foreground"
                    title={file.name}
                  >
                    {file.name}
                  </p>
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {formatFileSize(file.size)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        <FormField
          label="Purpose"
          htmlFor="doc-purpose"
          required
          dataTour="docs.upload.purpose"
        >
          <select
            id="doc-purpose"
            className="ims-select"
            value={purpose}
            onChange={(event) =>
              setPurpose(event.target.value as DocumentPurpose)
            }
          >
            {DOCUMENT_PURPOSES.map((value) => (
              <option key={value} value={value}>
                {DOCUMENT_PURPOSE_LABELS[value]}
              </option>
            ))}
          </select>
        </FormField>

        <FormField
          label="What does this document prove?"
          htmlFor="doc-evidence-type"
          required
          description={
            fileCount > 1
              ? "Applies to every file in this upload. Typed documents count towards your Relyable rating."
              : "Typed documents count towards your Relyable rating. Most procedures and forms are not evidence."
          }
          error={
            formError?.toLowerCase().includes("proves") ? formError : undefined
          }
        >
          <EvidenceTypeSelect
            id="doc-evidence-type"
            value={evidenceChoice}
            allowLater
            disabled={pending}
            onChange={(next) => {
              setEvidenceChoice(next);
              setFormError(undefined);
            }}
          />
        </FormField>

        <FormField
          label="Applicable modules"
          description="Used by pickers in other modules."
          dataTour="docs.upload.modules"
        >
          <div className="flex flex-wrap gap-1.5">
            {DOCUMENT_APPLICABLE_MODULES.map((module) => {
              const selected = modules.includes(module);
              return (
                <button
                  key={module}
                  type="button"
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-[0.6875rem] font-medium transition-colors",
                    selected
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border-subtle text-muted-foreground hover:bg-muted/40"
                  )}
                  onClick={() => {
                    toggleModule(module);
                    setFormError(undefined);
                  }}
                >
                  {DOCUMENT_APPLICABLE_MODULE_LABELS[module]}
                </button>
              );
            })}
          </div>
        </FormField>

        {complianceSelected ? (
          <FormField
            label="Compliance standard"
            description="Choose the standard(s) this document applies to."
            required
            error={
              formError?.toLowerCase().includes("compliance standard")
                ? formError
                : undefined
            }
          >
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-border-subtle p-2">
              {complianceStandardOptions.map((tool) => {
                const selected = complianceTools.includes(tool);
                return (
                  <button
                    key={tool}
                    type="button"
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-[0.6875rem] font-medium transition-colors",
                      selected
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-border-subtle text-muted-foreground hover:bg-muted/40"
                    )}
                    onClick={() => {
                      toggleComplianceTool(tool);
                      setFormError(undefined);
                    }}
                  >
                    {DOCUMENT_COMPLIANCE_TOOL_LABELS[tool] ??
                      toolkitDisplayLabel(tool)}
                  </button>
                );
              })}
            </div>
          </FormField>
        ) : null}

        <FormField
          label="Select owner(s)"
          required
          dataTour="docs.upload.owners"
        >
          <OwnerMultiSelect
            options={userOptions}
            value={owners}
            onChange={setOwners}
            loading={usersQuery.isLoading}
            max={5}
          />
        </FormField>

        <FormField label="Document review date" htmlFor="doc-review-date">
          <Input
            id="doc-review-date"
            type="date"
            value={reviewDate}
            onChange={(event) => setReviewDate(event.target.value)}
          />
        </FormField>

        <div className="space-y-3 rounded-md border border-border-subtle px-3 py-2.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
            <input
              type="checkbox"
              className="mt-0.5 size-3.5 accent-primary"
              checked={authorisationOn}
              aria-disabled={approvalRequired}
              onChange={(event) => {
                if (approvalRequired) return;
                const checked = event.target.checked;
                setRequireAuthorisation(checked);
                if (!checked) setAuthoriserId("");
                setFormError(undefined);
              }}
            />
            <span>
              <span className="block font-medium">Require authorisation</span>
              <span className="mt-0.5 block text-[0.75rem] text-muted-foreground">
                {approvalRequired
                  ? "Required: policies, procedures, processes and legal documents are only published once approved."
                  : "Choose who must approve before the document can be published."}
              </span>
            </span>
          </label>

          {authorisationOn ? (
            <FormField
              label="Send authorisation to"
              htmlFor="doc-authoriser"
              required
              error={
                formError?.toLowerCase().includes("authoris")
                  ? formError
                  : undefined
              }
            >
              <select
                id="doc-authoriser"
                className="ims-select"
                value={authoriserId}
                disabled={usersQuery.isLoading}
                onChange={(event) => {
                  setAuthoriserId(event.target.value);
                  setFormError(undefined);
                }}
              >
                <option value="">
                  {usersQuery.isLoading
                    ? "Loading users…"
                    : "Select a user…"}
                </option>
                {userOptions.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.label}
                    {user.email && user.email !== user.label
                      ? ` (${user.email})`
                      : ""}
                  </option>
                ))}
              </select>
            </FormField>
          ) : null}
        </div>
      </div>
    </AppSheet>
  );
}
