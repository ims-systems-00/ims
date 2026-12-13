import { useState } from "react";
import { Eye, FileText, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import {
  AttachmentRow,
  FileDropZone,
  FilePreviewModal,
  type FileMetaInfo,
} from "@/modules/files";
import { EmptyState } from "@/shared/components/empty-state";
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
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import {
  useDeleteTenderCertificateMutation,
  useDeleteTenderPolicyMutation,
  useTenderCertificatesQuery,
  useTenderPoliciesQuery,
  useTenderSettingsQuery,
  useUpsertTenderCertificateMutation,
  useUpsertTenderPolicyMutation,
} from "../hooks/use-tender";
import { formatDate } from "../lib/tender-display";
import {
  TENDER_CERTIFICATE_KINDS,
  type TenderCertificateKind,
} from "../types";
import type {
  TenderCertificate,
  TenderFileMeta,
  TenderPolicy,
} from "../types";
import { TenderExpiryBadge } from "./tender-badges";
import { PageLoader } from "@/shared/components/ims-loader";

type TenderEvidencePanelProps = {
  canEdit?: boolean;
};

function toFileMetaInfo(
  meta: TenderFileMeta | null | undefined
): FileMetaInfo | null {
  if (!meta?.Bucket) return null;
  const key = meta.Key || meta.key;
  if (!key) return null;
  return {
    Name: meta.Name || "document",
    Bucket: meta.Bucket,
    Key: key,
    key,
  };
}

function toTenderFileMeta(
  meta: FileMetaInfo,
  size?: number
): TenderFileMeta {
  return {
    Name: meta.Name,
    Bucket: meta.Bucket,
    Key: meta.Key || meta.key,
    key: meta.key || meta.Key,
    Size: size,
  };
}

function encodeFileId(meta: TenderFileMeta): string {
  return JSON.stringify(meta);
}

/** The stored file behind a row: fileMeta, or the JSON kept in fileId. */
function storedFileOf(row: {
  fileId?: string | null;
  fileName?: string | null;
  fileMeta?: TenderFileMeta | null;
}): FileMetaInfo | null {
  let meta = row.fileMeta ?? null;
  if (!meta && row.fileId?.trim().startsWith("{")) {
    try {
      meta = JSON.parse(row.fileId) as TenderFileMeta;
    } catch {
      meta = null;
    }
  }
  const info = toFileMetaInfo(meta);
  return info ? { ...info, Name: row.fileName || info.Name } : null;
}

/** File cell: opens the document full screen (preview + download). */
function EvidenceFileCell({
  row,
  onView,
}: {
  row: { fileId?: string | null; fileName?: string | null; fileMeta?: TenderFileMeta | null };
  onView: (file: FileMetaInfo) => void;
}) {
  const file = storedFileOf(row);
  const name = row.fileName || row.fileMeta?.Name;
  if (!file) {
    return name ? (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="The file isn’t stored in iMS OS">
        <FileText className="size-3.5" />
        {name}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">—</span>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="max-w-[16rem]"
      title={`View ${file.Name}`}
      onClick={() => onView(file)}
    >
      <Eye className="size-3.5 shrink-0" />
      <span className="sr-only">View </span>
      <span className="truncate">{file.Name}</span>
    </Button>
  );
}

export function TenderEvidencePanel({
  canEdit = true,
}: TenderEvidencePanelProps) {
  const [tab, setTab] = useState<"certificates" | "policies">("certificates");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [attached, setAttached] = useState<TenderFileMeta | null>(null);
  const [viewing, setViewing] = useState<FileMetaInfo | null>(null);
  const [dropKey, setDropKey] = useState(0);

  const certsQuery = useTenderCertificatesQuery();
  const policiesQuery = useTenderPoliciesQuery();
  const settingsQuery = useTenderSettingsQuery();
  const warnDays = settingsQuery.data?.certWarnDays ?? 60;

  const upsertCert = useUpsertTenderCertificateMutation();
  const deleteCert = useDeleteTenderCertificateMutation();
  const upsertPolicy = useUpsertTenderPolicyMutation();
  const deletePolicy = useDeleteTenderPolicyMutation();

  const [certForm, setCertForm] = useState({
    name: "",
    number: "",
    kind: "certificate" as TenderCertificateKind,
    coverType: "",
    coverAmount: "",
    grade: "",
    standard: "",
    issued: "",
    expires: "",
    scope: "",
  });
  const [policyForm, setPolicyForm] = useState({
    name: "",
    ref: "",
    version: "",
    reviewed: "",
    nextReview: "",
    owner: "",
    summary: "",
  });

  function resetForms() {
    setCertForm({
      name: "",
      number: "",
      kind: "certificate",
      coverType: "",
      coverAmount: "",
      grade: "",
      standard: "",
      issued: "",
      expires: "",
      scope: "",
    });
    setPolicyForm({
      name: "",
      ref: "",
      version: "",
      reviewed: "",
      nextReview: "",
      owner: "",
      summary: "",
    });
    setAttached(null);
    setDropKey((k) => k + 1);
  }

  function openCreate() {
    setEditingId(null);
    resetForms();
    setDialogOpen(true);
  }

  function openEditCert(row: TenderCertificate) {
    setEditingId(row.id);
    setCertForm({
      name: row.name,
      number: row.number ?? "",
      kind: row.kind ?? "certificate",
      coverType: row.coverType ?? "",
      coverAmount: row.coverAmount == null ? "" : String(row.coverAmount),
      grade: row.grade ?? "",
      standard: row.standard ?? "",
      issued: row.issued?.slice(0, 10) ?? "",
      expires: row.expires?.slice(0, 10) ?? "",
      scope: row.scope ?? "",
    });
    setAttached(row.fileMeta ?? null);
    setDropKey((k) => k + 1);
    setDialogOpen(true);
  }

  function openEditPolicy(row: TenderPolicy) {
    setEditingId(row.id);
    setPolicyForm({
      name: row.name,
      ref: row.ref ?? "",
      version: row.version ?? "",
      reviewed: row.reviewed?.slice(0, 10) ?? "",
      nextReview: row.nextReview?.slice(0, 10) ?? "",
      owner: row.owner ?? "",
      summary: row.summary ?? "",
    });
    setAttached(row.fileMeta ?? null);
    setDropKey((k) => k + 1);
    setDialogOpen(true);
  }

  async function handleSave() {
    try {
      const filePayload = attached
        ? {
            fileId: encodeFileId(attached),
            fileName: attached.Name,
            fileMeta: attached,
          }
        : {
            fileId: null,
            fileName: null,
            fileMeta: null,
          };

      if (tab === "certificates") {
        if (!certForm.name.trim()) {
          notify.error("Name is required");
          return;
        }
        const coverAmount =
          certForm.kind === "insurance" && certForm.coverAmount.trim()
            ? Number(certForm.coverAmount)
            : null;
        if (coverAmount !== null && !(coverAmount >= 0)) {
          notify.error("Cover amount must be a number");
          return;
        }
        await upsertCert.mutateAsync({
          id: editingId ?? undefined,
          name: certForm.name.trim(),
          number: certForm.number || undefined,
          kind: certForm.kind,
          coverType:
            certForm.kind === "insurance" ? certForm.coverType.trim() : "",
          coverAmount,
          currency: certForm.kind === "insurance" ? "GBP" : "",
          grade:
            certForm.kind === "accreditation" ? certForm.grade.trim() : "",
          standard: certForm.standard || undefined,
          issued: certForm.issued || undefined,
          expires: certForm.expires || undefined,
          scope: certForm.scope || undefined,
          ...filePayload,
        });
      } else {
        if (!policyForm.name.trim()) {
          notify.error("Name is required");
          return;
        }
        await upsertPolicy.mutateAsync({
          id: editingId ?? undefined,
          name: policyForm.name.trim(),
          ref: policyForm.ref || undefined,
          version: policyForm.version || undefined,
          reviewed: policyForm.reviewed || undefined,
          nextReview: policyForm.nextReview || undefined,
          owner: policyForm.owner || undefined,
          summary: policyForm.summary || undefined,
          ...filePayload,
        });
      }
      notify.success(editingId ? "Updated" : "Created");
      setDialogOpen(false);
    } catch (error) {
      notify.fromError(error, "Unable to save");
    }
  }

  async function handleDelete(id: string) {
    try {
      if (tab === "certificates") await deleteCert.mutateAsync(id);
      else await deletePolicy.mutateAsync(id);
      notify.success("Deleted");
    } catch (error) {
      notify.fromError(error, "Unable to delete");
    }
  }

  const pending = upsertCert.isPending || upsertPolicy.isPending;
  const loading =
    tab === "certificates" ? certsQuery.isLoading : policiesQuery.isLoading;
  const certs = certsQuery.data ?? [];
  const policies = policiesQuery.data ?? [];
  const attachedInfo = toFileMetaInfo(attached);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Evidence</h2>
          <p className="text-sm text-muted-foreground">
            Certificates and policies attached as tender evidence.
          </p>
        </div>
        {canEdit ? (
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="size-3.5" />
            Add {tab === "certificates" ? "certificate" : "policy"}
          </Button>
        ) : null}
      </div>

      <div
        className="flex flex-wrap gap-1 border-b border-border-subtle"
        role="tablist"
      >
        {(
          [
            ["certificates", "Certificates"],
            ["policies", "Policies"],
          ] as const
        ).map(([id, label]) => {
          const selected = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={cn(
                "relative px-3.5 py-2.5 text-sm font-medium transition-colors",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => setTab(id)}
            >
              {label}
              {selected ? (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
      </div>

      {loading ? (
        <PageLoader label="Loading…" />
      ) : tab === "certificates" ? (
        certs.length === 0 ? (
          <EmptyState
            title="No certificates"
            description="Add ISO and other certificates with expiry dates and upload the PDF."
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
            <table className="ims-table w-full">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Standard</th>
                  <th>Expires</th>
                  <th>Status</th>
                  <th>Document</th>
                  {canEdit ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {certs.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="font-medium">{row.name}</div>
                      <div className="ims-text-meta">{row.number || "—"}</div>
                    </td>
                    <td>{row.standard || "—"}</td>
                    <td>{formatDate(row.expires)}</td>
                    <td>
                      <TenderExpiryBadge
                        expires={row.expires}
                        warnDays={warnDays}
                      />
                    </td>
                    <td>
                      <EvidenceFileCell row={row} onView={setViewing} />
                    </td>
                    {canEdit ? (
                      <td>
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => openEditCert(row)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleDelete(row.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : policies.length === 0 ? (
        <EmptyState
          title="No policies"
          description="Add policies with next review dates and attach the document."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
          <table className="ims-table w-full">
            <thead>
              <tr>
                <th>Name</th>
                <th>Version</th>
                <th>Next review</th>
                <th>Status</th>
                <th>Document</th>
                {canEdit ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {policies.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="font-medium">{row.name}</div>
                    <div className="ims-text-meta">{row.ref || "—"}</div>
                  </td>
                  <td>{row.version || "—"}</td>
                  <td>{formatDate(row.nextReview)}</td>
                  <td>
                    <TenderExpiryBadge
                      expires={row.nextReview}
                      warnDays={warnDays}
                    />
                  </td>
                  <td>
                    <EvidenceFileCell row={row} onView={setViewing} />
                  </td>
                  {canEdit ? (
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => openEditPolicy(row)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleDelete(row.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <FilePreviewModal
        file={viewing}
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Edit" : "Add"}{" "}
              {tab === "certificates" ? "certificate" : "policy"}
            </DialogTitle>
            <DialogDescription>
              Evidence records appear in auditor packs and bid attachments.
              Upload the source PDF or Word document.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {tab === "certificates" ? (
              <>
                <FormField label="Name">
                  <Input
                    value={certForm.name}
                    onChange={(e) =>
                      setCertForm((f) => ({ ...f, name: e.target.value }))
                    }
                  />
                </FormField>
                <FormField label="Type">
                  <select
                    className="ims-field"
                    value={certForm.kind}
                    onChange={(e) =>
                      setCertForm((f) => ({
                        ...f,
                        kind: e.target.value as TenderCertificateKind,
                      }))
                    }
                  >
                    {TENDER_CERTIFICATE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k[0]!.toUpperCase() + k.slice(1)}
                      </option>
                    ))}
                  </select>
                </FormField>
                {certForm.kind === "insurance" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Cover type">
                      <Input
                        value={certForm.coverType}
                        placeholder="Employers' liability"
                        onChange={(e) =>
                          setCertForm((f) => ({
                            ...f,
                            coverType: e.target.value,
                          }))
                        }
                      />
                    </FormField>
                    <FormField label="Cover amount (£)">
                      <Input
                        type="number"
                        min={0}
                        value={certForm.coverAmount}
                        placeholder="10000000"
                        onChange={(e) =>
                          setCertForm((f) => ({
                            ...f,
                            coverAmount: e.target.value,
                          }))
                        }
                      />
                    </FormField>
                  </div>
                ) : null}
                {certForm.kind === "accreditation" ? (
                  <FormField label="Grade or level">
                    <Input
                      value={certForm.grade}
                      placeholder="Gold"
                      onChange={(e) =>
                        setCertForm((f) => ({ ...f, grade: e.target.value }))
                      }
                    />
                  </FormField>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Number">
                    <Input
                      value={certForm.number}
                      onChange={(e) =>
                        setCertForm((f) => ({ ...f, number: e.target.value }))
                      }
                    />
                  </FormField>
                  <FormField label="Standard">
                    <Input
                      value={certForm.standard}
                      onChange={(e) =>
                        setCertForm((f) => ({
                          ...f,
                          standard: e.target.value,
                        }))
                      }
                    />
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Issued">
                    <Input
                      type="date"
                      value={certForm.issued}
                      onChange={(e) =>
                        setCertForm((f) => ({ ...f, issued: e.target.value }))
                      }
                    />
                  </FormField>
                  <FormField label="Expires">
                    <Input
                      type="date"
                      value={certForm.expires}
                      onChange={(e) =>
                        setCertForm((f) => ({ ...f, expires: e.target.value }))
                      }
                    />
                  </FormField>
                </div>
                <FormField label="Scope">
                  <textarea
                    className="ims-field min-h-[80px]"
                    value={certForm.scope}
                    onChange={(e) =>
                      setCertForm((f) => ({ ...f, scope: e.target.value }))
                    }
                  />
                </FormField>
              </>
            ) : (
              <>
                <FormField label="Name">
                  <Input
                    value={policyForm.name}
                    onChange={(e) =>
                      setPolicyForm((f) => ({ ...f, name: e.target.value }))
                    }
                  />
                </FormField>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField label="Ref">
                    <Input
                      value={policyForm.ref}
                      onChange={(e) =>
                        setPolicyForm((f) => ({ ...f, ref: e.target.value }))
                      }
                    />
                  </FormField>
                  <FormField label="Version">
                    <Input
                      value={policyForm.version}
                      onChange={(e) =>
                        setPolicyForm((f) => ({
                          ...f,
                          version: e.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Owner">
                    <Input
                      value={policyForm.owner}
                      onChange={(e) =>
                        setPolicyForm((f) => ({ ...f, owner: e.target.value }))
                      }
                    />
                  </FormField>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Reviewed">
                    <Input
                      type="date"
                      value={policyForm.reviewed}
                      onChange={(e) =>
                        setPolicyForm((f) => ({
                          ...f,
                          reviewed: e.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Next review">
                    <Input
                      type="date"
                      value={policyForm.nextReview}
                      onChange={(e) =>
                        setPolicyForm((f) => ({
                          ...f,
                          nextReview: e.target.value,
                        }))
                      }
                    />
                  </FormField>
                </div>
                <FormField label="Summary">
                  <textarea
                    className="ims-field min-h-[80px]"
                    value={policyForm.summary}
                    onChange={(e) =>
                      setPolicyForm((f) => ({
                        ...f,
                        summary: e.target.value,
                      }))
                    }
                  />
                </FormField>
              </>
            )}

            <FormField
              label={
                tab === "certificates"
                  ? "Certificate file"
                  : "Policy document"
              }
            >
              {attachedInfo ? (
                <AttachmentRow
                  file={attachedInfo}
                  sizeBytes={attached?.Size}
                  onDelete={
                    canEdit
                      ? () => {
                          setAttached(null);
                          setDropKey((k) => k + 1);
                        }
                      : undefined
                  }
                />
              ) : canEdit ? (
                <FileDropZone
                  key={dropKey}
                  path="tender"
                  multiple={false}
                  accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                  disabled={pending}
                  onUploaded={(meta, file) => {
                    setAttached(toTenderFileMeta(meta, file.size));
                  }}
                  onRemoved={() => setAttached(null)}
                />
              ) : (
                <p className="text-xs text-muted-foreground">No file attached.</p>
              )}
            </FormField>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => void handleSave()}
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
