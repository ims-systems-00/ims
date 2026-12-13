import { Copy, Download, Eye } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { StatusBadge } from "@/shared/components/status-badge";
import { notify } from "@/shared/lib/toast";
import {
  downloadFile,
  FilePreviewModal,
  type SignedFileSource,
} from "@/modules/files";
import { documentFileSource } from "../lib/document-files";
import { useNodeVersionsQuery } from "../hooks/use-document-management";
import { formatDocumentDate } from "../lib/format";
import { purposeRequiresApproval, type DocumentTreeNode } from "../types";
import { PageLoader } from "@/shared/components/ims-loader";

function statusTone(status: string) {
  if (status === "Published") return "success" as const;
  if (status === "Pending") return "warning" as const;
  if (status === "Rejected") return "destructive" as const;
  return "neutral" as const;
}


function approverText(
  version: DocumentTreeNode,
  userNames: Record<string, string>
): { text: string; tone: "ok" | "wait" | "warn" | "none" } {
  const auth = version.documentData?.authorisation ?? [];
  const name = (id: string) => userNames[id] ?? id;
  const approved = auth.filter((entry) => entry.status === "Approved");
  if (auth.length > 0 && approved.length === auth.length) {
    return {
      tone: "ok",
      text: approved
        .map((entry) =>
          entry.handledOn
            ? `${name(entry.userId)}, ${formatDocumentDate(entry.handledOn)}`
            : name(entry.userId)
        )
        .join("; "),
    };
  }
  const rejected = auth.find((entry) => entry.status === "Rejected");
  if (rejected) return { tone: "none", text: `Rejected by ${name(rejected.userId)}` };
  const waiting = auth.filter((entry) => entry.status === "Pending");
  if (waiting.length > 0) {
    return {
      tone: "wait",
      text: `Awaiting ${waiting.map((entry) => name(entry.userId)).join(", ")}`,
    };
  }
  // R10: say why there is no approval instead of a bare "Not approved".
  if (purposeRequiresApproval(version.documentData?.purpose)) {
    return {
      tone: "warn",
      text:
        version.status === "Published"
          ? "Published without approval"
          : "Not approved",
    };
  }
  return { tone: "none", text: "No approval required" };
}

/** Full version history (every version, its file, SHA-256, note, author, approver). */
export function DocumentVersionsPanel({
  repositoryId,
  nodeId,
  userNames,
}: {
  repositoryId: string;
  nodeId: string;
  userNames: Record<string, string>;
}) {
  const versionsQuery = useNodeVersionsQuery(repositoryId, nodeId);
  const [preview, setPreview] = useState<SignedFileSource | null>(null);

  if (versionsQuery.isLoading) {
    return (
      <PageLoader
        label="Loading versions…"
        className="rounded-xl border border-border-subtle bg-card"
      />
    );
  }
  if (versionsQuery.isError || !versionsQuery.data) {
    return (
      <div className="rounded-xl border border-border-subtle bg-card px-4 py-10 text-sm text-muted-foreground">
        Versions could not be loaded.
      </div>
    );
  }

  const versions = [...versionsQuery.data].sort(
    (a, b) => (b.documentData?.dvID ?? 0) - (a.documentData?.dvID ?? 0)
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-border-subtle bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border-subtle text-left text-xs text-muted-foreground">
            <th className="px-4 py-3 font-medium">Version</th>
            <th className="px-4 py-3 font-medium">Change</th>
            <th className="px-4 py-3 font-medium">Author</th>
            <th className="px-4 py-3 font-medium">Approved by</th>
            <th className="px-4 py-3 font-medium">SHA-256</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3 font-medium">File</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((version) => {
            const meta = documentFileSource(repositoryId, version);
            const approver = approverText(version, userNames);
            const checksum = version.documentData?.checksum ?? null;
            const note = version.documentData?.changeNote?.trim();
            return (
              <tr
                key={version.id}
                className="border-b border-border-subtle align-top last:border-0"
              >
                <td className="px-4 py-3 tabular-nums">
                  {version.id === nodeId ? (
                    <>
                      v{version.documentData?.dvID || "—"}
                      <span className="ml-2 text-xs text-muted-foreground">
                        (viewing)
                      </span>
                    </>
                  ) : (
                    // Each version is its own node: open it to see its
                    // activities, signatures and audit trail.
                    <Link
                      to={`/documents/repositories/${repositoryId}/nodes/${version.id}?tab=overview`}
                      className="font-medium text-primary hover:underline"
                      title="Open this version"
                    >
                      v{version.documentData?.dvID || "—"}
                    </Link>
                  )}
                </td>
                <td className="max-w-xs px-4 py-3">
                  {note ? (
                    <span className="whitespace-pre-line">{note}</span>
                  ) : (
                    <span className="text-muted-foreground">No note</span>
                  )}
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  <span className="text-foreground">
                    {userNames[version.createdBy] ?? version.createdBy}
                  </span>
                  <br />
                  {formatDocumentDate(version.createdOn)}
                </td>
                <td
                  className={
                    approver.tone === "ok"
                      ? "px-4 py-3"
                      : approver.tone === "wait" || approver.tone === "warn"
                        ? "px-4 py-3 text-warning"
                        : "px-4 py-3 text-muted-foreground"
                  }
                >
                  {approver.text}
                </td>
                <td className="px-4 py-3">
                  {checksum ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground"
                      title={`${checksum} (click to copy)`}
                      aria-label={`Copy SHA-256 of version ${version.documentData?.dvID ?? ""}`}
                      onClick={() =>
                        void navigator.clipboard
                          ?.writeText(checksum)
                          .then(() => notify.success("SHA-256 copied"))
                      }
                    >
                      {checksum.slice(0, 12)}…
                      <Copy className="size-3" />
                    </button>
                  ) : (
                    <span
                      className="text-xs text-muted-foreground"
                      title="The stored file could not be read to record its fingerprint. It is retried each time the history is opened."
                    >
                      Not recorded (file unreadable)
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge tone={statusTone(version.status)}>
                    {version.status}
                  </StatusBadge>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!meta}
                      aria-label={`Preview version ${version.documentData?.dvID ?? ""}`}
                      onClick={() => meta && setPreview(meta)}
                    >
                      <Eye className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!meta}
                      aria-label={`Download version ${version.documentData?.dvID ?? ""}`}
                      onClick={() => {
                        if (meta) {
                          void downloadFile(meta).catch((error) =>
                            notify.fromError(error, "Document download failed")
                          );
                        }
                      }}
                    >
                      <Download className="size-3.5" />
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {versions.length === 0 ? (
        <p className="px-4 py-8 text-sm text-muted-foreground">
          No versions found for this document.
        </p>
      ) : null}
      <FilePreviewModal
        file={preview}
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      />
    </div>
  );
}
