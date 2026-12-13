import { useRef, useState } from "react";
import { ExternalLink, Loader2, Paperclip, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { formatDate } from "@/shared/lib/format-date";
import { uploadFileViaHandler } from "../api/files";
import { AttachmentRow } from "./attachment-row";

/** Attachment shape shared by OFI, Tasks and Customers. */
export type RecordAttachment = {
  id: string;
  fileName: string;
  sizeBytes?: number;
  storageKey?: string;
  url?: string;
  uploadedAt?: string;
};

/** What a record saves after an upload. */
export type UploadedAttachment = {
  fileName: string;
  mimeType?: string;
  sizeBytes: number;
  storageKey: string;
};

/**
 * Attachment list: stored files open in the preview modal with download;
 * older link-only attachments still open their URL.
 */
export function RecordAttachmentList({
  attachments,
  onRemove,
}: {
  attachments: RecordAttachment[];
  onRemove?: (attachment: RecordAttachment) => Promise<void> | void;
}) {
  if (attachments.length === 0) {
    return <p className="ims-text-meta">No attachments.</p>;
  }
  return (
    <ul className="space-y-2">
      {attachments.map((file) => {
        const metaLine = file.uploadedAt
          ? `Added ${formatDate(file.uploadedAt)}`
          : undefined;
        if (file.storageKey) {
          return (
            <li key={file.id}>
              <AttachmentRow
                // Bucket left empty: the server uses the organisation's
                // private bucket, where these uploads are stored.
                file={{
                  Name: file.fileName,
                  Key: file.storageKey,
                  key: file.storageKey,
                  Bucket: "",
                }}
                metaLine={metaLine}
                sizeBytes={file.sizeBytes}
                onDelete={onRemove ? () => onRemove(file) : undefined}
              />
            </li>
          );
        }
        return (
          <li key={file.id}>
            <LegacyAttachmentRow
              file={file}
              metaLine={metaLine}
              onRemove={onRemove}
            />
          </li>
        );
      })}
    </ul>
  );
}

function LegacyAttachmentRow({
  file,
  metaLine,
  onRemove,
}: {
  file: RecordAttachment;
  metaLine?: string;
  onRemove?: (attachment: RecordAttachment) => Promise<void> | void;
}) {
  const [removing, setRemoving] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-md border border-border-subtle px-3 py-2">
      <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        {file.url ? (
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className="block truncate text-sm font-medium underline-offset-2 hover:underline"
          >
            {file.fileName}
          </a>
        ) : (
          <span className="block truncate text-sm font-medium">
            {file.fileName}
          </span>
        )}
        {metaLine ? (
          <p className="truncate text-xs text-muted-foreground">{metaLine}</p>
        ) : null}
      </div>
      {onRemove ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={removing}
          aria-label={`Delete ${file.fileName}`}
          onClick={async () => {
            setRemoving(true);
            try {
              await onRemove(file);
            } finally {
              setRemoving(false);
            }
          }}
        >
          {removing ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Trash2 className="size-3.5" />
          )}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * "Upload files" button: stores each picked file, then hands the saved
 * file details to the parent to attach to its record.
 */
export function AttachmentUploadButton({
  path,
  disabled = false,
  onUploaded,
}: {
  /** Storage folder, e.g. "ofi". */
  path: string;
  disabled?: boolean;
  onUploaded: (files: UploadedAttachment[]) => Promise<void> | void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFiles(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: UploadedAttachment[] = [];
      for (const file of files) {
        const meta = await uploadFileViaHandler(file, path);
        uploaded.push({
          fileName: file.name,
          mimeType: file.type || undefined,
          sizeBytes: file.size,
          storageKey: meta.Key || meta.key,
        });
      }
      await onUploaded(uploaded);
    } catch (error) {
      notify.fromError(error, "Unable to upload file");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => void handleFiles(event.target.files)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || uploading}
        onClick={() => inputRef.current?.click()}
      >
        {uploading ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Paperclip className="size-3.5" />
        )}
        {uploading ? "Uploading…" : "Upload files"}
      </Button>
    </>
  );
}
